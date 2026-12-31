import { FOR_KIDS, KIDS, priceBounds, singleSize } from "../shared/asked";
import type { Item } from "../shared/types";
import type { Env } from "./env";
import { readListing, shirts } from "./specialist";
import { look } from "./eyes";
import { searchShops } from "./shop";
import type { Answer, Request } from "./stylist";
import { detectAudience, extractColorTerms, garmentOf } from "./words";

// An embroidered shirt is not evidence of its tradition. Catalog terminology,
// seller evidence and visible construction are separate, non-interchangeable checks.
const styles = [
  { family: /(?:\bruss(?:ian|ina|ia|ain|in)\b|русск)/iu, name: /koss?ovorotk|косоворотк/iu,
    query: "kosovorotka", label: "Russian kosovorotka", native: "Косоворотка",
    evidence: /(?:traditional|folk)\s+russian\s+(?:men['’]?s\s+)?shirt|russian\s+(?:folk|traditional)\s+shirt|русск\w*\s+рубах/iu,
    appearance: "a full traditional shirt with a standing collar and decorative trim, not a close-up fabric sample" },
  { family: /(?:\bukrain(?:ian|e)\b|укра[иї]н)/iu, name: /vysh[yi]vank|vishivank|вишиванк|вышиванк/iu,
    query: "vyshyvanka shirt", label: "Ukrainian vyshyvanka", native: "Вишиванка",
    evidence: /(?:traditional|folk)\s+ukrainian\s+(?:embroidered\s+)?shirt|ukrainian\s+(?:folk|traditional)\s+shirt/iu,
    appearance: "an embroidered traditional shirt or blouse with visible embroidery on the fabric" },
];
const tradition = /traditio?n(?:al)?|folk|heritage|народн|традицион|традиц[іи]/iu;
const shirt = /\b(?:shirts?|blouses?|rubashka|rubakha)\b|рубах|рубаш|сороч/iu;
const whole = /\b(?:clothing|clothes|outfits?|look|attire|costumes?|dress me|boots|pants|trousers)\b|одежд|костюм/iu;

function identify(text: string) {
  const named = styles.filter(s => s.name.test(text));
  const origin = styles.filter(s => s.family.test(text));
  if (named.length || (origin.length && (tradition.test(text) || /\boutfit me\b/i.test(text)) && (shirt.test(text) || whole.test(text)))) {
    const choices = [...new Set([...named, ...origin])];
    return choices.length === 1 ? choices[0] : null;
  }
}

export async function traditionSearch(env: Env, r: Request, ai: boolean): Promise<Answer | undefined> {
  const message = r.message;
  if (FOR_KIDS.test(message) || /\b(?:not|instead of|except|avoid|no)\s+(?:a\s+)?(?:russian|ukrainian|kosovorotka|vyshyvanka)\b/i.test(message)) return;
  const turns = [message.trim()];
  let style = identify(message);
  // Walk back through consecutive refinements only. Do not carry details
  // from an unrelated request or the stylist's own reply.
  for (const previous of r.past.slice(-5).reverse()) {
    if (style !== undefined || !/^(?:actually |for |in |size |under |only |just |cheaper|make it |(?:xx?s|xx?l|[2-6]xl|[sml])$)/i.test(turns[0]) ||
        /\b(?:dress|pants|jeans|shoes|boots|jacket|coat|skirt)\b/i.test(turns[0]) || FOR_KIDS.test(previous.ask)) break;
    turns.unshift(previous.ask.trim());
    style = identify(turns[0]);
  }
  const text = turns.join(" ");
  if (style === undefined) return;
  const by = ai ? "ai" : "rules";
  if (!style) return { by, reply: "Which tradition should I look for, Russian or Ukrainian?", rails: [] };
  const native = /[а-яёії]/iu.test(message);
  const label = native ? style.native : style.label;
  const latest = [...turns].reverse();
  const sizeTurn = latest.find(t=>/\bsizes?\b|^(?:xx?s|xx?l|[2-6]xl|[sml])$/i.test(t));
  const size = sizeTurn && singleSize(/\bsizes?\b/i.test(sizeTurn) ? sizeTurn : "size " + sizeTurn);
  if (sizeTurn && !size) return {by,reply:"Which single size label should I check for the shirt?",rails:[]};
  const audience = latest.map(detectAudience).find(a=>a!=="any") ?? "any";
  const limits = turns.reduce<ReturnType<typeof priceBounds>>((bounds,t)=>({...bounds,...priceBounds(t,1)}),{});
  if (/[€£]|\b(?:gbp|eur)\b/i.test(text) || (/\$\s*\d/.test(text) && !limits.maxPriceCents && !limits.minPriceCents))
    return {by,reply:"What is the shirt budget in US dollars?",rails:[]};
  const colors = latest.map(t=>extractColorTerms(t.toLowerCase())).find(c=>c.length) ?? [];
  const materials = text.toLowerCase().match(/\b(?:linen|cotton|silk|wool)\b/g) ?? [];
  if (/\b(?:cheaper|less expensive)\b/i.test(message) && !limits.maxPriceCents)
    return { by, reply: "What price should I stay below for the shirt?", rails: [] };
  r.onPlan?.([label]);
  const direct = style === styles[0] && audience !== "feminine" && !/\b(?:dress|skirt|gown|women|woman)\b/i.test(text)
    ? shirts.filter(s => !colors.length || colors.includes(s.color.toLowerCase())) : [];
  const local = Promise.all(direct.map(s => readListing(s, size)));
  const catalog = await searchShops({query:style.query, requestedSize:size, requirePricedSize:!!size, ...limits,
    ...(colors.length ? {offerColors:{required:colors,excluded:[]}} : {})}).catch(error => {
      if (!direct.length) throw error;
      return [];
    });
  const results = [...(await local).filter((i): i is Item => !!i), ...catalog];
  const corroborated = results.filter((item: Item) => {
    if (!item.priceCents || item.priceCents > (limits.maxPriceCents ?? Infinity) ||
        item.priceCents < (limits.minPriceCents ?? 0)) return false;
    const title = item.name;
    const seller = title + " " + (item.about ?? "");
    const dept = detectAudience(title);
    if (KIDS.test(title) || (dept !== "any" && audience !== "any" && dept !== audience)) return false;
    if (styles.some(other => other !== style && (other.family.test(seller) || other.name.test(seller)))) return false;
    if (!(style.name.test(seller) || style.evidence.test(seller))) return false;
    if (/\b(?:pattern|sewing|digital|doll|poster|sticker|printable|t-shirt|tee|necklace|keychain|costume accessory)\b/i.test(title)) return false;
    if (garmentOf(title) !== "top" && !(style.name.test(title) && garmentOf(title) === "unknown")) return false;
    if (materials.some(m => !seller.toLowerCase().includes(m))) return false;
    return !!item.priceCents && !!item.image && !!item.url && (!size || !!item.listedSize);
  }).slice(0, 5);
  const proof = ai && corroborated.length ? await look(env, corroborated.map(i => ({image:i.image, shows:style.appearance}))) : undefined;
  const items = corroborated.filter((item,i) => proof ? (proof.products[i].match ?? 0) >= 0.5
    : item.sellerId === "rusclothing" || !corroborated.some(other => other.sellerId === "rusclothing"));
  if (!items.length) return { by, rails: [], reply: native
    ? "Не удалось подтвердить подходящую рубашку у продавца. Показать другие варианты?"
    : "I couldn't verify a " + style.label + (size ? " in size " + size : "") + " matching your request. Would you like to see other styles?" };
  const partial = whole.test(text);
  const from = items.some(i => i.sellerId === "rusclothing" && !i.listedSize);
  const reply = native ? (partial ? "Нашлась только рубашка. Комплект пока неполный." : "Вот рубашка по описанию продавца.")
    : (partial ? "I found only the shirt. The outfit is incomplete. " : "") + "The seller lists this style as a " + style.label + ". " +
      (from ? "Prices start at the amounts shown and vary by size." : "Check size and stock at the store.");
  return { by, rails: [{label,items}], reply, ...(r.photo && r.photoIntent === "me" && ai ? {you:true} : {}) };
}
