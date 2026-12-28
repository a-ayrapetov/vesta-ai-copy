/** Reads garments, colors and who it is for out of plain text. Whole words only. */

const HATE = /\b(nazis?|swastikas?|hakenkreuz\w*|third reich|drittes reich|waffen|allgemeine|totenkopf\w*|gestapo|nsdap|hitler\w*|reichsadler|white power|kkk|ku klux)\b/i;
/** "SS" is also Spring/Summer, short sleeve and stainless steel; next to these words it is not. */
const SS = /\bSS\b/, SS_WITH = /\b(german|ww ?2|wwii|world war|officers?|division|runes?|panzer|obersturm\w*|sturm\w*|elite guard)\b/i;
/** Goods with Nazi or other hate symbols, by their title. Never shown to anybody; in Germany showing them is an offence (section 86a). */
export const isHate = (title: string) => HATE.test(title) || (SS.test(title) && SS_WITH.test(title)) || (WAR.test(title) && GERMAN.test(title));
/** Uniforms and caps of that army carry its eagle, whatever the title says. */
const WAR = /\b(ww ?2|wwii|world war (?:2|ii|two)|193[3-9]|194[0-5])\b/i, GERMAN = /\b(german\w*|luftwaffe|wehrmacht|kriegsmarine|heer|panzer\w*)\b/i;
/** Wishes close enough to such goods that the photos are looked at too. */
export const NEAR_HATE = /\b(nazi\w*|ss|hate symbols?|german\w*|deutsche?\w*|wehrmacht|reich\w*|ww ?2|wwii|world war|third reich|axis|skinheads?)\b/i;

/** What the real thing costs at the very least, second hand too, in cents. Below it a store is selling a copy. */
const FLOORS: [RegExp, number][] = [
  [/\b(rolex|rlx|patek philippe|audemars|richard mille|hublot)\b/i, 100_000],
  [/\b(cartier|breitling|omega (?:speedmaster|seamaster))\b/i, 50_000],
  [/\b(louis vuitton|chanel|herm[eè]s|goyard)\b|\bLV\b/i, 12_000],
  [/\b(gucci|prada|dior|balenciaga|fendi|bottega veneta|saint laurent|ysl|moncler|canada goose|givenchy|loewe|versace|burberry)\b/i, 6_000],
];
const COPY = /\b(replicas?|dupes?|knock[- ]?offs?|inspired|style|1:1|aaa\+*|super clone|mirror quality)\b/i;
/** A Rolex for $280 came up on 2026-12-26. Fakes are never shown. */
export const isFake = (title: string, cents: number) => FLOORS.some(([brand, least]) => brand.test(title) && (cents < least || COPY.test(title)));

export const isLuxury = (words: string) => FLOORS.some(([brand]) => brand.test(words));

export type Audience = "feminine" | "masculine" | "any";

export type Garment = "top" | "bottom" | "dress" | "shoes" | "bag" | "accessory" | "outerwear" | "unknown";

const CATEGORY_WORDS: Record<Garment, string[]> = {
  top: [
    "shirt",
    "shirts",
    "t-shirt",
    "tshirt",
    "tee",
    "tees",
    "tank",
    "tanks",
    "blouse",
    "blouses",
    "sweater",
    "sweaters",
    "cardigan",
    "cardigans",
    "hoodie",
    "hoodies",
    "top",
    "tops",
    "pullover",
    "camisole",
  ],
  bottom: [
    "pants",
    "trousers",
    "jeans",
    "shorts",
    "skirt",
    "skirts",
    "leggings",
    "chino",
    "chinos",
  ],
  dress: ["dress", "dresses", "gown", "gowns", "romper", "rompers", "jumpsuit", "jumpsuits"],
  shoes: ["shoe", "shoes", "sneaker", "sneakers", "boot", "boots", "sandal", "sandals", "heel", "heels", "loafer", "loafers", "footwear"],
  bag: ["bag", "bags", "handbag", "handbags", "purse", "purses", "backpack", "tote"],
  accessory: [
    "hat",
    "scarf",
    "belt",
    "watch",
    "necklace",
    "earring",
    "ring",
    "sunglasses",
    "accessory",
  ],
  outerwear: ["jacket", "jackets", "coat", "coats", "blazer", "blazers", "parka", "vest", "vests", "windbreaker"],
  unknown: [],
};

const wordPatternCache = new Map<string, RegExp>();
/** True when `word` (or its plural) appears in `lowerText` as a word of its own. */
function wholeWordHit(lowerText: string, word: string): boolean {
  let pattern = wordPatternCache.get(word);
  if (!pattern) {
    const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    // A hyphen ends a word, so "navy-blue" and "party-ready" still match
    pattern = new RegExp(`(?:^|[^a-z])${escaped}(?:s|es)?(?![a-z])`);
    wordPatternCache.set(word, pattern);
  }
  return pattern.test(lowerText);
}

