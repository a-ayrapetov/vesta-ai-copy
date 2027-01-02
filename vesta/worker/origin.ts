import { KIDS } from "../shared/asked";

// A shopper who names a tradition gets only what a seller's own listing supports.
// The store search is semantic: "traditional Russian shirt" returns Ukrainian
// vyshyvankas, Indian kurtas, sewing patterns and cocktail tees. Nothing here
// guesses from a photo or an embroidery style. Title, seller and listing text decide.

export interface Tradition {
  label: string;
  /** The people or country, in the shopper's words or the seller's. */
  family: RegExp;
  /** Garments that belong to this tradition by name. */
  garments: RegExp;
  /** Garment names specific enough to start the check alone. "Kimono" and "kilt" are everyday fashion words. */
  specific?: RegExp;
  /** Extra store searches that find this tradition's own pieces. */
  searches: { query: string; kind: "top" | "dress" | "other" }[];
}

const TRADITIONS: Tradition[] = [
  { label: "Russian", family: /\bruss(?:ian|ia)\b|русск|росси/iu,
    garments: /\b(?:kosovorotk\w*|sarafans?|telnyashk\w*|kokoshnik\w*|valenki|ushank\w*|pavlovo[ -]?posad\w*|rubakha)\b|косоворот|сарафан|тельняш|кокошник|валенк|павлово/iu,
    specific: /\b(?:kosovorotk\w*|sarafans?|telnyashk\w*|kokoshnik\w*|valenki|pavlovo[ -]?posad\w*)\b|косоворот|сарафан|тельняш|кокошник/iu,
    searches: [{ query: "kosovorotka", kind: "top" }, { query: "telnyashka", kind: "top" }, { query: "russian sarafan", kind: "dress" }, { query: "pavlovo posad shawl", kind: "other" }] },
  { label: "Ukrainian", family: /\bukrain(?:ian|e)\b|укра[иї]н/iu,
    garments: /\b(?:vysh[yi]vank\w*|vishivank\w*|sorochk\w*)\b|вишиван|вышиван/iu,
    specific: /\b(?:vysh[yi]vank\w*|vishivank\w*)\b|вишиван|вышиван/iu,
    searches: [{ query: "vyshyvanka shirt", kind: "top" }, { query: "vyshyvanka dress", kind: "dress" }] },
  { label: "Indian", family: /\bindian?\b/i,
    garments: /\b(?:kurtas?|kurtis?|sarees?|saris?|lehengas?|dupattas?|salwar|sherwanis?|anarkalis?|chikankari)\b/i,
    specific: /\b(?:sarees?|lehengas?|sherwanis?|anarkalis?|salwar)\b/i,
    searches: [{ query: "kurta", kind: "top" }, { query: "saree", kind: "dress" }] },
  { label: "Japanese", family: /\bjapan(?:ese)?\b|\bjaponais\w*/i, garments: /\b(?:kimonos?|yukatas?|haoris?|hakamas?|jinbei)\b/i,
    specific: /\b(?:yukatas?|hakamas?|jinbei)\b/i, searches: [{ query: "yukata kimono", kind: "dress" }] },
  { label: "Chinese", family: /\bchin(?:ese|a)\b/i, garments: /\b(?:qipaos?|cheongsams?|hanfu|tang suits?)\b/i,
    specific: /\b(?:qipaos?|cheongsams?|hanfu)\b/i, searches: [{ query: "qipao cheongsam", kind: "dress" }] },
  { label: "Korean", family: /\bkorean?\b/i, garments: /\bhanboks?\b/i, specific: /\bhanboks?\b/i, searches: [{ query: "hanbok", kind: "dress" }] },
  { label: "Scottish", family: /\bscot(?:tish|land)\b/i, garments: /\b(?:kilts?|tartans?|sporrans?)\b/i,
    searches: [{ query: "tartan kilt", kind: "other" }] },
  { label: "German", family: /\b(?:german|bavarian?|oktoberfest)\b/i, garments: /\b(?:dirndls?|lederhosen|trachten?)\b/i,
    specific: /\b(?:dirndls?|lederhosen)\b/i, searches: [{ query: "dirndl", kind: "dress" }, { query: "lederhosen", kind: "other" }] },
  { label: "Mexican", family: /\bmexic(?:an|o)\b/i, garments: /\b(?:huipils?|guayaberas?|serapes?|rebozos?)\b/i,
    specific: /\b(?:huipils?|guayaberas?)\b/i, searches: [{ query: "guayabera shirt", kind: "top" }, { query: "huipil", kind: "dress" }] },
];

