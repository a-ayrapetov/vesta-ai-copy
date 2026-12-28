import { localKey, visitorScope } from "./workspace";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, Route, Switch, useLocation } from "wouter";
import type { Turn } from "../shared/types";
import { shopChoice } from "../shared/offer";
import { chat, ExpiredPhoto, lang, Offline, searchStores } from "./api";
import { offerName } from "./Offers";
import { rememberMe } from "./TryOn";
import { Ask, type QuestionRequest, type Sent, type ShownTurn } from "./Ask";
import { Closet } from "./Closet";
import { Fit } from "./Fit";
import { Icon } from "./icons";
import { SheetHost, useWear } from "./Rail";
import { Saved } from "./Saved";
import { luggage, MineProvider, useMine } from "./Mine";
import { OfflineNote } from "./online";
import * as store from "./store";

const PAGES = [
  { path: "/", label: "Ask", icon: "ask" },
  { path: "/fit", label: "My fit", icon: "fit" },
  { path: "/closet", label: "Closet", icon: "closet" },
  { path: "/saved", label: "Saved", icon: "saved" },
] as const;

/** The open chat, kept for this tab: a phone throws a page away while its owner is in the camera or in a store. */
const KEPT = localKey("vesta-chat");
const kept = () => { try { return sessionStorage.getItem(KEPT) ?? undefined; } catch { return undefined; } };
const keep = (id?: string) => { try { id ? sessionStorage.setItem(KEPT, id) : sessionStorage.removeItem(KEPT); } catch { /* private mode: then it is not kept */ } };

/** A question on its way: being answered, waiting for a connection, or not answered. More than one can wait, also in different chats. */
interface Question extends Sent { chatId: string; pieceId?: string; at: number; tries: number; unsent?: boolean; interruptedPhoto?: boolean; photoReviewed?: boolean }
const OUTBOX = "outbox", TRIES = 5, STALE_MS = store.QUESTION_LIFETIME;
const WAITING = "No connection. I'll send this by itself as soon as you're back.";

export const App = () => <MineProvider><SheetHost><Vesta /></SheetHost></MineProvider>;

const expired = (q: Question): Question => q.request.photo
  ? { ...q, request: { message: q.request.message }, lostPhoto: true, state: "failed",
      message: "This photo needs a fresh review. Add your photo again." }
  : { ...q, state: "failed", unsent: false, message: "This one never got its answer." };

