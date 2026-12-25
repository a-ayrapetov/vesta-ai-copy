import { useCallback, useEffect, useRef, useState } from "react";
import { Link, Route, Switch, useLocation } from "wouter";
import type { ChatRequest, ChatSummary, Turn } from "../shared/types";
import { api, chat, lang } from "./api";
import { rememberMe } from "./TryOn";
import { Ask, type Draft, type ShownTurn } from "./Ask";
import { Closet } from "./Closet";
import { Fit } from "./Fit";
import { Icon } from "./icons";
import { SheetHost } from "./Rail";
import { Saved } from "./Saved";
import { SavedProvider } from "./Saved.context";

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

export function App() {
  const [path, go] = useLocation();
  const [turns, setTurns] = useState<ShownTurn[]>([]);
  const [chatId, setChatId] = useState(kept);
  const [opening, setOpening] = useState(Boolean(chatId));
  const [draft, setDraft] = useState<Draft | null>(null);
  const [failed, setFailed] = useState<{ request: ChatRequest; message: string } | null>(null);
  const [chats, setChats] = useState<ChatSummary[]>([]);
  const past = useRef<HTMLDialogElement>(null);
  const run = useRef(0);

  const loadChats = useCallback(() => void api<ChatSummary[]>("GET", "chats").then(setChats, () => {}), []);
  useEffect(loadChats, [loadChats]);
  useEffect(() => keep(chatId), [chatId]);
  useEffect(() => {
    if (!chatId) return;
    const mine = run.current;
    api<Turn[]>("GET", `chats/${chatId}`)
      .then((old) => mine === run.current && setTurns(old), () => mine === run.current && setChatId(undefined))
      .finally(() => setOpening(false));
  }, []); // once, when the page comes back

  const ask = async (request: ChatRequest) => {
    const mine = ++run.current;
    go("/");
    setFailed(null);
    setDraft({ ask: request.message, photo: request.photo });
    try {
      const done = await chat({ ...request, chatId }, (labels) => mine === run.current && setDraft((d) => d && { ...d, labels }));
      if (mine !== run.current) return; // another chat was opened meanwhile
      setTurns((old) => [...old, { ...done, photo: request.photo }]);
      if (done.you && request.photo) rememberMe(request.photo);
      setChatId(done.chatId);
      loadChats();
    } catch (e) {
      if (mine === run.current) setFailed({ request, message: (e as Error).message });
    }
    if (mine === run.current) setDraft(null);
  };

  const open = async (id?: string) => {
    run.current++;
    past.current?.close();
    go("/");
    setDraft(null);
    setFailed(null);
    setChatId(id);
    setOpening(false);
    setTurns([]);
    if (!id) return;
    try {
      setTurns(await api<Turn[]>("GET", `chats/${id}`));
    } catch {
      setChatId(undefined);
      loadChats();
    }
  };
  const remove = async (id: string) => {
    setChats((old) => old.filter((c) => c.id !== id));
    if (id === chatId) void open();
    await api("DELETE", `chats/${id}`).catch(loadChats);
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
    <SavedProvider>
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
    </SavedProvider>
  );
}