// "Russian silk", "Japanese denim" and "Italian leather" name a material. "White Russian" is a drink.
const MATERIAL = "(?:silk|cotton|linen|wool|leather|denim|lace|cashmere|suede|fabric|blue|sage|olive|doll|roulette|tea|army|navy|military)";
const WORD = /\b(?:traditional|tradition|folk|folklore|heritage|ethnic|national|cultural|embroider\w*|authentic\s+\w+\s+(?:shawl|costume|dress|shirt|blouse))\b|народн|традиц/iu;
/** Words in the shopper's request that mean "the traditional garment", as opposed to embroidery on any shirt. */
const ASKED = /\b(?:traditional|tradition|folk|folklore|heritage|ethnic|cultural|national (?:costume|dress|clothes|clothing))\b|народн|традиц/iu;
// "Not Russian", "shoes for a lehenga" and a national team shirt are not requests for that tradition's clothes.
const NOT_THIS = /\b(?:not|no|non|except|without|avoid|instead of|other than)\b[^,.;!?]{0,40}$/i;
const ALONGSIDE = /\b(?:for|with|under|over|match(?:es|ing)?)\s+(?:an?|my|the|her|his|that|this)\s+(?:[\p{L}-]+\s+){0,2}$/iu;
const SPORT = /\b(?:national team|jerseys?|football|soccer|world cup|flags?)\b/i;
const CLOTHES = /\b(?:clothes|clothing|outfits?|attire|costumes?|garments?|wear|dress(?:es)?|shirts?|blouses?|tops?|skirts?|shawls?|scarf|scarves|robes?)\b|одежд|костюм|рубах|рубаш|плать|платок/iu;
/** A printed tee or novelty item carries a picture of a tradition. It is not the garment. */
const NOVELTY = /\b(?:graphic|illustrated|icon|logo|t-?shirts?|tees?|sweatshirts?|hoodies?|stickers?|posters?|mugs?|rifle)\b/i;
// Strong signs win even beside a garment word: "116 Shirts of Russia & Ukraine" is a sewing pattern.
const SURELY = /\b(?:sewing|knitting|crochet|pdf)\s+patterns?\b|^\d+\s+shirts\s+of\b|(?<![\p{L}])изд(?![\p{L}])|\b(?:paperback|hardcover)\b|\b(?:desk|garden|car|table|wall)\s+flags?\s*$|\bdrapeau\b/iu;
const THINGS = /\bflags?\s*$|\b(?:candy|candies|chocolates?|cookies?)\b|\b(?:tea|coffee)\b.*\b\d+(?:\.\d+)?\s?(?:oz|lb|g|kg|ml)\b|\b\d+(?:\.\d+)?\s?(?:oz|lb|ml)\b|\b(?:dolls?|talisman|seeds?|magnets?|keychains?)\b/iu;
// "Candy pink handbag" and "chocolate suede loafers" are colours. Any garment or accessory word keeps the listing.
const WEARABLE = /\b(?:kilts?|dress(?:es)?|shirts?|tops?|tees?|bikinis?|swimsuits?|bodysuits?|jumpsuits?|rompers?|boots?|shoes?|loafers?|heels?|sandals?|sneakers?|jackets?|blazers?|vests?|coats?|suits?|skirts?|pants|trousers|jeans|shorts|leggings|hoodies?|sweaters?|sweatshirts?|cardigans?|blouses?|kosovorotk\w*|shawls?|scarf|scarves|trousers?|overalls|tunics?|ponchos?|corsets?|chinos?|nightgowns?|clutch(?:es)?|kaftans?|capes?|socks?|tights|stockings|hats?|caps?|beanies?|gloves?|belts?|bags?|handbags?|totes?|purses?|sunglasses|necklaces?|earrings?|bracelets?|rings?|watch(?:es)?|robes?|pajamas?|lingerie|bras?)\b/i;

