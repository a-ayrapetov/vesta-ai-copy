/** Everything stored about a visitor. Every query names the owner: that is the wall between people. */
import { classifyShape, heightBandFor, HEIGHT_BAND_LABELS, SHAPE_LABELS, SHAPE_SUMMARIES, type BodyProfileInput, type FitContext, type ProfileAudience } from "../shared/bodyProfile";
import type { ChatSummary, Item, Turn } from "../shared/types";
import { fitGuidelines } from "./fit";

const MAX_CHATS = 50;
const MAX_TURNS = 40;
export const MAX_CLOSET = 200;
export const MAX_SAVED = 300;

// ---------- fit ----------

export async function getFit(db: D1Database, owner: string): Promise<BodyProfileInput | null> {
  const row = await db.prepare("SELECT profile FROM fit WHERE owner = ?").bind(owner).first<{ profile: string }>();
  return row ? JSON.parse(row.profile) : null;
}
export const putFit = (db: D1Database, owner: string, profile: BodyProfileInput) =>
  db.prepare("INSERT INTO fit (owner, profile, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT (owner) DO UPDATE SET profile = ?2, updated_at = ?3").bind(owner, JSON.stringify(profile), Date.now()).run();
export const dropFit = (db: D1Database, owner: string) => db.prepare("DELETE FROM fit WHERE owner = ?").bind(owner).run();

export function fitContext(p: BodyProfileInput | null): { fit: FitContext | null; audience: ProfileAudience } {
  if (!p) return { fit: null, audience: "any" };
  const audience = p.audience ?? "any";
  return {
    audience,
    fit: { audience, shape: p.shape ?? classifyShape(p.measurements ?? {}), heightBand: heightBandFor(p.heightCm, audience), verticalProportion: p.verticalProportion ?? null, fitPreference: p.fitPreference ?? null },
  };
}

/** The profile as the My fit page shows it. */
export function fitView(p: BodyProfileInput | null) {
  if (!p) return null;
  const { fit } = fitContext(p);
  return {
    ...p,
    shapeFound: fit!.shape ?? null,
    shapeLabel: fit!.shape ? SHAPE_LABELS[fit!.shape] : null,
    shapeSummary: fit!.shape ? SHAPE_SUMMARIES[fit!.shape] : null,
    heightLabel: fit!.heightBand ? HEIGHT_BAND_LABELS[fit!.heightBand] : null,
    advice: fitGuidelines(fit!),
  };
}
export type FitView = NonNullable<ReturnType<typeof fitView>>;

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
const pieceToItem = (p: Piece): Item => ({ id: `own-${p.id}`, name: p.name, image: `/api/photos/${p.id}`, images: [`/api/photos/${p.id}`], sizes: [], about: "", owned: true });

export async function listCloset(db: D1Database, owner: string): Promise<Item[]> {
  const { results } = await db.prepare("SELECT id, name, photo_key FROM wardrobe WHERE owner = ? ORDER BY added_at DESC").bind(owner).all<Piece>();
  return results.map(pieceToItem);
}
export const getPiece = (db: D1Database, owner: string, id: string) =>
  db.prepare("SELECT id, name, photo_key FROM wardrobe WHERE id = ? AND owner = ?").bind(id, owner).first<Piece>();
export async function addPiece(db: D1Database, owner: string, piece: Piece): Promise<Item | null> {
  const done = await db
    .prepare("INSERT INTO wardrobe (id, owner, name, photo_key, added_at) SELECT ?1, ?2, ?3, ?4, ?5 WHERE (SELECT COUNT(*) FROM wardrobe WHERE owner = ?2) < ?6")
    .bind(piece.id, owner, piece.name, piece.photo_key, Date.now(), MAX_CLOSET)
    .run();
  return done.meta.changes > 0 ? pieceToItem(piece) : null;
}
export async function renamePiece(db: D1Database, owner: string, id: string, name: string): Promise<boolean> {
  return (await db.prepare("UPDATE wardrobe SET name = ? WHERE id = ? AND owner = ?").bind(name, id, owner).run()).meta.changes > 0;
}
export const dropPiece = (db: D1Database, owner: string, id: string) =>
  db.prepare("DELETE FROM wardrobe WHERE id = ? AND owner = ? RETURNING photo_key").bind(id, owner).first<{ photo_key: string }>();

