import { MAX_CLOSET } from "../shared/closetLimit";
import { localKey, visitorScope } from "./workspace";
import { legacyOffer, offerKey, type Offer } from "../shared/offerKey";
import type { BodyProfileInput, ProfileAudience } from "../shared/bodyProfile";
/** The phone's own storage (IndexedDB). Everything a person has in Vesta lives here and nowhere else. */
export type Shelf = "chats" | "saved" | "closet" | "notes";
const SHELVES: Shelf[] = ["chats", "saved", "closet", "notes"];

/** A browser that allows no storage (some private windows) still works; it just forgets when the page closes. */
const memory = new Map<Shelf, Map<string, unknown>>(SHELVES.map((s) => [s, new Map()]));

export const opened: Promise<IDBDatabase | null> = new Promise((done) => {
  try {
    const request = indexedDB.open(localKey("vesta"), 1);
    request.onupgradeneeded = () => SHELVES.forEach((s) => request.result.createObjectStore(s));
    request.onsuccess = () => done(request.result);
    request.onerror = request.onblocked = () => done(null);
  } catch {
    done(null);
  }
});

export const temporary = opened.then((db) => db === null);
export class StorageError extends Error {}

export const RESET = localKey("vesta-reset");
export let forgotten = false;

function retire(reload: boolean) {
  if (forgotten) return;
  forgotten = true;
  try {
    for (const key of [RESET, localKey("vesta-chat"), localKey("vesta-typed")]) sessionStorage.removeItem(key);
    const prefix = visitorScope ? "vesta-guest-" : "vesta-";
    for (const intent of ["selection", "fitting"]) {
      const key = prefix + intent;
      const pending = sessionStorage.getItem(key);
      if (!pending) continue;
      try {
        if (JSON.parse(pending).scope === visitorScope) sessionStorage.removeItem(key);
      } catch { sessionStorage.removeItem(key); }
    }
  } catch { /* The browser can deny tab storage. */ }
  // A fresh page also drops the draft, attachment and try-on photo held in memory.
  if (reload) location.replace("/");
}

async function run<T>(shelf: Shelf, mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<any>, without: (m: Map<string, unknown>) => T, durability: IDBTransactionDurability = "relaxed", scope?: Shelf[]): Promise<T> {
  const db = await opened;
  const writing = mode === "readwrite";
  const original = writing ? await revision : undefined;
  if (writing && forgotten) throw new StorageError("Your data was deleted.");
  if (!db) return without(memory.get(shelf)!);
  return new Promise((done, fail) => {
    const all = db.transaction(scope ?? (writing && shelf !== "notes" ? [shelf, "notes"] : shelf), mode, { durability });
    let request: IDBRequest<any>;
    // A synchronous read failure already rejected the promise, but its empty transaction can complete.
    all.oncomplete = () => { if (request) done(request.result); };
    all.onerror = all.onabort = () => fail(new StorageError(all.error?.name === "QuotaExceededError" ? "This phone is out of space, so that could not be kept." : "This phone could not keep that."));
    if (!writing) { request = work(all.objectStore(shelf)); return; }
    // A late answer or an old offline queue must never repopulate an erased shelf.
    // Check inside the mutation itself so deletion cannot slip between check and write.
    const marker = all.objectStore("notes").get(RESET);
    marker.onsuccess = () => {
      if (forgotten || marker.result !== original) {
        all.abort();
        retire(true);
        return;
      }
      try { request = work(all.objectStore(shelf)); }
      catch (error) {
        try { all.abort(); } catch { /* Already aborted. */ }
        fail(error);
      }
    };
  });
}

export const all = <T,>(shelf: Shelf) => run<T[]>(shelf, "readonly", (s) => s.getAll(), (m) => Array.from(m.values()) as T[]);
export const get = <T,>(shelf: Shelf, key: string) => run<T | undefined>(shelf, "readonly", (s) => s.get(key), (m) => m.get(key) as T | undefined);
export const put = (shelf: Shelf, key: string, value: unknown, durability: IDBTransactionDurability = "relaxed") =>
  run<void>(shelf, "readwrite", (s) => s.put(value, key), (m) => void m.set(key, value), durability);
