import { MAX_CLOSET } from "../shared/closetLimit";
/** Everything stored about a visitor. Every query names the owner: that is the wall between people. */
import type { BodyProfileInput } from "../shared/bodyProfile";
import type { ChatSummary, Item, Turn } from "../shared/types";

const MAX_CHATS = 50;
const MAX_TURNS = 40;
export { MAX_CLOSET };
export const MAX_SAVED = 300;

// ---------- fit ----------

export async function getFit(db: D1Database, owner: string): Promise<BodyProfileInput | null> {
  const row = await db.prepare("SELECT profile FROM fit WHERE owner = ?").bind(owner).first<{ profile: string }>();
  return row ? JSON.parse(row.profile) : null;
}
export const putFit = (db: D1Database, owner: string, profile: BodyProfileInput) =>
  db.prepare("INSERT INTO fit (owner, profile, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT (owner) DO UPDATE SET profile = ?2, updated_at = ?3").bind(owner, JSON.stringify(profile), Date.now()).run();
export const dropFit = (db: D1Database, owner: string) => db.prepare("DELETE FROM fit WHERE owner = ?").bind(owner).run();

export { fitContext, fitView, type FitView } from "./fit";

// ---------- chats ----------

export async function getChat(db: D1Database, owner: string, id: string): Promise<Turn[] | null> {
  const row = await db.prepare("SELECT turns FROM chats WHERE id = ? AND owner = ?").bind(id, owner).first<{ turns: string }>();
  return row ? JSON.parse(row.turns) : null;
}
export async function listChats(db: D1Database, owner: string): Promise<ChatSummary[]> {
  const { results } = await db.prepare("SELECT id, title, updated_at AS updatedAt FROM chats WHERE owner = ? ORDER BY updated_at DESC LIMIT ?").bind(owner, MAX_CHATS).all<ChatSummary>();
  return results;
}
export async function addTurn(db: D1Database, owner: string, id: string | undefined, before: Turn[], turn: Turn): Promise<string> {
  const turns = JSON.stringify([...before, turn].slice(-MAX_TURNS));
  if (id) {
    await db.prepare("UPDATE chats SET turns = ?, updated_at = ? WHERE id = ? AND owner = ?").bind(turns, Date.now(), id, owner).run();
    return id;
  }
  const fresh = crypto.randomUUID();
  await db.batch([
    db.prepare("INSERT INTO chats (id, owner, title, turns, updated_at) VALUES (?, ?, ?, ?, ?)").bind(fresh, owner, turn.ask.slice(0, 80), turns, Date.now()),
    // The oldest chats make room, so one visitor cannot fill the database
    db.prepare("DELETE FROM chats WHERE owner = ?1 AND id NOT IN (SELECT id FROM chats WHERE owner = ?1 ORDER BY updated_at DESC LIMIT ?2)").bind(owner, MAX_CHATS),
  ]);
  return fresh;
}
export const dropChat = (db: D1Database, owner: string, id: string) => db.prepare("DELETE FROM chats WHERE id = ? AND owner = ?").bind(id, owner).run();

// ---------- saved ----------

export async function listSaved(db: D1Database, owner: string): Promise<Item[]> {
  const { results } = await db.prepare("SELECT item FROM saved WHERE owner = ? ORDER BY saved_at DESC").bind(owner).all<{ item: string }>();
  return results.map((r) => JSON.parse(r.item));
}
export async function saveItem(db: D1Database, owner: string, item: Item): Promise<boolean> {
  const done = await db
    .prepare("INSERT INTO saved (owner, item_id, item, saved_at) SELECT ?1, ?2, ?3, ?4 WHERE (SELECT COUNT(*) FROM saved WHERE owner = ?1) < ?5 ON CONFLICT (owner, item_id) DO UPDATE SET item = ?3")
    .bind(owner, item.id, JSON.stringify(item), Date.now(), MAX_SAVED)
    .run();
  return done.meta.changes > 0;
}
export const unsaveItem = (db: D1Database, owner: string, id: string) => db.prepare("DELETE FROM saved WHERE owner = ? AND item_id = ?").bind(owner, id).run();

// ---------- closet ----------

