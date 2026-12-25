// vesta-mcp: MCP server (stateless Streamable HTTP, JSON replies) for the Vesta AI repo.
// Reads a-ayrapetov/vesta-ai-copy from public GitHub pages with no token; keeps a status record
// and notes in D1; caches unpacked commits in R2. Auth: one key that never expires (MCP_KEY secret).
import { unpackTarGz, type Pack } from './tar.ts';
import { OWNER, REPO, parseRefs, parseAtom, refsUrl, tarUrl, atomUrl, guardUrl } from './github.ts';
import { RULES, SEED_STATUS } from './seed.ts';

export const VERSION = '1.0.0';
const PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const MAX_TEXT = 256 * 1024, MAX_REPLY = 60000, BASE = 'vesta-cloud';

export type Env = { DB: D1Database; CACHE: R2Bucket; MCP_KEY?: string };
type Args = Record<string, unknown>;

let fetcher: typeof fetch = (i, o) => fetch(i, o);
export function setFetch(f: typeof fetch) { fetcher = f; }
// Isolate memory, keyed by binding so each R2 bucket and D1 database keeps its own.
let packMemo = new WeakMap<object, Map<string, Pack>>(); let headsMemo: { at: number; heads: Record<string, string> } | null = null; const dbReady = new WeakSet<object>();
export function clearMemory() { packMemo = new WeakMap(); headsMemo = null; }

const get = async (url: string) => {
  const r = await fetcher(guardUrl(url), { headers: { 'user-agent': 'vesta-mcp' } });
  if (!r.ok) throw new Error(`GitHub answered ${r.status} for ${url.split('?')[0]}`);
  return r;
};
async function heads(): Promise<Record<string, string>> {
  if (headsMemo && Date.now() - headsMemo.at < 30_000) return headsMemo.heads;
  const h = parseRefs(await (await get(refsUrl())).text());
  if (!Object.keys(h).length) throw new Error('GitHub returned no branches; try again in a minute');
  headsMemo = { at: Date.now(), heads: h }; return h;
}
const BRANCH_RE = /^[A-Za-z0-9._\/-]{1,100}$/;
async function resolve(ref: unknown): Promise<{ name: string; sha: string }> {
  const name = ref === undefined || ref === '' ? BASE : String(ref);
  if (/^[0-9a-f]{40}$/.test(name)) return { name: name.slice(0, 7), sha: name };
  if (!BRANCH_RE.test(name) || name.includes('..')) throw new Error(`bad branch name "${name}"`);
  const h = await heads();
  if (!h[name]) throw new Error(`unknown branch "${name}". Branches: ${Object.keys(h).sort().join(', ')}`);
  return { name, sha: h[name] };
}
async function pack(env: Env, sha: string): Promise<Pack> {
  let packs = packMemo.get(env.CACHE); if (!packs) { packs = new Map(); packMemo.set(env.CACHE, packs); }
  const mem = packs.get(sha); if (mem) return mem;
  const key = `pack/v1/${sha}.json`;
  const hit = await env.CACHE.get(key);
  let p: Pack;
  if (hit) p = JSON.parse(await hit.text());
  else {
    p = await unpackTarGz((await get(tarUrl(sha))).body!, MAX_TEXT);
    if (p.sha && p.sha !== sha) throw new Error(`tarball is for ${p.sha}, asked for ${sha}`);
    p.sha = sha; await env.CACHE.put(key, JSON.stringify(p));
  }
  packs.set(sha, p); while (packs.size > 3) packs.delete(packs.keys().next().value!);
  return p;
}
function cleanPath(v: unknown, allowEmpty = false) {
  const p = String(v ?? '').trim().replace(/\/+$/, '');
  if ((!p && !allowEmpty) || p.length > 400 || p.startsWith('/') || /[\\\0]/.test(p) || p.split('/').includes('..'))
    throw new Error(`bad path "${p}": give a repo path like vesta/worker/index.ts`);
  return p;
}
const int = (v: unknown, d: number, lo: number, hi: number) => { const n = Number(v ?? d); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.trunc(n))) : d; };
const at = (name: string, sha: string) => `${REPO}@${name} ${sha.slice(0, 7)}`;
const raw = (sha: string, p: string) => `https://raw.githubusercontent.com/${OWNER}/${REPO}/${sha}/${p}`;
const cap = (s: string) => s.length <= MAX_REPLY ? s : `${s.slice(0, MAX_REPLY)}\n[CUT at ${MAX_REPLY} of ${s.length} chars: narrow the request]`;