/** Deletes everything about a visitor and gives back the photo keys to remove. */
export async function forgetVisitor(db: D1Database, owner: string): Promise<string[]> {
  const { results } = await db.prepare("SELECT photo_key FROM wardrobe WHERE owner = ?").bind(owner).all<{ photo_key: string }>();
  await db.batch(["fit", "chats", "saved", "wardrobe"].map((table) => db.prepare(`DELETE FROM ${table} WHERE owner = ?`).bind(owner)));
  return results.map((r) => r.photo_key);
}

// ---------- the site ----------

const today = () => new Date().toISOString().slice(0, 10);

/** What AI has cost today, in dollars. */
export async function spentToday(db: D1Database): Promise<number> {
  const row = await db.prepare("SELECT n FROM counters WHERE day = ? AND name = 'ai_microdollars'").bind(today()).first<{ n: number }>();
  return (row?.n ?? 0) / 1e6;
}
export const addSpend = (db: D1Database, dollars: number) =>
  db.prepare("INSERT INTO counters (day, name, n) VALUES (?1, 'ai_microdollars', ?2) ON CONFLICT (day, name) DO UPDATE SET n = n + ?2").bind(today(), Math.ceil(dollars * 1e6)).run();

/** Adds one to today's count under this name and gives back the new count. */
export async function countToday(db: D1Database, name: string): Promise<number> {
  const row = await db.prepare("INSERT INTO counters (day, name, n) VALUES (?, ?, 1) ON CONFLICT (day, name) DO UPDATE SET n = n + 1 RETURNING n").bind(today(), name).first<{ n: number }>();
  return row?.n ?? 1;
}

/** Run daily: what nobody has touched for a year goes, and gives back the photo keys to remove. */
export async function tidy(db: D1Database): Promise<string[]> {
  const old = Date.now() - 365 * 24 * 60 * 60_000;
  const { results } = await db.prepare("DELETE FROM wardrobe WHERE added_at < ?1 AND owner NOT IN (SELECT owner FROM chats WHERE updated_at >= ?1) RETURNING photo_key").bind(old).all<{ photo_key: string }>();
  await db.batch([
    db.prepare("DELETE FROM chats WHERE updated_at < ?").bind(old),
    db.prepare("DELETE FROM saved WHERE saved_at < ?1 AND owner NOT IN (SELECT owner FROM chats WHERE updated_at >= ?1)").bind(old),
    db.prepare("DELETE FROM fit WHERE updated_at < ?1 AND owner NOT IN (SELECT owner FROM chats WHERE updated_at >= ?1)").bind(old),
    db.prepare("DELETE FROM counters WHERE day < ?").bind(new Date(Date.now() - 60 * 24 * 60 * 60_000).toISOString().slice(0, 10)),
  ]);
  return results.map((r) => r.photo_key);
}
export async function recall<T>(db: D1Database, name: string): Promise<{ value: T; age: number } | null> {
  const row = await db.prepare("SELECT value, kept_at FROM kept WHERE name = ?").bind(name).first<{ value: string; kept_at: number }>();
  return row ? { value: JSON.parse(row.value), age: Date.now() - row.kept_at } : null;
}
export const keep = (db: D1Database, name: string, value: unknown) =>
  db.prepare("INSERT INTO kept (name, value, kept_at) VALUES (?1, ?2, ?3) ON CONFLICT (name) DO UPDATE SET value = ?2, kept_at = ?3").bind(name, JSON.stringify(value), Date.now()).run();
