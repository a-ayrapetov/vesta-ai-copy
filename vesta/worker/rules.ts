/**
 * The free stylist: no AI, no key, no cost. Reads what was typed with word lists
 * and searches real stores with the shopper's own words. It answers when every AI
 * is off, out of credit or over the day's limit, so the chat never stops working.
 */
import type { Item, Rail } from "../shared/types";
import type { FitContext, ProfileAudience } from "../shared/bodyProfile";
import { FOR_KIDS, KIDS, singleSize, priceBounds, SIZE, withoutPrices } from "../shared/asked";
import { deriveFitTags, detectFitMention, hasFitSignal, mergeFit, scoreFit } from "./fit";
import { readNamedProduct } from "./namedProducts";
import { searchShops, ShopError } from "./shop";
import type { Past, Request } from "./stylist";
import { detectAnchorCategory, detectAudience, extractColorTerms, type Audience, type Garment } from "./words";

const MAX_CARDS = 8;

// ---------- reading the message ----------

/** Phrases that carry no search meaning as a whole ("back to my roots" is not about roots). */
const IDIOMS = /\b(get(ting)?\s+)?back to my roots\b|\b(kind|type|sort) of\b|\byou know\b|\bwhat about\b|\bhow about\b/gi;
const FILLER = new Set(
  `wnt wan wana wanna gimme pls plz lookin iwant a an and are as at be been but by can could did do does for from get getting give gave go goes going got had has have having he her here hers hey hi him his how i i'd i'll i'm i've if in into is it it's its just know let like likes looking look looks love make maybe me mine more much my need needs new nice no not now of off ok okay on one only or our out over please really s she should show so some something sort still suggest suggestion suggestions than thank thanks that that's the their them then there these they thing things think this those to too try up us use used very want wanted wants was we well were help hello what what's when where which who why will with work would yes you your you're
  asked ask told tell said say find search recommend recommendation ideas idea options option choices choice any anything everything all other others another different else again same exact exactly instead better
  vibe vibes style styles styled clothes clothing clothe piece pieces item items stuff outfit outfits wear wearing garment garments apparel fashion fashionable wardrobe dressed attire gear fit fits
  men men's mens man male guy guys women women's womens woman female lady ladies girl girls boy boys masculine feminine
  today tonight tomorrow monday tuesday wednesday thursday friday saturday sunday weekend week month night evening morning day time event
  under below over above nothing less least most than between max maximum min minimum budget cheap cheaper dollars bucks usd about around
  garbage trash crap shit shitty bullshit suck sucks sucked awful terrible horrible bad worse worst wrong useless damn fuck fucking fucked hell hate dumb stupid ugly
  goes match matches matching pair pairs combine color colors colour colours good best great cool sexy photo picture image pic attached`.split(/\s+/),
);
const REJECTS = /\b(garbage|trash|crap|shit|bullshit|sucks?|awful|terrible|horrible|useless|wrong|not what i|don'?t like|didn'?t like|hate (it|these|those|them)|ugly|same (exact )?(thing|ones?|items?|clothes|stuff)|boring)\b/i;
const MORE = /\b(more|others?|another|different|else|again|next)\b/i;
const GOES_WITH = /\b(go|goes|going|wear|pairs?|match(es)?|combine|style|works?)\b[^.?!]*\bwith\b|\bmatch(es)?\b/i;
const LIKE_THIS = /\b(similar|like this|like these|same as this|find (me )?(this|these)|where can i (buy|get) this)\b/i;
/** General questions the store search cannot answer. */
const OPEN_QUESTION = /^\s*(why|who|when|where|how|is|are|am|does|did|will|can you explain|explain|what (is|are|does|do) (?!i (own|have|wear)))\b/i;
const OFF_TOPIC = /\b(politics|religion|recipe|cook|weather|stocks?|invest|finance|math|calculate|programming|medical|medicine|disease|president|news)\b/i;

