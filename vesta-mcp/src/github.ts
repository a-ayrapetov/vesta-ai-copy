// The only outside calls this server makes, all public GitHub pages for one repo, no token:
// git refs (branch heads), codeload tarballs (file text) and the commit Atom feed (history).
export const OWNER = 'a-ayrapetov', REPO = 'vesta-ai-copy';
const ALLOWED = [`https://github.com/${OWNER}/${REPO}.git/info/refs?service=git-upload-pack`,
  `https://codeload.github.com/${OWNER}/${REPO}/tar.gz/`, `https://github.com/${OWNER}/${REPO}/commits/`];

export function guardUrl(url: string) {
  if (!ALLOWED.some((a) => url.startsWith(a)) || url.includes('..')) throw new Error(`refused outside fetch: ${url}`);
  return url;
}
export const refsUrl = () => ALLOWED[0];
export const tarUrl = (sha: string) => guardUrl(`${ALLOWED[1]}${sha}`);
export const atomUrl = (branch: string) => guardUrl(`${ALLOWED[2]}${branch}.atom`);

export function parseRefs(text: string): Record<string, string> {
  const heads: Record<string, string> = {}; let i = 0;
  while (i + 4 <= text.length) {
    const len = parseInt(text.slice(i, i + 4), 16);
    if (Number.isNaN(len)) break;
    if (len === 0) { i += 4; continue; }
    const line = text.slice(i + 4, i + len).replace(/\n$/, '').split('\0')[0];
    const m = line.match(/^([0-9a-f]{40}) refs\/heads\/(.+)$/);
    if (m) heads[m[2]] = m[1];
    i += len;
  }
  return heads;
}

const unxml = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
export type Commit = { sha: string; title: string; date: string; author: string };
export function parseAtom(xml: string): Commit[] {
  return xml.split('<entry>').slice(1).map((e) => ({
    sha: e.match(/Grit::Commit\/([0-9a-f]{40})/)?.[1] ?? '',
    title: unxml((e.match(/<title>([\s\S]*?)<\/title>/)?.[1] ?? '').trim()),
    date: e.match(/<updated>([^<]+)<\/updated>/)?.[1] ?? '',
    author: unxml(e.match(/<author>\s*<name>([^<]*)<\/name>/)?.[1] ?? ''),
  })).filter((c) => c.sha);
}