export const drop = (shelf: Shelf, key: string) => run<void>(shelf, "readwrite", (s) => s.delete(key), (m) => void m.delete(key));

// Never substitute another tab’s newer measurements into an older request.
// The values are structured clones of the same record. A mismatch fails closed.
export function sameFit(expected: BodyProfileInput | null, stored?: BodyProfileInput | null) {
  return JSON.stringify(expected ?? null) === JSON.stringify(stored ?? null);
}

export const FIT_EDIT = "fit-edit";
export class FitConflict extends StorageError {
  constructor() { super("My fit changed in another tab. Reload before saving or using measurements."); }
}
/** Compare and put in one transaction so an old form cannot restore cleared numbers. */
export async function saveFit(expected: BodyProfileInput | null, next: BodyProfileInput) {
  let saved = false;
  await run("notes", "readwrite", notes => {
    const read = notes.get("fit");
    read.onsuccess = () => {
      if (!sameFit(expected, read.result)) return;
      notes.put(next, "fit");
      notes.put(crypto.randomUUID(), FIT_EDIT);
      saved = true;
    };
    return read;
  }, notes => {
    if (!sameFit(expected, notes.get("fit") as BodyProfileInput | undefined)) return;
    notes.set("fit", next);
    notes.set(FIT_EDIT, crypto.randomUUID());
    saved = true;
  }, "strict");
  if (!saved) throw new FitConflict();
}

/** Dispatch synchronously in the final read, while edits are still serialized. */
export async function withFit<T>(expected: BodyProfileInput | null, start: (stamp?: string) => Promise<T>): Promise<T> {
  const db = await opened;
  const epoch = await revision;
  const begin = (current?: BodyProfileInput, stamp?: string) => {
    if (forgotten || !sameFit(expected, current)) throw new FitConflict();
    return start(stamp);
  };
  if (!db) {
    if (!await isCurrentPage()) throw new FitConflict();
    return begin(memory.get("notes")!.get("fit") as BodyProfileInput | undefined, memory.get("notes")!.get(FIT_EDIT) as string | undefined);
  }
  return new Promise((resolve, reject) => {
    const tx = db.transaction("notes", "readonly");
    const notes = tx.objectStore("notes");
    const marker = notes.get(RESET);
    const stamp = notes.get(FIT_EDIT);
    const fit = notes.get("fit");
    tx.onabort = () => reject(new FitConflict());
    fit.onsuccess = () => {
      if (marker.result !== epoch) retire(true);
      try { resolve(begin(fit.result, stamp.result)); }
      catch (error) { reject(error); }
    };
  });
}

/** Re-entering identical values after clearing cannot revive an old response. */
export function reviewedFit<T>(expected: BodyProfileInput | null, stamp: string | undefined, value: T) {
  return withFit(expected, async current => {
    if (current !== stamp) throw new FitConflict();
    return value;
  });
}

/** Ask edits just this preference. Another tab may have saved measurements since Ask opened. */
export async function saveAudience(audience: ProfileAudience) {
  const update = (fit?: BodyProfileInput) => ({ ...fit, audience });
  const previous = await run<BodyProfileInput | undefined>("notes", "readwrite", notes => {
    const read = notes.get("fit");
    read.onsuccess = () => {
      notes.put(update(read.result), "fit");
      if (read.result?.audience !== audience) notes.put(crypto.randomUUID(), FIT_EDIT);
    };
    return read;
  }, notes => {
    const fit = notes.get("fit") as BodyProfileInput | undefined;
    notes.set("fit", update(fit));
    if (fit?.audience !== audience) notes.set(FIT_EDIT, crypto.randomUUID());
    return fit;
  });
  return update(previous);
}

/** Back can reopen the app the instant an answer appears. Keep the reply and
 * consume its pending question together, preserving other tabs' questions. */
export const saveAnswer = <T extends { id: string }>(chat: T, questionId: string) =>
  updateChat(chat.id, chat, questionId);
export const removeChat = (id: string) => updateChat(id);

