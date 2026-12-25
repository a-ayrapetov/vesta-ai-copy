import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fx, SHAS } from './helpers.ts';
import { unpackTarGz } from '../src/tar.ts';
import { parseRefs, parseAtom } from '../src/github.ts';

const stream = (b: Uint8Array) => new Response(b).body!;

test('tarball: strips the top folder, keeps text, lists binary and large files without text', async () => {
  const p = await unpackTarGz(stream(fx('head.tar.gz')), 256 * 1024);
  assert.equal(p.sha, SHAS.head);
  assert.match(p.files['vesta/HANDOFF.md'].text!, /Live Worker: vesta/);
  assert.equal(p.files['docs/pic.png'].text, undefined);
  assert.equal(p.files['docs/pic.png'].kind, 'binary');
  assert.equal(p.files['docs/big.txt'].kind, 'large');
  assert.ok(p.files['docs/big.txt'].size > 256 * 1024);
});

test('tarball: long paths from pax headers come through whole', async () => {
  const p = await unpackTarGz(stream(fx('head.tar.gz')), 256 * 1024);
  const deep = Object.keys(p.files).find((k) => k.endsWith('/deep.md'))!;
  assert.ok(deep.length > 100, deep);
  assert.match(p.files[deep].text!, /needle here/);
});

test('tarball: garbage input fails with a clear error', async () => {
  await assert.rejects(unpackTarGz(stream(new TextEncoder().encode('not a tarball')), 1000), /tarball/i);
});

test('refs: the recorded GitHub reply gives every branch head', () => {
  const h = parseRefs(fx('refs-recorded.bin').toString());
  assert.match(h['vesta-cloud'], /^[0-9a-f]{40}$/);
  assert.equal(h['duet/try-on'].length, 40);
  assert.equal(h['main'], 'ec8f4f26c2aa7de1376731ba4354aa4ac79680f7');
  assert.ok(!('HEAD' in h));
});

test('atom: the recorded commit feed gives sha, title and date', () => {
  const e = parseAtom(fx('tryon-recorded.atom').toString());
  assert.ok(e.length >= 2);
  assert.equal(e[0].sha, '80559421de2f6b518bf9cd1f00e5672d73a89b9c');
  assert.match(e[0].title, /^CI checks the app in vesta\//);
  assert.equal(e[0].date, '2026-12-25T19:14:28Z');
});