// ---------- D1 record ----------
async function db(env: Env) {
  if (dbReady.has(env.DB)) return env.DB;
  for (const sql of [
    'CREATE TABLE IF NOT EXISTS status (id INTEGER PRIMARY KEY CHECK (id = 1), version INTEGER NOT NULL, text TEXT NOT NULL, by TEXT NOT NULL, at TEXT NOT NULL)',
    'CREATE TABLE IF NOT EXISTS status_history (version INTEGER PRIMARY KEY, text TEXT NOT NULL, by TEXT NOT NULL, at TEXT NOT NULL)',
    'CREATE TABLE IF NOT EXISTS notes (id INTEGER PRIMARY KEY AUTOINCREMENT, text TEXT NOT NULL, by TEXT NOT NULL, at TEXT NOT NULL)',
  ]) await env.DB.prepare(sql).run();
  const now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare('INSERT OR IGNORE INTO status (id, version, text, by, at) VALUES (1, 1, ?, ?, ?)').bind(SEED_STATUS, 'seed', now),
    env.DB.prepare('INSERT OR IGNORE INTO status_history (version, text, by, at) VALUES (1, ?, ?, ?)').bind(SEED_STATUS, 'seed', now),
  ]);
  dbReady.add(env.DB); return env.DB;
}
type Row = { version: number; text: string; by: string; at: string };
async function statusRow(env: Env, version?: number) {
  const d = await db(env);
  const r = version ? await d.prepare('SELECT version, text, by, at FROM status_history WHERE version = ?').bind(version).first<Row>()
    : await d.prepare('SELECT version, text, by, at FROM status WHERE id = 1').first<Row>();
  if (!r) throw new Error(version ? `no status version ${version}` : 'status record missing');
  return r;
}
const who = (v: unknown) => String(v ?? '').trim().slice(0, 80) || 'unnamed chat';

// ---------- tools ----------
const S = (description: string, extra: object = {}) => ({ type: 'string', description, ...extra });
const N = (description: string) => ({ type: 'integer', description });
const branchArg = S(`branch name or 40-character commit; default ${BASE}`);
const RO = { readOnlyHint: true, destructiveHint: false, openWorldHint: true };
const TOOLS = [
  { name: 'vesta_start', description: 'Call first in every Vesta chat. One reply: the rules, the status record, branch heads, recent notes, vesta/HANDOFF.md and the end of vesta/CHANGES.md from vesta-cloud.',
    inputSchema: { type: 'object', properties: {} }, annotations: RO },
  { name: 'vesta_branches', description: 'Every branch of a-ayrapetov/vesta-ai-copy with its head commit, date and title.', inputSchema: { type: 'object', properties: {} }, annotations: RO },
  { name: 'vesta_log', description: 'Recent commits on a branch (up to 20), newest first, from GitHub\'s public commit feed.',
    inputSchema: { type: 'object', properties: { branch: S(`branch name; default ${BASE}`), limit: N('1-20, default 10') } }, annotations: RO },
  { name: 'vesta_tree', description: 'List files on a branch with size and kind (text, binary, large). Filter with path_prefix.',
    inputSchema: { type: 'object', properties: { branch: branchArg, path_prefix: S('e.g. vesta/worker/') } }, annotations: RO },
  { name: 'vesta_read', description: 'Read a file on any branch (text files up to 256 KB). A folder path lists its entries. Long files: use offset and max_chars; a reply that is not the whole file is labelled PART.',
    inputSchema: { type: 'object', properties: { path: S('repo path, e.g. vesta/HANDOFF.md; empty for the top folder'), branch: branchArg, offset: N('start character, default 0'), max_chars: N('1-60000, default 60000') } }, annotations: RO },
  { name: 'vesta_search', description: 'Search the text of every file on a branch. Literal by default; regex true for a JavaScript regular expression. Returns path:line: text.',
    inputSchema: { type: 'object', properties: { query: S('text or regex'), branch: branchArg, path_prefix: S('only under this folder'), regex: { type: 'boolean' }, case_sensitive: { type: 'boolean' }, max_results: N('1-200, default 50') }, required: ['query'] }, annotations: RO },
  { name: 'vesta_diff', description: 'Compare two branches or commits: files added (A), deleted (D), changed (M). With path: a line diff of that file.',
    inputSchema: { type: 'object', properties: { base: branchArg, head: branchArg, path: S('one file for a line diff') }, required: ['base', 'head'] }, annotations: RO },
  { name: 'vesta_status', description: 'The Vesta status record (where the work stands, next steps, open decisions). op read; op write replaces it and needs if_version from your last read (a stale pin writes nothing); op history lists versions; read with version gives an old one.',
    inputSchema: { type: 'object', properties: { op: S('read, write or history', { enum: ['read', 'write', 'history'] }), text: S('whole new status, markdown, for write'), if_version: N('version from your last read, for write'), by: S('who writes, e.g. "phone chat 2026-12-26"'), version: N('old version to read') }, required: ['op'] },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } },
  { name: 'vesta_note', description: 'Short dated notes: where a chat stopped, a decision, a lesson. op add (up to 4000 chars) or op list (newest first).',
    inputSchema: { type: 'object', properties: { op: S('add or list', { enum: ['add', 'list'] }), text: S('the note, for add'), by: S('who writes'), limit: N('1-50, default 10') }, required: ['op'] },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } },
];

