import { swimPiece } from "../shared/swim";
/**
 * The free stylist: no AI, no key, no cost. Reads what was typed with word lists
 * and searches real stores with the shopper's own words. It answers when every AI
 * is off, out of credit or over the day's limit, so the chat never stops working.
 */
import type { Item, Rail } from "../shared/types";
import type { FitContext, ProfileAudience } from "../shared/bodyProfile";
import { FOR_KIDS, KIDS, singleSize, priceBounds, SIZE, withoutPrices } from "../shared/asked";
import { deriveFitTags, detectFitMention, hasFitSignal, mergeFit, scoreFit } from "./fit";
import { clothingAdvice } from "./advice";
import { readNamedProduct } from "./namedProducts";
import { searchShops, ShopError, type OfferColors } from "./shop";
import type { Past, Request } from "./stylist";
import { detectAnchorCategory, detectAudience, extractColorTerms, HOSIERY_NOUN, hosieryName, soldName, type Audience, type Garment } from "./words";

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

const shirt = /\b(?:dress |t[ -]?)?shirts?\b|\b(?:tees?|blouses?)\b/i;
const hosiery = /\b(?:stockings|hosiery|tights|pantyhose)\b/i;
const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

// A recipient or a self-description is not a store department.
function department(text: string): Audience {
  const words = text.replace(/’/g, "'");
  const women = /\b(?:women'?s|ladies'?|for women)\b/i.test(words);
  const men = /\b(?:men'?s|for men)\b/i.test(words);
  if (women === men || /\bunisex\b/i.test(words)) return "any";
  return women ? "feminine" : "masculine";
}

const dress = /\b(?:dress(?:es)?(?![ -]shirts?\b)|gowns?)\b/i;
const hoodie = /\bhoodies?\b/i;
const jacket = /\bjackets?\b/i;
const coat = /\bcoats?\b/i;
const clothing = /\b(?:clothes|clothing|apparel)\b/i;
const jeans = /\bjeans\b/i;
const swim = /\b(?:bikinis?|swimsuits?|bathing suits?|swim)(?:\s+(?:sets?|tops?|bottoms?))?\b/i;
const swimTop = /\b(?:bikini|swim|swimsuit|bathing suit) tops?\b/i;
const swimBottom = /\b(?:bikini|swim|swimsuit|bathing suit) bottoms?\b/i;
const swimPair = /\btops? (?:and|&) (?:matching )?bottoms? sets?\b/i;
const boots = /\bboots?\b/i;
const bag = /\b(?:bags?|handbags?|purses?|totes?|clutch(?:es)?)\b/i;
const heels = /\b(?:heels?|pumps?|stilettos?)\b/i;
const shoes = /\b(?:shoes?|sandals?|boots?|sneakers?|footwear)\b/i;
const coverUp = /\bcover[ -]?ups?\b/i;
const extras = [{ pattern: hoodie, label: "Hoodies" }, { pattern: bag, label: "Bags" }, { pattern: heels, label: "Heels" }, { pattern: shoes, label: "Shoes" }];
const categories = [
  { pattern: shirt, label: "Shirts" }, { pattern: hosiery, label: "Hosiery" },
  { pattern: dress, label: "Dresses" }, { pattern: jacket, label: "Jackets" },
  { pattern: coat, label: "Coats" }, { pattern: swim, label: "Swimwear" },
  { pattern: jeans, label: "Jeans" }, { pattern: clothing, label: "Clothing" },
];

// Search results are suggestions. An accessory, a printable pattern or a
// poster can repeat the whole search phrase without being the item for sale.
const otherProduct = /\b(?:posters?|prints? on paper|stickers?|decals?|patch(?:es)?|keychains?|mugs?|caps?|hats?|totes?|bags?|cases?|covers?|quilts?|blankets?|towels?|pillows?|coasters?|hangers?|wall art)\b/i;
const craftProduct = /\b(?:pdfs?|downloads?|svg|png|dxf|clipart|stencils?|printables?|diy|kits?|(?:knitting|crochet|sewing) patterns?|patterns? for|templates?|transfers?|mockups?)\b/i;
const nonHuman = /\b(?:dolls?|dollhouse|miniatures?|pets?|for (?:a |your )?(?:dogs?|cats?))\b/i;
const shirtDescriptors = /^(?:short|long|sleeved?|sleeveless|fitted|regular|relaxed|oversized?|vintage|classic|basic|plain|casual|formal|graphic|printed|print|soft|cotton|linen|silk|leather|unisex|petite|tall|plus|[2-6]?x{0,3}[sml])$/i;
// A shade next to a name normally describes the offer. Only protect the
// shade as part of a name when we recognize the phrase or the shopper
// quotes it. Neither capitalization nor word count distinguishes the two.
const colorInName = /\b(?:black\s+(?:sabbath|flag|keys|label\s+society|veil\s+brides)|green\s+day|deep\s+purple|pink\s+floyd|blue\s+[o\u00f6]yster\s+cult|red\s+hot\s+chili\s+peppers|white\s+zombie)\b/i;
function namedDesign(prefix: string) {
  const quoted = /["“]([^"”]+)["”]/.exec(prefix);
  if (quoted && /[a-z0-9]/.test(fold(quoted[1]))) return quoted[1];
  return colorInName.exec(prefix)?.[0] ?? "";
}

function shirtPhrase(words: string[]) {
  // Match the distinctive words in order, independent of size and color.
  // "Motorheadz" must not match a request for "Motörhead".
  const tokens = words.filter(w => !shirtDescriptors.test(w) && !extractColorTerms(w).length);
  return tokens.join(" ").replace(/[^a-z0-9]+/g, " ").trim();
}

// A cap sleeve or patch pocket is construction, not the product. Reject
// a separate accessory sold for the garment even if both name the same size.
function wrongProduct(title: string) {
  // "Jacket with embroidered patches" names the garment first. A patch
  // for a jacket, a repair kit or a separate part is still ineligible.
  const product = title.replace(/\b(?:cap[ -]sleeves?|patch[ -]pockets?)\b/gi, " ")
    .replace(/\b(jackets?|jeans|coats?|dress(?:es)?)\s+with\s+embroidered\s+patches\b/gi, "$1 ");
  // Replacement parts can come before or after the garment noun, with
  // no "for" between them. Buttons and zippers alone can be features.
  if (/\b(?:replacement|repair)\b/i.test(product) &&
      /\b(?:buttons?|zips?|zippers?|snaps?|buckles?|fasteners?|clasps?|sliders?|rivets?)\b/i.test(product)) return true;
  return otherProduct.test(product) || craftProduct.test(product) || nonHuman.test(product) ||
    /\b(?:belts?|buckles?|chains?|suspenders?|scarves|scarfs?|zippers?|buttons?)\s+(?:(?:made|designed)\s+)?for\b/i.test(product);
}

function sellsPiece(kind: RegExp, title: string, phrase: string, direct: boolean) {
  const product = title.replace(/\bposter(?=[ -]+(?:graphic|print)[ -]+(?:t[ -]?shirts?|tees?)\b)/gi, " ");
  if (wrongProduct(product)) return false;
  if (kind === hosiery) {
    return (direct ? hosieryName(title) : hosiery.test(title)) && !shirt.test(title) &&
      !/\b(?:garter belts?|suspender belts?|socks?|mittens?|christmas|ornaments?)\b/i.test(title);
  }
  if (!shirt.test(title) || /\b(?:shirt[ -]dress(?:es)?|sweatshirts?|hoodies?)\b/i.test(title)) return false;
  const tokens = fold(title).replace(/[^a-z0-9]+/g, " ");
  return !phrase || (" " + tokens + " ").includes(" " + phrase + " ");
}

// A store can suggest a cover-up, a separate or a dress shirt for a whole garment.
// Exclude contradictory titles before ranking, including when vision is offline.
function matchesPiece(pattern: RegExp, query: string, title: string) {
  if (pattern === jacket) return jacket.test(title) || /\bbombers?\b/i.test(title);
  if (pattern === coat) return coat.test(title);
  if (pattern === jeans || pattern === boots) return pattern.test(title);
  if (pattern === shirt && /\bdress shirts?\b/i.test(query)) return /\bdress[ -]shirts?\b/i.test(title);
  if (pattern === dress) return dress.test(title) && !/\bdress (?:shirts?|shoes?|pants|socks?)\b/i.test(title);
  if (pattern !== swim) return true;
  if (!swim.test(title) || /\b(?:cover[ -]?ups?|board shorts?|trunks?|bikini briefs?)\b/i.test(title)) return false;
  if (/\bbikinis?\b/i.test(query) && !/\bbikinis?\b/i.test(title)) return false;
  const role = swimTop.test(query) ? "top" : swimBottom.test(query) ? "bottom" : "set";
  return swimPiece(title) === role;
}

// A restriction on which products to show is a shopping filter. Resolve
// it before the opt-out and price readers see "don't show" or "over".
export function productLimits(message: string) {
  // Match a whole, qualified clause. Leave bare refusals and unsupported
  // conditions visible to adviceOnly, even beside a valid price restriction.
  const filter = /(?:^|[.,;!?]\s*|\s+(?:and|but)\s+)(?:please\s+)?(?:don['’]t|do not)\s+(?:show|suggest|recommend)\s+(?:me\s+)?(?:any\s+)?(?:items?|products?)\s+(?:(?:that cost )?(?:above|over|more than)\s+(\$?\d+(?:\.\d{1,2})?)|(that cost more)|in ([a-z]+))(?:,?\s+please)?(?=\s*(?:[.,;!?](?!\d)|$|(?:and|but)\s+))/gi;
  let ceiling: string | undefined, color: string | undefined, relative = false;
  const body = message.replace(filter, (phrase, amount: string, more: string, shade: string) => {
    if (amount) {
      const value = amount.replace("$", "");
      if (!ceiling || Number(value) < Number(ceiling)) ceiling = value;
    } else if (more) relative = true;
    else if (!color && extractColorTerms(shade).length) color = shade;
    else return phrase;
    return " ";
  });
  if (body === message || adviceOnly(body)) return message;
  const order = body.trim().replace(/^(?:[.,;!?]\s*|(?:and|but)\s+)+/i, "")
    .replace(/[.?!;,]+$/, "").replace(/,?\s+please$/i, "").trim();
  if (!order || /^(?:how|what|why|when|can you explain|explain)\b/i.test(order)) return message;

  // Place the budget before trailing exclusions so they still apply to the
  // requested garment. Keep decimal points inside their amount.
  const split = order.search(/(?:[,;.!?]\s*|\s+)(?:no|without|skip|avoid|except|not)\s+/i);
  let request = split < 0 ? order : order.slice(0, split).trim();
  const exclusions = split < 0 ? "" : order.slice(split);
  // A filter alone, a further exclusion or a question about care is not
  // permission to start browsing.
  if (/^(?:no|not|skip|avoid|without)\b/i.test(request) ||
      !/\b(?:show|find|get|give|buy|search|want|need|looking for|would like)\b/i.test(request)
      && ![...categories, ...extras].some(c => c.pattern.test(request))) return message;
  if (ceiling) {
    const limit = (piece: string) => {
      const earlier = /\s+(?:under|below|up to|at most)\s+\$?(\d+(?:\.\d{1,2})?)(?=\s|$)/i.exec(piece);
      if (!earlier) return piece + " up to $" + ceiling;
      if (Number(earlier[1]) <= Number(ceiling)) return piece;
      return piece.slice(0, earlier.index) + " up to $" + ceiling + piece.slice(earlier.index + earlier[0].length);
    };
    // Keep a price on its own item. Do not divide a color phrase or range.
    const pair = request.split(/\s+(?:and|&|\+)\s+/i);
    const slots = pair.length === 2 && pair.every(part =>
      [...categories, ...extras].some(c => c.pattern.test(part)));
    request = slots ? pair.map(limit).join(" and ") : limit(request);
  }
  if (relative && !priceBounds(request).maxPriceCents) return message;
  return request + (color ? ", except " + color : "") + exclusions;
}

// A shopper can ask for advice at either end of a question. Check this
// before planning so a suggested catalog lookup cannot override the request.
export function adviceOnly(message: string) {
  // A request to stop is complete on its own. Do not match a qualified
  // exclusion such as "don't show me any more products over $50".
  for (const clause of message.split(/[.!?;…]/)) {
    const action = clause.trim().toLowerCase().replace(/\s+/g, " ")
      .replace(/^please,? /, "").replace(/,? (?:please|thanks|thank you)$/, "");
    if (action === "stop" || action === "cancel"
      || /^(?:stop|cancel) (?:(?:the |my |this )?search|searching|shopping|looking(?: for (?:items|products))?)$/.test(action)
      || /^no more (?:searches|shopping|items|products)$/.test(action)
      || /^stop (?:showing|suggesting|recommending) (?:me )?(?:(?:any )?more )?(?:items|products)$/.test(action)
      || /^(?:don['’]t|do not) (?:show|suggest|recommend) (?:me )?(?:any )?more (?:items|products)$/.test(action))
      return "I won’t search for more products.";
  }
  const optOut = /\b(?:advice only|(?:no|without) (?:shopping|store searches|product (?:suggestions|recommendations))|without (?:searching|browsing) (?:the )?(?:stores?|catalog))\b/i;
  const instruction = /\b(?:don['’]t|do not)\s+(?:shop|(?:search|browse) (?:the )?(?:stores?|catalog)|(?:show|recommend|suggest) (?:me )?(?:any )?(?:items?|products?))\b/i;
  if (optOut.test(message) || instruction.test(message)) return clothingAdvice(message);
}

// Separate statements about the existing outfit before splitting on "and".
// A request for a new item, even of the same kind, stays in the shopping list.
function shoppingClauses(text: string) {
  const owned = /^(?:i (?:already )?(?:have|own)|(?:i['’]ve |i have )(?:already )?got|already (?:have|own|got)|(?:i['’]m |i am )?keeping|keep (?:my|the))\s+/i;
  const clauses = text.split(/\s*(?:[;!?–—]|\.(?!\d)|,\s*(?=(?:i\b|already\b|keep\b|so\b|but\b|find\b|show\b))|\bbut\s+(?=(?:i\b|find\b|show\b)))\s*/i);
  const wanted = clauses.filter(clause => {
    if (!owned.test(clause) || /\b(?:add|show|find|want|need|order|buy|shop|replace|instead|not|except|budget)\b/i.test(clause)) return true;
    return detectAnchorCategory(clause) === "unknown" && ![...categories, ...extras].some(piece => piece.pattern.test(clause));
  });
  if (!wanted.length || wanted.length === clauses.length) return text;
  return wanted.join(". ").replace(/^(?:but |so )?(?:just |only )?(?=(?:show|find|get|give|i )\b)/i, "");
}

/** Keep style words in the chat and send searchable descriptors to stores. */
export function jacketRequest(text: string) {
  return text.trim().replace(/\s+/g, " ").replace(/\b(?:really )?(?:sick|cool|awesome|badass) (?=(?:[a-z]+ )?leather (?:biker |moto |bomber |racer )?jackets?\b)/i, "");
}

function leatherJacket(title: string, audience: Audience) {
  if (wrongProduct(title) || !/\bleather\b/i.test(title) || !matchesPiece(jacket, "", title)) return false;
  if (/\b(?:dogs?|pupp(?:y|ies)|pets?|cats?|dolls?)\b/i.test(title)) return false;
  if (/\b(?:vegan|faux|fake|imitation|pu|synthetic|non)[ -]+leather\b|\bleatherette\b|\bleather[ -](?:look|effect|style)\b/i.test(title)) return false;
  if (/\b(?:repair kit|keychain|hanger|costume|pattern|jackets? (?:covers?|patch(?:es)?|cleaner|conditioner))\b/i.test(title)) return false;
  if (audience !== "any" && /\b(?:kids?|youth|boys?|girls?|toddler|children)\b/i.test(title)) return false;
  if (audience === "masculine" && /\b(?:women(?:['’]?s)?|ladies|female|for her)\b/i.test(title)) return false;
  if (audience === "feminine" && /\b(?:men(?:['’]?s)?|male|for him)\b/i.test(title)) return false;
  return true;
}

/** An explicit shopping list takes priority over a complete look suggested from a photo.
 * Keep qualifiers (including band names) on their own piece. Leave open-ended
 * styling, negations and lists containing other garments to the normal planner. */
export function requestedSeparates(message: string, includeSingleAccessory = false) {
  // A lone leather jacket is specific enough to search without guessing who wears it.
  const normalized = jacketRequest(message);
  const words = normalized
    .replace(/^(?:(?:show|find|get)(?: me)? |i (?:want|need) )?(?:an? )?/i, "")
    .replace(/^(.*\bleather jacket) for (?:a )?(man|woman|men|women)(?=$|,? size )/i,
      (_, product, who) => (/^w/i.test(who) ? "women's " : "men's ") + product)
    .replace(/jacket, size /i, "jacket size ");
  const needsSearch = normalized !== message.trim() || /\bsize \d{2}\b/i.test(words) || /^(?:men|women)['’]?s /i.test(words);
  if (needsSearch && /^(?:(?:men|women)['’]?s )?(?:(?:black|brown|tan|navy|blue|red|white|gray|grey|green|burgundy|cream|oversized|cropped|distressed|vintage) )?leather (?:(?:moto|biker|bomber|racer) )?jackets?(?: (?:size|under|below|up to|at most) [\w$.]+){0,2}[.!?]*$/i.test(words)) {
    return parsePieces("only " + words, includeSingleAccessory, false);
  }
  return parsePieces(message, includeSingleAccessory, false);
}

/** Direct search can return up to four named categories in one feed. Normalize
 * the request for classification only. The store still gets the original query. */
export function directPieces(message: string) {
  const order = message.replace(/[\u2010-\u2015]/g, "-")
    .replace(/\s+(?:to (?:go|pair|wear) )?with (?:my|this|that|these|those|his|her)\s+[^,;.!?]+[.!?]?$/i,
      reference => /\b(?:replace|add|find|want|need|new|buy|order)\b/i.test(reference) ? reference : "");
  const named = (part: string) => HOSIERY_NOUN.test(part) || [...categories, ...extras].some(c => c.pattern.test(part));
  const joined = order.split(/\s+with\s+/i);
  const list = joined.every(named) ? joined.join(" and ") : order;
  return parsePieces(list.replace(HOSIERY_NOUN, "stockings"), false, true);
}

function parsePieces(message: string, includeSingleAccessory: boolean, directSearch: boolean) {
  const original = message.trim().replace(/[!?.]+$/, "");
  const requestText = shoppingClauses(original);
  const hasContext = requestText !== original;
  // Size-qualified footwear has its own seller-option and range handling.
  // Apparel still needs a matching product even when the size is exact.
  const directBoots = directSearch && !/\bsizes?\b/i.test(message) && boots.test(message);
  const limitedBoots = directBoots || /^boots?\s+(?:under|up to|at most|below)\b/i.test(message);
  if (!limitedBoots && !hasContext && !categories.some(c => c.pattern.test(message)) && !(includeSingleAccessory && extras.some(c => c.pattern.test(message)))) return [];
  // Move a trailing artist to the same slot as an artist before the noun.
  const direct = requestText.replace(/\s*,?\s+please$/i, "")
    .replace(/\b((?:t[ -]?)?shirts?|tees?)\s+by\s+([^,!?]+?)(?=\s+(?:and|under|up to|size)\b|[,!?]|$)/i, "$2 $1")
    .replace(/^i(?: am|['’]m) (?:a |an )?(?:man|woman) shopping for myself[.?!]\s+/i, "")
    .replace(/[.?!]\s+(?=(?:no|without|skip|avoid)\s+)/gi, ", ")
    .replace(/,\s*separate (?:listings|offers|items)(?=,|$)/i, "");
  const prefix = /^(?:please\s+)?(?:i\s+)?(?:(?:show|find|get|give)(?:\s+me)?|want|need|would like)\s+/i;
  const scoped = direct.replace(prefix, "").replace(/^i\s+(?=(?:only|just)\s+)/i, "");
  const focus = scoped.replace(/\s+(?:to match|to go with) my [^,;.!?]+$/i, reference =>
    /\b(?:replace|add|find|want|need|new|buy|order)\b/i.test(reference) ? reference : "");
  const start = /^(?:only|just)\s+(?:(?:want|need)\s+)?(?:an?\s+)?/i;
  const end = /(?:,\s*|\s+)(?:(?:and\s+)?nothing else|only|by itself|alone)$/i;
  // Separate terminal exclusions before parsing the requested slots. Unrelated
  // negations, including color exceptions, still use the existing checks.
  const ban = /(?:,\s*|\s+)(?:but\s+)?(?:no|without|skip|avoid)\s+(.+)$/i.exec(focus);
  const forbidden: RegExp[] = [];
  if (ban) {
    for (const word of ban[1].split(/\s+(?:or|and)\s+|,\s*(?:(?:or|and)\s+)?/i)) {
      const token = word.replace(/^(?:no|skip|avoid|without)\s+/i, "").replace(/^(?:an?|the)\s+/i, "");
      const term = [...extras, { pattern: jeans }, { pattern: coat }, { pattern: coverUp }].find(c => c.pattern.exec(token)?.[0] === token);
      if (term) forbidden.push(term.pattern);
      else if (/^accessories$/i.test(token)) forbidden.push(...extras.map(c => c.pattern));
      else { forbidden.length = 0; break; }
    }
  }
  const wanted = ban && forbidden.length ? focus.slice(0, ban.index).trim() : focus;
  const only = start.test(wanted) || end.test(wanted) || forbidden.length > 0 || hasContext || focus !== scoped;
  message = only ? wanted.replace(start, "").replace(end, "").replace(/^an?\s+/i, "") : direct;
  // A dress fills both clothing slots. In a constrained outfit use an allowed
  // complementary row even when the planner has omitted the outfit entirely.
  const outfit = /^(?:(?:make|build|put together|create|style)\s+)?(?:an?\s+)?(?:outfit|(?:full|whole|complete) look)\s+around\s+(?:an?\s+)?/i;
  if (forbidden.length && outfit.test(message) && dress.test(message)) {
    const anchor = message.replace(outfit, "");
    if (!forbidden.includes(bag)) message = anchor + " and bag";
    else if (!forbidden.includes(heels) && !forbidden.includes(shoes)) message = anchor + " and heels";
    else message = anchor;
  }
  // “Shirt for her and boots” requests both. A reference after “to go
  // with my” belongs to the existing outfit. Keep prices on their own piece.
  const pair = boots.test(message) && /\band\b|[&+]/i.test(message);
  const namedBoots = pair || limitedBoots;
  const dressPair = dress.test(message) && /\band\b|[&+]/i.test(message) && extras.some(piece => piece.pattern.test(message));
  const allowed = only || dressPair ? [...categories, ...extras] : namedBoots ? [...categories, { pattern: boots, label: "Boots" }] : categories;
  const excluded: string[] = [];
  message = message.replace(/(?:,\s*|\s+)(?:no|not|except|avoid|without)\s+([a-z]+)(?=[.?!]?$)/i, (phrase, word: string) => {
    if (!extractColorTerms(word).length) return phrase;
    excluded.push(word.toLowerCase().replace(/^grey$/, "gray"));
    return "";
  });
  if (/\b(?:dress (?:up(?! to \$?\d)|me|him|her|them|like|code|shoes?)|swim (?!sets?|tops?|bottoms?))\b/i.test(message)) return [];
  if (/\b(?:don't|don’t|not|no|without|except|avoid|instead|wearing|own|closet|outfit|christmas|what|how|style my|my shirt|my stockings)\b/i.test(message)) return [];
  const request = message.replace(/^.*?\b(?:i (?:want|need|would like)|i['’]d like|i['’]m looking for|looking for|and (?:want|need))\s+/i, prefix =>
    categories.some(c => c.pattern.test(prefix)) ? prefix : "");
  // Do not turn a trailing outfit budget into a third item, or split
  // thousands at their thousands separator. The total is enforced after ranking.
  const { total, each } = outfitLimits(message);
  const garments = total || each ? withoutGroupLimit(request) : request;
  const parts = scopeLocalPrice(garments).replace(swimPair, "set").split(/\s*(?:,(?!\d{3}\b)|&|\+|\band\b)\s*/i).filter(Boolean);
  if (!parts.length || parts.length > (directSearch ? 4 : 2)) return [];
  if (parts.length === 2 && swim.test(message)) {
    // "Bikini top and bottoms" names two pieces. "Bikini set" names one listing.
    const second = parts[1].replace(/^matching\s+/i, "");
    if ((swimTop.test(parts[0]) && /^bottoms?\b/i.test(second)) ||
        (swimBottom.test(parts[0]) && /^tops?\b/i.test(second))) {
      parts[1] = parts[0].match(swim)![0].replace(/\s+(?:tops?|bottoms?)$/i, "") + " " + second;
    }
  }
  const pieces = [];
  for (const slot of parts) {
    // A reference after "that matches" describes the existing outfit.
    const [target] = slot.split(/\b(?:that|to) (?:match(?:es)?|go(?:es)? with) (?:this|that|my|her|his|the)\b/i);
    // A matching reference supplies context, never a second required color.
    const part = target.trim().replace(/\b(jacket|coat|dress|jeans|shirts?)\s+((?:x{1,3}|[2-6]x)[ls])(?=\s+(?:under|below|up to)|$)/i, "$1 size $2");
    const kinds = allowed.filter(c => c.pattern.test(part));
    if (kinds.length !== 1) return [];
    const { pattern, label } = kinds[0];
    if (forbidden.some(p => p.test(part))) return [];
    const audience = department(part);
    const match = pattern.exec(part)!;
    const prefix = part.slice(0, match.index).split(/\b(?:order|buy|shop|find|show|want|need|get|give|looking for)\b/i).pop()!;
    const design = pattern === shirt ? namedDesign(prefix) : "";
    const colorText = design ? part.replace(design, " ") : part;
    const colors = extractColorTerms(colorText.replace(/\bgrey\b/gi, "gray")).filter(c => c !== "denim");
    const soft = /\b(?:prefer|preferably|ideally|preferred|optional|if possible|open to)\b/i.test(part);
    if (pattern === clothing && audience === "any") return [];
    const leather = pattern === jacket && /\bleather\b/i.test(part) && !/\b(?:no|without|avoid|except) leather\b/i.test(part);
    if (!directSearch && !(only && leather) && (pattern === jacket || pattern === coat) && audience === "any" && !colors.length && !excluded.length && !/\bunisex\b/i.test(part)) return [];
    const suffix = part.slice(match.index + match[0].length).trim();
    // Never cut a list short at a price, brand, second sentence or recipient.
    if (suffix && !/^(?:[.?!]|that (?:fit|match|go with)|to (?:fit|match|go with)|in |for |under |up to |at most |below |over |size |with (?:my|this|her|his)|\$)/i.test(suffix)) return [];
    if (detectAnchorCategory(part.slice(0, match.index)) !== "unknown" ||
        (!/^(?:that (?:match|go with)|to (?:match|go with)|with (?:my|this|her|his))/i.test(suffix) && detectAnchorCategory(suffix) !== "unknown")) return [];
    const descriptors = design ? prefix.replace(design, " ") : prefix;
    const words = topicWords(fold(descriptors)).filter(word => !["a", "an", "the", "size", "matching", "prefer", "preferably", "ideally"].includes(word)).slice(-5);
    if (design) words.push(fold(design));
    const noun = pattern === clothing ? (audience === "feminine" ? "women's clothing" : "men's clothing") : match[0].toLowerCase();
    const query = [...words, noun].join(" ").slice(0, 90);
    const category = swimTop.test(part) ? "Swim tops" : swimBottom.test(part) ? "Swim bottoms" : label;
    const cut = leather && only && !directSearch ? /\b(moto|biker|bomber|racer)\b/i.exec(query)?.[1].toLowerCase() : undefined;
    const verifyProduct = pattern === shirt || pattern === hosiery;
    // A single explicit product needs the same title check as a companion in a list.
    const directGarment = directSearch && (pattern === jeans || pattern === jacket ||
      pattern === coat || pattern === dress || (pattern === boots && directBoots));
    const phrase = design ? fold(design).replace(/[^a-z0-9]+/g, " ").trim() : pattern === shirt ? shirtPhrase(words) : "";
    const accepts = (title: string, listedColor?: string) => {
      if (forbidden.some(p => p.test(title))) return false;
      if (directSearch) title = soldName(title);
      if (directGarment && wrongProduct(title)) return false;
      if (directSearch && leather && !/\bleather\b/i.test(title)) return false;
      if (!directSearch && leather && only) {
        if (!leatherJacket(title, audience)) return false;
        if (cut && !fold(title).split(/\W+/).includes(cut)) return false;
      }
      if (verifyProduct && !sellsPiece(pattern, title, phrase, directSearch)) return false;
      if (only && /\bt[ -]?shirts?\b/i.test(query) && !/\b(?:t[ -]?shirts?|tees?)\b/i.test(title)) return false;
      if ((only || parts.length > 1) && (pattern === dress || extras.some(c => c.pattern === pattern)) && !pattern.test(title)) return false;
      if (!matchesPiece(pattern, query, title)) return false;
      if (!colors.length && !excluded.length) return true;
      // The artist alone cannot attest to a shirt's color when the store
      // supplies no option. Keep independent color evidence in the title.
      const fallback = design ? (" " + fold(title).replace(/[^a-z0-9]+/g, " ") + " ").replace(" " + phrase + " ", " ")
        : pattern === shirt ? title.replace(colorInName, " ") : title;
      const listed = extractColorTerms((listedColor ?? fallback).replace(/\bgrey\b/gi, "gray"));
      if (excluded.some(c => listed.includes(c))) return false;
      return soft || !colors.length || colors.some(c => listed.includes(c));
    };
    const strict = excluded.length > 0 || (!soft && colors.length > 0) || /\bunisex\b/i.test(part);
    const offerColors = strict ? { required: soft ? [] : colors, excluded } : undefined;
    const size = singleSize(part);
    const sizedJacket = !!size && /^\d{2}$/.test(size) && pattern === jacket && !directSearch;
    const recipient = audience === "masculine" ? "men's" : audience === "feminine" ? "women's" : "";
    const search = sizedJacket ? [recipient, query, "size", size].filter(Boolean).join(" ") : query;
    pieces.push({ label: category, query: search, audience, offerColors, verifyProduct: verifyProduct || directGarment, requestedSize: size, requirePricedSize: sizedJacket, prices: itemPrices(part), only: only || target !== slot, strict, colors,
      accepts, sameKind: (title: string): boolean => pattern.test(title) || (pattern === jacket && /\bbombers?\b/i.test(title)),
      matches: (q: string, label: string = ""): boolean =>
      !forbidden.some(p => p.test(q + " " + label)) && pattern.test(q) && detectAnchorCategory(q.replace(pattern, "")) === "unknown" && words.every(word => fold(q + " " + label).includes(word)) &&
      (department(q) === "any" || department(q) === audience) && (pattern !== swim || q.toLowerCase() === query) });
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
// A repeated garment can qualify its own ceiling after the list.
// Move the amount only when the shopper identifies exactly one piece.
function scopeLocalPrice(text: string) {
  const local = /,\s*only (?:the )?([a-z]+) (?:have|has) to be ((?:under|below|up to|at most) \$\d+(?:\.\d{1,2})?)$/i.exec(text);
  if (!local) return text;
  const pair = text.slice(0, local.index).split(/\s+and\s+/i);
  const noun = local[1].toLowerCase();
  const matching = pair.filter(piece => piece.toLowerCase().split(/\s+/).at(-1) === noun);
  if (pair.length !== 2 || matching.length !== 1) return text;
  return pair.map(piece => piece === matching[0] ? piece + " " + local[2] : piece).join(" and ");
}

const PER_ITEM = /\b(?:each|apiece|per (?:item|piece|garment))\b/i;
// Strip just the final, labelled budget before extracting local item limits.
// The optional comma separates the amount from the garment, not two items.
export function withoutGroupLimit(text: string) {
  return text
    .replace(/[.!?]\s+the (?:whole|entire) (?:look|outfit) (?:must|should) (?:stay |be )?(?:under|below|within) \$\d+(?:\.\d{1,2})?[.!?]?$/i, "")
    .replace(/(?:[.?!,]\s*|\s+)(?:(?:under|up to|at most)\s+)?(?:\$\s*)?\d+(?:,\d{3})*(?:\.\d{1,2})?\s+(?:in total|total|each|apiece|altogether|together|for both together)[.!?]?$/i, "");
}

export function outfitLimits(text: string): { total?: number; each?: number } {
  const outfit = /\b(?:outfit|total|altogether|together|for everything|all in|(?:whole|entire) (?:look|outfit))\b/i.test(text);
  if ((!outfit && !PER_ITEM.test(text)) || /\b(?:eur|euros?|gbp|pounds?|cad|aud|jpy)\b|[€£¥]/i.test(text)) return {};
  const plainItems = withoutGroupLimit(text);
  const prices = [];
  for (const match of text.matchAll(OUTFIT_PRICE)) {
    const before = text.slice(Math.max(0, match.index - 30), match.index).trimEnd();
    const end = match.index + match[0].length;
    const after = text.slice(end, end + 40).trimStart();
    if (/^(?:feet|foot|ft|inch(?:es)?|cm|years?|yrs?|lbs?|kg|pieces?|items?|sizes?|colou?rs?)\b|^['"%]/i.test(after)) continue;
    const cents = Math.round(Number(match[1].replaceAll(",", "")) * 100);
    if (!Number.isSafeInteger(cents) || cents <= 0) return {};
    const each = /^(?:max(?:imum)?\s+)?(?:each|apiece|per (?:item|piece|garment))\b/i.test(after) || /\b(?:each|per (?:item|piece|garment))\s*:?$/i.test(before);
    const total = /^(?:in total|total|altogether|together|for both together|for everything|all in|for the (?:whole|entire) (?:look|outfit))\b/i.test(after) || /\btotal(?: budget)?\s*:?$/i.test(before);
    if (prices.length === 2 || (each && total)) return {};
    prices.push({ cents, each, total, at: match.index });
  }
  if (prices.length === 1) return prices[0].each ? { each: prices[0].cents } : outfit ? { total: prices[0].cents } : {};
  // Earlier local ceilings belong only to their rows. The explicitly
  // labelled trailing amount still caps the combined selection.
  const last = prices.at(-1);
  if (prices.length === 2 && last?.total && last.at >= plainItems.length &&
      !prices[0].total && !prices[0].each && /\b(?:under|below|up to|at most)\b/i.test(plainItems))
    return { total: last.cents };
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

/** The label on the priced offer, never a prediction of how it fits. */
export function jacketSummary(piece: SearchPiece, rails: Rail[]) {
  if (!/\bleather (?:biker |moto |bomber |racer )?jackets?\b/i.test(piece.query) || rails.length !== 1) return;
  const recipient = piece.audience === "masculine" ? "men’s " : piece.audience === "feminine" ? "women’s " : "";
  if (!recipient && !piece.requestedSize) return "Who’s the jacket for, and what size should I look for?";
  if (!piece.requestedSize || !piece.requirePricedSize) return;
  if (!rails[0].items.length || rails[0].items.some(item => !item.listedSize)) return;
  const description = piece.query.replace(/^(?:men|women)'s /i, "").replace(/ size \S+$/, "").replace(/s$/i, "");
  const type = recipient + description + (rails[0].items.length === 1 ? "" : "s");
  const lead = "I found " + type + " in size " + piece.requestedSize.toUpperCase() + ".";
  return lead + " Check the store’s chest measurements before choosing a fit.";
}

// No matching offer in a limited search is not evidence of sellout.
export function noMatchingOffer(size?: string, query = "") {
  if (size && /^\d{2}$/.test(size) && /\bjackets?\b/i.test(query)) {
    const type = /\bleather\b/i.test(query) ? "leather jacket" : "jacket";
    const who = /\bmen's\b/.test(query) ? "men’s " : /\bwomen's\b/.test(query) ? "women’s " : "";
    return "I couldn’t verify a priced " + who + type + " in size " + size + ". Is " + size + " your chest measurement in inches or the size on your jacket label?";
  }
  return size ? `I couldn’t confirm a new match in size ${size.toUpperCase()} with those filters. Try another color or price range.` : NOTHING;
}

/** The color asked for first, then items that name no color, then other colors. */
export function rankByColor(found: Item[], colors: string[]): Item[] {
  if (colors.length === 0) return found;
  const tier = (item: Item) => {
    const name = (item.listedColor ?? item.name).toLowerCase();
    if (colors.some((c) => name.includes(c))) return 0;
    return extractColorTerms(name).length === 0 ? 1 : 2;
  };
  return found.map((item, i) => ({ item, i, t: tier(item) })).sort((a, b) => a.t - b.t || a.i - b.i).map((x) => x.item);
}

interface Search { audience: Audience; forKids: boolean; prices: ReturnType<typeof priceBounds>; used: Set<string>; fit?: FitContext | null; colors?: string[] }

const forShopper = (items: Item[], s: Search) => s.forKids ? items : items.filter((item) => !KIDS.test(item.name));

/** Search order, nudged by the fit profile; items already shown are left out. */
function choose(found: Item[], s: Search, count: number, canReoffer?: (item: Item) => boolean): Item[] {
  const picks = rankByColor(forShopper(found, s), s.colors ?? [])
    .filter((item) => !s.used.has(item.id) || canReoffer?.(item))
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
type SearchPiece = { canReoffer?: (item: Item) => boolean; label: string; query: string; audience?: Audience; accepts?: (title: string, listedColor?: string) => boolean; colors?: string[];
  requestedSize?: string; requirePricedSize?: boolean; offerColors?: OfferColors; prices?: ReturnType<typeof priceBounds> };

async function searchLook(pieces: SearchPiece[], s: Search): Promise<Rail[]> {
  const results = await Promise.allSettled(pieces.map(({ query, audience = s.audience, requestedSize, requirePricedSize, offerColors, prices }) =>
    searchShops({ query, audience, requestedSize, requirePricedSize, offerColors, ...s.prices, ...prices,
      ...(prices?.maxPriceCents && s.prices.maxPriceCents
        ? { maxPriceCents: Math.min(prices.maxPriceCents, s.prices.maxPriceCents) } : {}) })));
  if (results.every((r) => r.status === "rejected")) throw new ShopError("no search answered");
  return results
    .map((r, i) => ({ label: pieces[i].label, items: r.status === "fulfilled"
      ? choose(r.value.filter(item => pieces[i].accepts?.(item.name, item.listedColor) ?? true), { ...s, colors: pieces[i].colors ?? s.colors }, 5, pieces[i].canReoffer) : [] }))
    .filter((rail) => rail.items.length > 0);
}

const LABELS: Record<Garment, string> = { top: "Top", outerwear: "Jacket", bottom: "Pants", dress: "Dress", shoes: "Shoes", bag: "Bag", accessory: "Accessories", unknown: "Found in stores" };
const CLOSET = /\b(my wardrobe|my closet|what (?:do )?i (?:own|have)|do i (?:own|have)|pieces? i (?:own|have))\b/i;
const single = (label: string, items: Item[]): Rail[] => (items.length ? [{ label, items }] : []);

export async function answerByRules(r: Pick<Request, "message" | "photo" | "photoIntent" | "past" | "fit" | "closet" | "used"> &
    { audience?: ProfileAudience; requested?: ReturnType<typeof requestedSeparates> }): Promise<{ reply: string; rails: Rail[] }> {
  const { closet } = r;
  const text = productLimits(r.message);
  const advice = adviceOnly(text);
  if (advice) return { reply: advice, rails: [] };
  const earlier = r.past.map((p: Past) => p.ask).filter(Boolean).reverse(); // newest first
  const message = r.photo ? text : priorOutfit(text, earlier)?.subject ?? text;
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

  // 1. The shopper's own clothes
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

  const requested = r.requested ?? requestedSeparates(message);
  if (requested.length) {
    const { each, total } = outfitLimits(message);
    const shared = each ?? total;
    const scoped = requested.length > 1 ? { ...s, prices: shared ? { maxPriceCents: shared } : {} } : s;
    const rails = await searchLook(requested, scoped);
    if (!rails.length) return { rails, reply: noMatchingOffer(requested.length === 1 ? requested[0].requestedSize : undefined, requested[0]?.query) };
    const specific = requested.length === 1 && jacketSummary(requested[0], rails);
    if (specific) return { rails, reply: specific };
    const found = missingSeparate(requested, rails) || "Here are the pieces I found.";
    return { rails, reply: found + " Compare the listed sizes with the store’s size chart." };
  }
  if (/\bwhat size\b|\bmy size\b/i.test(message)) {
    return { reply: "Sizes differ by store, so I will not guess. Open the item, use that store's size chart, and compare it with your numbers on My fit.", rails: [] };
  }
  if (OFF_TOPIC.test(message) && garment === "unknown") return { reply: "I only do clothes. Tell me what you want to wear, or where you are going.", rails: [] };

  // 2. "What goes with X"
  const aboutColor = /\bcolou?rs?\b/i.test(message) && colors.length > 0;
  if ((goesWith || aboutColor) && !/\b(own|have)\b/i.test(message)) {
    const pair = colors[0] ? PAIRINGS[colors[0]] : undefined;
    if (garment === "unknown" && !pair) return { reply: 'With what? Name the piece, like "black leather jacket", or attach a photo of it.', rails: [] };
    const slots = garment === "unknown" ? NOUNS[audience].filter(([c]) => c !== "dress") : complement(garment);
    const lead = pair ? `${colors[0][0].toUpperCase()}${colors[0].slice(1)} goes with ${pair.join(", ")}.` : "Keep the rest simple and let that piece lead.";
    return { reply: `${lead}${narrow}`, rails: await look(slots, pieceQueries(slots, pair)) };
  }

  // 3. An occasion ("dinner Saturday", "too casual for a wedding?")
  if (occasion && garment === "unknown") {
    const theme = [...topicWords(message).filter((w) => !occasion.test.test(w) && !/^(casual|smart|formal|code|mean)$/.test(w)).slice(0, 3), occasion.style].join(" ");
    const slots = NOUNS[audience].slice(0, 4);
    return { reply: `For ${occasion.name}: ${occasion.advice}${narrow}`, rails: await look(slots, slots.map(([, noun]) => `${theme} ${noun}`)) };
  }

  // 4. Anything else: search the shopper's own words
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
  if (rails.length === 0) return { reply: noMatchingOffer(singleSize(message) ?? previous?.requestedSize), rails };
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
