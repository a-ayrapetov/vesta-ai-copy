// Unpacks a GitHub codeload tarball (git archive format: pax global header with the commit id,
// one top folder <repo>-<sha>/) into a text pack. Binary and oversized files are listed, not kept.
export type Entry = { size: number; kind: 'text' | 'binary' | 'large'; text?: string };
export type Pack = { sha: string; files: Record<string, Entry> };

const dec = new TextDecoder();
const cstr = (b: Uint8Array, o: number, n: number) => { let e = o; while (e < o + n && b[e] !== 0) e++; return dec.decode(b.subarray(o, e)); };
const octal = (b: Uint8Array, o: number, n: number) => parseInt(cstr(b, o, n).trim() || '0', 8);
function pax(data: Uint8Array) {
  const out: Record<string, string> = {}; let i = 0;
  while (i < data.length) {
    let sp = i; while (sp < data.length && data[sp] !== 0x20) sp++;
    const len = parseInt(dec.decode(data.subarray(i, sp)), 10);
    if (!len) break;
    const rec = dec.decode(data.subarray(sp + 1, i + len - 1)); const eq = rec.indexOf('=');
    if (eq > 0) out[rec.slice(0, eq)] = rec.slice(eq + 1);
    i += len;
  }
  return out;
}

// Streams the tarball: only headers and kept files are held, so a big repo never sits in memory whole.
class Bytes {
  private buf = new Uint8Array(0); private done = false;
  private r: ReadableStreamDefaultReader<Uint8Array>;
  constructor(r: ReadableStreamDefaultReader<Uint8Array>) { this.r = r; }
  private async fill(n: number) {
    while (this.buf.length < n && !this.done) {
      let v: ReadableStreamReadResult<Uint8Array>;
      try { v = await this.r.read(); } catch (e) { throw new Error(`not a gzip tarball: ${(e as Error).message}`); }
      if (v.done) { this.done = true; break; }
      const b = new Uint8Array(this.buf.length + v.value.length); b.set(this.buf); b.set(v.value, this.buf.length); this.buf = b;
    }
  }
  async take(n: number) { await this.fill(n); const out = this.buf.slice(0, n); this.buf = this.buf.subarray(Math.min(n, this.buf.length)); return out; }
  async skip(n: number) {
    while (n > 0) { await this.fill(1); if (!this.buf.length) return; const k = Math.min(n, this.buf.length); this.buf = this.buf.subarray(k); n -= k; }
  }
}

export async function unpackTarGz(body: ReadableStream<Uint8Array>, maxText: number): Promise<Pack> {
  const src = new Bytes(body.pipeThrough(new DecompressionStream('gzip')).getReader());
  const files: Record<string, Entry> = {}; let sha = ''; let nextPath = ''; let headers = 0;
  for (;;) {
    const h = await src.take(512);
    if (h.length < 512 || h.every((x) => x === 0)) break;
    if (cstr(h, 257, 5) !== 'ustar') throw new Error('not a tarball: bad header magic');
    headers++;
    const size = octal(h, 124, 12); const type = String.fromCharCode(h[156] || 48);
    const name = cstr(h, 0, 100); const prefix = cstr(h, 345, 155); const padded = Math.ceil(size / 512) * 512;
    const meta = type === 'g' || type === 'x' || type === 'L';
    const keep = meta || ((type === '0' || type === '7') && size <= maxText);
    const data = keep ? await src.take(size) : new Uint8Array(0);
    await src.skip(keep ? padded - size : padded);
    if (type === 'g') { sha = pax(data).comment ?? sha; continue; }
    if (type === 'x') { nextPath = pax(data).path ?? ''; continue; }
    if (type === 'L') { nextPath = cstr(data, 0, data.length); continue; }
    const full = nextPath || (prefix ? `${prefix}/${name}` : name); nextPath = '';
    if (type !== '0' && type !== '7') continue;
    const rel = full.slice(full.indexOf('/') + 1);
    if (!rel) continue;
    if (size > maxText) files[rel] = { size, kind: 'large' };
    else if (data.subarray(0, 8000).includes(0)) files[rel] = { size, kind: 'binary' };
    else files[rel] = { size, kind: 'text', text: dec.decode(data) };
  }
  if (!headers) throw new Error('not a tarball: no entries');
  return { sha, files };
}
