import { test } from 'node:test';
import assert from 'node:assert/strict';
import { env, rpc, call, fakeFetch, SECRET, SHAS } from './helpers.ts';
import worker, { setFetch } from '../src/index.ts';

const fresh = () => { const ff = fakeFetch(); setFetch(ff.f as typeof fetch); return { e: env(), ff }; };
const post = (url: string, e: unknown, headers: Record<string, string> = {}) => worker.fetch(new Request(url, {
  method: 'POST', headers: { 'content-type': 'application/json', ...headers },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }) }), e as never);

test('auth: no key and wrong key are refused, right key in query or bearer works', async () => {
  const { e } = fresh();
  assert.equal((await post('https://x.dev/mcp', e)).status, 401);
  assert.equal((await post('https://x.dev/mcp?key=wrong-key-wrong-key-wrong-key', e)).status, 401);
  assert.equal((await post(`https://x.dev/mcp?key=${SECRET}`, e)).status, 200);
  assert.equal((await post('https://x.dev/mcp', e, { authorization: `Bearer ${SECRET}` })).status, 200);
});

test('auth: the key can also sit in the path, the way the gamedev connector works', async () => {
  const { e } = fresh();
  assert.equal((await post(`https://x.dev/mcp/${SECRET}`, e)).status, 200);
  assert.equal((await post('https://x.dev/mcp/wrong-key-wrong-key-wrong-key', e)).status, 401);
});

test('auth: fails closed when the key was never set or is too short', async () => {
  const ff = fakeFetch(); setFetch(ff.f as typeof fetch);
  assert.equal((await post(`https://x.dev/mcp?key=${SECRET}`, env({ MCP_KEY: undefined }))).status, 503);
  assert.equal((await post('https://x.dev/mcp?key=short', env({ MCP_KEY: 'short' }))).status, 503);
});

test('other paths and OAuth discovery answer 404, GET /mcp answers 405', async () => {
  const { e } = fresh();
  assert.equal((await worker.fetch(new Request('https://x.dev/.well-known/oauth-authorization-server'), e as never)).status, 404);
  assert.equal((await worker.fetch(new Request(`https://x.dev/mcp?key=${SECRET}`), e as never)).status, 405);
});

test('initialize names the server and points at vesta_start', async () => {
  const { e } = fresh();
  const r = await rpc(worker, e, 'initialize', { protocolVersion: '2025-06-18' });
  assert.equal(r.body.result.protocolVersion, '2025-06-18');
  assert.equal(r.body.result.serverInfo.name, 'vesta');
  assert.match(r.body.result.instructions, /vesta_start/);
});

test('notifications get 202 with no body', async () => {
  const { e } = fresh();
  const r = await worker.fetch(new Request(`https://x.dev/mcp?key=${SECRET}`, { method: 'POST',
    body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) }), e as never);
  assert.equal(r.status, 202);
});

test('tools/list: nine vesta_ tools, only status and note write', async () => {
  const { e } = fresh();
  const tools = (await rpc(worker, e, 'tools/list')).body.result.tools as any[];
  assert.deepEqual(tools.map((t) => t.name).sort(), ['vesta_branches', 'vesta_diff', 'vesta_log', 'vesta_note', 'vesta_read',
    'vesta_search', 'vesta_start', 'vesta_status', 'vesta_tree'].sort());
  for (const t of tools) assert.equal(t.annotations.readOnlyHint, !['vesta_status', 'vesta_note'].includes(t.name), t.name);
});

test('vesta_read: a file on a branch, with sha, and a folder lists its entries', async () => {
  const { e } = fresh();
  const r = await call(worker, e, 'vesta_read', { path: 'vesta/worker/fashionIntent.ts', branch: 'vesta-cloud' });
  assert.match(r.text, /prev\?\.color/);
  assert.match(r.text, new RegExp(SHAS.head.slice(0, 7)));
  const d = await call(worker, e, 'vesta_read', { path: 'vesta/worker' });
  assert.match(d.text, /fashionIntent\.ts/); assert.match(d.text, /added\.ts/);
  const old = await call(worker, e, 'vesta_read', { path: 'vesta/worker/fashionIntent.ts', branch: 'duet/try-on' });
  assert.doesNotMatch(old.text, /prev\?\.color/);
});