export function detectAnchorCategory(text: string): Garment {
  const lower = text.toLowerCase();
  let best: Garment = "unknown";
  let bestScore = 0;
  for (const [cat, words] of Object.entries(CATEGORY_WORDS) as [
    Garment,
    string[],
  ][]) {
    if (cat === "unknown") continue;
    let score = 0;
    for (const w of words) {
      if (wholeWordHit(lower, w)) score += w.length > 4 ? 2 : 1;
    }
    if (score > bestScore) {
      bestScore = score;
      best = cat;
    }
  }
  return best;
}

export function extractColorTerms(text: string): string[] {
  const palette = [
    "black",
    "white",
    "red",
    "blue",
    "navy",
    "green",
    "yellow",
    "pink",
    "purple",
    "brown",
    "beige",
    "tan",
    "gray",
    "grey",
    "orange",
    "cream",
    "khaki",
    "denim",
    "burgundy",
    "olive",
    "coral",
    "camel",
    "gold",
    "silver",
  ];
  const lower = text.toLowerCase();
  return palette.filter((c) => wholeWordHit(lower, c));
}

const MASCULINE_AUDIENCE =
  /\b(men|man|male|masculine|gentleman|guy|guys|boys?|he|him|his|mens)\b/i;
const FEMININE_AUDIENCE =
  /\b(women|woman|female|feminine|lady|ladies|girl|girls|she|her|hers|womens)\b/i;
export function detectAudience(text: string): Audience {
  const hasFem = FEMININE_AUDIENCE.test(text);
  const hasMas = MASCULINE_AUDIENCE.test(text);
  if (hasFem && !hasMas) return "feminine";
  if (hasMas && !hasFem) return "masculine";
  // "he or she" / both → any
  return "any";
}

const SHOES = /\b(shoes?|boots?|booties|sneakers?|trainers?|heels?|pumps?|sandals?|loafers?|oxfords|brogues?|derbys?|derbies|mules?|slides?|clogs?|flats|slippers?|moccasins?|flip.?flops?|high.?tops?|low.?tops?)\b/i;

// Ignore the styling example, including its shoes, in both the picker and
// the fitting service. Keep the original merchant title for display.
export const soldName = (title: string) => title.split(/\b(?:(?:shown|styled|pictured|worn|paired|modelled|modeled|style|wear|pair|pairs)\s+with|to\s+match)\b/i, 1)[0].trim();

export const HOSIERY_NOUN = /\b(?:stockings|pantyhose|hosiery|tights|fishnets|stay[ -]?ups|hold[ -]?ups|thigh[ -]?highs)\b/i;

// The elastic or lace top of a stocking is a band, not a shirt. Conversely,
// a fishnet shirt or shoe describes a material and must keep its own slot.
export function hosieryName(title: string) {
  // Retail listings also use nonbreaking hyphens and typographic dashes.
  // Normalize the classification input only, preserving the actual offer.
  const name = soldName(title).replace(/[\u2010-\u2015]/g, "-");
  if (!HOSIERY_NOUN.test(name)) return false;
  if (SHOES.test(name) || /\bsocks?\b/i.test(name)) return false;
  const item = name.replace(/\b(?:control|lace|comfort|smooth|silicone|elastic|ribbed|wide|soft|grip)[ -]tops?\b|\btop[ -]bands?\b/gi, "");
  return detectAnchorCategory(item) === "unknown";
}

export function garmentOf(title: string): Garment | "hosiery" {
  const words = soldName(title);
  if (/\b(blazers?|jackets?|coats?)\b/i.test(words)) return "outerwear";
  if (SHOES.test(words)) return "shoes";
  if (hosieryName(words)) return "hosiery";
  if (/\b(?:t[- ]?shirt|shirt)[ -]dress(?:es)?\b/i.test(words)) return "dress";
  if (/\b(?:denim shorts?|skorts?|joggers?)\b/i.test(words)) return "bottom";
  if (/\b(?:sweatshirts?|overshirts?|polos?|button[ -](?:downs?|ups?))\b/i.test(words)) return "top";
  // "Oxford" can name a fabric, a school or a shoe. The sold garment
  // takes precedence. A lone Oxford at the end still names footwear.
  const kind = detectAnchorCategory(words);
  return kind === "unknown" && /\boxford\s*$/i.test(words) ? "shoes" : kind;
}