function Vesta() {
  const mine = useMine();
  const { chats } = mine;
  const [path, go] = useLocation();
  const wear = useWear();
  const [shopNote, setShopNote] = useState("");
  const [savingOffer, setSavingOffer] = useState(false);
  // Discard handoffs from other workspaces before the ready screen is painted.
  useLayoutEffect(() => {
    if (!mine.ready) return;
    let incoming, fitting;
    try {
      const prefix = visitorScope ? "vesta-guest-" : "vesta-";
      fitting = sessionStorage.getItem(prefix + "fitting");
      incoming = sessionStorage.getItem(prefix + "selection");
      for (const key of ["vesta-selection", "vesta-fitting", "vesta-guest-selection", "vesta-guest-fitting"]) {
        sessionStorage.removeItem(key);
      }
      if (!incoming && !fitting) return;
    } catch { return; }
    if (location.pathname !== "/saved" && location.pathname !== "/") return;
    // Older tabs only understand saves. A fitting has its own key and never writes to Saved.
    if (fitting) {
      const piece = shopChoice(fitting, Date.now(), "try", visitorScope);
      if (piece) { wear([piece]); return; }
    }
    const item = !fitting && incoming ? shopChoice(incoming, Date.now(), "save", visitorScope) : null;
    if (!item) setShopNote("This selection expired or was incomplete. Choose it again in Shop.");
    else {
      setSavingOffer(true);
      const title = offerName(item);
      setShopNote("Saving " + title + "…");
      void mine.addFromShop(item).then(result => {
        setSavingOffer(false);
        if (location.pathname !== "/saved") return;
        const messages = {
          added: title + (mine.temporary ? " added for this tab only." : " added to Saved."),
          existing: title + " is already saved.",
          different: "You saved a different offer for this piece. Remove the old one first to switch offers.",
        };
        setShopNote(result ? messages[result] : "");
      });
    }
    if (location.pathname !== "/saved") go("/saved", { replace: true });
  }, [mine.ready]);
  useEffect(() => { if (path !== "/saved") setShopNote(""); }, [path]);
  const [chatId, setChatId] = useState(() => location.hash === "#photo" ? undefined : kept());
  useEffect(() => {
    if (location.hash === "#photo") history.replaceState(history.state, "", location.pathname);
  }, []);
  const [opening, setOpening] = useState(Boolean(chatId));
  // A new question written before the outbox read can be mistaken for a lost reply.
  const [queueReady, setQueueReady] = useState(false);
  const [queueFailed, setQueueFailed] = useState(false);
  const [removedNote, setRemovedNote] = useState("");
  const [attempt, setAttempt] = useState(0);
  const pickedChat = useRef(location.hash === "#photo");
  const removedWhileOpening = useRef(new Set<string>());
  const [questions, setQuestions] = useState<Question[]>([]);
  /** Photos sent with a question: on this screen until the page closes, never in the kept chat. */
  const photos = useRef(new Map<Turn, string>());
  const past = useRef<HTMLDialogElement>(null);
  // What is true now, for answers that arrive long after the render that asked
  const now = useRef({ mine, chatId, questions });
  now.current.mine = mine;
  now.current.chatId = chatId;

  useEffect(() => keep(chatId), [chatId]);
  // Scope stays in memory. Reloaded outbox entries have no permission to
  // attach the measurements of whoever saved a profile after the question.
  const fitAtAsk = useRef(new WeakMap<Question["request"], typeof mine.fit>());
  const recording = useRef(new Set<string>());
  const change = (next: (old: Question[]) => Question[], persisted = false) => {
    if (store.forgotten) return;
    const previous = now.current.questions;
    const list = (now.current.questions = next(previous));
    setQuestions(list);
    if (persisted) return;
    // A phone closes apps as it likes. What waits is kept with its photo until it is sent; what is being answered without
    // An older app would replay everything in this outbox as a paid stylist question.
    // A reload can cancel fetch before unloading the old page. Keep one notice in
    // that case too. Restoring it consumes the notice and never retries the upload.
    const edited = list.filter(q => !previous.includes(q));
    // A restored question can be terminal on its first render. Consume its
    // stored copy even though this page never saw the original queued state.
    const changed = [...previous.filter(q => !list.includes(q)), ...edited].map(q => q.id);
    const outbox = edited.filter(q => !recording.current.has(q.id) && !q.request.shopOnly && (q.state !== "failed" || (q.interruptedPhoto && q.request.photo)))
      .map(q => q.state === "waiting" || !q.request.photo ? q : { ...q, request: { ...q.request, photo: undefined }, lostPhoto: true });
    if (changed.length) void store.updateOutbox(changed, outbox).catch(() => {});
  };
  const set = (id: string, part: Partial<Question>) => change((all) => all.map((q) => (q.id === id ? { ...q, ...part } : q)));

  /** Sends one question; false when there is no connection. Its answer goes into its own chat, whatever is open by then. */
  const send = async (question: Question): Promise<boolean> => {
    try {
      return await store.ownQuestion(question.id, () => deliver(question));
    } catch (error) {
      if (error instanceof store.QuestionBusy) {
        // Show the contention locally. Do not edit the owner's outbox. Retain
        // a text-only rules retry in case the other tab closes without saving.
        change(all => all.map(q => q.id === question.id ? { ...q, ...store.waitForOwner(q) } : q), true);
        return false;
      }
      change(all => all.filter(q => q.id !== question.id), true);
      setRemovedNote((error as Error).message);
      return true;
    }
  };
  const deliver = async (question: Question): Promise<boolean> => {
    if (question.request.photo && !store.queueCurrent(question.at, STALE_MS)) {
      set(question.id, expired(question));
      return true;
    }
    const { id, chatId, pieceId, request, tries, unsent, at } = question;
    if (store.forgotten) return false;
    // A question written offline still gets its first full attempt when the connection returns.
    if (!request.shopOnly && !navigator.onLine) {
      set(id, { state: "waiting", message: WAITING, tries, unsent: tries === 0 });
      return false;
    }
    set(id, { state: "asking", labels: undefined, message: undefined, tries, unsent: false, interruptedPhoto: false });
    const before = now.current.mine.turnsOf(chatId);
    try {
      if (unsent && request.photo && !await store.canCheckDeletion) {
        set(id, { state: "failed", message: "This browser can't check for deletions in other tabs. Confirm before sending this photo." });
        return true;
      }
      if (unsent || tries > 0) {
        const attempt = unsent ? id : id + ":retry:" + tries;
        const claimed = await store.claimQueued(attempt, STALE_MS, at);
        // A suspended tab may wake long after another tab sent this photo.
        if (!store.queueCurrent(at, STALE_MS)) {
          set(id, expired(question));
          return true;
        }
        if (!claimed) {
          set(id, { state: "failed", message: "Already sent. Check the other tab for the reply." });
          return true;
        }
      }

      const mine = now.current.mine;
      const fit = fitAtAsk.current.get(request) === mine.fit ? mine.fit : null;
      const done = request.shopOnly
        ? await searchStores(request.message)
        : await chat({ ...request, retryWithoutAI: tries > 0, mine: luggage(before, { closet: mine.closet, fit }, request.message) }, (labels) => set(id, { labels }), chatId, pieceId, id, at);
      if (!await store.isCurrentPage()) return false; // deleted while the reply was arriving
      if (!now.current.questions.some((q) => q.id === id)) return true; // its chat was deleted meanwhile
      // "The first ones again": they are on the phone, the server has kept nothing
      const { again, ...turn } = done;
      const answered: Turn = again === undefined ? turn : { ...turn, rails: before[before.length - 1 - again]?.rails ?? [] };
      if (request.photo) photos.current.set(answered, request.photo);
      // Keep other in-flight requests from putting this completed one back on disk.
      recording.current.add(id);
      const persisted = await now.current.mine.addTurn(chatId, request.message.slice(0, 80), answered, id)
        .finally(() => recording.current.delete(id));
      if (store.forgotten || !now.current.questions.some(q => q.id === id)) return true;
      // A model can mistake a garment or a reference for the shopper. Trust the explicit choice.
      if (done.you && request.photo && request.photoIntent === "me") rememberMe(request.photo);
      change((all) => all.filter((q) => q.id !== id), persisted);
      return true;
    } catch (e) {
      if (store.forgotten) return false;
      if (e instanceof ExpiredPhoto) {
        set(id, expired(question));
        return true;
      }
      if (e instanceof store.AnsweredElsewhere) {
        change(all => all.filter(q => q.id !== id), true);
        setRemovedNote(e.message);
        return true;
      }
      if (e instanceof store.RemovedSource) {
        now.current.mine.dismissDeleted(chatId, e.pieceId);
        change(all => all.filter(q => e.pieceId ? q.pieceId !== e.pieceId : q.chatId !== chatId));
        if (!e.pieceId && now.current.chatId === chatId) {
          now.current.chatId = undefined;
          setChatId(undefined);
        }
        setRemovedNote(e.message);
        return true;
      }
      const offline = e instanceof Offline;
      if (offline && request.shopOnly) {
        set(id, { state: "failed", message: "Store search needs a connection. Try again when you're back online." });
        return false;
      }
      if (offline && (request.photo || request.wardrobeId)) {
        set(id, { state: "failed", interruptedPhoto: !!request.photo, message: "The reply was interrupted. Your photo won't be sent again unless you ask." });
        return true;
      }
      const enough = offline && tries + 1 >= TRIES;
      set(id, offline && !enough ? { state: "waiting", message: "The reply was interrupted. I'll retry without AI.", tries: tries + 1 } : { state: "failed", message: enough ? "This one doesn't get through. Try again, or ask it in other words." : (e as Error).message });
      return !offline;
    }
  };
  const sending = (id: string) => now.current.questions.some(q => q.chatId === id && q.state === "asking");
  const flushing = useRef(false);
  const flush = async () => {
    if (flushing.current) return;
    flushing.current = true;
    try {
      for (;;) {
        const next = now.current.questions.find(q => q.state === "waiting" && !sending(q.chatId));
        // Try now only wakes the queue. Keep the attempt count so interrupted text retries without AI.
        if (!next || !await send(next)) break;
      }
    } finally { flushing.current = false; }
  };

  // Once, when what is on the phone has been read: the chat that was open, and the questions that never got their answer
  useEffect(() => {
    if (!mine.ready) return;
    void store.get<Question[]>("notes", OUTBOX).then((snapshot = []) => {
      if (store.forgotten) return;
      const old = snapshot.filter(q => !removedWhileOpening.current.has(q.chatId));
      removedWhileOpening.current.clear();
      if (old.length) change((all) => [...old.map((q): Question => {
        // Offline status only describes dispatch. Older apps never asked who was in the photo.
        if (q.request.photo && q.photoReviewed !== true) {
          return { ...q, request: { message: q.request.message }, lostPhoto: true, state: "failed",
            message: "This photo needs a fresh review. Add your photo again." };
        }
        // The older queue used "waiting" even if the original request had already reached the server.
        const unsent = q.state === "waiting" && q.unsent === true && q.tries === 0;
        const tries = unsent ? 0 : Math.max(1, (q.tries ?? 0) + (q.state === "asking" ? 1 : 0));
        if (!q.lostPhoto && !store.queueCurrent(q.at, STALE_MS)) return expired(q);
        if (q.lostPhoto || tries >= TRIES) {
          return { ...q, state: "failed", message: q.lostPhoto ? "The app was closed before the answer came. Add your photo again." : "This one never got its answer." };
        }
        if (!unsent && (q.request.photo || q.request.wardrobeId)) {
          return { ...q, state: "failed", message: "The reply was interrupted. Your photo won't be sent again unless you ask." };
        }
        return { ...q, tries, unsent, state: "waiting", message: tries ? "Trying again without AI." : WAITING };
      }), ...all]);
      const known = (id?: string) => now.current.mine.turnsOf(id).length > 0 || now.current.questions.some((q) => q.chatId === id);
      if (!pickedChat.current && !known(now.current.chatId)) setChatId(old[old.length - 1]?.chatId);
      setOpening(false);
      setQueueReady(true);
      void flush();
    }, () => {
      // A failed read says nothing about which pending messages are still on disk.
      setOpening(false);
      setQueueFailed(true);
    });
  }, [mine.ready, attempt]);
  // A question asked in the tunnel goes out at the next station
  const waiting = questions.some((q) => q.state === "waiting");
  useEffect(() => {
    if (!waiting) return;
    const again = () => void flush();
    addEventListener("online", again);
    // The phone can think it is online the whole time; then only trying tells. The sign-in page of a train's wifi answers too, but not this
    const timer = setInterval(() => navigator.onLine && void fetch("/api/health", { cache: "no-store" }).then((r) => r.json() as Promise<{ status?: string }>).then((h) => h.status === "ok" && again(), () => {}), 8000);
    return () => { removeEventListener("online", again); clearInterval(timer); };
  }, [waiting]);

  /** To the chat. Only when it is not open already: every question was a step for the Back button. */
  const toChat = () => { if (location.pathname !== "/") go("/"); };
  const ask = async ({ photoReviewed, ...request }: QuestionRequest, pieceId?: string) => {
    if (!queueReady) return;
    setRemovedNote("");
    toChat();
    const id = now.current.chatId ?? crypto.randomUUID();
    // Three taps before the screen has changed once are one question
    if (sending(id)) return;
    now.current.chatId = id;
    fitAtAsk.current.set(request, now.current.mine.fit);
    const question: Question = { id: crypto.randomUUID(), chatId: id, pieceId, request, photoReviewed, state: "asking", at: Date.now(), tries: 0 };
    const queue = !request.shopOnly && now.current.questions.some((q) => q.chatId === id && q.state === "waiting");
    setChatId(id);
    // Something is waiting in this chat already: it goes first, so the answers come in the order of the questions
    change((all) => [...all.filter((q) => q.chatId !== id || q.state !== "failed"), queue ? { ...question, state: "waiting", message: WAITING, unsent: true } : question]);
    if (queue) {
      // A later offline question must not race a new lock for the first one.
      // Reconnect and an explicit retry already drain the queue in order.
      if (navigator.onLine) await flush();
    } else if (await send(question)) void flush();
  };
  const again = (id: string) => {
    const q = now.current.questions.find((x) => x.id === id);
    if (!q || q.lostPhoto || sending(q.chatId)) return;
    if (q.state === "waiting") void flush();
    else void send({ ...q, tries: 0 }).then((through) => { if (through) void flush(); });
  };

  const open = (id?: string) => {
    setRemovedNote("");
    pickedChat.current = true;
    past.current?.close();
    toChat();
    setOpening(false);
    setChatId(id);
    if (!id) scrollTo(0, 0);
  };
  // A page begins at its top; the chat scrolls to the newest question by itself
  useEffect(() => { if (path !== "/" || !document.querySelector(".turn")) scrollTo(0, 0); }, [path]);
  // The former conversation may have scrolled the first line behind the sticky header.
  useLayoutEffect(() => {
    if (path === "/" && removedNote && !chatId) window.scrollTo({ top: 0, behavior: "instant" });
  }, [path, removedNote, chatId]);
  const remove = (id: string) => {
    if (id === chatId) open();
    if (!queueReady) removedWhileOpening.current.add(id);
    change((all) => all.filter((q) => q.chatId !== id), true);
    mine.dropChat(id);
  };

  const turns: ShownTurn[] = (chats.find((c) => c.id === chatId)?.turns ?? []).map((turn) => (photos.current.has(turn) ? { ...turn, photo: photos.current.get(turn) } : turn));
  const here = questions.filter((q) => q.chatId === chatId);
  const busy = !queueReady || opening || here.some((q) => q.state === "asking");
  const unanswered = questions.filter((q, i) => !chats.some((c) => c.id === q.chatId) && questions.findIndex((x) => x.chatId === q.chatId) === i).map((q) => ({ id: q.chatId, title: q.request.message.slice(0, 80) }));
  const listed = [...unanswered.reverse(), ...chats];

  const pastChats = (
    <ul className="past">
      {listed.length === 0 && <li className="quiet">Your chats will be here.</li>}
      {listed.map((c) => (
        <li key={c.id} aria-current={c.id === chatId || undefined}>
          <button lang={lang(c.title)} onClick={() => open(c.id)}>{c.title}</button>
          <button className="past-drop" aria-label={`Delete chat: ${c.title}`} onClick={() => remove(c.id)}><Icon name="close" /></button>
        </li>
      ))}
    </ul>
  );

  return (
      <>
        <div className="app">
          <header className="side">
            <a tabIndex={0} href="/shop" className="wordmark" aria-label="Vesta home">Vesta</a>
            <a tabIndex={0} className="shop-link" href="/shop">Shop</a>
            <nav aria-label="Main">
              {PAGES.map(({ path: to, label, icon }) => (
                <Link tabIndex={0} key={to} href={to} aria-current={path === to ? "page" : undefined}><Icon name={icon} />{label}</Link>
              ))}
            </nav>
            <div className="side-past">
              <button className="button small" onClick={() => open()}><Icon name="plus" />New chat</button>
              <h2>Past chats</h2>
              {pastChats}
            </div>
            <div className="top-actions">
              {(turns.length > 0 || here.length > 0) && <button className="button small" onClick={() => open()}>New chat</button>}
              <button className="round" aria-label="Past chats" onClick={() => past.current!.showModal()}><Icon name="past" /></button>
            </div>
          </header>
          <main>
            <OfflineNote />
            {removedNote && <p role="alert" className="problem" style={{ margin: "0 var(--gutter)" }}>{removedNote}</p>}
            {queueFailed && <div role="alert" className="problem" style={{ margin: "0 var(--gutter)" }}>
              Vesta couldn’t read your pending messages. Sending is paused to protect them.{" "}
              <button className="button small" onClick={() => { setQueueFailed(false); setAttempt(n => n + 1); }}>Retry loading chats</button>
            </div>}
            {mine.temporary && <p role="alert" className="problem" style={{ margin: "0 var(--gutter)" }}>
              Temporary storage. New changes disappear when you reload or close this tab.
            </p>}
            <Switch>
              <Route path="/fit"><Fit /></Route>
              <Route path="/closet"><Closet onAsk={ask} busy={busy} /></Route>
              <Route path="/saved"><Saved message={shopNote} savingOffer={savingOffer} /></Route>
              <Route><Ask turns={turns} questions={here} opening={opening} busy={busy} onAsk={ask} onAgain={again} /></Route>
            </Switch>
          </main>
        </div>
        <dialog ref={past} className="sheet narrow" aria-labelledby="past-title" onClick={(e) => e.target === past.current && past.current!.close()}>
          <div className="sheet-in">
            <button className="round sheet-close" aria-label="Close" onClick={() => past.current!.close()}><Icon name="close" /></button>
            <h2 id="past-title">Past chats</h2>
            {pastChats}
          </div>
        </dialog>
      </>
  );
}