function withoutMaterial(text: string, t: Tradition) {
  const family = t.family.source;
  return text
    .replace(new RegExp("(?:" + family + ")(?:\\s+[\\p{L}-]+){0,1}\\s+" + MATERIAL + "\\b", "giu"), " ")
    .replace(/\b(?:white|black)\s+russians?\b/gi, " ")
    .replace(/\b(?:handcrafted|made|crafted|imported|ships?|shipped)\s+(?:in|from)\s+[\p{L}]+/giu, " ");
}

/** Which tradition, if any, this request is about. Ordinary style words never start the check. */
export function asksTradition(query: string): Tradition | undefined {
  if (SPORT.test(query)) return;
  const before = (pattern: RegExp) => { const at = query.search(pattern); return at < 0 ? "" : query.slice(0, at); };
  const aside = (pattern: RegExp) => NOT_THIS.test(before(pattern)) || ALONGSIDE.test(before(pattern));
  const named = TRADITIONS.filter(t => t.specific?.test(query));
  if (named.length > 1) return;
  if (named.length === 1) return aside(named[0].specific!) ? undefined : named[0];
  const origin = TRADITIONS.filter(t => t.family.test(withoutMaterial(query, t)));
  if (origin.length !== 1) return;
  const [t] = origin;
  if (aside(t.family) || (t.garments.test(query) && aside(t.garments))) return;
  if (t.garments.test(query)) return t;
  return ASKED.test(query) && CLOTHES.test(query) ? t : undefined;
}

export interface Listing { title: string; seller?: string; description?: string; usp?: string[]; features?: string[] }
export type Verdict = { kind: "match" } | { kind: "other"; label: string } | { kind: "unverified" } | { kind: "skip" };

/** Decide from the listing's own words only. "unverified" is never shown as a match. */
export function originVerdict(t: Tradition, p: Listing, forKids = false): Verdict {
  const title = String(p.title ?? "");
  const kids = KIDS.test(title) || /^(?:girls?|boys?)(?:['’]s?)?(?=\s)/i.test(title);
  if (notClothing(title, "") || (kids && !forKids)) return { kind: "skip" };
  // Store metadata is not ours. Read only lists of text.
  const lines = (value: unknown) => Array.isArray(value) ? value.filter((line): line is string => typeof line === "string") : [];
  const usp = lines(p.usp), features = lines(p.features);
  const said = [title, String(p.seller ?? ""), ...usp, ...features, String(p.description ?? "")].join(" | ");
  const own = t.garments.test(title);
  for (const other of TRADITIONS) {
    if (other === t) continue;
    const inTitle = other.garments.test(title) || other.family.test(withoutMaterial(title, other));
    const inListing = other.garments.test(said) || other.family.test(said);
    // "Shirts of Russia & Ukraine" and a kurta in "Russian silk" belong to neither search.
    if (inTitle && !(own && !other.garments.test(title))) return { kind: "other", label: other.label };
    if (inListing && !own && !t.family.test(withoutMaterial(title, t))) return { kind: "other", label: other.label };
  }
  if (NOVELTY.test(title) && !(own && !/\b(?:graphic|illustrated|icon|logo|rifle)\b/i.test(title))) return { kind: "unverified" };
  if (own || t.garments.test([...usp, ...features].join(" "))) return { kind: "match" };
  const clean = withoutMaterial(said, t);
  return t.family.test(clean) && WORD.test(clean) ? { kind: "match" } : { kind: "unverified" };
}

/** Flags, sweets, books and sewing patterns turn up in a clothing search. Keep them only when asked for. */
export function notClothing(title: string, query: string) {
  title = title.slice(0, 300);
  const sure = SURELY.exec(title);
  const hit = sure ?? (WEARABLE.test(title) ? null : THINGS.exec(title));
  if (!hit) return false;
  const asked = query.toLowerCase();
  return !(hit[0].toLowerCase().match(/[\p{L}]{4,}/gu) ?? []).some(word => asked.includes(word.replace(/s$/, "")));
}
