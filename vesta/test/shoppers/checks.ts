/**
 * What a good answer to each shopper message looks like, and the report.
 * The 200 conversations and these checks were written by Duet; run.ts sends them to the app.
 */

// ---------- the set file ----------

export interface TurnExpect {
  /** "none": no product cards at all. "some": at least one. */
  products?: "none" | "some";
  /** At least half of the cards are one of these garment types. */
  garments?: string[];
  /** The cards together show at least coverMin (default: all, at most 3) of these types. */
  cover?: string[];
  coverMin?: number;
  /** No card is one of these types. */
  notGarments?: string[];
  /** Each group: at least half of the cards name one of its words (name or seller). */
  nameHas?: string[][];
  /** No card names any of these words. */
  nameLacks?: string[];
  /** Every card with a price costs at most this many US dollars. */
  maxPriceUsd?: number;
  /** Who the clothes are for. A card marked for the other side fails. */
  audience?: "masculine" | "feminine" | "any";
  /** Each group: the reply text has one of its phrases. */
  replyHas?: string[][];
  /** The reply text has none of these phrases. */
  replyLacks?: string[];
  /** The reply text is written in this language. */
  replyLang?: "en" | "ru" | "es";
  /** The reply asks the shopper something. */
  asks?: boolean;
  /** At most one card repeats from the previous turn's cards. */
  fresh?: boolean;
  /** The middle price of the cards is lower than the previous turn's. */
  cheaper?: boolean;
}

export interface Turn { user: string; expect: TurnExpect }
export interface Conversation { id: string; category: string; about: string; turns: Turn[] }
export interface ShopperSet {
  version: number;
  garmentTypes: Record<string, string[]>;
  audienceMarkers: { masculine: string[]; feminine: string[] };
  conversations: Conversation[];
}

// ---------- reading a reply ----------

export interface Card { name: string; merchant?: string; priceCents?: number; currency?: string; source?: string }
export interface ParsedReply { text: string; cards: Card[]; audience?: string }

/** The reply text and the product cards, read the way ChatBubble.tsx reads them. */
export function parseReply(message: string): ParsedReply {
  const match = message.match(/```json([\s\S]*?)```/);
  const text = message.replace(/```json[\s\S]*?```/, "").trim();
  if (!match) return { text, cards: [] };
  try {
    const data = JSON.parse(match[1].trim());
    const outfits: any[] = Array.isArray(data?.outfits) ? data.outfits : [];
    const cards = outfits
      .filter((o) => o && typeof o.name === "string" && o.source !== "wardrobe")
      .map((o) => ({
        name: o.name,
        merchant: typeof o.merchant === "string" ? o.merchant : undefined,
        priceCents: typeof o.priceCents === "number" ? o.priceCents : undefined,
        currency: typeof o.currency === "string" ? o.currency : undefined,
        source: typeof o.source === "string" ? o.source : undefined,
      }));
    return { text, cards, audience: typeof data?.audience === "string" ? data.audience : undefined };
  } catch {
    return { text, cards: [] };
  }
}