interface Piece { id: string; name: string; photo_key: string }
export const pieceToItem = (p: { id: string; name: string }): Item => ({ id: `own-${p.id}`, name: p.name, image: `/api/photos/${p.id}`, images: [`/api/photos/${p.id}`], sizes: [], about: "", owned: true });

export async function listCloset(db: D1Database, owner: string): Promise<Item[]> {
  const { results } = await db.prepare("SELECT id, name, photo_key FROM wardrobe WHERE owner = ? AND name <> '' ORDER BY added_at DESC").bind(owner).all<Piece>();
  return results.map(pieceToItem);
}
export const getPiece = (db: D1Database, owner: string, id: string) =>
  db.prepare("SELECT id, name, photo_key FROM wardrobe WHERE id = ? AND owner = ? AND name <> ''").bind(id, owner).first<Piece>();
// A real garment always has a name. Leave it blank until the upload succeeds.
// A negative timestamp cancels an in-flight write. Zero marks a closed write ready for cleanup.
export async function reservePiece(db: D1Database, owner: string, piece: Piece): Promise<Item | null> {
  const done = await db
    .prepare("INSERT INTO wardrobe (id, owner, name, photo_key, added_at) SELECT ?1, ?2, ?3, ?4, ?5 WHERE (SELECT COUNT(*) FROM wardrobe WHERE owner = ?2) < ?6")
    .bind(piece.id, owner, "", piece.photo_key, Date.now(), MAX_CLOSET)
    .run();
  return done.meta.changes > 0 ? pieceToItem(piece) : null;
}
export async function renamePiece(db: D1Database, owner: string, id: string, name: string): Promise<boolean> {
  return (await db.prepare("UPDATE wardrobe SET name = ? WHERE id = ? AND owner = ? AND name <> ''").bind(name, id, owner).run()).meta.changes > 0;
}
export const finishPiece = async (db: D1Database, owner: string, id: string, name: string) =>
  (await db.prepare("UPDATE wardrobe SET name = ? WHERE id = ? AND owner = ? AND name = '' AND added_at > 0").bind(name, id, owner).run()).meta.changes > 0;
export const abandonPiece = (db: D1Database, owner: string, id: string) =>
  db.prepare("UPDATE wardrobe SET name = '', added_at = 0 WHERE id = ? AND owner = ?").bind(id, owner).run();
export const dropPiece = (db: D1Database, owner: string, id: string) =>
  db.prepare("DELETE FROM wardrobe WHERE id = ? AND owner = ?").bind(id, owner).run();

/** Keep the only reference until storage confirms removal. A new upload has a new key. */
export async function removeLegacy(db: D1Database, owner: string, remove: (keys: string[]) => Promise<void>, id?: string): Promise<void> {
  const scope = "owner = ?1 AND (?2 IS NULL OR id = ?2)";
  // Serialize cancellation and selection with finalization. Never drop the reference
  // for an upload that can still finish after the bucket delete.
  const [, selected] = await db.batch([
    db.prepare(`UPDATE wardrobe SET name = '', added_at = CASE WHEN name = '' THEN -abs(added_at) ELSE 0 END WHERE ${scope}`).bind(owner, id ?? null),
    db.prepare(`SELECT photo_key FROM wardrobe WHERE ${scope} AND name = '' AND added_at = 0`).bind(owner, id ?? null),
  ]);
  const results = selected.results as { photo_key: string }[];
  const keys = results.map((r) => r.photo_key);
  if (keys.length) await remove(keys);
  await db.batch([
    ...(id ? [] : ["fit", "chats", "saved"]).map((table) => db.prepare(`DELETE FROM ${table} WHERE owner = ?`).bind(owner)),
    db.prepare(`DELETE FROM wardrobe WHERE ${scope} AND photo_key IN (SELECT value FROM json_each(?3))`).bind(owner, id ?? null, JSON.stringify(keys)),
  ]);
}

// ---------- the site ----------

export const today = () => new Date().toISOString().slice(0, 10);

/** What AI has cost today, in dollars. */
export async function spentToday(db: D1Database): Promise<number> {
  const row = await db.prepare("SELECT n FROM counters WHERE day = ? AND name = 'ai_microdollars'").bind(today()).first<{ n: number }>();
  return (row?.n ?? 0) / 1e6;
}

