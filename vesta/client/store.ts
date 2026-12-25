/** The phone's own storage (IndexedDB). Everything a person has in Vesta lives here and nowhere else. */
export type Shelf = "chats" | "saved" | "closet" | "notes";
const SHELVES: Shelf[] = ["chats", "saved", "closet", "notes"];

/** A browser that allows no storage (some private windows) still works; it just forgets when the page closes. */
const memory = new Map<Shelf, Map<string, unknown>>(SHELVES.map((s) => [s, new Map()]));

const opened: Promise<IDBDatabase | null> = new Promise((done) => {
  try {
    const request = indexedDB.open("vesta", 1);
    request.onupgradeneeded = () => SHELVES.forEach((s) => request.result.createObjectStore(s));
    request.onsuccess = () => done(request.result);
    request.onerror = request.onblocked = () => done(null);
  } catch {
    done(null);
  }
});

async function run<T>(shelf: Shelf, mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<any>, without: (m: Map<string, unknown>) => T): Promise<T> {
  const db = await opened;
  if (!db) return without(memory.get(shelf)!);
  return new Promise((done, fail) => {
    // Relaxed: written at once, not after waiting for the disk; the page can be gone in the next second
    const all = db.transaction(shelf, mode, { durability: "relaxed" });
    const request = work(all.objectStore(shelf));
    all.oncomplete = () => done(request.result);
    all.onerror = all.onabort = () => fail(all.error?.name === "QuotaExceededError" ? new Error("This phone is out of space, so that could not be kept.") : new Error("This phone could not keep that."));
  });
}

export const all = <T,>(shelf: Shelf) => run<T[]>(shelf, "readonly", (s) => s.getAll(), (m) => Array.from(m.values()) as T[]);
export const get = <T,>(shelf: Shelf, key: string) => run<T | undefined>(shelf, "readonly", (s) => s.get(key), (m) => m.get(key) as T | undefined);
export const put = (shelf: Shelf, key: string, value: unknown) => run<void>(shelf, "readwrite", (s) => s.put(value, key), (m) => void m.set(key, value));
export const drop = (shelf: Shelf, key: string) => run<void>(shelf, "readwrite", (s) => s.delete(key), (m) => void m.delete(key));
export const empty = () => Promise.all(SHELVES.map((shelf) => run<void>(shelf, "readwrite", (s) => s.clear(), (m) => m.clear())));
