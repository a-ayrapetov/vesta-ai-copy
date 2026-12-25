// Durable Object "VestaStore": the status record, notes, and a cache of unpacked commits, in its own SQLite.
// A Durable Object needs nothing made by hand in the dashboard: the deploy creates it. One instance, named "vesta".
import type { Pack, Entry } from './tar.ts';
import { SEED_STATUS } from './seed.ts';

type Sql = { exec: (q: string, ...p: unknown[]) => { toArray: () => Record<string, unknown>[] } };
type Ctx = { storage: { sql: Sql; transactionSync: <T>(fn: () => T) => T } };
type Row = { version: number; text: string; by: string; at: string };

export class VestaStore {
  private sql: Sql; private tx: <T>(fn: () => T) => T;
  constructor(ctx: Ctx, _env?: unknown) {
    this.sql = ctx.storage.sql; this.tx = (fn) => ctx.storage.transactionSync(fn);
    for (const q of [
      'CREATE TABLE IF NOT EXISTS status (id INTEGER PRIMARY KEY CHECK (id = 1), version INTEGER NOT NULL, text TEXT NOT NULL, by TEXT NOT NULL, at TEXT NOT NULL)',
      'CREATE TABLE IF NOT EXISTS status_history (version INTEGER PRIMARY KEY, text TEXT NOT NULL, by TEXT NOT NULL, at TEXT NOT NULL)',
      'CREATE TABLE IF NOT EXISTS notes (id INTEGER PRIMARY KEY AUTOINCREMENT, text TEXT NOT NULL, by TEXT NOT NULL, at TEXT NOT NULL)',
      'CREATE TABLE IF NOT EXISTS packs (sha TEXT PRIMARY KEY, at TEXT NOT NULL)',
      'CREATE TABLE IF NOT EXISTS pack_files (sha TEXT NOT NULL, path TEXT NOT NULL, size INTEGER NOT NULL, kind TEXT NOT NULL, text TEXT, PRIMARY KEY (sha, path))',
    ]) this.sql.exec(q);
    if (!this.rows('SELECT 1 FROM status WHERE id = 1').length) {
      const now = new Date().toISOString();
      this.tx(() => {
        this.sql.exec('INSERT INTO status (id, version, text, by, at) VALUES (1, 1, ?, ?, ?)', SEED_STATUS, 'seed', now);
        this.sql.exec('INSERT OR IGNORE INTO status_history (version, text, by, at) VALUES (1, ?, ?, ?)', SEED_STATUS, 'seed', now);
      });
    }
  }
  private rows(q: string, ...p: unknown[]) { return this.sql.exec(q, ...p).toArray(); }

  status(version?: number): Row {
    const r = version ? this.rows('SELECT version, text, by, at FROM status_history WHERE version = ?', version)[0]
      : this.rows('SELECT version, text, by, at FROM status WHERE id = 1')[0];
    if (!r) throw new Error(version ? `no status version ${version}` : 'status record missing');
    return r as unknown as Row;
  }
  history() { return this.rows('SELECT version, by, at, length(text) AS n FROM status_history ORDER BY version DESC LIMIT 30'); }
  write(text: string, pin: number, by: string) {
    return this.tx(() => {
      const cur = this.status();
      if (cur.version !== pin) return { ok: false, cur };
      const now = new Date().toISOString(); const v = pin + 1;
      this.sql.exec('UPDATE status SET version = ?, text = ?, by = ?, at = ? WHERE id = 1', v, text, by, now);
      this.sql.exec('INSERT INTO status_history (version, text, by, at) VALUES (?, ?, ?, ?)', v, text, by, now);
      return { ok: true, version: v, at: now };
    });
  }
  noteAdd(text: string, by: string) { const now = new Date().toISOString(); this.sql.exec('INSERT INTO notes (text, by, at) VALUES (?, ?, ?)', text, by, now); return now; }
  notes(limit: number) { return this.rows('SELECT text, by, at FROM notes ORDER BY id DESC LIMIT ?', limit); }
  packGet(sha: string): Pack | null {
    if (!this.rows('SELECT 1 FROM packs WHERE sha = ?', sha).length) return null;
    const files: Record<string, Entry> = {};
    for (const r of this.rows('SELECT path, size, kind, text FROM pack_files WHERE sha = ?', sha))
      files[r.path as string] = r.kind === 'text' ? { size: r.size as number, kind: 'text', text: r.text as string } : { size: r.size as number, kind: r.kind as Entry['kind'] };
    return { sha, files };
  }
  packPut(p: Pack) {
    this.tx(() => {
      this.sql.exec('DELETE FROM pack_files WHERE sha = ?', p.sha);
      for (const [path, f] of Object.entries(p.files)) this.sql.exec('INSERT INTO pack_files (sha, path, size, kind, text) VALUES (?, ?, ?, ?, ?)', p.sha, path, f.size, f.kind, f.text ?? null);
      this.sql.exec('INSERT OR REPLACE INTO packs (sha, at) VALUES (?, ?)', p.sha, new Date().toISOString());
      // Keep the 5 newest commits.
      for (const old of this.rows('SELECT sha FROM packs ORDER BY at DESC LIMIT -1 OFFSET 5')) {
        this.sql.exec('DELETE FROM pack_files WHERE sha = ?', old.sha); this.sql.exec('DELETE FROM packs WHERE sha = ?', old.sha);
      }
    });
  }

  // The Worker talks to this object with one POST per call: {op, args} in, {ok, result} or {error} out.
  async fetch(req: Request): Promise<Response> {
    let out: unknown;
    try {
      const { op, args = {} } = await req.json() as { op: string; args?: Record<string, any> };
      switch (op) {
        case 'status': out = this.status(args.version); break;
        case 'history': out = this.history(); break;
        case 'write': out = this.write(args.text, args.pin, args.by); break;
        case 'noteAdd': out = this.noteAdd(args.text, args.by); break;
        case 'notes': out = this.notes(args.limit); break;
        case 'packGet': out = this.packGet(args.sha); break;
        case 'packPut': this.packPut(args.pack); out = true; break;
        default: throw new Error(`unknown store op ${op}`);
      }
    } catch (e) { return Response.json({ error: (e as Error).message }); }
    return Response.json({ ok: true, result: out });
  }
}