/** The visitor and network share the site's existing UTC day. A single write must admit every
 * counter together, even while the shopper is also trying a second garment in another tab. */
export interface VisitLimits { day: string; device: string; network: string }
const visitCaps = { device: 6, network: 12, deviceCost: 500_000, networkCost: 1_000_000 };

// One read, no ticket renewal or allowance reservation. Use the same counters
// as the upload itself. Never send identifying keys, counts or balances.
export async function fittingAvailability(db: D1Database, limits: VisitLimits, address: string, pictures: number, dollars: number, minimum: number) {
  const site = Math.floor(dollars * 1e6);
  if (limits.day !== today() || !Number.isSafeInteger(site) || site < minimum) return { available:false };
  const caps = new Map([
    ["visit-count:" + limits.device, visitCaps.device - 1],
    ["visit-count:" + limits.network, visitCaps.network - 1],
    ["visit-cost:" + limits.device, visitCaps.deviceCost - minimum],
    ["visit-cost:" + limits.network, visitCaps.networkCost - minimum],
    ["ai_microdollars", site - minimum],
    ["pictures:" + address, pictures - 1],
  ]);
  const rows = await db.prepare("SELECT name, n FROM counters WHERE day = ? AND name IN (?, ?, ?, ?, ?, ?)")
    .bind(limits.day, ...caps.keys()).all<{name:string; n:number}>();
  // Spending holds may settle at any time. Only the non-refundable
  // request counters establish that a UTC day boundary must pass.
  const blocked = rows.results.filter(row => !(row.n <= caps.get(row.name)!));
  const daily = blocked.some(row => row.name.startsWith("visit-count:") || row.name.startsWith("pictures:"));
  return { available:blocked.length === 0, reset:daily ? new Date(Date.parse(limits.day) + 86_400_000).toISOString() : undefined };
}

// Only an acknowledged zero-row conditional write means there was no
// reservation. A missing or partial receipt must not fund another attempt.
function confirmedDebit(result: D1Result, expected: number) {
  if (result.success !== true || (result.meta.changes !== 0 && result.meta.changes !== expected))
    throw new Error("Could not confirm the allowance reservation");
  return result.meta.changes === expected;
}

export async function admitVisit(db: D1Database, day: string, limits: VisitLimits, cost?: { amount: number; site: number }) {
  // The two privacy-preserving IDs rotate at midnight. Never debit new rows with old IDs.
  if (limits.day !== day || day !== today()) return false;
  const prefix = cost ? "visit-cost:" : "visit-count:";
  const values = cost ? `(?3, ${visitCaps.deviceCost}), (?4, ${visitCaps.networkCost}), ('ai_microdollars', ?5)`
    : `(?3, ${visitCaps.device}), (?4, ${visitCaps.network})`;
  const result = await db.prepare(
    "WITH budgets(k, ceiling) AS (VALUES " + values + ") " +
    "INSERT INTO counters(day, name, n) SELECT ?1, k, ?2 FROM budgets WHERE NOT EXISTS (" +
    "SELECT 1 FROM budgets b LEFT JOIN counters c ON c.day=?1 AND c.name=b.k WHERE COALESCE(c.n,0)+?2>b.ceiling" +
    ") ON CONFLICT(day, name) DO UPDATE SET n=n+excluded.n"
  ).bind(day, cost?.amount ?? 1, prefix + limits.device, prefix + limits.network, ...(cost ? [cost.site] : [])).run();
  return confirmedDebit(result, cost ? 3 : 2);
}

/** Reserve before contacting AI. A single conditional write prevents two shoppers spending the same money.
 * A timeout or unknown usage leaves the full amount charged against the original UTC day. */