// Only the random local id is retained. Forget clears these along with the rest
// of this workspace. A suspended tab may resume long after a deletion.
const deletedKey = (id: string) => "deleted-chat:" + id;
export class RemovedSource extends StorageError {
  constructor(readonly pieceId?: string) {
    super(pieceId ? "This piece was removed." : "This chat was deleted.");
  }
}
export class AnsweredElsewhere extends StorageError {
  constructor() { super("Already answered. Check the other tab for the reply."); }
}

// Keep only random question IDs while a suspended copy could still be current.
// A stale write to the outbox and a stale dispatch are separate races.
export const QUESTION_LIFETIME = 12 * 3600_000;
const FINISHED = "answered-questions";
type Receipt = { id: string; at: number };
function currentReceipts(saved: unknown): Receipt[] {
  const now = Date.now();
  return Array.isArray(saved) ? saved.filter(row => typeof row?.id === "string" &&
    Number.isSafeInteger(row.at) && now - row.at < QUESTION_LIFETIME) : [];
}
type Entry = { id: string; chatId: string; pieceId?: string };
type Notes = Pick<IDBObjectStore, "put" | "delete"> | Map<string, unknown>;

function writeQueue(notes: Notes, entries: Entry[]) {
  if (!entries.length) notes.delete("outbox");
  else if ("put" in notes) notes.put(entries, "outbox");
  else notes.set("outbox", entries);
}

/** Replace only entries edited by this tab. Check deletion in the transaction
 * that would store a photo, even when restoring an old startup snapshot. */
export async function updateOutbox(changed: string[], next: Entry[]) {
  const ids = new Set([...changed, ...next.map(q => q.id)]);
  const merge = (notes: Notes, current: Entry[] = [], deleted: Set<IDBValidKey>, pieces: Set<IDBValidKey>, ledger: unknown) => {
    const answered = new Set(currentReceipts(ledger).map(r => r.id));
    const kept = next.filter(q => !answered.has(q.id) && !deleted.has(deletedKey(q.chatId)) && (!q.pieceId || pieces.has(q.pieceId)));
    // Map.set preserves an existing question's original queue position.
    const merged = new Map(current.map(q => [q.id, q]));
    for (const entry of kept) {
      ids.delete(entry.id);
      merged.set(entry.id, entry);
    }
    for (const id of ids) merged.delete(id);
    writeQueue(notes, [...merged.values()]);
  };
  await run("notes", "readwrite", notes => {
    const deleted = notes.getAllKeys(IDBKeyRange.bound("deleted-chat:", "deleted-chat:\uffff"));
    const pieces = notes.transaction.objectStore("closet").getAllKeys();
    const ledger = notes.get(FINISHED);
    const read = notes.get("outbox");
    read.onsuccess = () => merge(notes, read.result, new Set(deleted.result), new Set(pieces.result), ledger.result);
    return read;
  }, notes => merge(notes, notes.get("outbox") as Entry[], new Set(notes.keys()), new Set(memory.get("closet")!.keys()), notes.get(FINISHED)),
  "relaxed", ["notes", "closet"]);
}

export async function removePiece(id: string) {
  const prune = (notes: Notes, current?: Entry[]) => {
    if (current?.some(q => q.pieceId === id)) writeQueue(notes, current.filter(q => q.pieceId !== id));
  };
  await run("closet", "readwrite", pieces => {
    const notes = pieces.transaction.objectStore("notes");
    const read = notes.get("outbox");
    read.onsuccess = () => prune(notes, read.result);
    return pieces.delete(id);
  }, pieces => {
    const notes = memory.get("notes")!;
    prune(notes, notes.get("outbox") as Entry[]);
    pieces.delete(id);
  });
}