async function readTool(env: Env, a: Args) {
  const p = cleanPath(a.path, true); const { name, sha } = await resolve(a.branch); const { files } = await pack(env, sha);
  const f = files[p];
  if (f) {
    if (f.kind !== 'text') throw new Error(`${p} is ${f.kind === 'binary' ? 'a binary file' : `too large for the server (${f.size} bytes)`}; open ${raw(sha, p)}`);
    const t = f.text!; const off = int(a.offset, 0, 0, t.length); const max = int(a.max_chars, MAX_REPLY, 1, MAX_REPLY);
    const part = t.slice(off, off + max); const whole = off === 0 && part.length === t.length;
    return `${at(name, sha)} ${p} (${f.size} bytes)${whole ? '' : `\nPART chars ${off}-${off + part.length} of ${t.length}`}\n\n${part}`;
  }
  const pre = p ? `${p}/` : ''; const kids = new Map<string, string>();
  for (const [k, v] of Object.entries(files)) if (k.startsWith(pre)) {
    const rest = k.slice(pre.length); const slash = rest.indexOf('/');
    kids.set(slash < 0 ? rest : `${rest.slice(0, slash)}/`, slash < 0 ? `${v.size} ${v.kind}` : 'folder');
  }
  if (!kids.size) {
    const base = p.split('/').pop()!.toLowerCase();
    const like = Object.keys(files).filter((k) => k.toLowerCase().endsWith(`/${base}`) || k.toLowerCase() === base).slice(0, 5);
    throw new Error(`${p} not found on ${name}${like.length ? `. Same name elsewhere: ${like.join(', ')}` : ''}`);
  }
  return `${at(name, sha)} ${p || '(top folder)'}/\n` + [...kids].sort().map(([k, v]) => `${k} ${v}`).join('\n');
}
async function treeTool(env: Env, a: Args) {
  const pre = a.path_prefix ? cleanPath(a.path_prefix) : ''; const { name, sha } = await resolve(a.branch); const { files } = await pack(env, sha);
  const rows = Object.entries(files).filter(([k]) => k.startsWith(pre)).sort(([x], [y]) => x.localeCompare(y));
  return cap(`${at(name, sha)}: ${rows.length} files${pre ? ` under ${pre}` : ''}\n` + rows.map(([k, v]) => `${k} ${v.size} ${v.kind}`).join('\n'));
}
async function searchTool(env: Env, a: Args) {
  const q = String(a.query ?? ''); if (!q || q.length > 200) throw new Error('query must be 1-200 characters');
  const pre = a.path_prefix ? cleanPath(a.path_prefix) : ''; const max = int(a.max_results, 50, 1, 200);
  let rx: RegExp | null = null;
  if (a.regex) { try { rx = new RegExp(q, a.case_sensitive ? '' : 'i'); } catch (e) { throw new Error(`bad regex: ${(e as Error).message}`); } }
  const needle = a.case_sensitive ? q : q.toLowerCase();
  const { name, sha } = await resolve(a.branch); const { files } = await pack(env, sha);
  const hits: string[] = []; let searched = 0;
  for (const k of Object.keys(files).sort()) {
    const f = files[k]; if (f.kind !== 'text' || !k.startsWith(pre)) continue; searched++;
    const lines = f.text!.split('\n');
    for (let i = 0; i < lines.length && hits.length < max; i++) {
      const l = lines[i]; const ok = rx ? rx.test(l) : (a.case_sensitive ? l : l.toLowerCase()).includes(needle);
      if (ok) hits.push(`${k}:${i + 1}: ${l.trim().slice(0, 240)}`);
    }
    if (hits.length >= max) break;
  }
  return cap(`${hits.length} hits${hits.length >= max ? ` (stopped at max_results ${max})` : ''} for ${JSON.stringify(q)} in ${at(name, sha)}, ${searched} text files searched${pre ? ` under ${pre}` : ''}\n` + hits.join('\n'));
}
async function branchesTool() {
  const h = await heads(); const names = Object.keys(h).sort();
  const last = await Promise.all(names.map(async (n) => { try { return parseAtom(await (await get(atomUrl(n))).text())[0]; } catch { return undefined; } }));
  const tag = (n: string) => n === 'main' ? ' [the original app: never write]' : n === BASE ? ' [base for new work; live app in vesta/]' : '';
  return `${names.length} branches on ${OWNER}/${REPO}\n` + names.map((n, i) => `${n} ${h[n].slice(0, 7)}${last[i] ? ` ${last[i]!.date} ${last[i]!.title.split('\n')[0]}` : ''}${tag(n)}`).join('\n');
}
async function logTool(a: Args) {
  const { name } = await resolve(a.branch); if (/^[0-9a-f]{7}$/.test(name)) throw new Error('vesta_log needs a branch name');
  const c = parseAtom(await (await get(atomUrl(name))).text()).slice(0, int(a.limit, 10, 1, 20));
  return `${REPO} ${name}: last ${c.length} commits (GitHub public feed)\n` + c.map((x) => `${x.sha.slice(0, 7)} ${x.date} ${x.title.split('\n')[0]} (${x.author})`).join('\n');
}
function lineDiff(a: string[], b: string[]) {
  if (a.length * b.length > 4_000_000) throw new Error('file too long for a line diff here; compare on GitHub');
  const n = a.length, m = b.length; const L = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const ops: string[] = []; let i = 0, j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) { ops.push(` ${a[i]}`); i++; j++; }
    else if (j < m && (i >= n || L[i][j + 1] >= L[i + 1][j])) { ops.push(`+${b[j]}`); j++; }
    else { ops.push(`-${a[i]}`); i++; }
  }
  const keep = ops.map((o, k) => ops.slice(Math.max(0, k - 3), k + 4).some((x) => x[0] !== ' '));
  return ops.filter((_, k) => keep[k]).join('\n');
}
async function diffTool(env: Env, a: Args) {
  const b = await resolve(a.base), h = await resolve(a.head); const [pb, ph] = [await pack(env, b.sha), await pack(env, h.sha)];
  const title = `${REPO} ${b.name} ${b.sha.slice(0, 7)} -> ${h.name} ${h.sha.slice(0, 7)}`;
  if (a.path) {
    const p = cleanPath(a.path); const x = pb.files[p], y = ph.files[p];
    if (!x && !y) throw new Error(`${p} is on neither side`);
    if ((x && x.kind !== 'text') || (y && y.kind !== 'text')) throw new Error(`${p} is not a text file under 256 KB on both sides`);
    const d = lineDiff(x ? x.text!.split('\n') : [], y ? y.text!.split('\n') : []);
    return cap(`${title} ${p}\n${d || '(no change)'}`);
  }
  const rows: string[] = [];
  for (const k of [...new Set([...Object.keys(pb.files), ...Object.keys(ph.files)])].sort()) {
    const x = pb.files[k], y = ph.files[k];
    if (!x) rows.push(`A ${k}`); else if (!y) rows.push(`D ${k}`); else if (x.size !== y.size || x.text !== y.text) rows.push(`M ${k}`);
  }
  return cap(`${title}: ${rows.length} files differ\n${rows.join('\n')}`);
}
async function statusTool(env: Env, a: Args) {
  const op = String(a.op ?? 'read');
  if (op === 'read') { const r = await statusRow(env, a.version ? int(a.version, 0, 1, 1e9) : undefined); return `Status version ${r.version} by ${r.by} at ${r.at}\n\n${r.text}`; }
  if (op === 'history') {
    const r = await (await db(env)).prepare('SELECT version, by, at, length(text) AS n FROM status_history ORDER BY version DESC LIMIT 30').all<Row & { n: number }>();
    return r.results.map((x) => `v${x.version} ${x.at} ${x.by} (${x.n} chars)`).join('\n');
  }
  if (op !== 'write') throw new Error('op must be read, write or history');
  const text = String(a.text ?? ''); if (!text.trim()) throw new Error('text is empty: write the whole status');
  if (text.length > 100_000) throw new Error('status text over 100,000 characters: move detail into vesta/CHANGES.md');
  if (a.if_version === undefined) throw new Error('if_version is required: vesta_status op read first');
  const pin = int(a.if_version, -1, -1, 1e9); const now = new Date().toISOString(); const by = who(a.by); const d = await db(env);
  const [u] = await d.batch([
    d.prepare('UPDATE status SET version = version + 1, text = ?, by = ?, at = ? WHERE id = 1 AND version = ?').bind(text, by, now, pin),
    // History row only if this write landed (same version, text, author and time on the live row).
    d.prepare('INSERT OR IGNORE INTO status_history (version, text, by, at) SELECT ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM status WHERE id = 1 AND version = ? AND text = ? AND by = ? AND at = ?)').bind(pin + 1, text, by, now, pin + 1, text, by, now),
  ]);
  if (!u.meta.changes) { const cur = await statusRow(env); throw new Error(`nothing written: the record is at version ${cur.version} (by ${cur.by} at ${cur.at}), you pinned ${pin}. Read it again and merge.`); }
  return `saved version ${pin + 1} by ${by} at ${now}`;
}
async function noteTool(env: Env, a: Args) {
  const d = await db(env);
  if (a.op === 'add') {
    const t = String(a.text ?? '').trim(); if (!t || t.length > 4000) throw new Error('note must be 1-4000 characters');
    const now = new Date().toISOString(); await d.prepare('INSERT INTO notes (text, by, at) VALUES (?, ?, ?)').bind(t, who(a.by), now).run();
    return `note saved at ${now}`;
  }
  if (a.op !== 'list') throw new Error('op must be add or list');
  const r = await d.prepare('SELECT id, text, by, at FROM notes ORDER BY id DESC LIMIT ?').bind(int(a.limit, 10, 1, 50)).all<{ id: number; text: string; by: string; at: string }>();
  return r.results.length ? r.results.map((n) => `${n.at} ${n.by}: ${n.text}`).join('\n') : 'no notes yet';
}
async function startTool(env: Env) {
  const st = await statusRow(env); const { sha } = await resolve(BASE); const { files } = await pack(env, sha);
  const notes = await noteTool(env, { op: 'list', limit: 5 });
  const changes = files['vesta/CHANGES.md']?.text?.split('\n'); const branches = await branchesTool();
  return cap([`# Vesta AI knowledge server ${VERSION}, read ${new Date().toISOString()}`, RULES,
    `## Status record: version ${st.version} by ${st.by} at ${st.at}\n\n${st.text}`, `## Branches\n${branches}`, `## Recent notes\n${notes}`,
    `## vesta/HANDOFF.md on ${BASE} ${sha.slice(0, 7)}\n\n${files['vesta/HANDOFF.md']?.text ?? '(missing on this commit)'}`,
    `## vesta/CHANGES.md on ${BASE}, last 60 lines${changes ? ` of ${changes.length}` : ''}\n\n${changes ? changes.slice(-60).join('\n') : '(missing)'}`].join('\n\n'));
}
async function runTool(env: Env, name: string, a: Args): Promise<string> {
  switch (name) {
    case 'vesta_start': return startTool(env);
    case 'vesta_branches': return branchesTool();
    case 'vesta_log': return logTool(a);
    case 'vesta_tree': return treeTool(env, a);
    case 'vesta_read': return readTool(env, a);
    case 'vesta_search': return searchTool(env, a);
    case 'vesta_diff': return diffTool(env, a);
    case 'vesta_status': return statusTool(env, a);
    case 'vesta_note': return noteTool(env, a);
  }
  throw new Error(`unknown tool ${name}`);
}

