// Test doubles built on real things: node:sqlite stands in for Durable Object SQLite (same SQL),
// and recorded or git-archive fixtures for GitHub. No network.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { VestaStore } from '../src/store.ts';

export const FX = new URL('./fixtures/', import.meta.url);
export const fx = (name: string) => readFileSync(new URL(name, FX));
export const SHAS = JSON.parse(fx('shas.json').toString()) as { base: string; head: string };
export const SECRET = 'test-secret-0123456789abcdef0123';

// The real VestaStore Durable Object class, run on node:sqlite in place of Durable Object SQLite storage.
export function fakeCtx() {
  const db = new DatabaseSync(':memory:');
  const sql = { exec: (q: string, ...p: unknown[]) => { const rows = db.prepare(q).all(...(p as never[])); return { toArray: () => rows as Record<string, unknown>[] }; } };
  return { storage: { sql, transactionSync: <T>(fn: () => T): T => { db.exec('BEGIN'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } } } };
}
export function fakeNamespace() {
  const objects = new Map<string, VestaStore>(); const ids: string[] = [];
  return {
    ids,
    idFromName: (n: string) => { ids.push(n); return n; },
    get: (id: string) => {
      if (!objects.has(id)) objects.set(id, new VestaStore(fakeCtx() as never));
      const o = objects.get(id)!;
      return { fetch: (u: string, init: RequestInit) => o.fetch(new Request(u, init)) };
    },
  };
}
function pkt(line: string) { const n = (line.length + 4).toString(16).padStart(4, '0'); return n + line; }
export function refsBody(heads: Record<string, string>) {
  const [first, ...rest] = Object.entries(heads);
  let s = pkt('# service=git-upload-pack\n') + '0000';
  s += pkt(`${first[1]} refs/heads/${first[0]}\0multi_ack side-band-64k\n`);
  for (const [b, sha] of rest) s += pkt(`${sha} refs/heads/${b}\n`);
  return s + '0000';
}
export const HEADS = { 'vesta-cloud': SHAS.head, 'duet/try-on': SHAS.base, main: SHAS.base };
export function fakeFetch(heads: Record<string, string> = HEADS) {
  const calls: string[] = [];
  const f = async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input); calls.push(url);
    if (url.startsWith('https://github.com/a-ayrapetov/vesta-ai-copy.git/info/refs')) return new Response(refsBody(heads));
    const tar = url.match(/^https:\/\/codeload\.github\.com\/a-ayrapetov\/vesta-ai-copy\/tar\.gz\/([0-9a-f]{40})$/);
    if (tar) { const n = tar[1] === SHAS.head ? 'head' : tar[1] === SHAS.base ? 'base' : ''; return n ? new Response(fx(`${n}.tar.gz`)) : new Response('nf', { status: 404 }); }
    if (url.startsWith('https://github.com/a-ayrapetov/vesta-ai-copy/commits/')) return new Response(fx('tryon-recorded.atom'));
    return new Response('unexpected host in test', { status: 599 });
  };
  return { f, calls };
}
export function env(over: Record<string, unknown> = {}) {
  return { STORE: fakeNamespace(), MCP_KEY: SECRET, ...over } as Record<string, unknown>;
}
export async function rpc(worker: { fetch: (r: Request, e: unknown) => Promise<Response> }, e: unknown, method: string, params: unknown = {}, key = SECRET) {
  const r = await worker.fetch(new Request(`https://vesta-mcp.example.workers.dev/mcp?key=${key}`, {
    method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) }), e);
  return { status: r.status, body: r.status === 202 ? null : await r.json() as any };
}
export async function call(worker: any, e: unknown, name: string, args: Record<string, unknown> = {}) {
  const r = await rpc(worker, e, 'tools/call', { name, arguments: args });
  const res = r.body.result; return { text: res.content[0].text as string, isError: !!res.isError };
}
