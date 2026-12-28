import { MAX_CLOSET } from "../shared/closetLimit";
import { visitorScope } from "./workspace";
import { offerKey } from "../shared/offerKey";
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { BodyProfileInput, ProfileAudience } from "../shared/bodyProfile";
import { SIZE } from "../shared/asked";
import { listingSizeQuestion } from "../shared/listingQuestion";
import type { ChatSummary, Item, Turn } from "../shared/types";
import { api } from "./api";
import * as store from "./store";

/** What a person has in Vesta: chats, saved things, their closet and their fit. Kept on this phone, there also without a connection. */
export interface Chat { id: string; title: string; turns: Turn[]; updatedAt: number }
/** The photo as plain bytes: Safari can't keep a Blob in a private window. */
interface Piece { id: string; name: string; photo: { bytes: ArrayBuffer; type: string }; at: number }
const packed = async (photo: Blob): Promise<Piece["photo"]> => ({ bytes: await photo.arrayBuffer(), type: photo.type || "image/jpeg" });
const unpacked = ({ photo }: Piece) => new Blob([photo.bytes], { type: photo.type });
interface SavedItem { item: Item; at: number }

interface Mine {
  dismissDeleted: (chatId: string, pieceId?: string) => void;
  ready: boolean;
  temporary: boolean;
  chats: Chat[]; turnsOf: (id?: string) => Turn[]; addTurn: (id: string, title: string, turn: Turn, questionId: string) => Promise<boolean>; dropChat: (id: string) => void;
  saved: Item[]; isSaved: (item: Item) => boolean; toggleSaved: (item: Item) => Promise<string>;
  addFromShop: (item: Item) => Promise<"added" | "existing" | "different" | undefined>;
  closet: Item[]; addPiece: (photo: Blob, name: string) => Promise<string>; renamePiece: (id: string, name: string, expected?: string) => Promise<boolean>; dropPiece: (id: string) => Promise<void>; pieceFile: (id: string) => Blob | undefined;
  fit: BodyProfileInput | null; keepFit: (fit: BodyProfileInput) => Promise<void>;
  keepAudience: (audience: ProfileAudience) => Promise<void>;
  forget: () => Promise<void>;
  problem: string;
}
const Context = createContext<Mine>(null!);
export const useMine = () => useContext(Context);

const MAX_CHATS = 100;
const newest = <T extends { updatedAt?: number; at?: number }>(list: T[]) => [...list].sort((a, b) => (b.updatedAt ?? b.at ?? 0) - (a.updatedAt ?? a.at ?? 0));

/** No automatic retry. A later visit could belong to a different member. */
export async function confirmLegacyDeletion(): Promise<boolean> {
  if (visitorScope) return false;
  try {
    return (await api<{ ok: boolean }>("DELETE", "me"))?.ok === true;
  } catch {
    return false;
  }
}

/** Until 2026-12-25 all this was kept on the server. It comes over once, and only when it has all arrived is it deleted there. */
async function moveIn() {
  if (await store.get("notes", "moved")) return;
  const [chats, saved, closet, fit] = await Promise.all([api<ChatSummary[]>("GET", "chats"), api<Item[]>("GET", "saved"), api<Item[]>("GET", "closet"), api<BodyProfileInput | null>("GET", "fit")]);
  const now = Date.now();
  // The server may hold the last copy. Request a disk flush before acknowledging each import.
  const copy = (shelf: store.Shelf, id: string, value: unknown) => store.put(shelf, id, value, "strict");
  for (const c of chats) await copy("chats", c.id, { ...c, turns: await api<Turn[]>("GET", `chats/${c.id}`) } satisfies Chat);
  for (const [i, item] of saved.entries()) await copy("saved", item.id, { item, at: now - i } satisfies SavedItem);
  for (const [i, p] of closet.entries()) {
    const file = await fetch(p.image);
    if (!file.ok) throw new Error("a closet photo did not arrive");
    await copy("closet", p.id, { id: p.id, name: p.name, photo: await packed(await file.blob()), at: now - i } satisfies Piece);
  }
  if (fit) {
    const { audience, shape, heightCm, measurements, verticalProportion, fitPreference } = fit; // the server's answer has more in it than the profile
    await copy("notes", "fit", { audience, shape, heightCm, measurements, verticalProportion, fitPreference });
  }
  await copy("notes", "moved", true);
  const came = chats.length + saved.length + closet.length > 0 || Boolean(fit);
  // The in-memory marker avoids importing twice in this tab. It cannot authorize deleting the originals.
  if (!came) return;
  if (!(await store.temporary) && await store.isCurrentPage() && !await confirmLegacyDeletion()) return "unconfirmed";
  return "copied";
}