export async function reserveAI(db: D1Database, limitDollars: number, maximum: number, visit?: VisitLimits) {
  const limit = Math.floor(limitDollars * 1e6);
  if (!Number.isSafeInteger(limit) || !Number.isSafeInteger(maximum) || maximum <= 0 || maximum > limit) return null;
  const day = today();
  const held = visit ? await admitVisit(db, day, visit, { amount: maximum, site: limit }) : confirmedDebit(await db.prepare(
    "INSERT INTO counters (day, name, n) VALUES (?1, 'ai_microdollars', ?2) " +
    "ON CONFLICT (day, name) DO UPDATE SET n = n + ?2 WHERE n <= ?3 - ?2"
  ).bind(day, maximum, limit).run(), 1);
  if (!held) return null;

  let settled = false;
  return async (used: number) => {
    if (settled || !Number.isSafeInteger(used) || used < 0 || used >= maximum) return;
    settled = true;
    if (visit) {
      await db.prepare("UPDATE counters SET n = n - ?1 WHERE day = ?2 AND name IN ('ai_microdollars', ?3, ?4)")
        .bind(maximum - used, day, "visit-cost:" + visit.device, "visit-cost:" + visit.network).run();
      return;
    }
    await db.prepare("UPDATE counters SET n = n - ?1 WHERE day = ?2 AND name = 'ai_microdollars'")
      .bind(maximum - used, day).run();
  };
}

/** Adds one to today's count under this name and gives back the new count. */
export async function countToday(db: D1Database, name: string): Promise<number> {
  const row = await db.prepare("INSERT INTO counters (day, name, n) VALUES (?, ?, 1) ON CONFLICT (day, name) DO UPDATE SET n = n + 1 RETURNING n").bind(today(), name).first<{ n: number }>();
  return row?.n ?? 1;
}

/** Run daily. Keep the references for overflow and failed bucket deletes until the next run. */
export async function tidy(db: D1Database, removePhotos: (keys: string[]) => Promise<void>): Promise<void> {
  const old = Date.now() - 365 * 24 * 60 * 60_000;
  await db.batch([
    db.prepare("DELETE FROM chats WHERE updated_at < ?").bind(old),
    db.prepare("DELETE FROM saved WHERE saved_at < ?1 AND owner NOT IN (SELECT owner FROM chats WHERE updated_at >= ?1)").bind(old),
    db.prepare("DELETE FROM fit WHERE updated_at < ?1 AND owner NOT IN (SELECT owner FROM chats WHERE updated_at >= ?1)").bind(old),
    db.prepare("DELETE FROM counters WHERE day < ?").bind(new Date(Date.now() - 60 * 24 * 60 * 60_000).toISOString().slice(0, 10)),
  ]);
  // A shared key is ineligible if even one piece or owner is still active.
  const active = "(name <> '' AND (added_at >= ?1 OR owner IN (SELECT owner FROM chats WHERE updated_at >= ?1))) " +
    "OR (name = '' AND abs(added_at) >= ?1 + 364 * 86400000)"; // Give unfinished uploads one day.
  // Claim expired rows atomically. A returning member must not import a card
  // whose file may already be gone, even if the bucket response is lost.
  const { results } = await db.prepare(
    "UPDATE wardrobe SET name = '', added_at = 0 WHERE id IN (" +
    `SELECT id FROM wardrobe WHERE photo_key NOT IN (SELECT photo_key FROM wardrobe WHERE ${active}) ` +
    "ORDER BY added_at, id LIMIT 1000) RETURNING id, photo_key"
  ).bind(old).all<{ id: string; photo_key: string }>();
  if (!results.length) return;
  await removePhotos([...new Set(results.map(row => row.photo_key))]);
  // Acknowledge only the claimed pair. Never discard a replacement.
  await db.prepare(
    "DELETE FROM wardrobe WHERE name = '' AND added_at = 0 AND (id, photo_key) IN " +
    "(SELECT json_extract(value, '$.id'), json_extract(value, '$.photo_key') FROM json_each(?))"
  ).bind(JSON.stringify(results)).run();
}
export async function recall<T>(db: D1Database, name: string): Promise<{ value: T; age: number } | null> {
  const row = await db.prepare("SELECT value, kept_at FROM kept WHERE name = ?").bind(name).first<{ value: string; kept_at: number }>();
  return row ? { value: JSON.parse(row.value), age: Date.now() - row.kept_at } : null;
}
export const keep = (db: D1Database, name: string, value: unknown) =>
  db.prepare("INSERT INTO kept (name, value, kept_at) VALUES (?1, ?2, ?3) ON CONFLICT (name) DO UPDATE SET value = ?2, kept_at = ?3").bind(name, JSON.stringify(value), Date.now()).run();
