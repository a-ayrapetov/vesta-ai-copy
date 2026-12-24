/**
 * The stylist that works without an AI key: reads what the shopper typed, works
 * out what to look for, and searches real stores (shopSearch.ts).
 *
 * It keeps the shopper's own words. "Heavy metal vibes" is searched as heavy
 * metal, not mapped onto a fixed list of styles. It remembers the topic of the
 * chat, never shows the same item twice in one chat, and says so when it has
 * nothing instead of filling the space.
 *
 * Returns null for messages it should not answer (small talk, general questions);
 * the caller falls through to the older replies.
 */
import sharp from "sharp";
import type { Message, WardrobeItem } from "@shared/schema";
import type { FitContext, ProfileAudience } from "@shared/bodyProfile";
import type { FashionOutfit } from "../../client/src/lib/types";
import { deriveFitTags, hasFitSignal, scoreFit } from "./fitStyling";
import { detectAnchorCategory, detectAudience, extractColorTerms, type FashionAudience, type GarmentCategory } from "./fashionIntent";
import { searchShops, ShopSearchError } from "./shopSearch";
import { readNamedProduct } from "./namedProducts";
import type { SearchPlan } from "./searchPlan";
import { mentionsWardrobe, wardrobeItemToOutfit } from "./wardrobe";

export interface StylistReply { message: string; outfits: FashionOutfit[] }
export interface StylistInput {
  message: string;
  history?: Message[];
  imageData?: string;
  wardrobe?: WardrobeItem[];
  fit?: FitContext | null;
  profileAudience?: ProfileAudience;
  /** What Claude decided to search for, when a key is set. */
  plan?: SearchPlan | null;
}

const MAX_CARDS = 8;

// ---------- reading the message ----------