// ---------- HTTP ----------
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });
function same(a: string, b: string) { let d = a.length ^ b.length; for (let i = 0; i < Math.max(a.length, b.length); i++) d |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0); return d === 0; }
const INSTRUCTIONS = 'Vesta AI (Arkadiy\'s fashion app) knowledge server. Call vesta_start first: it returns the rules, the status record, branch heads, recent notes and vesta/HANDOFF.md. Code is read-only here; only vesta_status (version pinned) and vesta_note write.';

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === '/' && req.method === 'GET') return new Response('vesta-mcp ok\n');
    // Key in ?key= (logs drop it) or, the gamedev way, as /mcp/<key>.
    const inPath = url.pathname.startsWith('/mcp/') ? decodeURIComponent(url.pathname.slice(5)) : '';
    if (url.pathname !== '/mcp' && !inPath) return new Response('not found', { status: 404 });
    const key = env.MCP_KEY ?? '';
    if (key.length < 24) return new Response('server key not set: npx wrangler secret put MCP_KEY', { status: 503 });
    const given = inPath || (url.searchParams.get('key') ?? (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, ''));
    if (!same(given, key)) return json({ jsonrpc: '2.0', id: null, error: { code: -32001, message: 'unauthorized' } }, 401);
    if (req.method !== 'POST') return new Response('Use POST (stateless Streamable HTTP).', { status: 405, headers: { Allow: 'POST' } });
    let body: unknown; try { body = await req.json(); } catch { return json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } }, 400); }
    const one = async (m: { id?: string | number; method?: string; params?: Args }) => {
      if (m.id === undefined) return null;
      const ok = (result: unknown) => ({ jsonrpc: '2.0', id: m.id, result });
      switch (m.method) {
        case 'initialize': { const want = String(m.params?.protocolVersion ?? '');
          return ok({ protocolVersion: PROTOCOLS.includes(want) ? want : PROTOCOLS[0], capabilities: { tools: { listChanged: false } },
            serverInfo: { name: 'vesta', title: 'Vesta AI', version: VERSION }, instructions: INSTRUCTIONS }); }
        case 'ping': return ok({});
        case 'tools/list': return ok({ tools: TOOLS });
        case 'tools/call': {
          const name = String(m.params?.name ?? ''); const args = (m.params?.arguments ?? {}) as Args;
          if (!TOOLS.some((t) => t.name === name)) return { jsonrpc: '2.0', id: m.id, error: { code: -32602, message: `unknown tool ${name}` } };
          const t0 = Date.now();
          try { const text = await runTool(env, name, args); console.log(JSON.stringify({ evt: 'tool', tool: name, ok: true, ms: Date.now() - t0 })); return ok({ content: [{ type: 'text', text }] }); }
          catch (e) { console.log(JSON.stringify({ evt: 'tool', tool: name, ok: false, ms: Date.now() - t0, err: (e as Error).message.slice(0, 200) })); return ok({ content: [{ type: 'text', text: `Error: ${(e as Error).message}` }], isError: true }); }
        }
        default: return { jsonrpc: '2.0', id: m.id, error: { code: -32601, message: `method not found: ${m.method}` } };
      }
    };
    const replies = (await Promise.all((Array.isArray(body) ? body : [body]).map(one))).filter(Boolean);
    if (!replies.length) return new Response(null, { status: 202 });
    return json(Array.isArray(body) ? replies : replies[0]);
  },
};