export function MineProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [cleared, setCleared] = useState<"pending" | "unconfirmed">();
  const [importWarning, setImportWarning] = useState(false);
  const [temporary, setTemporary] = useState(false);
  const [chats, showChats] = useState<Chat[]>([]);
  /** The chats as they are now: an answer can arrive when other chats have come and gone since it was asked. */
  const shelf = useRef<Chat[]>([]);
  const setChats = (next: Chat[]) => showChats((shelf.current = next));
  const [saved, setSaved] = useState<SavedItem[]>([]);
  const pendingSaves = useRef(new Map<string, Promise<SavedItem | undefined>>());
  const [pieces, setPieces] = useState<Piece[]>([]);
  const [fit, setFit] = useState<BodyProfileInput | null>(null);
  const [problem, setProblem] = useState("");
  const addresses = useRef(new Map<string, string>());

  const load = async () => {
    const [c, s, p, f] = await Promise.all([store.all<Chat>("chats"), store.all<SavedItem>("saved"), store.all<Piece>("closet"), store.get<BodyProfileInput>("notes", "fit")]);
    setChats(newest(c)); setSaved(newest(s)); setPieces(newest(p)); setFit(f ?? null);
  };
  useEffect(() => {
    void store.temporary.then(setTemporary);
    load().catch((e: Error) => setProblem(e.message)).finally(() => setReady(true));
    if (visitorScope) return;
    let moving = false;
    const move = async () => {
      if (moving || store.forgotten) return;
      moving = true;
      try {
        const result = await moveIn();
        if (result === "unconfirmed") setImportWarning(true);
        if (result && !store.forgotten) await load().catch((e: Error) => setProblem(e.message));
      } catch (e) {
        if (e instanceof store.StorageError) setProblem(e.message + " Your original items are still on the server.");
      } finally {
        moving = false;
      }
    };
    move();
    addEventListener("online", move);
    return () => removeEventListener("online", move);
  }, []);

  const keep = <T,>(work: Promise<T>) => {
    setProblem("");
    // Asks the browser not to clear this when the phone runs low on space
    void navigator.storage?.persist?.().catch(() => {});
    return work.catch((e: Error) => { setProblem(e.message); void load(); });
  };
  const address = (p: Piece) => {
    if (!addresses.current.has(p.id)) addresses.current.set(p.id, URL.createObjectURL(unpacked(p)));
    return addresses.current.get(p.id)!;
  };

  const finishDeletion = async () => {
    setCleared("pending"); // Keep the old workspace hidden, including after a failed acknowledgement.
    if (visitorScope || await confirmLegacyDeletion()) return true;
    setCleared("unconfirmed");
    return false;
  };

  const mine = useMemo<Mine>(() => ({
    ready, temporary, problem, fit,
    dismissDeleted: (id, pieceId) => {
      if (pieceId) setPieces(old => old.filter(p => p.id !== pieceId));
      else setChats(shelf.current.filter(c => c.id !== id));
    },
    chats,
    turnsOf: (id) => shelf.current.find((c) => c.id === id)?.turns ?? [],
    addTurn: async (id, title, turn, questionId) => {
      const old = shelf.current.find((c) => c.id === id);
      const chat: Chat = { id, title: old?.title ?? title, turns: [...(old?.turns ?? []), turn].slice(-40), updatedAt: Date.now() };
      const next = newest([chat, ...shelf.current.filter((c) => c.id !== id)]);
      shelf.current = next.slice(0, MAX_CHATS);
      const saved = await keep(Promise.all([store.saveAnswer(chat, questionId), ...next.slice(MAX_CHATS).map((c) => store.drop("chats", c.id))]));
      if (saved && !saved[0]) throw new store.RemovedSource();
      // A different answer or a deletion may have changed the shelf during the write.
      if (!store.forgotten) showChats(shelf.current);
      return Boolean(saved);
    },
    dropChat: (id) => { setChats(shelf.current.filter((c) => c.id !== id)); void keep(store.removeChat(id)); },
    saved: saved.map((s) => s.item),
    isSaved: (item) => saved.some(s => s.item.id === item.id && offerKey(s.item) === offerKey(item)),
    addFromShop: async (item) => {
      const kept = await keep(store.saveShopOffer(item.id, { item, at: Date.now() }));
      if (!kept) return;
      setSaved(old => newest([kept.entry, ...old.filter(s => s.item.id !== item.id)]));
      if (kept.added) return "added";
      return offerKey(kept.entry.item) === offerKey(item) ? "existing" : "different";
    },
    toggleSaved: async (item) => {
      const has = saved.some(s => s.item.id === item.id && offerKey(s.item) === offerKey(item));
      const result = await keep(store.toggleOffer(pendingSaves.current, { item, at: Date.now() }, has).then(entry => ({ entry })));
      if (!result) return "Couldn't change Saved. Please try again.";
      const { entry } = result;
      setSaved(old => newest([...(entry ? [entry] : []), ...old.filter(s => s.item.id !== item.id)]));
      return entry && offerKey(entry.item) !== offerKey(item)
        ? "A different offer is already saved." : "";
    },
    closet: pieces.map((p) => ({ id: p.id, name: p.name, image: address(p), images: [address(p)], sizes: [], about: "", owned: true })),
    addPiece: async (photo, name) => {
      if (pieces.length >= MAX_CLOSET) throw new Error(`Your closet holds ${MAX_CLOSET} pieces. Remove one to add another.`);
      const piece: Piece = { id: `own-${crypto.randomUUID()}`, name, photo: await packed(photo), at: Date.now() };
      await store.addClosetPiece(piece);
      void navigator.storage?.persist?.().catch(() => {});
      setPieces((old) => [piece, ...old]);
      return piece.id;
    },
    renamePiece: async (id, name, expected) => {
      if (expected === undefined) setPieces(old => old.map(p => p.id === id ? { ...p, name } : p));
      const stored = await keep(store.renameClosetPiece(id, name, expected).then(current => {
        setPieces(old => current === undefined ? old.filter(p => p.id !== id)
          : old.map(p => p.id === id && p.name === expected ? { ...p, name: current } : p));
        return current === name;
      }));
      return stored === true;
    },
    dropPiece: id => keep((async () => {
      await store.removePiece(id);
      setPieces(old => old.filter(p => p.id !== id));
    })()),
    pieceFile: (id) => { const p = pieces.find((x) => x.id === id); return p && unpacked(p); },
    keepFit: async (next) => { await store.saveFit(fit, next); setFit(next); },
    keepAudience: async audience => setFit(await store.saveAudience(audience)),
    forget: async () => {
      await store.empty();
      if (!await finishDeletion()) throw new Error("Vesta could not confirm server deletion.");
    },
  }), [ready, temporary, problem, chats, saved, pieces, fit]);
  if (cleared === "pending") return <p className="page" role="status">Finishing deletion…</p>;
  if (cleared === "unconfirmed") return <main className="page">
    <h1>Cleared on this device</h1>
    <p role="alert" className="problem">Vesta could not confirm deletion of older copies on the server.</p>
    <p className="lead">Retry only if you’re still using the same account. Continuing leaves any server copies in place.</p>
    <div className="actions">
      <button className="button main" onClick={async () => { if (await finishDeletion()) location.replace("/"); }}>Retry server deletion</button>
      <button className="button" onClick={() => location.replace("/")}>Continue</button>
    </div>
  </main>;
  return <Context.Provider value={mine}>
    {importWarning && <aside role="alert" className="problem" style={{ padding: "1rem var(--gutter)" }}>
      Your items are saved on this device. Vesta could not confirm deletion of the older server copies.{" "}
      <button className="link" onClick={() => setImportWarning(false)}>Dismiss</button>
    </aside>}
    {children}
  </Context.Provider>;
}

/** What a question takes along, so the server needs to keep nothing. */
export function luggage(turns: Turn[], mine: Pick<Mine, "fit" | "closet">, message = "") {
  // "Which of these come in 54 long?": then the sizes come along
  const sized = SIZE.test(message) || !!listingSizeQuestion(message);
  const price = (i: Item) => `${i.name.slice(0, 90)}${i.priceCents ? ` $${i.priceCents / 100}` : ""}${sized && i.sizes.length ? ` [sizes ${i.sizes.join(", ")}]` : ""}`.slice(0, 250);
  return {
    past: turns.slice(-6).map((t) => ({ ask: t.ask.slice(0, 2000), reply: t.reply.slice(0, 1500), ...(t.seen ? { seen: t.seen.slice(0, 800) } : {}), shown: t.rails.flatMap((r) => r.items.map(price)).slice(0, 60) })),
    used: Array.from(new Set(turns.flatMap((t) => t.rails.flatMap((r) => r.items.filter((i) => !i.owned).map((i) => i.id))))).slice(-1000),
    fit: mine.fit,
    closet: mine.closet.slice(0, MAX_CLOSET).map((p) => ({ id: p.id, name: p.name })),
  };
}