/** Start the fetch from the final read callback, never after a separate await. */
export async function withQuestion<T>(chatId: string, pieceId: string | undefined, start: (pieces: Set<IDBValidKey>, fit: BodyProfileInput | null, stamp?: string) => Promise<T>, questionId?: string): Promise<T> {
  const db = await opened;
  const original = await revision;
  const check = (deleted: boolean, pieces: Set<IDBValidKey>, fit: BodyProfileInput | undefined, ledger: unknown, stamp?: string) => {
    if (forgotten || deleted) throw new RemovedSource();
    if (pieceId && !pieces.has(pieceId)) throw new RemovedSource(pieceId);
    if (questionId && currentReceipts(ledger).some(r => r.id === questionId)) throw new AnsweredElsewhere();
    return start(pieces, fit ?? null, stamp);
  };
  if (!db) {
    if (!await isCurrentPage()) throw new RemovedSource();
    return check(memory.get("notes")!.has(deletedKey(chatId)), new Set(memory.get("closet")!.keys()), memory.get("notes")!.get("fit") as BodyProfileInput | undefined, memory.get("notes")!.get(FINISHED), memory.get("notes")!.get(FIT_EDIT) as string | undefined);
  }
  return new Promise((resolve, reject) => {
    const tx = db.transaction(["notes", "closet"], "readonly");
    const notes = tx.objectStore("notes");
    const marker = notes.get(RESET);
    const deleted = notes.get(deletedKey(chatId));
    const ledger = notes.get(FINISHED);
    const stamp = notes.get(FIT_EDIT);
    const fit = notes.get("fit");
    const pieces = tx.objectStore("closet").getAllKeys();
    tx.onabort = () => reject(new StorageError("This phone could not check your question."));
    pieces.onsuccess = () => {
      if (marker.result !== original) retire(true);
      try { resolve(check(Boolean(deleted.result), new Set(pieces.result), fit.result, ledger.result, stamp.result)); }
      catch (error) { reject(error); }
    };
  });
}

async function updateChat(id: string, chat?: { id: string }, questionId?: string) {
  let accepted = true;
  const finish = (ledger: unknown, notes: Notes) => {
    if (!chat || !questionId) return;
    const records = currentReceipts(ledger);
    if (records.some(r => r.id === questionId)) { accepted = false; return; }
    const next = [...records, { id: questionId, at: Date.now() }];
    if ("put" in notes) notes.put(next, FINISHED);
    else notes.set(FINISHED, next);
  };
  const consume = (queue: unknown, notes: Notes) => {
    if (!Array.isArray(queue)) return;
    const left = queue.filter(q => chat ? q?.id !== questionId : q?.chatId !== id);
    if (left.length === queue.length) return;
    writeQueue(notes, left);
  };
  await run("chats", "readwrite", chats => {
    const notes = chats.transaction.objectStore("notes");
    const read = notes.get("outbox");
    read.onsuccess = () => consume(read.result, notes);
    if (!chat) {
      notes.put(true, deletedKey(id));
      return chats.delete(id);
    }
    const ledger = notes.get(FINISHED);
    const deleted = notes.get(deletedKey(id));
    deleted.onsuccess = () => {
      if (deleted.result) accepted = false;
      else {
        finish(ledger.result, notes);
        if (accepted) chats.put(chat, id);
      }
    };
    return deleted;
  }, chats => {
    const notes = memory.get("notes")!;
    consume(notes.get("outbox"), notes);
    if (!chat) {
      notes.set(deletedKey(id), true);
      chats.delete(id);
    } else if (notes.has(deletedKey(id))) accepted = false;
    else {
      finish(notes.get(FINISHED), notes);
      if (accepted) chats.set(id, chat);
    }
  });
  return accepted;
}

export interface Look { id: string; name: string; pieces: string[] }
export const LOOKS = "saved-looks";

/** Compare just the edited outfit inside the write. Other tabs can add unrelated outfits. */
export async function writeLook(previous?: Look, next?: Look) {
  const id = previous?.id ?? next?.id;
  let changed = false;
  let looks: Look[] = [];
  const apply = (list: Look[] = [], save: (items: Look[]) => void) => {
    const current = list.find(row => row.id === id);
    looks = list;
    if (!id || (next && next.id !== id) || current?.name !== previous?.name ||
        JSON.stringify(current?.pieces) !== JSON.stringify(previous?.pieces)) return;
    looks = list.filter(row => row.id !== id);
    if (next) looks.unshift(next);
    save(looks);
    changed = true;
  };
  await run("notes", "readwrite", notes => {
    const read = notes.get(LOOKS);
    read.onsuccess = () => apply(read.result, items => notes.put(items, LOOKS));
    return read;
  }, notes => apply(notes.get(LOOKS) as Look[] | undefined, items => notes.set(LOOKS, items)), "strict");
  return { changed, looks };
}