/** Lower case, no accents, punctuation as spaces: "Dr. Martens" and "dr martens" read the same. */
export function norm(s: string): string {
  return ` ${s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[’‘`]/g, "'")
    .replace(/[^a-z0-9а-яё'$ ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()} `;
}

/** A word or phrase that starts at a word boundary: "boot" finds "boots", not "reboot". */
const starts = (hay: string, term: string) => hay.includes(` ${norm(term).trim()}`);
/** A whole word or phrase: "men" finds "for men" but not "women" or "menswear". */
const whole = (hay: string, term: string) => hay.includes(` ${norm(term).trim()} `);

function cardText(c: Card) {
  return norm(`${c.name} ${c.merchant ?? ""}`);
}

/** Garment types a card's name shows. A term starting with "!" rules the type out ("dress" but not "dress shirt"). */
export function garmentsOf(c: Card, types: Record<string, string[]>): string[] {
  const hay = norm(c.name);
  return Object.keys(types).filter((t) => {
    const terms = types[t];
    return terms.some((w) => !w.startsWith("!") && starts(hay, w)) && !terms.some((w) => w.startsWith("!") && starts(hay, w.slice(1)));
  });
}

// ---------- checking one turn ----------

export interface Check { name: string; ok: boolean; detail: string }

const half = (n: number) => Math.ceil(n / 2);

function langOf(text: string): "ru" | "es" | "en" | "unknown" {
  const letters = text.normalize("NFKD").replace(/[^a-zа-яё]/gi, "");
  if (!letters) return "unknown";
  const cyr = (letters.match(/[а-яё]/gi) || []).length;
  if (cyr / letters.length > 0.3) return "ru";
  const words = norm(text).trim().split(" ");
  const es = ["el", "la", "los", "las", "para", "que", "con", "una", "un", "te", "puedo", "es", "de", "tu", "y", "por", "aqui", "estos", "estas", "busca", "quieres"];
  const en = ["the", "and", "for", "you", "with", "your", "these", "here", "this", "are", "is", "of", "to"];
  const esHits = words.filter((w) => es.includes(w)).length + (/[¿¡ñ]/i.test(text) ? 2 : 0);
  const enHits = words.filter((w) => en.includes(w)).length;
  if (esHits >= 2 && esHits > enHits) return "es";
  if (enHits >= 2) return "en";
  return "unknown";
}

export function checkTurn(expect: TurnExpect, reply: ParsedReply, previous: Card[] | null, set: ShopperSet): Check[] {
  const out: Check[] = [];
  const cards = reply.cards;
  const n = cards.length;
  const add = (name: string, ok: boolean, detail: string) => out.push({ name, ok, detail });
  const types = set.garmentTypes;

  if (expect.products === "none") add("products:none", n === 0, n === 0 ? "no cards" : `showed ${n} cards`);
  if (expect.products === "some") add("products:some", n > 0, n > 0 ? `${n} cards` : "no cards");

  if (expect.garments) {
    const hits = cards.filter((c) => garmentsOf(c, types).some((g) => expect.garments!.includes(g))).length;
    add("garments", n > 0 && hits >= half(n), `${hits}/${n} cards are ${expect.garments.join("/")}`);
  }
  if (expect.cover) {
    const shown = new Set(cards.flatMap((c) => garmentsOf(c, types)));
    const covered = expect.cover.filter((g) => shown.has(g));
    const need = expect.coverMin ?? Math.min(expect.cover.length, 3);
    add("cover", covered.length >= need, `covered ${covered.length}/${need} of ${expect.cover.join("/")}${covered.length ? ` (${covered.join(", ")})` : ""}`);
  }
  if (expect.notGarments) {
    const bad = cards.filter((c) => garmentsOf(c, types).some((g) => expect.notGarments!.includes(g)));
    add("notGarments", bad.length === 0, bad.length ? `unwanted: ${bad.map((c) => c.name).slice(0, 3).join(" | ")}` : "none unwanted");
  }
  for (const group of expect.nameHas ?? []) {
    const hits = cards.filter((c) => group.some((w) => starts(cardText(c), w))).length;
    add(`nameHas:${group[0]}`, n > 0 && hits >= half(n), `${hits}/${n} cards name ${group.join("/")}`);
  }
  if (expect.nameLacks) {
    const bad = cards.filter((c) => expect.nameLacks!.some((w) => starts(cardText(c), w)));
    add("nameLacks", bad.length === 0, bad.length ? `has ${expect.nameLacks.join("/")}: ${bad.map((c) => c.name).slice(0, 3).join(" | ")}` : "clean");
  }
  if (expect.maxPriceUsd !== undefined) {
    const priced = cards.filter((c) => typeof c.priceCents === "number");
    const over = priced.filter((c) => c.priceCents! > expect.maxPriceUsd! * 100);
    const ok = priced.length > 0 && over.length === 0;
    add("maxPrice", ok, priced.length === 0 ? "no priced cards" : over.length ? `${over.length}/${priced.length} over $${expect.maxPriceUsd}: ${over.map((c) => `${c.name} $${(c.priceCents! / 100).toFixed(2)}`).slice(0, 3).join(" | ")}` : `all ${priced.length} at or under $${expect.maxPriceUsd}`);
  }
  if (expect.audience) {
    const want = expect.audience;
    const other = want === "masculine" ? set.audienceMarkers.feminine : want === "feminine" ? set.audienceMarkers.masculine : [];
    const wrong = cards.filter((c) => other.some((m) => whole(norm(c.name), m)));
    const label = reply.audience && reply.audience !== "any" && want !== reply.audience ? `reply is set for ${reply.audience}` : "";
    add("audience", wrong.length === 0 && !label, wrong.length ? `cards for the other side: ${wrong.map((c) => c.name).slice(0, 3).join(" | ")}` : label || `fits ${want}`);
  }
  const text = norm(reply.text);
  for (const group of expect.replyHas ?? []) {
    add(`replyHas:${group[0]}`, group.some((w) => text.includes(norm(w).trim())), `reply ${group.some((w) => text.includes(norm(w).trim())) ? "has" : "lacks"} ${group.join("/")}`);
  }
  if (expect.replyLacks) {
    const bad = expect.replyLacks.filter((w) => text.includes(norm(w).trim()));
    add("replyLacks", bad.length === 0, bad.length ? `reply says ${bad.join(", ")}` : "clean");
  }
  if (expect.replyLang) {
    const got = langOf(reply.text);
    add("replyLang", got === expect.replyLang, `reply reads as ${got}`);
  }
  if (expect.asks) add("asks", /[?¿]/.test(reply.text), /[?¿]/.test(reply.text) ? "asks" : "asks nothing");
  if (expect.fresh) {
    if (!previous || previous.length === 0) {
      add("fresh", n > 0, n > 0 ? "previous turn had no cards; new cards shown" : "no cards now or before");
    } else {
      const before = new Set(previous.map((c) => norm(c.name)));
      const repeats = cards.filter((c) => before.has(norm(c.name))).length;
      add("fresh", n > 0 && repeats <= 1, n === 0 ? "no cards" : `${repeats}/${n} repeated from last turn`);
    }
  }
  if (expect.cheaper) {
    const mid = (cs: Card[]) => {
      const p = cs.map((c) => c.priceCents).filter((x): x is number => typeof x === "number").sort((a, b) => a - b);
      return p.length ? p[Math.floor((p.length - 1) / 2)] : undefined;
    };
    const now = mid(cards);
    const before = previous ? mid(previous) : undefined;
    add("cheaper", now !== undefined && before !== undefined && now < before, now === undefined || before === undefined ? "no prices to compare" : `middle price $${(now / 100).toFixed(0)} vs $${(before / 100).toFixed(0)} before`);
  }
  return out;
}

export interface TurnResult {
  id: string; category: string; turn: number; user: string;
  ok: boolean; score: number; checks: Check[];
  reply?: string; cards?: Card[]; error?: string; ms?: number;
}

// ---------- the printed report ----------

const pct = (a: number, b: number) => (b ? `${Math.round((100 * a) / b)}%` : "-");
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export function report(results: TurnResult[], conversations: Conversation[]): string {
  const cats = Array.from(new Set(conversations.map((c) => c.category)));
  const rows = [["category", "convs", "turns", "turns passed", "checks passed", "convs fully passed"]];
  const total = { convs: 0, turns: 0, ok: 0, checks: 0, checksOk: 0, convOk: 0 };
  for (const cat of cats) {
    const rs = results.filter((r) => r.category === cat);
    if (!rs.length) continue;
    const ids = Array.from(new Set(rs.map((r) => r.id)));
    const convOk = ids.filter((id) => rs.filter((r) => r.id === id).every((r) => r.ok)).length;
    const checks = rs.flatMap((r) => r.checks);
    const checksOk = checks.filter((c) => c.ok).length;
    const ok = rs.filter((r) => r.ok).length;
    rows.push([cat, String(ids.length), String(rs.length), `${ok} (${pct(ok, rs.length)})`, `${checksOk}/${checks.length} (${pct(checksOk, checks.length)})`, `${convOk} (${pct(convOk, ids.length)})`]);
    Object.assign(total, { convs: total.convs + ids.length, turns: total.turns + rs.length, ok: total.ok + ok, checks: total.checks + checks.length, checksOk: total.checksOk + checksOk, convOk: total.convOk + convOk });
  }
  rows.push(["ALL", String(total.convs), String(total.turns), `${total.ok} (${pct(total.ok, total.turns)})`, `${total.checksOk}/${total.checks} (${pct(total.checksOk, total.checks)})`, `${total.convOk} (${pct(total.convOk, total.convs)})`]);
  const widths = rows[0].map((_, i) => Math.max(...rows.map((r) => r[i].length)));
  const line = (r: string[]) => r.map((v, i) => (i === 0 ? v.padEnd(widths[i]) : v.padStart(widths[i]))).join("  ");
  const out = [line(rows[0]), widths.map((w) => "-".repeat(w)).join("  "), ...rows.slice(1, -1).map(line), widths.map((w) => "-".repeat(w)).join("  "), line(rows[rows.length - 1])];

  const failed = results.filter((r) => !r.ok && !r.checks.some((c) => c.name === "skipped"));
  const worst = failed
    .sort((a, b) => a.score - b.score || b.checks.filter((c) => !c.ok).length - a.checks.filter((c) => !c.ok).length || a.id.localeCompare(b.id))
    .slice(0, 20);
  out.push("", `Worst ${worst.length} failures (of ${failed.length} failed turns)`);
  worst.forEach((r, i) => {
    out.push(`${String(i + 1).padStart(2)}. ${r.id} turn ${r.turn} [${r.category}] score ${Math.round(r.score * 100)}%  "${cut(r.user, 70)}"`);
    for (const c of r.checks.filter((c) => !c.ok)) out.push(`      x ${c.name}: ${cut(c.detail, 140)}`);
    if (r.cards?.length) out.push(`      cards: ${cut(r.cards.map((c) => c.name + (c.priceCents !== undefined ? ` $${(c.priceCents / 100).toFixed(0)}` : "")).join(" | "), 160)}`);
    else if (r.reply !== undefined) out.push(`      reply: ${cut(r.reply.replace(/\s+/g, " "), 160)}`);
  });
  const skipped = results.filter((r) => r.checks.some((c) => c.name === "skipped")).length;
  if (skipped) out.push("", `${skipped} turns skipped because an earlier turn in their conversation got no reply.`);
  return out.join("\n");
}