test('vesta_read: refuses .. paths, unknown branches and missing files with a useful message', async () => {
  const { e } = fresh();
  const a = await call(worker, e, 'vesta_read', { path: '../etc/passwd' });
  assert.ok(a.isError); assert.match(a.text, /path/);
  const b = await call(worker, e, 'vesta_read', { path: 'vesta/HANDOFF.md', branch: 'nope' });
  assert.ok(b.isError); assert.match(b.text, /vesta-cloud/);
  const c = await call(worker, e, 'vesta_read', { path: 'vesta/NOPE.md' });
  assert.ok(c.isError); assert.match(c.text, /not found/i);
  const big = await call(worker, e, 'vesta_read', { path: 'docs/big.txt' });
  assert.ok(big.isError); assert.match(big.text, /raw\.githubusercontent\.com/);
});

test('vesta_read: offset and max_chars return a labelled part', async () => {
  const { e } = fresh();
  const r = await call(worker, e, 'vesta_read', { path: 'vesta/CHANGES.md', offset: 2, max_chars: 7 });
  assert.match(r.text, /PART chars 2-9 of \d+/);
  assert.match(r.text, /Changes/);
});

test('vesta_search: finds lines with numbers, honours path_prefix and regex', async () => {
  const { e } = fresh();
  const r = await call(worker, e, 'vesta_search', { query: 'needle' });
  assert.match(r.text, /deep\.md:2: needle here/);
  const none = await call(worker, e, 'vesta_search', { query: 'needle', path_prefix: 'vesta/' });
  assert.match(none.text, /0 hits/);
  const rx = await call(worker, e, 'vesta_search', { query: 'pick\\w+\\(', regex: true });
  assert.match(rx.text, /fashionIntent\.ts:2:/);
  const bad = await call(worker, e, 'vesta_search', { query: '(', regex: true });
  assert.ok(bad.isError);
});

test('tarballs are fetched once per commit, then served from the store cache', async () => {
  const { e, ff } = fresh();
  await call(worker, e, 'vesta_read', { path: 'vesta/HANDOFF.md' });
  setFetch(fakeFetch().f as typeof fetch); // new isolate: memory is empty, the store still has the commit
  const ff2 = fakeFetch(); setFetch(ff2.f as typeof fetch);
  const { clearMemory } = await import('../src/index.ts'); clearMemory();
  await call(worker, e, 'vesta_search', { query: 'color' });
  assert.equal(ff.calls.filter((u) => u.includes('codeload')).length, 1);
  assert.equal(ff2.calls.filter((u) => u.includes('codeload')).length, 0);
});

test('only GitHub hosts are ever fetched', async () => {
  const { e, ff } = fresh();
  await call(worker, e, 'vesta_start');
  await call(worker, e, 'vesta_log', { branch: 'duet/try-on' });
  for (const u of ff.calls) assert.match(u, /^https:\/\/(github\.com|codeload\.github\.com)\/a-ayrapetov\/vesta-ai-copy[./]/, u);
});

test('vesta_tree and vesta_branches', async () => {
  const { e } = fresh();
  const t = await call(worker, e, 'vesta_tree', { path_prefix: 'docs/' });
  assert.match(t.text, /docs\/pic\.png .*binary/); assert.match(t.text, /docs\/big\.txt .*large/);
  const b = await call(worker, e, 'vesta_branches');
  assert.match(b.text, /vesta-cloud 0d44d3d/); assert.match(b.text, /duet\/try-on/);
  assert.match(b.text, /main .*never write/i);
});

test('vesta_log: commits from the feed', async () => {
  const { e } = fresh();
  const r = await call(worker, e, 'vesta_log', { branch: 'duet/try-on', limit: 2 });
  assert.match(r.text, /8055942 2026-12-25T19:14:28Z CI checks the app/);
  assert.equal(r.text.trim().split('\n').filter((l) => /^[0-9a-f]{7} /.test(l)).length, 2);
});

