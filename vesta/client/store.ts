import { localKey } from "./workspace";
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

async function run<T>(shelf: Shelf, mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<any>, without: (m: Map<string, unknown>) => T, durability: IDBTransactionDurability = "relaxed"): Promise<T> {
  const db = await opened;
  if (!db) return without(memory.get(shelf)!);
  return new Promise((done, fail) => {
    const all = db.transaction(shelf, mode, { durability });
    const request = work(all.objectStore(shelf));
    all.oncomplete = () => done(request.result);
    all.onerror = all.onabort = () => fail(new StorageError(all.error?.name === "QuotaExceededError" ? "This phone is out of space, so that could not be kept." : "This phone could not keep that."));
  });
}

export const all = <T,>(shelf: Shelf) => run<T[]>(shelf, "readonly", (s) => s.getAll(), (m) => Array.from(m.values()) as T[]);
export const get = <T,>(shelf: Shelf, key: string) => run<T | undefined>(shelf, "readonly", (s) => s.get(key), (m) => m.get(key) as T | undefined);
export const put = (shelf: Shelf, key: string, value: unknown, durability: IDBTransactionDurability = "relaxed") =>
  run<void>(shelf, "readwrite", (s) => s.put(value, key), (m) => void m.set(key, value), durability);
export const drop = (shelf: Shelf, key: string) => run<void>(shelf, "readwrite", (s) => s.delete(key), (m) => void m.delete(key));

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

/** Two tabs can wake up with the same offline question. Claim its first send in one transaction. */
export async function claimQueued(id: string, lifetime: number): Promise<boolean> {
  let claimed = false;
  await run<void>("notes", "readwrite", (s) => {
    const key = "recent-sends";
    const request = s.get(key);
    request.onsuccess = () => {
      const now = Date.now();
      const recent = ((request.result ?? []) as { id: string; at: number }[]).filter(entry => now - entry.at < lifetime);
      if (recent.some(entry => entry.id === id)) return;
      s.put([...recent, { id, at: now }], key);
      claimed = true;
    };
    return request;
  }, () => { claimed = true; }); // Without IndexedDB there is no shared queue.
  return claimed;
}

export const empty = () => Promise.all(SHELVES.map((shelf) => run<void>(shelf, "readwrite", (s) => s.clear(), (m) => m.clear())));
