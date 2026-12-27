/** Small things read out of a shopper's own words, on the phone and on the server. */

/** They name a size: "54 long", "14 wide", "34x32", "US 9", "Größe 39", "in XL". */
export const SIZE = /\bsizes?\b|\bgr(?:ö|oe)(?:ß|ss)en?\b|размер|\btallas?\b|\btailles?\b|\b(?:xx?s|xx?l|[2-6]xl)\b|\bw ?\d{2}\b|\b\d{2} ?[x\/] ?\d{2}\b|\b\d{1,2}(?:\.5)? ?(?:wide|narrow|long|short|regular|tall|petite|[lrsw])\b|\b(?:us|uk|eu) ?\d{1,2}\b/i;

// Only attach an offer to a single unqualified size. A regional size or a range
// stays in the store query. This is not a conversion between size systems.
export function singleSize(message: string) {
  const match = /\bsize\s*[:#]?\s*(xx?s|xx?l|[2-6]xl|[sml]|\d{1,3}(?:\.5)?)\b/i.exec(message);
  if (!match) return;
  const before = message.slice(0, match.index), after = message.slice(match.index + match[0].length);
  if (/\b(?:us|uk|eu|au|fr|it|jp|not|except|no|avoid|skip)\s*$/i.test(before)) return;
  if (/\b(?:sizes?|wide|narrow|petite|long|short|tall|regular|us|uk|eu|au|fr|it|jp)\b/i.test(after)) return;
  if (/^\s*(?:[\/+]|[.,]\d|,?\s*or\b|to\s+\d)/i.test(after)) return;
  // "Up to $100", "$80 to 150" and "blue or black" do not name a second size.
  if (/(?:\b(?:or|to|and)\b|[,&–—-])\s*(?:\d|(?:[xslm]+|small|medium|large)\b)/i.test(withoutPrices(after))) return;
  return match[1].toLowerCase();
}

const MONEY = /(?<![\p{L}\d])(?:([$€£]|usd|eur|gbp)\s*)?(\d{1,3}(?:[, .]\d{3})+(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?)(?:\s*([$€£]|usd|dollars?|bucks|euros?|eur|pounds?|gbp|долл[а-я]*|евро|dólares|dollari)(?!\p{L}|\s*\d))?(?!\d|[.,]\d)/giu;
const UP_TO = /(?:^|[^\p{L}])(?:under|below|less than|no more than|(?:nothing|not|don'?t go) (?:over|above)|max(?:imum|imal|\.)?|up to|at most|budget(?: of| is)?|höchstens|unter|bis(?: zu)?|до|не дороже|дешевле|menos de|hasta|máximo|moins de|jusqu'à|maximum)\s*:?$/iu;
const AT_LEAST = /\b(?:at least|no less than|more than|over|above|min(?:imum)?|starting at)\s*:?$/i;
const UNIT = /^(?:feet|foot|ft|inch(?:es)?|cm|years?|yrs?|lbs?|kg|pieces?|items?|sizes?|colou?rs?|cents?)\b|^in(?:$|[.,]| (?:long|wide|tall)\b)|^['"%]/i;
const AGE = /\b(?:age[sd]?|people|someone|adults?|kids?|children|boys?|girls?|women|men|teens?)\s+(?:under|over|above|below|at least|at most)$/i;
const TOGETHER = /\b(?:for everything|whole (?:outfit|look|set|order|wardrobe|ensemble)|insgesamt|zusammen|alles|todo|en tout)\b|всё|вместе|всего/i;
const TOTAL = /\b(?:total|altogether|together|all in|everything)\b/i;
// A complete look can have a shared budget. "Look for", "vintage look" and "both colors" cannot establish one.
const MULTIPLE = /\b(?:outfits?|(?:complete|entire|full|head.to.toe) looks?|ensembles?|for both(?=$|[.,?!])|pieces|items|go(?:es)? with|wear with)\b/i;
const PIECE = /\b(?:boots?|shoes?|sneakers?|loafers?|heels?|sandals?|socks?|tops?|shirts?|tees?|blouses?|sweaters?|hoodies?|cardigans?|pants|trousers|jeans|shorts|skirts?|leggings|dress(?:es)?|suits?|coats?|jackets?|blazers?|vests?|bags?|purses?|hats?|caps?|belts?|scarf|scarves|gloves?)\b/i;
const ACCESSORY = /\b(?:necklaces?|bracelets?|earrings?|rings?|watch(?:es)?|backpacks?|handbags?|totes?|clutch(?:es)?|sunglasses|jewel(?:ry|lery))\b/i;

// Look for products on both sides. "Coat and black boots" is a pair. "Boots in black and white" is one item.
function sharedBudget(message: string) {
  if (TOGETHER.test(message)) return true;
  if (!TOTAL.test(message)) return false;
  return MULTIPLE.test(message) || message.split(/\b(?:and|plus)\b|[+&]/i).filter(part => PIECE.test(part) || ACCESSORY.test(part)).length > 1;
}

interface Bounds { minPriceCents?: number; maxPriceCents?: number }

// Only "between" makes "and" a range. Otherwise the other number can be a size.
function joinsPrices(message: string, start: number, end: number, next: number) {
  const join = message.slice(end, next).trim();
  return /^(?:to|through|[-–—])$/i.test(join) || (/^and$/i.test(join) && /\bbetween\s*$/i.test(message.slice(0, start)));
}

// Keep the source spans so the free search can remove price tokens without stripping a model number or size.
function priceTokens(message: string, currencyAllowance: number) {
  const prices = [];
  const numbers = Array.from(message.matchAll(MONEY));
  for (const [i, m] of numbers.entries()) {
    const before = message.slice(Math.max(0, m.index - 40), m.index).trimEnd();
    const end = m.index + m[0].length;
    const after = message.slice(end, end + 24).trimStart();
    const currency = m[1] ?? m[3];
    // In "size 8 or 9 max $100" the qualifier belongs to the next number, unlike "$100 max".
    const next = numbers[i + 1];
    const between = next ? message.slice(end, next.index).trim() : "";
    const suffix = /^(?:max(?:imum)?|min(?:imum)?|at most|at least)\s*:?$/i.test(between) ? "" : after;
    const upper = (UP_TO.test(before) && !/\bno less than$/i.test(before)) || /^(?:or less|max(?:imum)?|at most)\b/i.test(suffix);
    const lower = (!upper && AT_LEAST.test(before)) || /^(?:or more|min(?:imum)?|at least)\b/i.test(suffix);
    // A size, age, height or model name is not a dollar amount. Require a currency for bare ranges.
    if (!currency) {
      if (AGE.test(before) || /\bair\s+max$/i.test(before) || UNIT.test(after) || /\p{L}/u.test(message[end] ?? "")) continue;
      if (/\b(?:sizes?|eu|us|uk)\s*[:#]?$/i.test(before)) continue;
      if (!upper && !lower) {
        // A dash can separate a size from the budget, even when one side has a currency sign.
        if (/^(?:wide|narrow|long|short|regular|tall|petite|[lrsw])\b/i.test(after)) continue;
        const prev = numbers[i - 1];
        const to = next && (next[1] || next[3]) && joinsPrices(message, m.index, end, next.index);
        const from = prev && (prev[1] || prev[3]) && joinsPrices(message, prev.index, prev.index + prev[0].length, m.index);
        if (!to && !from) continue;
      }
    }
    const value = Number(m[2].replace(/[., ](?=\d{3}\b)/g, "").replace(",", "."));
    const foreign = currency && /€|£|eur|gbp|pound|евро/i.test(currency);
    const cents = Math.round(value * 100 * (foreign ? currencyAllowance : 1));
    if (!Number.isSafeInteger(cents)) return [];
    prices.push({ cents, lower, upper, start: m.index, end });
  }
  return prices;
}

export function withoutPrices(message: string): string {
  const parts = [];
  let start = 0;
  for (const token of priceTokens(message, 1)) {
    parts.push(message.slice(start, token.start));
    start = token.end;
  }
  return [...parts, message.slice(start)].join(" ");
}

/** One item's limits. The outfit planner handles totals and separate prices for multiple pieces.
 * Preserve the existing currency allowance for the planner and direct catalog, and exact face value in free mode. */
export function priceBounds(message: string, currencyAllowance = 1.25): Bounds {
  if (sharedBudget(message)) return {};
  const prices = priceTokens(message, currencyAllowance);
  if (prices.length > 2) return {};
  const [a, b] = prices;
  if (!a) return {};
  if (!b) return a.lower ? { minPriceCents: a.cents } : { maxPriceCents: a.cents };
  const range = joinsPrices(message, a.start, a.end, b.start);
  if (!range && !(a.lower && b.upper) && !(b.lower && a.upper)) return {};
  const [lo, hi] = b.lower ? [b, a] : [a, b];
  return lo.cents <= hi.cents ? { minPriceCents: lo.cents, maxPriceCents: hi.cents } : {};
}

export function priceLimit(message: string): number | undefined {
  return priceBounds(message).maxPriceCents;
}

/** Clothes for small children, by their title. "Baby blue" is a color. */
export const KIDS = /\b(?:baby(?![- ]?(?:blue|pink|doll|tee|t-shirt|alpaca|hair|cashmere|rib))|babies|toddlers?|infants?|newborns?|kids?'?|child(?:ren)?(?:'?s)?|(?:big|little) (?:boys?|girls?))\b/i;
export const FOR_KIDS = /\b(?:bab(?:y|ies)|toddlers?|infants?|newborns?|kids?|child(?:ren)?|sons?|daughters?|boys?|girls?|teen\w*|niece|nephew|grand(?:son|daughter|child\w*)|year[- ]?olds?|kind(?:er)?|sohn|tochter|hij[oa]s?|niñ[oa]s?|fils|fille|enfants?)\b|дет[еяс]|реб[её]н|сын|доч|мальчик|девочк|малыш/i;