export const UNNAMED = "New piece";

/** After reading the photo, start naming only while the piece and reset marker
 * still match. No gap for another tab to commit a removal before dispatch. */
export async function whileUnnamed<T>(id: string, immediate: boolean, start: () => Promise<T>): Promise<T | undefined> {
  if (!await isCurrentPage()) return;
  const db = await opened;
  const original = await revision;
  if (!db) {
    if (!immediate && original === null) return;
    const piece = memory.get("closet")!.get(id) as { name: string } | undefined;
    return !forgotten && piece?.name === UNNAMED ? start() : undefined;
  }
  return new Promise((resolve, reject) => {
    const tx = db.transaction(["notes", "closet"], "readonly");
    const marker = tx.objectStore("notes").get(RESET);
    const piece = tx.objectStore("closet").get(id);
    tx.onabort = () => reject(new StorageError("This phone could not check that piece."));
    piece.onsuccess = () => {
      if (marker.result !== original) retire(true);
      resolve(!forgotten && piece.result?.name === UNNAMED ? start() : undefined);
    };
  });
}

/** A batch and another tab can both see the same last spot. Reserve it with the write. */
export async function addClosetPiece(piece: { id: string; name: string; photo: { bytes: ArrayBuffer; type: string }; at: number }) {
  const count = await run<number>("closet", "readwrite", shelf => {
    const size = shelf.count();
    size.onsuccess = () => {
      if (size.result < MAX_CLOSET) shelf.add(piece, piece.id);
    };
    return size;
  }, memory => {
    const size = memory.size;
    if (size < MAX_CLOSET) memory.set(piece.id, piece);
    return size;
  });
  if (count >= MAX_CLOSET) throw new StorageError(`Your closet holds ${MAX_CLOSET} pieces. Remove one to add another.`);
}

/** Apply a suggestion only to its original placeholder. Check and write in the same
 * transaction so another tab can rename or remove the piece while naming runs. */
export async function renameClosetPiece(id: string, name: string, expected?: string) {
  let current: string | undefined;
  const rename = (piece: { name: string } | undefined, write: (next: { name: string }) => void) => {
    if (!piece) return;
    current = piece.name;
    if (expected !== undefined && current !== expected) return;
    write({ ...piece, name });
    current = name;
  };
  await run("closet", "readwrite", shelf => {
    const read = shelf.get(id);
    read.onsuccess = () => rename(read.result, next => shelf.put(next, id));
    return read;
  }, memory => rename(memory.get(id) as { name: string } | undefined, next => memory.set(id, next)));
  return current;
}

/** Two tabs can both open an empty Saved screen. Keep the first committed offer
 * for this product and return that same record to both tabs. */
export async function saveShopOffer<T>(id: string, entry: T) {
  const existing = await run<T | undefined>("saved", "readwrite", saved => {
    const check = saved.get(id);
    check.onsuccess = () => { if (check.result === undefined) saved.put(entry, id); };
    return check;
  }, memory => {
    const prior = memory.get(id) as T | undefined;
    if (prior === undefined) memory.set(id, entry);
    return prior;
  });
  return existing === undefined ? { entry, added: true } : { entry: existing, added: false };
}

/** A stale result must not remove a different size saved under the same product ID. */
export async function removeSavedOffer<T extends { item: Offer }>(item: Offer) {
  const { id } = item;
  const key = offerKey(item);
  const matches = (row?: T) => row && offerKey(row.item) === key;
  // Pin older looks to the outgoing size before another tab can reuse this URL.
  const legacy = legacyOffer(item);
  const pin = (looks: Look[] = [], save: (updated: Look[]) => void) => {
    if (!looks.some(look => look.pieces.includes(legacy))) return;
    save(looks.map(look => ({ ...look, pieces: look.pieces.map(piece => piece === legacy ? key : piece) })));
  };
  const prior = await run<T | undefined>("saved", "readwrite", saved => {
    const check = saved.get(id);
    check.onsuccess = () => {
      if (!matches(check.result)) return;
      const notes = saved.transaction.objectStore("notes");
      const read = notes.get(LOOKS);
      read.onsuccess = () => pin(read.result, looks => notes.put(looks, LOOKS));
      saved.delete(id);
    };
    return check;
  }, entries => {
    const current = entries.get(id) as T | undefined;
    if (matches(current)) {
      const notes = memory.get("notes")!;
      pin(notes.get(LOOKS) as Look[] | undefined, looks => notes.set(LOOKS, looks));
      entries.delete(id);
    }
    return current;
  });
  return matches(prior) ? undefined : prior;
}

