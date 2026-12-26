/** Small things read out of a shopper's own words, on the phone and on the server. */

/** They name a size: "54 long", "14 wide", "34x32", "US 9", "Größe 39", "in XL". */
export const SIZE = /\bsizes?\b|\bgr(?:ö|oe)(?:ß|ss)en?\b|размер|\btallas?\b|\btailles?\b|\b(?:xx?s|xx?l|[2-6]xl)\b|\bw ?\d{2}\b|\b\d{2} ?[x\/] ?\d{2}\b|\b\d{1,2}(?:\.5)? ?(?:wide|narrow|long|short|regular|tall|petite|[lrsw])\b|\b(?:us|uk|eu) ?\d{1,2}\b/i;

const COINS = "(?:\\$|usd|dollars?|bucks|€|euros?|eur|£|pounds?|gbp|долл[а-я]*|евро|dólares|dollari)";
const UP_TO = "(?:under|below|less than|no more than|max(?:imum|imal|\\.)?|up to|at most|höchstens|unter|bis(?: zu)?|maximal|до|не дороже|дешевле|menos de|hasta|máximo|moins de|jusqu'à|maximum)";
const LIMIT = new RegExp(`(?:^|[^\\p{L}])${UP_TO}\\s*(?:(\\$|€|£)\\s*(\\d[\\d,.]*)|(\\d[\\d,.]*)\\s*(${COINS}))`, "giu");
const TOGETHER = /\b(total|altogether|together|everyth?i?n?g|whole|all in|insgesamt|zusammen|alles|todo|en tout)\b|всё|вместе|всего/i;

/**
 * The one price limit in a message, in US cents: "höchstens 80 Euro", "under $60". Nothing when there are several, or when it is for
 * everything together. Euros and pounds are let through a quarter higher; the planner knows the rate better.
 */
export function priceLimit(message: string): number | undefined {
  const found = Array.from(message.matchAll(LIMIT));
  if (found.length !== 1 || TOGETHER.test(message)) return undefined;
  const [, sign, after, before, word] = found[0];
  const n = Number((after ?? before).replace(/[.,](?=\d{3}\b)/g, "").replace(",", ".").replace(/\.$/, ""));
  if (!Number.isFinite(n) || n <= 0) return undefined;
  return Math.round(n * 100 * (/\$|usd|doll|bucks|долл|dólar/i.test(sign ?? word) ? 1 : 1.25));
}

/** Clothes for small children, by their title. "Baby blue" is a color. */
export const KIDS = /\b(?:baby(?![- ]?(?:blue|pink|doll|tee|t-shirt|alpaca|hair|cashmere|rib))|babies|toddlers?|infants?|newborns?|kids?'?|child(?:ren)?(?:'?s)?|(?:big|little) (?:boys?|girls?))\b/i;
export const FOR_KIDS = /\b(?:bab(?:y|ies)|toddlers?|infants?|newborns?|kids?|child(?:ren)?|sons?|daughters?|boys?|girls?|teen\w*|niece|nephew|grand(?:son|daughter|child\w*)|year[- ]?olds?|kind(?:er)?|sohn|tochter|hij[oa]s?|niñ[oa]s?|fils|fille|enfants?)\b|дет[еяс]|реб[её]н|сын|доч|мальчик|девочк|малыш/i;
