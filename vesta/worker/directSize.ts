import { singleSize } from "../shared/asked";

const apparel = /\b(?:jackets?|blazers?|coats?|vests?|shirts?|tees?|tops?|blouses?|hoodies?|sweaters?|sweatshirts?|cardigans?|dress(?:es)?|skirts?|jeans|trousers|pants|shorts|leggings|tights|stockings|bodysuits?|swimsuits?)\b/gi;
const letter = /(?:^|[\s,])(xx?[sl]|[2-6]xl|[sml])(?=$|[\s,.!?])/gi;

/** Only direct searches get shorthand. Keep explicit size validation, including
 * its refusals. A single filter must never leak onto a second garment. */
export function directSize(query: string) {
  const original = { requestedSize: singleSize(query), description: query };
  if (/\bsizes?\b/i.test(query)) return original;
  if (/\b(?:us|uk|eu|eur|au|fr|it|jp|wide|narrow|petite|long|short|tall|regular|except|no|not|avoid|skip|without|or|and|with|logo|print|model)\b|[&+/]/i.test(query)) return original;
  const items = [...query.matchAll(apparel)];
  const labels = [...query.matchAll(letter)];
  if (items.length !== 1 || labels.length !== 1) return original;
  const [item] = items, [label] = labels;
  if (/^[sml]$/.test(label[1])) return original;

  // Accept “XL black jacket”, “black jacket, XL” and “black jacket in XL”.
  // Remove just the label for local product matching. The merchant query,
  // price bounds and seller's actual size label stay intact.
  const prefix = label.index < item.index;
  const first = prefix ? label : item, last = prefix ? item : label;
  const before = query.slice(0, first.index).trim();
  const middle = query.slice(first.index + first[0].length, last.index).trim();
  const after = query.slice(last.index + last[0].length).trim();
  if (!/^(?:only\b\s*)?(?:(?:under|up to|below|at most|over)\s+\$?\d+(?:\.\d{1,2})?)?[.!?]?$/i.test(after)) return original;
  if (prefix) {
    if (before && !/^(?:show|find|get)(?: me)?$|^i (?:want|need)$/i.test(before)) return original;
    if (middle && !/^[\p{L} '-]+$/u.test(middle)) return original;
  } else if (middle && !/^(?:,|in)$/i.test(middle)) return original;
  const garment = prefix ? [before, middle, item[0]] : [query.slice(0, item.index + item[0].length)];
  const description = [...garment, after.replace(/^only\b\s*/i, "")].filter(Boolean).join(" ");
  return { requestedSize: label[1].toLowerCase(), description };
}