/** Rapid taps may reach the handler before the previous write paints. Only
 * chain this tab's taps, and still verify the actual offer in each transaction. */
export async function toggleOffer<T extends { item: Offer }>(
  pending: Map<string, Promise<T | undefined>>, entry: T, displayedAsSaved: boolean,
) {
  const { id } = entry.item;
  const earlier = pending.get(id);
  const change = (async () => {
    const committed = earlier && await earlier;
    const remove = earlier ? !!committed && offerKey(committed.item) === offerKey(entry.item) : displayedAsSaved;
    if (remove) return removeSavedOffer<T>(entry.item);
    return (await saveShopOffer(id, entry)).entry;
  })();
  pending.set(id, change);
  try { return await change; }
  finally { if (pending.get(id) === change) pending.delete(id); }
}

// A temporary tab may still share a deletion marker, never the photo or the draft.
async function readRevision() {
  if (!await temporary) return get<string>("notes", RESET);
  try { return localStorage.getItem(RESET) ?? undefined; }
  catch { return null; } // no shared marker available
}

// Keep this page's original revision. A suspended tab can miss the live notification.
export const revision = readRevision().then(value => {
  try {
    const previous = sessionStorage.getItem(RESET);
    if (previous && previous !== (value ?? "initial")) retire(true);
    else sessionStorage.setItem(RESET, value ?? "initial");
  } catch { /* The shared database still guards requests and writes. */ }
  return value;
});

export async function isCurrentPage() {
  if (forgotten) return false;
  const original = await revision;
  if (original !== await readRevision()) retire(true);
  return !forgotten;
}

let resets: BroadcastChannel | undefined;
if (typeof window !== "undefined") {
  const check = () => void isCurrentPage().catch(() => {});
  try {
    resets = new BroadcastChannel(RESET);
    resets.onmessage = ({ data }) => void revision.then(original => {
      if (data !== original) retire(true);
    }, () => retire(true));
  } catch { /* Older browsers can still check the marker when they wake. */ }
  addEventListener("storage", e => { if (e.key === RESET) check(); });
  addEventListener("pageshow", check);
  addEventListener("online", check);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) check(); });
}
// A message alone cannot prove a sleeping tab did not miss a deletion.
export const canCheckDeletion = revision.then(original => original !== null, () => false);

export class SavedPhotoChanged extends StorageError {
  constructor() { super("Your saved photo changed in another tab. Nothing was sent. Choose a photo again."); }
}

/** Run the send from inside the final read callback, while a competing tab's
 * deletion or replacement cannot commit. The callback must start fetch before
 * yielding. No network response is awaited by the transaction. */
export async function whileSavedPhoto<T>(source: string, start: () => Promise<T>): Promise<T> {
  if (!await isCurrentPage()) throw new StorageError("Your data was deleted.");
  const db = await opened;
  const original = await revision;
  if (!db) {
    if (forgotten || memory.get("notes")!.get("me") !== source) throw new SavedPhotoChanged();
    return start();
  }
  return new Promise((resolve, reject) => {
    const tx = db.transaction("notes","readonly");
    const notes = tx.objectStore("notes");
    const marker = notes.get(RESET);
    const saved = notes.get("me");
    tx.onabort = () => reject(new StorageError("I couldn't check your saved photo. Nothing was sent."));
    saved.onsuccess = () => {
      if (marker.result !== original) retire(true);
      if (forgotten || saved.result !== source) return reject(new SavedPhotoChanged());
      try { resolve(start()); } catch (err) { reject(err); }
    };
  });
}

