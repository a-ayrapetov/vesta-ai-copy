import { useEffect, useRef, useState } from "react";
import { Link, Route, Switch, useLocation } from "wouter";
import type { ChatRequest } from "../shared/types";
import { chat, lang, Offline } from "./api";
import { rememberMe } from "./TryOn";
import { Ask, type Draft, type ShownTurn } from "./Ask";
import { Closet } from "./Closet";
import { Fit } from "./Fit";
import { Icon } from "./icons";
import { SheetHost } from "./Rail";
import { Saved } from "./Saved";
import { luggage, MineProvider, useMine } from "./Mine";
import { OfflineNote } from "./online";

const PAGES = [
  { path: "/", label: "Ask", icon: "ask" },
  { path: "/fit", label: "My fit", icon: "fit" },
  { path: "/closet", label: "Closet", icon: "closet" },
  { path: "/saved", label: "Saved", icon: "saved" },
] as const;

/** The open chat, kept for this tab: a phone throws a page away while its owner is in the camera or in a store. */
const KEPT = "vesta-chat";
const kept = () => { try { return sessionStorage.getItem(KEPT) ?? undefined; } catch { return undefined; } };
const keep = (id?: string) => { try { id ? sessionStorage.setItem(KEPT, id) : sessionStorage.removeItem(KEPT); } catch { /* private mode: then it is not kept */ } };

export const App = () => <MineProvider><Vesta /></MineProvider>;

function Vesta() {
  const mine = useMine();
  const { chats } = mine;
  const [path, go] = useLocation();
  const [turns, setTurns] = useState<ShownTurn[]>([]);
  const [chatId, setChatId] = useState(kept);
  const [opening, setOpening] = useState(Boolean(chatId));
  const [draft, setDraft] = useState<Draft | null>(null);
  const [failed, setFailed] = useState<{ request: ChatRequest; message: string; waiting: boolean } | null>(null);
  const past = useRef<HTMLDialogElement>(null);
  const run = useRef(0);

  useEffect(() => keep(chatId), [chatId]);
  // Once, when what is on the phone has been read: the chat that was open when the page went away
  useEffect(() => {
    if (!mine.ready || !opening) return;
    const chat = chats.find((c) => c.id === chatId);
    if (chat) setTurns(chat.turns);
    else setChatId(undefined);
    setOpening(false);
  }, [mine.ready, opening]);

  const ask = async (request: ChatRequest) => {
    const now = ++run.current;
    go("/");
    setFailed(null);
    setDraft({ ask: request.message, photo: request.photo });
    try {
      const done = await chat({ ...request, mine: luggage(turns, mine) }, (labels) => now === run.current && setDraft((d) => d && { ...d, labels }));
      // Kept even when another chat was opened meanwhile; the photo is not part of it
      const before = turns.map(({ photo: _photo, ...turn }) => turn);
      const id = (now === run.current && chatId) || (turns.length && chatId) || crypto.randomUUID();
      const known = chats.find((c) => c.id === id);
      mine.keepChat({ id, title: known?.title ?? request.message.slice(0, 80), turns: [...before, done].slice(-40), updatedAt: Date.now() });
      if (now !== run.current) return;
      setTurns([...turns, { ...done, photo: request.photo }]);
      if (done.you && request.photo) rememberMe(request.photo);
      setChatId(id);
    } catch (e) {
      const waiting = e instanceof Offline;
      if (now === run.current) setFailed({ request, waiting, message: waiting ? "No connection. I'll send this by itself as soon as you're back." : (e as Error).message });
    }
    if (now === run.current) setDraft(null);
  };
  // A question asked in the tunnel goes out at the next station
  const again = useRef(ask);
  again.current = ask;
  useEffect(() => {
    if (!failed?.waiting) return;
    const send = () => void again.current(failed.request);
    addEventListener("online", send);
    // The phone can think it is online the whole time; then only trying tells
    const timer = setInterval(() => navigator.onLine && void fetch("/api/health", { cache: "no-store" }).then((r) => r.ok && send(), () => {}), 8000);
    return () => { removeEventListener("online", send); clearInterval(timer); };
  }, [failed]);

  const open = (id?: string) => {
    run.current++;
    past.current?.close();
    go("/");
    setDraft(null);
    setFailed(null);
    setOpening(false);
    setChatId(id);
    setTurns(chats.find((c) => c.id === id)?.turns ?? []);
  };
  const remove = (id: string) => {
    if (id === chatId) open();
    mine.dropChat(id);
  };

  const pastChats = (
    <ul className="past">
      {chats.length === 0 && <li className="quiet">Your chats will be here.</li>}
      {chats.map((c) => (
        <li key={c.id} aria-current={c.id === chatId || undefined}>
          <button lang={lang(c.title)} onClick={() => open(c.id)}>{c.title}</button>
          <button className="past-drop" aria-label={`Delete chat: ${c.title}`} onClick={() => remove(c.id)}><Icon name="close" /></button>
        </li>
      ))}
    </ul>
  );

  return (
      <SheetHost>
        <div className="app">
          <header className="side">
            <Link href="/" className="wordmark" onClick={() => open()}>Vesta</Link>
            <nav aria-label="Main">
              {PAGES.map(({ path: to, label, icon }) => (
                <Link key={to} href={to} aria-current={path === to ? "page" : undefined}><Icon name={icon} />{label}</Link>
              ))}
            </nav>
            <div className="side-past">
              <button className="button small" onClick={() => open()}><Icon name="plus" />New chat</button>
              <h2>Past chats</h2>
              {pastChats}
            </div>
            <div className="top-actions">
              {turns.length > 0 && <button className="button small" onClick={() => open()}>New chat</button>}
              <button className="round" aria-label="Past chats" onClick={() => past.current!.showModal()}><Icon name="past" /></button>
            </div>
          </header>
          <main>
            <OfflineNote />
            <Switch>
              <Route path="/fit"><Fit /></Route>
              <Route path="/closet"><Closet onAsk={ask} busy={Boolean(draft) || opening} /></Route>
              <Route path="/saved"><Saved /></Route>
              <Route><Ask turns={turns} draft={draft} failed={failed} opening={opening} onAsk={ask} /></Route>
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
      </SheetHost>
  );
}
