import { priceBounds, singleSize, withoutPrices } from "../shared/asked";
import { listingSizeQuestion } from "../shared/listingQuestion";
import { jacketRequest, requestedSeparates } from "./rules";
import type { Item } from "../shared/types";
import type { Past } from "./stylist";
import { extractColorTerms, isHate, NEAR_HATE } from "./words";

function listingQuestion(message: string) {
  const question = message.trim().replace(/[?.!]+$/, "");
  if (/^which(?: one| of (?:these|those|them))? (?:is (?:the )?(?:cheapest|least expensive)|costs (?:the )?least)$/i.test(question)) return "cheapest";
  const text = question.toLowerCase().replace(/[?,.]? (?:and )?by how much$/, "");
  const compare = /^(?:no shopping,? )?(?:just )?compare (?:those|these|the) two (jackets|coats|shirts|bags|tops|skirts|sweaters|dresses|boots|shoes|jeans|sneakers|heels) by price$/.exec(text);
  if (compare) {
    const plural = compare[1];
    const garment = /^(?:boots|shoes|jeans|sneakers|heels)$/.test(plural) ? plural : plural.replace(/(?:es|s)$/, "");
    return { garment, comparison: "cheaper" };
  }
  if (/^what(?: is|['’]s) the price difference$/.test(text)) return { comparison: "cheaper" };
  const amount = /^how much (more|less|cheaper|more expensive|less expensive) (?:is|was) the (first|second)(?: one)?$/.exec(text);
  if (amount) return { subject: amount[2], comparison: amount[1].startsWith("more") ? "more expensive" : "cheaper", amountOnly: true };
  const pair = /^which (one|jacket|coat|dress|shirt|top|skirt|bag|sweater|boots|shoes|jeans|sneakers|heels) (?:is|are) (cheaper|less expensive|more expensive|waterproof)$/.exec(text);
  if (pair) return { garment: pair[1], comparison: pair[2] };
  const order = /^is the (first|second)(?: one)? (more expensive|cheaper|less expensive) than the (first|second)(?: one)?$/.exec(text);
  if (order && order[1] !== order[3]) return { subject: order[1], comparison: order[2] };
  return listingSizeQuestion(message);
}

const dollars = (cents: number) => "$" + (cents / 100).toFixed(cents % 100 ? 2 : 0);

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
  const shown = recentSearch(past)[0]?.shown ?? [];
  if (!shown.length && typeof intent === "string") return;
  const offers = shown.flatMap(line => {
    const match = /^([^$\[\]\r\n]{1,90}) \$(\d{1,8})(?:\.(\d{1,2}))?(?: \[sizes ([^\]]+)\])?$/.exec(line);
    if (!match || isHate(line) || NEAR_HATE.test(line)) return [];
    const cents = Number(match[2]) * 100 + Number((match[3] ?? "").padEnd(2, "0"));
    return cents ? [{ name: match[1], cents, sizes: match[4]?.toLowerCase().split(/,\s*/) ?? [] }] : [];
  });
  if (typeof intent !== "string") {
    const garment = intent.garment && intent.garment !== "one" ? new RegExp("\\b" + intent.garment + "\\b", "i") : undefined;
    if (intent.comparison === "waterproof") {
      // A product name can quote a seller's claim but says nothing about performance.
      const titles = offers.filter(o => (!garment || garment.test(o.name)) && /\bwaterproof\b/i.test(o.name));
      const note = titles.length ? "The word “waterproof” appears in the title of " + titles.slice(0, 3).map(o => "“" + o.name + "”").join(", ") + ". " : "";
      return note + "I can’t confirm waterproofing from the listing titles. Check the store’s product specifications.";
    }
    if (shown.length !== 2 || offers.length !== 2 || (garment && !offers.every(o => garment.test(o.name))))
      return "I can’t compare those prices without two matching, priced listings.";
    const [first, second] = offers;
    if (first.cents === second.cents) return "Both had the same listed price of " + dollars(first.cents) + ".";
    const more = intent.comparison === "more expensive";
    const startFirst = intent.subject ? intent.subject === "first" : (first.cents > second.cents) === more;
    const [a, b] = startFirst ? [first, second] : [second, first];
    const difference = a.cents - b.cents;
    const answer = intent.subject && !intent.amountOnly ? ((difference > 0) === more ? "Yes. " : "No. ") : "";
    return answer + a.name + " was listed for " + dollars(Math.abs(difference)) + (difference > 0 ? " more than " : " less than ") + b.name + ".";
  }
  if (intent !== "cheapest") {
    const matches = offers.filter(o => o.sizes.includes(intent));
    const items = matches.slice(0, 3).map(o => o.name).join(", ");
    return (items ? "The last listings included size " + intent.toUpperCase() + " for " + items + (matches.length > 3 ? " and more." : ".")
      : "I couldn’t confirm " + intent.toUpperCase() + " from the last listings.") + " Check the store for current availability.";
  }
  if (!offers.length || offers.length !== shown.length) return "I can’t compare all those prices. Check the store listings.";
  const lowest = Math.min(...offers.map(o => o.cents));
  const ties = offers.filter(o => o.cents === lowest);
  const price = dollars(lowest);
  return ties.length > 1 ? ties.length + " items shared the lowest listed price of " + price + "."
    : ties[0].name + " had the lowest listed price at " + price + ".";
}

interface Change { department?: string; size?: string; color?: string; ceiling?: number }

function correctionText(message: string) {
  return message.trim().toLowerCase().replace(/[!?.]+$/, "").replace(/\s+/g, " ")
    .replace(/,? please$/, "").replace(/ instead$/, "").replace(/^please /, "")
    .replace(/^(?:actually,? |no, )/, "").replace(/^(?:no,? )?i (?:meant|said) /, "")
    .replace(/^(?:can|could) you /, "").replace(/^(?:only|just) (?=change |switch |under |below |up to |at most )/, "")
    .replace(/^switch /, "change ").replace(/^(?:do |in )(?:a )?(?=size\b)/, "");
}

/** A dangling correction needs a value, never a speculative new search. */
export function unfinishedChange(message: string) {
  const text = correctionText(message);
  // A bare number in an introduction could be an age. Never infer body measurements.
  if (/^(?:no[, ]+)?(?:(?:dude|bro)[, ]+)?i['’]?m (?:a )?(?:man|woman|guy|lady|male|female)[, ]+\d{1,3}$/.test(text)) {
    return "Is that the size on your clothing label? If so, say “size” followed by the number.";
  }
  if (/^(?:for (?:a )?(?:man|woman|men|women)[, ]+)?(?:size )?\d{2} (?:or|\/) \d{2}$/.test(text)) {
    return "Which size should I check first?";
  }
  if (/^(?:for (?:a )?(?:man|woman|men|women)[, ]+)?(?:size )?(?:(?:eu|us|uk) \d{2}|\d{2}[rls])$/.test(text)) {
    return "Which store’s size chart should I use? I don’t want to substitute a different length or regional size.";
  }
  if (/^(?:change (?:the )?size(?: to)?|make (?:it|that|them) (?:a )?size)$/.test(text)) return "Which size would you like?";
  if (/^(?:change (?:the )?colou?r(?: to)?|(?:a )?different colou?r)$/.test(text)) return "Which color would you like?";
}

function correction(message: string): Change | undefined {
  if (unfinishedChange(message)) return;
  const text = correctionText(message)
    .replace(/^change (?:the )?size to (?:a )?(?:size )?/, "size ")
    .replace(/^(?:make (?:it|that|them) (?:a (?=size ))?|change (?:it|that|them) to |what about |how about |show me(?: those| them)? |(?:the )?same )/, "");
  // A recipient and a size can change together. Parse the rest as a normal
  // correction so a different garment or multiple recipients end the chain.
  const normalized = text
    .replace(/^(?:no[, ]+)?(?:(?:dude|bro)[, ]+)?i['’]?m (?:a )?(?=(?:man|woman|guy|lady|male|female)\b)/, "")
    .replace(/^(size [a-z0-9]+),? (for (?:a )?(?:man|woman|men|women))$/, "$2 $1");
  const recipient = /^(?:for (?:a )?)?(man|men(?:['’]?s)?|guy|male|woman|women(?:['’]?s)?|lady|female)(?=$|[, ])/.exec(normalized);
  if (!recipient) return details(text);
  const department = /^(?:w|lady|female)/.test(recipient[1]) ? "women's" : "men's";
  const rest = normalized.slice(recipient[0].length).replace(/^,?\s*(?:(?:and )?i wear (?:a )?|in )?/, "");
  if (!rest) return { department };
  const change = details(/^\d{1,3}$/.test(rest) ? "size " + rest : rest);
  if (change?.size || change?.color || change?.ceiling) return { ...change, department };
}

/** The follow-up has a recipient and a size, but no safe single product. */
export function missingProduct(message: string) {
  const change = correction(message);
  if (!change?.department || !change.size) return;
  const recipient = change.department === "men's" ? "men’s" : "women’s";
  return "Which item should I check in " + recipient + " size " + change.size.toUpperCase() + "?";
}

function details(text: string): Change | undefined {
  if (text === "more") return {};
  const shade = /^change (?:the )?colou?r to ([a-z]+)$/.exec(text)?.[1];
  if (shade && shade !== "denim" && extractColorTerms(shade).includes(shade)) return { color: shade };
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
  const newSize = change.size, newColor = change.color;
  let previousSize: string | undefined, previousColor: string | undefined;
  const recent = recentSearch(past);
  let shown: string[] | undefined;
  // A new value may complete a clarification or refine a price-only turn.
  // "More" still needs a displayed result on the immediately preceding search.
  if (!recent[0]?.shown.length && !newSize && !newColor && !change.department) return;
  for (const turn of recent) {
    if (turn.seen) return;
    if (!turn.shown.length && unfinishedChange(turn.ask)) continue;
    if (turn.shown.length) shown ??= turn.shown;
    const older = correction(turn.ask);
    if (older) {
      previousColor ??= older.color;
      change.color ??= older.color;
      change.department ??= older.department;
      previousSize ??= older.size;
      change.ceiling ??= older.ceiling;
      continue;
    }
    if (/[€£]|\b(?:eur|gbp|pounds?|euros?)\b/i.test(turn.ask)) return;
    const simple = withoutPrices(turn.ask).trim().replace(/[.!?]+$/, "")
      .replace(/(?:,\s*)?\bsize\s+[\w.]+\b/i, "").replace(/\s+/g, " ").trim()
      .replace(/ (?:under|up to|below|at most|max)$/i, "");
    // No groups, alternatives, soft preferences, excluded colors or unusual sizes.
    if (/\bsize\b/i.test(turn.ask) && !singleSize(turn.ask)) return;
    const request = jacketRequest(simple).toLowerCase().replace(/^(?:(?:show|find|get)(?: me)? |i (?:want|need) )?(?:(?:only|just) )?(?:an? )?/, "");
    const department = /^(?:women['’]?s|men['’]?s) /.exec(request)?.[0] ?? "";
    const item = request.slice(department.length);
    const [oldColor] = extractColorTerms(item);
    const noun = oldColor ? item.slice(oldColor.length + 1) : item;
    if (oldColor && !item.startsWith(oldColor + " ")) return;
    if (!/^(?:(?:leather )?(?:biker |moto |bomber |racer )?jackets?|(?:midi |mini |maxi |ankle )?(?:dress(?:es)?|(?:slim[ -]fit )?shirts?|hoodies?|tees?|t-shirts?|coats?|jeans|boots?|sneakers?|heels?|bags?|stockings|tights))$/.test(noun)) return;
    const target = change.department ?? department.trim();
    const [piece] = requestedSeparates(["only", target, change.color ?? oldColor, noun].filter(Boolean).join(" "), true);
    if (!piece) return;
    // Explicit boots and sneakers share the broader Shoes catalog category.
    const kind = /\bboots?$/.test(noun) ? /\bboots?\b/i : /\bsneakers?$/.test(noun) ? /\bsneakers?\b/i : undefined;
    const slim = /^slim[ -]fit shirts?$/.test(noun);
    const same = (title: string) => kind ? kind.test(title)
      : piece.sameKind(title) && (!slim || /\bslim[ -]fit\b/i.test(title));
    // Reject context crossing an outfit or a new search. A model name like
    // "Nadia Biker" can be part of a single leather jacket row.
    const jacket = /\bjackets?$/.test(noun);
    const leather = jacket && /\bleather\b/.test(noun);
    const compatible = (title: string) => same(title) ||
      (leather && /\b(?:biker|moto|bomber|racer)\b/i.test(title) && !/\b(?:boots?|pants?|gloves?|vests?|shirts?|bags?)\b/i.test(title));
    if (!shown?.length && !(leather && (change.department || department) && (newSize || change.department))) return;
    if (shown && !shown.every(compatible)) return;
    if (slim && !piece.query.includes("slim fit")) piece.query = "slim fit " + piece.query.replace(/^slim[ -]/, "");
    const accepts = piece.accepts;
    piece.accepts = (title, listedColor) => same(title) && accepts(title, listedColor);
    previousSize ??= singleSize(turn.ask);
    piece.requestedSize = newSize ?? previousSize;
    if ((jacket && (target || leather)) || (change.department && /hoodies?$/.test(noun))) {
      const size = piece.requestedSize ? "size " + piece.requestedSize : "";
      piece.query = [target, piece.query, size].filter(Boolean).join(" ");
    }
    piece.prices = change.ceiling ? { maxPriceCents: change.ceiling } : priceBounds(turn.ask, 1);
    // A product ID can contain several differently priced colors. A new color
    // can revisit that listing only with a specific variant and seller color.
    // A title, a multicolor match or an inherited color on "more" is insufficient.
    const before = previousColor ?? oldColor;
    const names = shown ?? [];
    const canReoffer = newColor && before && before !== newColor ? (offer: Item) => {
      if (!offer.variantId || !offer.listedColor || !names.some(line => line.startsWith(offer.name.slice(0, 90) + " $"))) return false;
      const shades = extractColorTerms(offer.listedColor);
      return shades.includes(newColor) && !shades.includes(before);
    } : undefined;
    return { ...piece, requirePricedSize: !!piece.requestedSize, sizeChanged: !!newSize && (newSize !== previousSize || !!change.department), canReoffer };
  }
}