/** A stale tab must never replace or remove a photo saved in another tab. */
export async function replacePhoto(expected: string | undefined, next: string | undefined): Promise<boolean> {
  let matched = false;
  await run<void>("notes", "readwrite", (s) => {
    const request = s.get("me");
    request.onsuccess = () => {
      if (request.result !== expected) return;
      if (next === undefined) s.delete("me");
      else s.put(next, "me");
      matched = true;
    };
    return request;
  }, (m) => {
    if (m.get("me") !== expected) return;
    if (next === undefined) m.delete("me");
    else m.set("me", next);
    matched = true;
  }, "strict");
  return matched;
}

/** An upload must expire before another tab's first-send record can disappear. */
export function queueCurrent(at: number, lifetime: number, now = Date.now()) {
  return Number.isSafeInteger(at) && at <= now && now - at < lifetime;
}

/** Two tabs can wake up with the same offline question. Claim its first send in one transaction. */
export async function claimQueued(id: string, lifetime: number, at: number): Promise<boolean> {
  if (forgotten) return false;
  let claimed = false;
  await run<void>("notes", "readwrite", (s) => {
    const key = "recent-sends";
    const request = s.get(key);
    request.onsuccess = () => {
      const now = Date.now();
      const recent = ((request.result ?? []) as { id: string; at: number }[]).filter(entry => now - entry.at < lifetime);
      if (!queueCurrent(at, lifetime, now) || recent.some(entry => entry.id === id)) return;
      s.put([...recent, { id, at: now }], key);
      claimed = true;
    };
    return request;
  }, () => { claimed = queueCurrent(at, lifetime); }); // Without IndexedDB there is no shared queue.
  return claimed;
}

export async function empty() {
  const next = crypto.randomUUID();
  await run("notes", "readwrite", notes => {
    for (const shelf of SHELVES) notes.transaction.objectStore(shelf).clear();
    notes.put(true, "moved");
    return notes.put(next, RESET);
  }, notes => {
    memory.forEach(shelf => shelf.clear());
    notes.set("moved", true);
    notes.set(RESET, next);
  }, "strict", SHELVES);
  retire(false);
  try { localStorage.setItem(RESET, next); } catch { /* The database and live notice still work. */ }
  resets?.postMessage(next);
}

/** The losing tab cannot know whether the other page started an upload.
 * Drop its private source locally. Never turn an uncertain upload into a
 * background rules retry. The owner's persisted review remains theirs. */
export function waitForOwner(q: { request: { message: string; photo?: string; wardrobeId?: string }; tries: number }) {
  const message = "Another tab is working on this question.";
  if (q.request.photo || q.request.wardrobeId) {
    return {
      request: { message: q.request.message }, state: "failed" as const, lostPhoto: true, unsent: false, tries: q.tries,
      message: message + " Check its reply. To try again, select the source and review it again.",
    };
  }
  return { state: "waiting" as const, tries: Math.max(1, q.tries), unsent: false, message };
}

export class QuestionBusy extends StorageError {
  constructor() { super("Another tab is working on this question. Check there for the reply."); }
}

/** A retry counter belongs to a tab. A live send belongs to the whole origin.
 * Hold this through answer persistence, including for a deliberate retry. A
 * closed document releases the lock. Older engines use a bounded local lease. */
export async function ownQuestion<T>(id: string, send: () => Promise<T>): Promise<T> {
  const name = localKey("vesta-send-" + id);
  if (navigator.locks) {
    return navigator.locks.request(name, { ifAvailable: true }, lock => {
      if (!lock) throw new QuestionBusy();
      return send();
    });
  }
  // Older engines: one writer can reserve the row for longer than fetch's
  // 45-second deadline. No message, fitting data or token leaves this browser.
  const owner = crypto.randomUUID();
  let acquired = false;
  await run("notes", "readwrite", notes => {
    const read = notes.get(name);
    read.onsuccess = () => {
      if (read.result?.until > Date.now()) return;
      notes.put({ owner, until: Date.now() + 90_000 }, name);
      acquired = true;
    };
    return read;
  }, () => { acquired = true; }); // The temporary in-memory outbox is private to the page.
  if (!acquired) throw new QuestionBusy();
  try { return await send(); }
  finally {
    await run("notes", "readwrite", notes => {
      const read = notes.get(name);
      read.onsuccess = () => { if (read.result?.owner === owner) notes.delete(name); };
      return read;
    }, () => {}).catch(() => {});
  }
}
