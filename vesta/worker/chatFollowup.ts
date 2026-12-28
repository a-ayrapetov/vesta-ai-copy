import { priceBounds, singleSize, withoutPrices } from "../shared/asked";
import { listingSizeQuestion } from "../shared/listingQuestion";
import { requestedSeparates } from "./rules";
import type { Past } from "./stylist";
import { extractColorTerms, isHate, NEAR_HATE } from "./words";

function listingQuestion(message: string) {
  const question = message.trim().replace(/[?.!]+$/, "");
  if (/^which(?: one| of (?:these|those|them))? (?:is (?:the )?(?:cheapest|least expensive)|costs (?:the )?least)$/i.test(question)) return "cheapest";
  return listingSizeQuestion(message);
}

/** Skip only intervening questions about those exact listings. */
function recentSearch(past: Past[]) {
  const recent = past.slice(-6).reverse();
  return recent.filter(turn => turn.seen || turn.shown.length || !listingQuestion(turn.ask));
}

/** The phone sends listing text, not a live inventory feed. Never use the
 * assistant's prior prose to establish a size or price. */
export function listingReply(message: string, past: Past[]) {
  const intent = listingQuestion(message);
  if (!intent) return;
  const shown = recentSearch(past)[0]?.shown;
  if (!shown?.length) return;
  const offers = shown.flatMap(line => {
    const match = /^([^$\[\]\r\n]{1,90}) \$(\d{1,8})(?:\.(\d{1,2}))?(?: \[sizes ([^\]]+)\])?$/.exec(line);
    if (!match || isHate(line) || NEAR_HATE.test(line)) return [];
    const cents = Number(match[2]) * 100 + Number((match[3] ?? "").padEnd(2, "0"));
    return cents ? [{ name: match[1], cents, sizes: match[4]?.toLowerCase().split(/,\s*/) ?? [] }] : [];
  });
  if (intent !== "cheapest") {
    const matches = offers.filter(o => o.sizes.includes(intent));
    const items = matches.slice(0, 3).map(o => o.name).join(", ");
    return (items ? "The last listings included size " + intent.toUpperCase() + " for " + items + (matches.length > 3 ? " and more." : ".")
      : "I couldn’t confirm " + intent.toUpperCase() + " from the last listings.") + " Check the store for current availability.";
  }
  if (!offers.length || offers.length !== shown.length) return "I can’t compare all those prices. Check the store listings.";
  const lowest = Math.min(...offers.map(o => o.cents));
  const ties = offers.filter(o => o.cents === lowest);
  const price = "$" + (lowest / 100).toFixed(lowest % 100 ? 2 : 0);
  return ties.length > 1 ? ties.length + " items shared the lowest listed price of " + price + "."
    : ties[0].name + " had the lowest listed price at " + price + ".";
}

interface Change { size?: string; color?: string; ceiling?: number }

function correction(message: string): Change | undefined {
  const text = message.trim().toLowerCase().replace(/[!?.]+$/, "")
    .replace(/,? please$/, "").replace(/ instead$/, "").replace(/^actually,? /, "")
    .replace(/^(?:no,? )?i (?:meant|said) /, "").replace(/^(?:can|could) you /, "")
    .replace(/^(?:make (?:it|that|them)|change (?:it|that|them) to|what about|how about|show me(?: those| them)?|(?:the )?same) /, "");
  if (text === "more") return {};
  const price = /(?:^| )(?:under|up to|below|at most) \$?\d+(?:\.\d{1,2})?$/.exec(text);
  const ceiling = price && priceBounds(price[0]).maxPriceCents;
  if (price && !ceiling) return;
  const words = text.slice(0, price?.index).replace(/^(?:more )?in /, "");
  const first = words.split(" ")[0];
  const color = extractColorTerms(first).includes(first) && first !== "denim" ? first : undefined;
  const remaining = color ? words.slice(first.length).trim().replace(/^in /, "") : words;
  if (remaining && !/^(?:size (?:\d{1,3}(?:\.5)?|[a-z0-9]+)|[a-z0-9]*[a-z])$/.test(remaining)) return;
  const size = singleSize("size " + remaining.replace(/^size /, ""));
  if (remaining && !size) return;
  if (color || size || ceiling) return { color, size, ceiling: ceiling ?? undefined };
}

/** Update a single confirmed product search. Only familiar garment words
 * can be carried into the catalog, never free-form history or listing text. */
export function revisedPiece(message: string, past: Past[]) {
  const change = correction(message);
  if (!change || !past.length) return;
  const newSize = change.size;
  let previousSize: string | undefined;
  const recent = recentSearch(past);
  const shown = recent[0]?.shown;
  if (!shown?.length) return;
  for (const turn of recent) {
    if (turn.seen) return;
    const older = correction(turn.ask);
    if (older) {
      change.color ??= older.color;
      previousSize ??= older.size;
      change.ceiling ??= older.ceiling;
      continue;
    }
    if (/[€£]|\b(?:eur|gbp|pounds?|euros?)\b/i.test(turn.ask)) return;
    const simple = withoutPrices(turn.ask).trim().replace(/[.!?]+$/, "")
      .replace(/\bsize\s+[\w.]+\b/i, "").replace(/\s+/g, " ").trim()
      .replace(/ (?:under|up to|below|at most|max)$/i, "");
    // No groups, alternatives, soft preferences, excluded colors or unusual sizes.
    if (/\bsize\b/i.test(turn.ask) && !singleSize(turn.ask)) return;
    const request = simple.toLowerCase().replace(/^(?:(?:show|find|get)(?: me)? |i (?:want|need) )?(?:(?:only|just) )?(?:an? )?/, "");
    const department = /^(?:women['’]?s|men['’]?s) /.exec(request)?.[0] ?? "";
    const item = request.slice(department.length);
    const [oldColor] = extractColorTerms(item);
    const noun = oldColor ? item.slice(oldColor.length + 1) : item;
    if (oldColor && !item.startsWith(oldColor + " ")) return;
    if (!/^(?:leather |midi |mini |maxi |ankle )?(?:dress(?:es)?|shirts?|tees?|t-shirts?|jackets?|coats?|jeans|boots?|sneakers?|heels?|bags?|stockings|tights)$/.test(noun)) return;
    const [piece] = requestedSeparates(["only", department.trim(), change.color ?? oldColor, noun].filter(Boolean).join(" "), true);
    if (!piece) return;
    // Explicit boots and sneakers share the broader Shoes catalog category.
    const kind = /\bboots?$/.test(noun) ? /\bboots?\b/i : /\bsneakers?$/.test(noun) ? /\bsneakers?\b/i : undefined;
    const same = (title: string) => kind ? kind.test(title) : piece.sameKind(title);
    if (!shown.every(same)) return;
    const accepts = piece.accepts;
    piece.accepts = (title, listedColor) => same(title) && accepts(title, listedColor);
    previousSize ??= singleSize(turn.ask);
    piece.requestedSize = newSize ?? previousSize;
    piece.prices = change.ceiling ? { maxPriceCents: change.ceiling } : priceBounds(turn.ask, 1);
    return { ...piece, requirePricedSize: !!piece.requestedSize, sizeChanged: !!newSize && newSize !== previousSize };
  }
}