/** Phrases that carry no search meaning as a whole ("back to my roots" is not about roots). */
const IDIOMS = /\b(get(ting)?\s+)?back to my roots\b|\b(kind|type|sort) of\b|\byou know\b|\bwhat about\b|\bhow about\b/gi;
const FILLER = new Set(
  `wnt wan wana wanna gimme pls plz lookin iwant a an and are as at be been but by can could did do does for from get getting give gave go goes going got had has have having he her here hers hey hi him his how i i'd i'll i'm i've if in into is it it's its just know let like likes looking look looks love make maybe me mine more much my need needs new nice no not now of off ok okay on one only or our out over please really s she should show so some something sort still suggest suggestion suggestions than thank thanks that that's the their them then there these they thing things think this those to too try up us use used very want wanted wants was we well were help hello what what's when where which who why will with work would yes you your you're
  asked ask told tell said say find search recommend recommendation ideas idea options option any anything everything all other others another different else again same exact exactly instead better
  vibe vibes style styles styled clothes clothing clothe piece pieces item items stuff outfit outfits wear wearing garment garments apparel fashion fashionable wardrobe dressed attire gear fit fits
  men men's mens man male guy guys women women's womens woman female lady ladies girl girls boy boys masculine feminine
  today tonight tomorrow monday tuesday wednesday thursday friday saturday sunday weekend week month night evening morning day time event
  under below less than max maximum budget cheap cheaper dollars bucks usd about around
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
  const words: string[] = text
    .toLowerCase()
    .replace(IDIOMS, " ")
    .replace(/\$\s*\d+(\.\d+)?|\b\d+\s*(dollars|bucks|usd)\b|\b(under|below|max)\s*\d+/g, " ")
    .replace(/’/g, "'")
    .match(/[a-z0-9][a-z0-9'&-]*/g) ?? ([] as string[]);
  return words.filter((w, i) => !FILLER.has(w) && w.length > 1 && words.indexOf(w) === i);
}

function maxPrice(text: string): number | undefined {
  const m = text.match(/\b(?:under|below|less than|max(?:imum)?|up to|budget(?: of| is)?)\s*\$?\s*(\d{1,5})\b/i) ?? text.match(/\$\s*(\d{1,5})\s*(?:or less|max|budget)/i);
  return m ? Number(m[1]) * 100 : undefined;
}

interface Occasion { test: RegExp; name: string; style: string; advice: string }
const OCCASIONS: Occasion[] = [
  { test: /\bfuneral|memorial\b/i, name: "a funeral", style: "black formal", advice: "Dark, plain and covered. No logos, no bright colors." },
  { test: /\bwedding\b/i, name: "a wedding", style: "formal wedding guest", advice: "Dress up unless the invitation says otherwise. Skip white, jeans and sneakers." },
  { test: /\bblack tie|gala\b/i, name: "black tie", style: "black tie formal", advice: "Tuxedo or dark suit, or a long gown." },
  { test: /\binterview\b/i, name: "an interview", style: "business professional", advice: "One step dressier than the office you are walking into. Plain colors, clean shoes." },
  { test: /\boffice|business|meeting|professional\b/i, name: "work", style: "business casual", advice: "Tailored pieces in plain colors." },
  { test: /\bsmart casual\b/i, name: "smart casual", style: "smart casual", advice: "Between a suit and jeans: a proper shirt or knit, dark trousers or clean dark jeans, real shoes." },
  { test: /\bdinner|date|restaurant|cocktail\b/i, name: "dinner", style: "smart casual", advice: "Smart casual works almost everywhere: dark colors, one good jacket, real shoes." },
  { test: /\bclub|nightclub|party\b/i, name: "a party", style: "party going out", advice: "One statement piece, keep the rest simple." },
  { test: /\bconcert|gig|festival\b/i, name: "a show", style: "concert", advice: "Comfortable boots, layers you can tie around your waist." },
  { test: /\bgym|workout|running|training\b/i, name: "training", style: "athletic workout", advice: "Fabric that dries fast, shoes for the actual sport." },
  { test: /\bbeach|pool|resort\b/i, name: "the beach", style: "summer beach", advice: "Linen or cotton, light colors, something to cover up with." },
];

const NOUNS: Record<"masculine" | "feminine" | "any", [GarmentCategory, string][]> = {
  masculine: [["top", "shirt"], ["outerwear", "jacket"], ["bottom", "pants"], ["shoes", "shoes"]],
  feminine: [["dress", "dress"], ["top", "top"], ["bottom", "pants"], ["outerwear", "jacket"], ["shoes", "shoes"]],
  any: [["top", "shirt"], ["outerwear", "jacket"], ["bottom", "pants"], ["shoes", "shoes"]],
};
const NOUN_FOR: Partial<Record<GarmentCategory, string>> = { top: "shirt", bottom: "pants", dress: "dress", shoes: "shoes", bag: "bag", accessory: "accessory", outerwear: "jacket" };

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
const SLOT_COLORS: Partial<Record<GarmentCategory, string[]>> = {
  bottom: ["black", "navy", "grey", "denim", "khaki", "beige", "olive", "brown"],
  shoes: ["black", "brown", "white"],
};

/** One search per garment: a pairing color the garment can carry, each color used once. */
function pieceQueries(slots: [GarmentCategory, string][], pair: string[] | undefined): string[] {
  const taken = new Set<string>();
  return slots.map(([category, noun]) => {
    const allowed = SLOT_COLORS[category];
    const color = (pair ?? []).find((c) => !taken.has(c) && (!allowed || allowed.includes(c))) ?? (pair ? allowed?.[0] ?? pair[0] : undefined);
    if (color) taken.add(color);
    return `${color ?? "casual"} ${noun}`;
  });
}

// ---------- searching ----------

const shownIds = (history: Message[]): Set<string> =>
  new Set(
    history
      .filter((m) => m.role === "assistant")
      .flatMap((m): string[] => Array.from(m.content.match(/\bshop-[A-Za-z0-9]+/g) ?? [])),
  );

/** Search order, nudged by the shopper's fit profile; items already shown are left out. */
function choose(found: FashionOutfit[], used: Set<string>, count: number, fit?: FitContext | null): FashionOutfit[] {
  const picks = found
    .filter((o) => !used.has(o.id))
    .map((o, i) => {
      const s = hasFitSignal(fit) ? scoreFit(deriveFitTags(`${o.name} ${o.description}`), fit) : null;
      return { o: s && s.score > 0 && s.reasons[0] ? { ...o, fitNote: s.reasons[0] } : o, rank: i - (s?.score ?? 0) };
    })
    .sort((a, b) => a.rank - b.rank)
    .slice(0, count)
    .map((x) => x.o);
  picks.forEach((o) => used.add(o.id));
  return picks;
}

const MODEL = /^(\d{3,4})[a-z]?$/;
/** True when a product card in an earlier reply carries this model number in its name. */
const nameHas = (reply: string, word: string) =>
  Array.from(reply.matchAll(/"name"\s*:\s*"([^"]*)"/g)).some((m) => m[1].includes(word.match(MODEL)?.[1] ?? word));

/** The color asked for first, then items that name no color, then other colors. */
export function rankByColor(found: FashionOutfit[], colors: string[]): FashionOutfit[] {
  if (colors.length === 0) return found;
  const tier = (o: FashionOutfit) => {
    const name = o.name.toLowerCase();
    if (colors.some((c) => name.includes(c))) return 0;
    return extractColorTerms(name).length === 0 ? 1 : 2;
  };
  return found.map((o, i) => ({ o, i, t: tier(o) })).sort((a, b) => a.t - b.t || a.i - b.i).map((x) => x.o);
}

interface Search { audience: FashionAudience; maxPriceCents?: number; used: Set<string>; fit?: FitContext | null; colors?: string[] }

/** One search, two pages deep, so there is enough to put the right color first. */
async function searchOne(query: string, s: Search, keep: (o: FashionOutfit) => boolean = () => true): Promise<FashionOutfit[]> {
  const found = await searchShops({ query, audience: s.audience, maxPriceCents: s.maxPriceCents, limit: 20 });
  return choose(rankByColor(found.filter(keep), s.colors ?? []), s.used, MAX_CARDS, s.fit);
}

/** One search per garment, side by side, then dealt out so the first row is a whole look. */
async function searchLook(queries: string[], s: Search): Promise<FashionOutfit[]> {
  const results = await Promise.allSettled(queries.map((query) => searchShops({ query, audience: s.audience, maxPriceCents: s.maxPriceCents })));
  if (results.every((r) => r.status === "rejected")) throw new ShopSearchError("no search answered");
  const each = Math.max(1, Math.ceil(MAX_CARDS / queries.length));
  const columns = results.map((r) => (r.status === "fulfilled" ? choose(rankByColor(r.value, s.colors ?? []), s.used, each, s.fit) : []));
  const dealt: FashionOutfit[] = [];
  for (let i = 0; i < each; i++) for (const column of columns) if (column[i]) dealt.push(column[i]);
  return dealt.slice(0, MAX_CARDS);
}

function mostCommon<T extends string>(values: T[]): T | undefined {
  const counts = new Map<T, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  return Array.from(counts).sort((a, b) => b[1] - a[1])[0]?.[0];
}

/** A phone photo is several megabytes; the store search needs far less. Null when it is not an image. */
async function shrinkImage(imageData: string): Promise<{ contentType: string; base64: string } | null> {
  try {
    const comma = imageData.startsWith("data:") ? imageData.indexOf(",") : -1;
    const small = await sharp(Buffer.from(imageData.slice(comma + 1), "base64"))
      .rotate()
      .resize(768, 768, { fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 85 })
      .toBuffer();
    return { contentType: "image/jpeg", base64: small.toString("base64") };
  } catch {
    return null;
  }
}

const NOTHING = "I searched and found nothing new for that. Try other words: a garment (jacket, boots), a band, a color or a price.";

export async function stylistReply(input: StylistInput): Promise<StylistReply | null> {
  try {
    return await answer(input);
  } catch (error) {
    if (!(error instanceof ShopSearchError)) throw error;
    return { message: "The store search is not answering right now, so I have nothing real to show you. Try again in a minute.", outfits: [] };
  }
}

async function answer({ message, history = [], imageData, wardrobe = [], fit, profileAudience = "any", plan }: StylistInput): Promise<StylistReply | null> {
  const earlier = history.filter((m) => m.role === "user").map((m) => m.content).filter(Boolean).reverse(); // newest first
  const spoken = [message, ...earlier].map(detectAudience).find((a) => a !== "any");
  const audience: FashionAudience = spoken ?? profileAudience;
  const used = shownIds(history);
  const colors = extractColorTerms(message);
  const garment = detectAnchorCategory(message);
  const goesWith = GOES_WITH.test(message);
  const occasion = OCCASIONS.find((o) => o.test.test(message));
  const s: Search = { audience, maxPriceCents: maxPrice(message), used, fit };
  const narrow = audience === "any" ? " Say men's or women's and I'll narrow it down." : "";
  const complement = (category: GarmentCategory) => NOUNS[audience].filter(([c]) => c !== category && !(c === "dress" || (category === "dress" && (c === "top" || c === "bottom"))));

  // 1. A photo: the store search recognises the garment by what looks like it
  if (imageData) {
    const image = await shrinkImage(imageData);
    if (!image) return { message: "I could not open that image. Use a JPEG, PNG or WebP photo.", outfits: [] };
    const similar = await searchShops({ image, audience });
    if (similar.length === 0) return { message: "I could not match anything to that photo. Try one with just the garment, laid flat or hanging.", outfits: [] };
    const category = garment !== "unknown" ? garment : mostCommon(similar.map((o) => detectAnchorCategory(o.name)).filter((c) => c !== "unknown")) ?? "unknown";
    if (LIKE_THIS.test(message) || !goesWith || category === "unknown") {
      return {
        message: `These are the closest matches I found in stores. Ask "what goes with this?" for pieces to wear with it.${narrow}`,
        outfits: choose(similar, used, MAX_CARDS, fit),
      };
    }
    const color = colors[0] ?? mostCommon(similar.flatMap((o) => extractColorTerms(o.name)));
    const pair = color ? PAIRINGS[color] : undefined;
    const outfits = await searchLook(pieceQueries(complement(category), pair), s);
    return { message: `That looks like ${color ? `a ${color} ` : "a "}${NOUN_FOR[category]}. ${pair ? `It goes with ${pair.join(", ")}.` : ""} If I read it wrong, tell me what it is.${narrow}`, outfits };
  }

  // 2. The shopper's own clothes
  if (mentionsWardrobe(message)) {
    if (wardrobe.length === 0) return { message: "Your wardrobe is empty. Add photos of your clothes on the Wardrobe page and I can work with them.", outfits: [] };
    const colorsOf = (w: WardrobeItem) => [...(w.colors ?? []), ...extractColorTerms(w.title)];
    const mine = wardrobe.filter(
      (w) =>
        (goesWith && garment !== "unknown" ? w.category !== garment : garment === "unknown" || w.category === garment) &&
        (goesWith || colors.length === 0 || colorsOf(w).some((c) => colors.includes(c))),
    );
    const outfits = mine.slice(0, MAX_CARDS).map(wardrobeItemToOutfit);
    return outfits.length > 0
      ? { message: `From your wardrobe (${mine.length}):`, outfits }
      : { message: `Nothing in your wardrobe matches that. I go by the name you gave each piece, so put the color and type in it, like "Black leather jacket".`, outfits: [] };
  }

  // Claude chose the searches: run them as they are
  if (plan) {
    if (plan.searches.length === 0) return null;
    const p: Search = {
      audience: plan.audience !== "any" ? plan.audience : audience,
      maxPriceCents: plan.maxPriceUsd ? Math.round(plan.maxPriceUsd * 100) : s.maxPriceCents,
      used, fit, colors: plan.colors,
    };
    const outfits = plan.searches.length === 1 ? await searchOne(plan.searches[0], p) : await searchLook(plan.searches, p);
    return outfits.length > 0 ? { message: "Here's what stores have.", outfits } : { message: NOTHING, outfits };
  }

  if (OFF_TOPIC.test(message) && garment === "unknown") return null;
  if (/\bwhat size\b|\bmy size\b/i.test(message)) {
    return { message: "Sizes differ by store, so I will not guess. Open the item, use that store's size chart, and compare it with the measurements on your My Fit page.", outfits: [] };
  }

  // 3. "What goes with X"
  const aboutColor = /\bcolou?rs?\b/i.test(message) && colors.length > 0;
  if ((goesWith || aboutColor) && !/\b(own|have)\b/i.test(message)) {
    const pair = colors[0] ? PAIRINGS[colors[0]] : undefined;
    if (garment === "unknown" && !pair) return { message: "With what? Name the piece, like \"black leather jacket\", or attach a photo of it.", outfits: [] };
    const slots = garment === "unknown" ? NOUNS[audience].filter(([c]) => c !== "dress") : complement(garment);
    const outfits = await searchLook(pieceQueries(slots, pair), s);
    const lead = pair ? `${colors[0][0].toUpperCase()}${colors[0].slice(1)} goes with ${pair.join(", ")}.` : "Keep the rest simple and let that piece lead.";
    return { message: `${lead} Pieces to build around it:${narrow}`, outfits };
  }

  // 4. An occasion ("dinner Saturday", "too casual for a wedding?")
  if (occasion && garment === "unknown") {
    const theme = [...topicWords(message).filter((w) => !occasion.test.test(w) && !/^(casual|smart|formal|code|mean)$/.test(w)).slice(0, 3), occasion.style].join(" ");
    const outfits = await searchLook(NOUNS[audience].slice(0, 4).map(([, noun]) => `${theme} ${noun}`), s);
    return { message: `For ${occasion.name}: ${occasion.advice}${narrow}`, outfits };
  }

  // 5. Anything else: search the shopper's own words
  const spelled = readNamedProduct(message, garment !== "unknown");
  let named = spelled.named;
  let topic = topicWords(spelled.text);
  const rejected = REJECTS.test(message);
  const follows = rejected || MORE.test(message) || topic.every((w) => extractColorTerms(w).length > 0); // true for an empty topic too
  if (follows && topic.filter((w) => extractColorTerms(w).length === 0).length === 0) {
    // "more", "men's", "in black", "under $50": keep talking about the last thing asked for
    const last = earlier.find((t) => topicWords(t).length > 0);
    if (last) {
      const before = readNamedProduct(last, detectAnchorCategory(last) !== "unknown");
      named ??= before.named;
      // A model number that found nothing the first time is not searched again
      topic = [...topic, ...topicWords(before.text).filter((w) => !topic.includes(w) && !(before.named && MODEL.test(w) && !history.some((m) => m.role === "assistant" && nameHas(m.content, w))))];
      s.maxPriceCents ??= maxPrice(last);
    }
  }
  // "boots" right after "heavy metal": the style still counts
  if (!named && topic.length > 0 && topic.every((w) => detectAnchorCategory(w) !== "unknown" || extractColorTerms(w).length > 0) && earlier[0]) {
    const style = readNamedProduct(earlier[0], false);
    if (!style.named && detectAnchorCategory(earlier[0]) === "unknown") topic = [...topicWords(style.text).filter((w) => !topic.includes(w)), ...topic];
  }
  if (topic.length === 0) return null;
  if (OPEN_QUESTION.test(message) && garment === "unknown" && !rejected) return null;

  const words = topic.slice(0, 8).join(" ");
  const wanted = garment !== "unknown" ? garment : detectAnchorCategory(words);
  s.colors = extractColorTerms(words);
  const kind = garment === "unknown" ? named?.category : undefined;
  const outfits =
    kind || wanted !== "unknown"
      ? await searchOne(words, s, (o) => !kind || [kind, "unknown"].includes(detectAnchorCategory(o.name)))
      : await searchLook(NOUNS[audience].slice(0, 4).map(([, noun]) => `${words} ${noun}`), s);
  if (outfits.length === 0) return { message: NOTHING, outfits };
  const lead = rejected ? "Fair enough, those were off. A different set" : MORE.test(message) ? "More" : "Here's what stores have";
  const cap = s.maxPriceCents ? ` under $${s.maxPriceCents / 100}` : "";
  // A model number that no result carries: say so instead of passing off something else
  const model = named && topic.map((w) => w.match(MODEL)?.[1]).find(Boolean);
  const missing = model && !outfits.some((o) => o.name.includes(model)) ? ` I found nothing numbered "${model}", so these are the closest.${named?.models ? ` ${named.models}` : ""}` : "";
  return { message: `${lead} for "${words}"${cap}.${missing}${narrow}`, outfits };
}

// ---------- My Fit page ----------

/** Cuts worth searching for, by garment. Only cuts that suit the profile are used. */
const CUTS: Record<"masculine" | "feminine", Partial<Record<GarmentCategory, Record<string, string>>>> = {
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

export interface ShopFitPick extends FashionOutfit { category: GarmentCategory; fitReasons: string[]; fitTags: string[] }

/** Store pieces whose title or description really names a cut that suits the profile. */
export async function shopPicksForFit(fit: FitContext, audience: ProfileAudience, limit: number, category?: string): Promise<ShopFitPick[]> {
  if (!hasFitSignal(fit)) return [];
  const sets = CUTS[audience === "feminine" ? "feminine" : "masculine"];
  const searches: { category: GarmentCategory; query: string; score: number }[] = [];
  for (const [cat, cuts] of Object.entries(sets) as [GarmentCategory, Record<string, string>][]) {
    if (category && cat !== category) continue;
    const best = Object.entries(cuts)
      .map(([tag, query]) => ({ category: cat, query, score: scoreFit([tag], fit).score }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score);
    searches.push(...best.slice(0, category ? 3 : 1));
  }
  if (searches.length === 0) return [];
  const results = await Promise.allSettled(searches.map((x) => searchShops({ query: x.query, audience })));
  if (results.every((r) => r.status === "rejected")) throw new ShopSearchError("no search answered");
  const each = Math.ceil(limit / searches.length);
  const seen = new Set<string>();
  return results
    .flatMap((r, i) => {
      if (r.status !== "fulfilled") return [];
      return r.value
        .map((o) => {
          const fitTags = deriveFitTags(`${o.name} ${o.description}`);
          return { o, fitTags, f: scoreFit(fitTags, fit) };
        })
        .filter((x) => x.f.score > 0 && !seen.has(x.o.id) && seen.add(x.o.id))
        .slice(0, each)
        .map(({ o, fitTags, f }) => ({ ...o, fitNote: f.reasons[0], category: searches[i].category, fitReasons: f.reasons, fitTags }));
    })
    .slice(0, limit);
}