function topicWords(text: string): string[] {
  const { total, each } = outfitLimits(text);
  if (total || each) text = text.replace(OUTFIT_PRICE, " ").replace(/\b(?:total|altogether|together|all in|whole|entire|each|apiece|per item|per piece|per garment)\b/gi, " ");
  const words: string[] = withoutPrices(text)
    .toLowerCase()
    .replace(IDIOMS, " ")
    .replace(/’/g, "'")
    .match(/[a-z0-9][a-z0-9'&-]*/g) ?? ([] as string[]);
  return words.filter((w, i) => !FILLER.has(w) && w.length > 1 && words.indexOf(w) === i);
}

const shirt = /\b(?:t[ -]?)?shirts?\b|\b(?:tees?|blouses?)\b/i;
const hosiery = /\b(?:stockings|hosiery|tights|pantyhose)\b/i;
const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** An explicit shopping list takes priority over a complete look suggested from a photo.
 * Keep qualifiers (including band names) on their own piece. Leave open-ended
 * styling, negations and lists containing other garments to the normal planner. */
export function requestedSeparates(message: string) {
  if (!shirt.test(message) && !hosiery.test(message)) return [];
  if (/\b(?:don't|don’t|not|no|without|except|avoid|instead|wearing|own|closet|outfit|christmas|what|how|style my|my shirt|my stockings)\b/i.test(message)) return [];
  const parts = message.split(/\s*(?:,|&|\+|\band\b)\s*/i).filter(Boolean);
  if (!parts.length || parts.length > 2) return [];
  const pieces = [];
  for (const part of parts) {
    if (shirt.test(part) === hosiery.test(part)) return [];
    const pattern = shirt.test(part) ? shirt : hosiery;
    const match = pattern.exec(part)!;
    const suffix = part.slice(match.index + match[0].length).trim();
    // Never cut a list short at a price, brand, second sentence or recipient.
    if (suffix && !/^(?:[.?!]|that (?:fit|match|go with)|to (?:fit|match|go with)|in |for |under |over |size |with (?:my|this|her|his)|\$)/i.test(suffix)) return [];
    if (detectAnchorCategory(part.slice(0, match.index)) !== "unknown" ||
        (!/^(?:that (?:match|go with)|to (?:match|go with)|with (?:my|this|her|his))/i.test(suffix) && detectAnchorCategory(suffix) !== "unknown")) return [];
    const prefix = part.slice(0, match.index).split(/\b(?:order|buy|shop|find|show|want|need|get|give|looking for)\b/i).pop()!;
    const words = topicWords(fold(prefix)).filter(word => word !== "size").slice(-5);
    const query = [...words, match[0].toLowerCase()].join(" ").slice(0, 90);
    pieces.push({ label: pattern === shirt ? "Shirts" : "Hosiery", query, matches: (q: string) =>
      pattern.test(q) && detectAnchorCategory(q.replace(pattern, "")) === "unknown" && words.every(word => fold(q).includes(word)) });
  }
  return new Set(pieces.map(p => p.label)).size === pieces.length ? pieces : [];
}

/** A partial pair needs an explicit explanation even when the picker says it found both. */
export function missingSeparate(pieces: ReturnType<typeof requestedSeparates>, rails: Rail[]) {
  if (pieces.length !== 2 || rails.length !== 1) return "";
  const missing = pieces.find(piece => piece.label !== rails[0].label);
  return missing ? `I couldn’t find a match for “${missing.query}”.` : "";
}


// Tie a qualifier to its own amount. Height and age elsewhere in the message say nothing about the budget.
const OUTFIT_PRICE = /(?:\$\s*|\busd\s*|\b(?:(?<!air )max(?:imum)?|under|below|up to|at most|budget(?: of| is)?)\s*(?::\s*)?(?:\$\s*)?|\b(?=\d[\d,.]*\s*(?:dollars?|usd|bucks|total|each|apiece)\b))(\d+(?:,\d{3})*(?:\.\d{1,2})?)\b(?:\s*(?:dollars?|usd|bucks)\b)?/gi;
const PER_ITEM = /\b(?:each|apiece|per (?:item|piece|garment))\b/i;
export function outfitLimits(text: string): { total?: number; each?: number } {
  const outfit = /\b(?:outfit|total|altogether|together|for everything|all in|whole look|entire look)\b/i.test(text);
  if ((!outfit && !PER_ITEM.test(text)) || /\b(?:eur|euros?|gbp|pounds?|cad|aud|jpy)\b|[€£¥]/i.test(text)) return {};
  const prices = [];
  for (const match of text.matchAll(OUTFIT_PRICE)) {
    const before = text.slice(Math.max(0, match.index - 30), match.index).trimEnd();
    const end = match.index + match[0].length;
    const after = text.slice(end, end + 40).trimStart();
    if (/^(?:feet|foot|ft|inch(?:es)?|cm|years?|yrs?|lbs?|kg|pieces?|items?|sizes?|colou?rs?)\b|^['"%]/i.test(after)) continue;
    const cents = Math.round(Number(match[1].replaceAll(",", "")) * 100);
    if (!Number.isSafeInteger(cents) || cents <= 0) return {};
    const each = /^(?:max(?:imum)?\s+)?(?:each|apiece|per (?:item|piece|garment))\b/i.test(after) || /\b(?:each|per (?:item|piece|garment))\s*:?$/i.test(before);
    const total = /^(?:in total|total|altogether|together|for everything|all in|for the (?:whole|entire) (?:look|outfit))\b/i.test(after) || /\btotal(?: budget)?\s*:?$/i.test(before);
    if (prices.length === 2 || (each && total)) return {};
    prices.push({ cents, each, total });
  }
  if (prices.length === 1) return prices[0].each ? { each: prices[0].cents } : outfit ? { total: prices[0].cents } : {};
  const total = prices.filter(p => p.total && !p.each), each = prices.filter(p => p.each && !p.total);
  return prices.length === 2 && total.length === 1 && each.length === 1 ? { total: total[0].cents, each: each[0].cents } : {};
}

function itemPrices(text: string) {
  const { total, each } = outfitLimits(text);
  return each || total ? { maxPriceCents: each ?? total } : priceBounds(text, 1);
}

function refinement(ask: string) {
  const words = withoutPrices(ask);
  if (!/[a-z]/i.test(words) || /[^\x00-\x7f]/.test(words)) return false;
  if (/\b(?:outfit|look|any price|no (?:price |budget )?limit|no budget|ignore|without|forget)\b/i.test(words)) return false;
  return topicWords(words).every(word => extractColorTerms(word).length > 0);
}

// Carry a shared cap only through a continued outfit request. A new number,
// currency, product or budget instruction replaces the old conversation.
export function priorOutfit(message: string, earlier: string[]) {
  const follows = (text: string) => refinement(text) &&
    !/[0-9$]|\b(?:budget|free|under|over|between|any|no|without|less|above|below|per|each)\b/i.test(text) &&
    (MORE.test(text) || extractColorTerms(text).length > 0 || /\b(?:cheaper|different)\b/i.test(text));
  if (!follows(message)) return;
  let color = extractColorTerms(message);
  for (const ask of earlier.slice(0, 6)) {
    if (follows(ask)) {
      if (!color.length) color = extractColorTerms(ask);
      continue;
    }
    const { total, each } = outfitLimits(ask);
    if (!total || !/\b(?:outfit|whole look|entire look|for everything)\b/i.test(ask)) return;
    const subject = color.length ? color.join(" ") + " " + ask.replace(/\b[a-z]+\b/gi, word => extractColorTerms(word).length ? "" : word) : ask;
    return { total, each, subject };
  }
}

// Follow short refinements back to one product request. A new subject or a cleared
// budget ends the chain. Never turn a whole outfit's total into a per-piece limit.
export function previousItemRequest(message: string, earlier: string[]) {
  if (!refinement(message)) return;
  let color = extractColorTerms(message);
  let limit: string | undefined;
  // The nearest size instruction wins, including a later "any size" or a range.
  let sizing = SIZE.test(message) ? message : undefined;
  for (const ask of earlier) {
    if (!sizing && SIZE.test(ask)) sizing = ask;
    if (!color.length) color = extractColorTerms(ask);
    const bounds = priceBounds(ask);
    if (!limit && (bounds.minPriceCents || bounds.maxPriceCents)) limit = ask;
    if (refinement(ask)) continue;
    if (!topicWords(ask).length || outfitLimits(ask).total) return;
    return { subject: ask, color, limit, requestedSize: sizing && singleSize(sizing) };
  }
}

interface Occasion { test: RegExp; name: string; style: string; advice: string }
const OCCASIONS: Occasion[] = [
  { test: /\b(?:funeral|memorial)\b/i, name: "a funeral", style: "black formal", advice: "Dark, plain and covered. No logos, no bright colors." },
  { test: /\bwedding\b/i, name: "a wedding", style: "formal wedding guest", advice: "Dress up unless the invitation says otherwise. Skip white, jeans and sneakers." },
  { test: /\b(?:black tie|gala)\b/i, name: "black tie", style: "black tie formal", advice: "Tuxedo or dark suit, or a long gown." },
  { test: /\binterview\b/i, name: "an interview", style: "business professional", advice: "One step dressier than the office you are walking into. Plain colors, clean shoes." },
  { test: /\b(?:office|business|meeting|professional)\b/i, name: "work", style: "business casual", advice: "Tailored pieces in plain colors." },
  { test: /\bsmart casual\b/i, name: "smart casual", style: "smart casual", advice: "Between a suit and jeans: a proper shirt or knit, dark trousers or clean dark jeans, real shoes." },
  { test: /\b(?:dinner|date|restaurant|cocktail)\b/i, name: "dinner", style: "smart casual", advice: "Smart casual works almost everywhere: dark colors, one good jacket, real shoes." },
  { test: /\b(?:club|nightclub|party)\b/i, name: "a party", style: "party going out", advice: "One statement piece, keep the rest simple." },
  { test: /\b(?:concert|gig|festival)\b/i, name: "a show", style: "concert", advice: "Comfortable boots, layers you can tie around your waist." },
  { test: /\b(?:gym|workout|running|training)\b/i, name: "training", style: "athletic workout", advice: "Fabric that dries fast, shoes for the actual sport." },
  { test: /\b(?:beach|pool|resort)\b/i, name: "the beach", style: "summer beach", advice: "Linen or cotton, light colors, something to cover up with." },
];

const NOUNS: Record<"masculine" | "feminine" | "any", [Garment, string][]> = {
  masculine: [["top", "shirt"], ["outerwear", "jacket"], ["bottom", "pants"], ["shoes", "shoes"]],
  feminine: [["dress", "dress"], ["top", "top"], ["bottom", "pants"], ["outerwear", "jacket"], ["shoes", "shoes"]],
  any: [["top", "shirt"], ["outerwear", "jacket"], ["bottom", "pants"], ["shoes", "shoes"]],
};
const NOUN_FOR: Partial<Record<Garment, string>> = { top: "shirt", bottom: "pants", dress: "dress", shoes: "shoes", bag: "bag", accessory: "accessory", outerwear: "jacket" };

/** What sits well next to a color. Common stylist pairings, strongest first. */
const PAIRINGS: Record<string, string[]> = {
  black: ["grey", "white", "burgundy"], white: ["navy", "black", "beige"], navy: ["white", "grey", "beige"],
  blue: ["white", "grey", "brown"], denim: ["white", "black", "brown"], grey: ["black", "white", "navy"], gray: ["black", "white", "navy"],
  brown: ["cream", "navy", "olive"], beige: ["navy", "white", "brown"], cream: ["brown", "navy", "olive"], khaki: ["navy", "white", "olive"],
  red: ["black", "navy", "white"], burgundy: ["grey", "navy", "black"], green: ["beige", "white", "brown"], olive: ["black", "cream", "brown"],
  pink: ["grey", "navy", "white"], purple: ["grey", "black", "white"], yellow: ["navy", "grey", "white"], orange: ["navy", "white", "olive"],
  gold: ["black", "navy", "white"], silver: ["black", "navy", "grey"],
};

/** Colors that work for trousers and shoes; a pairing color outside these is kept for tops and jackets. */
const SLOT_COLORS: Partial<Record<Garment, string[]>> = {
  bottom: ["black", "navy", "grey", "denim", "khaki", "beige", "olive", "brown"],
  shoes: ["black", "brown", "white"],
};

/** One search per garment: a pairing color the garment can carry, each color used once. */
function pieceQueries(slots: [Garment, string][], pair: string[] | undefined): string[] {
  const taken = new Set<string>();
  return slots.map(([category, noun]) => {
    const allowed = SLOT_COLORS[category];
    const color = (pair ?? []).find((c) => !taken.has(c) && (!allowed || allowed.includes(c))) ?? (pair ? allowed?.[0] ?? pair[0] : undefined);
    if (color) taken.add(color);
    return `${color ?? "casual"} ${noun}`;
  });
}

// ---------- searching ----------

const MODEL = /^(\d{3,4})[a-z]?$/;
export const NOTHING = "I searched and found nothing new for that. Try other words: a garment (jacket, boots), a band, a color or a price.";

/** The color asked for first, then items that name no color, then other colors. */
export function rankByColor(found: Item[], colors: string[]): Item[] {
  if (colors.length === 0) return found;
  const tier = (item: Item) => {
    const name = item.name.toLowerCase();
    if (colors.some((c) => name.includes(c))) return 0;
    return extractColorTerms(name).length === 0 ? 1 : 2;
  };
  return found.map((item, i) => ({ item, i, t: tier(item) })).sort((a, b) => a.t - b.t || a.i - b.i).map((x) => x.item);
}

interface Search { audience: Audience; forKids: boolean; prices: ReturnType<typeof priceBounds>; used: Set<string>; fit?: FitContext | null; colors?: string[] }

const forShopper = (items: Item[], s: Search) => s.forKids ? items : items.filter((item) => !KIDS.test(item.name));

/** Search order, nudged by the fit profile; items already shown are left out. */
function choose(found: Item[], s: Search, count: number): Item[] {
  const picks = rankByColor(forShopper(found, s), s.colors ?? [])
    .filter((item) => !s.used.has(item.id))
    .map((item, i) => {
      const fit = hasFitSignal(s.fit) ? scoreFit(deriveFitTags(`${item.name} ${item.about}`), s.fit) : null;
      return { item: fit && fit.score > 0 && fit.reasons[0] ? { ...item, fitNote: fit.reasons[0] } : item, rank: i - (fit?.score ?? 0) };
    })
    .sort((a, b) => a.rank - b.rank)
    .slice(0, count)
    .map((x) => x.item);
  picks.forEach((item) => s.used.add(item.id));
  return picks;
}

/** One rail per garment, searched side by side. */
async function searchLook(pieces: { label: string; query: string }[], s: Search, requestedSize?: string): Promise<Rail[]> {
  const results = await Promise.allSettled(pieces.map(({ query }) => searchShops({ query, audience: s.audience, requestedSize, ...s.prices })));
  if (results.every((r) => r.status === "rejected")) throw new ShopError("no search answered");
  return results
    .map((r, i) => ({ label: pieces[i].label, items: r.status === "fulfilled" ? choose(r.value, s, 5) : [] }))
    .filter((rail) => rail.items.length > 0);
}

const LABELS: Record<Garment, string> = { top: "Top", outerwear: "Jacket", bottom: "Pants", dress: "Dress", shoes: "Shoes", bag: "Bag", accessory: "Accessories", unknown: "Found in stores" };
const CLOSET = /\b(my wardrobe|my closet|what (?:do )?i (?:own|have)|do i (?:own|have)|pieces? i (?:own|have))\b/i;
const single = (label: string, items: Item[]): Rail[] => (items.length ? [{ label, items }] : []);

function mostCommon<T extends string>(values: T[]): T | undefined {
  const counts = new Map<T, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  return Array.from(counts).sort((a, b) => b[1] - a[1])[0]?.[0];
}

export async function answerByRules(r: Pick<Request, "message" | "photo" | "photoIntent" | "past" | "fit" | "closet" | "used"> & { audience?: ProfileAudience }): Promise<{ reply: string; rails: Rail[] }> {
  const { closet } = r;
  const earlier = r.past.map((p: Past) => p.ask).filter(Boolean).reverse(); // newest first
  const message = r.photo ? r.message : priorOutfit(r.message, earlier)?.subject ?? r.message;
  const shownNames = r.past.flatMap((p) => p.shown);
  const spoken = [message, ...earlier].map(detectAudience).find((a) => a !== "any");
  const audience: Audience = spoken ?? r.audience ?? "any";
  const colors = extractColorTerms(message);
  const garment = detectAnchorCategory(message);
  const goesWith = GOES_WITH.test(message);
  const occasion = OCCASIONS.find((o) => o.test.test(message));
  const forKids = [message, ...earlier].some((ask) => FOR_KIDS.test(ask));
  const s: Search = { audience, forKids, prices: itemPrices(message), used: new Set(r.used), fit: mergeFit(r.fit, detectFitMention(message)) };
  const narrow = audience === "any" ? " Say men's or women's and I'll narrow it down." : "";
  const complement = (category: Garment) => NOUNS[audience].filter(([c]) => c !== category && !(c === "dress" || (category === "dress" && (c === "top" || c === "bottom"))));
  const look = (slots: [Garment, string][], queries: string[]) => searchLook(slots.map(([c], i) => ({ label: LABELS[c], query: queries[i] })), s);

  // 1. A photo and no AI to look at it. A photo of a person would match nonsense, so words come first
  if (r.photo && !goesWith && !LIKE_THIS.test(message) && (garment !== "unknown" || occasion || topicWords(message).length > 0)) {
    const found = await answerByRules({ ...r, photo: undefined });
    return { ...found, reply: `I can't look at photos right now, so I went by your words. ${found.reply}` };
  }
  // The store search recognises the garment by what looks like it
  if (r.photo) {
    // Exclude children's listings before they can influence the inferred garment or color.
    const similar = forShopper(await searchShops({ image: r.photo, audience, ...s.prices }), s);
    if (similar.length === 0) return { reply: "I could not match anything to that photo. Try one with just the garment, laid flat or hanging.", rails: [] };
    const category = garment !== "unknown" ? garment : mostCommon(similar.map((o) => detectAnchorCategory(o.name)).filter((c) => c !== "unknown")) ?? "unknown";
    if (LIKE_THIS.test(message) || !goesWith || category === "unknown") {
      return { reply: `These are the closest matches I found. Ask "what goes with this?" for pieces to wear with it.${narrow}`, rails: single("Looks like your photo", choose(similar, s, MAX_CARDS)) };
    }
    const color = colors[0] ?? mostCommon(similar.flatMap((o) => extractColorTerms(o.name)));
    const pair = color ? PAIRINGS[color] : undefined;
    const slots = complement(category);
    return {
      reply: `That looks like ${color ? `a ${color} ` : "a "}${NOUN_FOR[category]}. ${pair ? `It goes with ${pair.join(", ")}.` : ""} If I read it wrong, tell me what it is.${narrow}`,
      rails: await look(slots, pieceQueries(slots, pair)),
    };
  }

  // 2. The shopper's own clothes
  if (CLOSET.test(message)) {
    if (closet.length === 0) return { reply: "Your closet is empty. Add photos of your clothes on the Closet page and I can work with them.", rails: [] };
    const mine = closet.filter((w) => {
      const kind = detectAnchorCategory(w.name);
      return (goesWith && garment !== "unknown" ? kind !== garment : garment === "unknown" || kind === garment) && (goesWith || colors.length === 0 || extractColorTerms(w.name).some((c) => colors.includes(c)));
    });
    return mine.length > 0
      ? { reply: `From your closet (${mine.length}):`, rails: single("From your closet", mine.slice(0, 12)) }
      : { reply: `Nothing in your closet matches that. I go by the name of each piece, so put the color and type in it, like "Black leather jacket".`, rails: [] };
  }

  const requested = requestedSeparates(message);
  if (requested.length && (r.photoIntent || requested.length > 1 || hosiery.test(message))) {
    const rails = await searchLook(requested, s, requested.length === 1 ? singleSize(message) : undefined);
    if (!rails.length) return { rails, reply: NOTHING };
    const found = missingSeparate(requested, rails) || "Here are the pieces I found.";
    return { rails, reply: found + " Compare the listed sizes with the store’s size chart." };
  }
  if (/\bwhat size\b|\bmy size\b/i.test(message)) {
    return { reply: "Sizes differ by store, so I will not guess. Open the item, use that store's size chart, and compare it with your numbers on My fit.", rails: [] };
  }
  if (OFF_TOPIC.test(message) && garment === "unknown") return { reply: "I only do clothes. Tell me what you want to wear, or where you are going.", rails: [] };

  // 3. "What goes with X"
  const aboutColor = /\bcolou?rs?\b/i.test(message) && colors.length > 0;
  if ((goesWith || aboutColor) && !/\b(own|have)\b/i.test(message)) {
    const pair = colors[0] ? PAIRINGS[colors[0]] : undefined;
    if (garment === "unknown" && !pair) return { reply: 'With what? Name the piece, like "black leather jacket", or attach a photo of it.', rails: [] };
    const slots = garment === "unknown" ? NOUNS[audience].filter(([c]) => c !== "dress") : complement(garment);
    const lead = pair ? `${colors[0][0].toUpperCase()}${colors[0].slice(1)} goes with ${pair.join(", ")}.` : "Keep the rest simple and let that piece lead.";
    return { reply: `${lead}${narrow}`, rails: await look(slots, pieceQueries(slots, pair)) };
  }

  // 4. An occasion ("dinner Saturday", "too casual for a wedding?")
  if (occasion && garment === "unknown") {
    const theme = [...topicWords(message).filter((w) => !occasion.test.test(w) && !/^(casual|smart|formal|code|mean)$/.test(w)).slice(0, 3), occasion.style].join(" ");
    const slots = NOUNS[audience].slice(0, 4);
    return { reply: `For ${occasion.name}: ${occasion.advice}${narrow}`, rails: await look(slots, slots.map(([, noun]) => `${theme} ${noun}`)) };
  }

  // 5. Anything else: search the shopper's own words
  const spelled = readNamedProduct(message, garment !== "unknown");
  let named = spelled.named;
  let topic = topicWords(spelled.text);
  const rejected = REJECTS.test(message);
  const previous = previousItemRequest(message, earlier);
  if (previous) {
    const before = readNamedProduct(previous.subject, detectAnchorCategory(previous.subject) !== "unknown");
    named ??= before.named;
    const found = (w: string) => shownNames.some((name) => name.includes(w.match(MODEL)?.[1] ?? w));
    // Keep the most recent color, dropping a superseded one from the original query.
    topic = [...previous.color, ...topicWords(before.text).filter((w) =>
      !(previous.color.length && extractColorTerms(w).length) &&
      !(before.named && MODEL.test(w) && shownNames.length > 0 && !found(w)))];
    if (previous.limit && s.prices.minPriceCents === undefined && s.prices.maxPriceCents === undefined) s.prices = itemPrices(previous.limit);
  }
  // "boots" right after "heavy metal": the style still counts
  if (!named && topic.length > 0 && topic.every((w) => detectAnchorCategory(w) !== "unknown" || extractColorTerms(w).length > 0) && !previous && earlier[0]) {
    const style = readNamedProduct(earlier[0], false);
    if (!style.named && detectAnchorCategory(earlier[0]) === "unknown") topic = [...topicWords(style.text).filter((w) => !topic.includes(w)), ...topic];
  }
  // This path reads English words only; saying so beats "tell me a garment" to someone who just did, in Russian
  if (topic.length === 0 && /\p{L}/u.test(message) && !/[a-z]{2}/i.test(message)) {
    return { reply: "Right now I can only read English. Try again in English, or come back a little later.", rails: [] };
  }
  if (topic.length === 0 || (OPEN_QUESTION.test(message) && garment === "unknown" && !rejected)) {
    return { reply: "Tell me a garment, a brand, a style or where you are going, and I'll search the stores.", rails: [] };
  }

  const words = topic.slice(0, 8).join(" ");
  const wanted = garment !== "unknown" ? garment : detectAnchorCategory(words);
  s.colors = extractColorTerms(words);
  const kind = garment === "unknown" ? named?.category : undefined;
  let rails: Rail[];
  if (kind || wanted !== "unknown") {
    const found = await searchShops({ query: words, audience, ...s.prices, requestedSize: singleSize(message) ?? previous?.requestedSize, limit: 20 });
    rails = single(LABELS[kind ?? wanted], choose(found.filter((o) => !kind || [kind, "unknown"].includes(detectAnchorCategory(o.name))), s, MAX_CARDS));
  } else {
    const slots = NOUNS[audience].slice(0, 4);
    rails = await look(slots, slots.map(([, noun]) => `${words} ${noun}`));
  }
  if (rails.length === 0) return { reply: NOTHING, rails };
  const lead = rejected ? "Fair enough, those were off. A different set" : MORE.test(message) ? "More" : "Here's what stores have";
  const { minPriceCents: min, maxPriceCents: max } = s.prices;
  const cap = min && max ? ` from $${min / 100} to $${max / 100}` : min ? ` from $${min / 100}` : max ? ` under $${max / 100}` : "";
  // A model number that no result carries: say so instead of passing off something else
  const model = named && topic.map((w) => w.match(MODEL)?.[1]).find(Boolean);
  const missing = model && !rails.some((rail) => rail.items.some((o) => o.name.includes(model))) ? ` I found nothing numbered "${model}", so these are the closest.${named?.models ? ` ${named.models}` : ""}` : "";
  return { reply: `${lead} for "${words}"${cap}.${missing}${narrow}`, rails };
}

// ---------- My fit ----------

/** Cuts worth searching for, by garment. Only cuts that suit the profile are used. */
const CUTS: Record<"masculine" | "feminine", Partial<Record<Garment, Record<string, string>>>> = {
  feminine: {
    top: { wrap: "wrap top", "v-neck": "v-neck top", peplum: "peplum top", "boat-neck": "boat neck top", "scoop-neck": "scoop neck top", fitted: "fitted top", relaxed: "relaxed top" },
    bottom: { "a-line": "a-line skirt", "wide-leg": "wide leg trousers", bootcut: "bootcut jeans", "straight-leg": "straight leg jeans", pencil: "pencil skirt", pleated: "pleated skirt", "high-rise": "high rise jeans" },
    dress: { wrap: "wrap dress", "fit-and-flare": "fit and flare dress", "a-line": "a-line dress", sheath: "sheath dress", empire: "empire waist dress", shift: "shift dress", maxi: "maxi dress" },
    outerwear: { structured: "structured blazer", belted: "belted coat", cropped: "cropped jacket", longline: "longline coat" },
  },
  masculine: {
    top: { "v-neck": "v-neck sweater", fitted: "fitted shirt", structured: "tailored shirt", relaxed: "relaxed fit shirt", "crew-neck": "crew neck sweater" },
    bottom: { "straight-leg": "straight leg jeans", bootcut: "bootcut jeans", slim: "slim trousers", "wide-leg": "wide leg trousers", "high-rise": "high rise trousers" },
    outerwear: { structured: "structured blazer", longline: "longline coat", cropped: "cropped jacket", belted: "belted coat" },
  },
};


/** Rails of store pieces whose own words name a cut that suits the profile. */
export async function railsForFit(fit: FitContext, audience: ProfileAudience): Promise<Rail[]> {
  if (!hasFitSignal(fit)) return [];
  const sets = CUTS[audience === "masculine" ? "masculine" : "feminine"]; // "both" reads as women's everywhere: fit.ts and ideas.ts do the same
  const searches = (Object.entries(sets) as [Garment, Record<string, string>][]).flatMap(([category, cuts]) =>
    Object.entries(cuts)
      .map(([tag, query]) => ({ category, query, score: scoreFit([tag], fit).score }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 1),
  );
  if (searches.length === 0) return [];
  const results = await Promise.allSettled(searches.map((x) => searchShops({ query: fit.large ? `${audience === "masculine" ? "big and tall" : "plus size"} ${x.query}` : x.query, audience, limit: 20 })));
  if (results.every((r) => r.status === "rejected")) throw new ShopError("no search answered");
  return results
    .map((r, i) => ({
      label: searches[i].query[0].toUpperCase() + searches[i].query.slice(1),
      items: (r.status === "fulfilled" ? r.value : [])
        .map((item) => ({ item, f: scoreFit(deriveFitTags(`${item.name} ${item.about}`), fit, searches[i].category === "bottom") }))
        .filter((x) => x.f.score > 0)
        .slice(0, 6)
        .map(({ item, f }) => ({ ...item, fitNote: f.reasons[0] })),
    }))
    .filter((rail) => rail.items.length > 0);
}