test('vesta_diff: changed and added files, and a line diff for one path', async () => {
  const { e } = fresh();
  const r = await call(worker, e, 'vesta_diff', { base: 'duet/try-on', head: 'vesta-cloud' });
  assert.match(r.text, /M vesta\/worker\/fashionIntent\.ts/); assert.match(r.text, /A vesta\/worker\/added\.ts/);
  const p = await call(worker, e, 'vesta_diff', { base: 'duet/try-on', head: 'vesta-cloud', path: 'vesta/worker/fashionIntent.ts' });
  assert.match(p.text, /^- {2}const color = pickColor\(msg\);$/m);
  assert.match(p.text, /^\+ {2}const color = pickColor\(msg\) \?\? prev\?\.color;$/m);
});

test('vesta_status: seeded record, version-pinned writes, stale pin refused, history kept', async () => {
  const { e } = fresh();
  const r1 = await call(worker, e, 'vesta_status', { op: 'read' });
  assert.match(r1.text, /version 1/); assert.match(r1.text, /vesta\.aglitch\.workers\.dev/);
  const stale = await call(worker, e, 'vesta_status', { op: 'write', text: 'new', if_version: 0, by: 't' });
  assert.ok(stale.isError); assert.match(stale.text, /version 1/);
  const w = await call(worker, e, 'vesta_status', { op: 'write', text: '# Status\nnew text', if_version: 1, by: 'phone chat' });
  assert.match(w.text, /saved version 2/);
  const r2 = await call(worker, e, 'vesta_status', { op: 'read' });
  assert.match(r2.text, /version 2 .*phone chat/); assert.match(r2.text, /new text/);
  const h = await call(worker, e, 'vesta_status', { op: 'history' });
  assert.match(h.text, /v1 /); assert.match(h.text, /v2 /);
  const old = await call(worker, e, 'vesta_status', { op: 'read', version: 1 });
  assert.match(old.text, /vesta\.aglitch\.workers\.dev/);
  const empty = await call(worker, e, 'vesta_status', { op: 'write', text: '', if_version: 2 });
  assert.ok(empty.isError);
});

test('vesta_note: add and list, newest first, size capped', async () => {
  const { e } = fresh();
  await call(worker, e, 'vesta_note', { op: 'add', text: 'first stop', by: 'a' });
  await call(worker, e, 'vesta_note', { op: 'add', text: 'second stop', by: 'b' });
  const l = await call(worker, e, 'vesta_note', { op: 'list', limit: 5 });
  assert.ok(l.text.indexOf('second stop') < l.text.indexOf('first stop'));
  const big = await call(worker, e, 'vesta_note', { op: 'add', text: 'x'.repeat(5000) });
  assert.ok(big.isError);
});

test('vesta_start: rules, status, branch heads, handoff and recent changes in one reply', async () => {
  const { e } = fresh();
  await call(worker, e, 'vesta_note', { op: 'add', text: 'stopped at try-on wiring' });
  const s = await call(worker, e, 'vesta_start');
  for (const re of [/Never write to main/, /AnisaAl/, /version 1/, /vesta-cloud 0d44d3d/, /Live Worker: vesta/, /2026-12-25 second/, /stopped at try-on wiring/])
    assert.match(s.text, re);
});

test('unknown tool and unknown method get JSON-RPC errors', async () => {
  const { e } = fresh();
  assert.equal((await rpc(worker, e, 'tools/call', { name: 'nope', arguments: {} })).body.error.code, -32602);
  assert.equal((await rpc(worker, e, 'resources/list')).body.error.code, -32601);
});

test('everything lives in one store object, so every chat sees the same record', async () => {
  const { e } = fresh();
  await call(worker, e, 'vesta_note', { op: 'add', text: 'one place' });
  const { clearMemory } = await import('../src/index.ts'); clearMemory();
  assert.match((await call(worker, e, 'vesta_note', { op: 'list' })).text, /one place/);
  assert.deepEqual([...new Set((e.STORE as any).ids)], ['vesta']);
});
