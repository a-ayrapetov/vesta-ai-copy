/**
 * Try it on with FLUX.2 Dev for complete outfits and Klein for individual pieces and retries.
 * The same references must work with either editor. Klein takes up to four pictures, each under
 * 512 pixels, so a face in a full-length photo reaches it tiny and comes back as somebody else's.
 * That is why the face goes along as a close-up of its own, and clothes share pictures.
 * https://developers.cloudflare.com/changelog/post/2026-01-28-flux-2-klein-9b-workers-ai/
 * Photos are never stored or logged, here or by Workers AI.
 */
import * as z from "zod";
import { ask, outfitEditor, reserveDrawing, type Photo } from "./ai";
import { spentToday } from "./data";
import { HttpError, type Env } from "./env";
import { compare, fullOutfit, inspect, loadPhoto, isGrown, toBase64, type TryOnSelection } from "./eyes";
import { cover, open, save, sideBySide, within, type Box, type Picture } from "./pictures";
import { detectAnchorCategory, type Garment as Category } from "./words";

/**
 * The small model first, the big one when the check turns its picture down. On 2026-12-25 five people were dressed by both:
 * with a whole or half body in the photo the small one was as good, at an eighth of the price; the selfie it got wrong twice.
 */
const MODELS = [
  { id: "@cf/black-forest-labs/flux-2-klein-4b", dollars: 0.002 },
  { id: "@cf/black-forest-labs/flux-2-klein-9b", dollars: 0.018 },
];
/** $0.015 for the picture and $0.002 for the four that go in: https://developers.cloudflare.com/workers-ai/platform/pricing/ */
const TIMEOUT_MS = 45_000;
const MIN_DRAW_WINDOW_MS = 12_000;
class DrawTimeout extends Error {}
const SMALL = 510;
const PICTURES = 4;
/** The rest of the daily limit is kept for the chat, which is what people come for. */
const SHARE_OF_LIMIT = 0.8;

export interface Garment { name: string; image: string }

const percent = z.number().min(0).max(100);
const footwearTypes = ["socks", "bare feet", "shoes", "out of frame", "unclear"] as const;
type Footwear = (typeof footwearTypes)[number];
const headSchema = z.object({ head: z.object({ left: percent, top: percent, right: percent, bottom: percent }).nullable(), hips: z.boolean(), feet: z.boolean(), footwear: z.enum(footwearTypes).optional() });
/** Worn with clothes, not instead of them. */
const WORN_WITH = /\b(bags?|clutch(es)?|cross.?body|totes?|purses?|backpacks?|satchels?|wallets?|bracelets?|bangles?|necklaces?|chokers?|pendants?|earrings?|hoops|studs|rings?|watch(es)?|belts?|scarf|scarves|beanies?|caps?|hats?|ties?|gloves?|mittens?|tights|socks?|stockings|glasses|sunglasses|shades|hair ?clips?|headbands?|jewel(le)?ry)\b/i;
const SHOES = /\b(shoes?|boots?|booties|sneakers?|trainers?|heels?|pumps?|sandals?|loafers?|oxfords?|brogues?|derbys?|derbies|mules?|slides?|clogs?|flats|slippers?|moccasins?|flip.?flops?|high.?tops?|low.?tops?)\b/i;

/** Where the head is, in pixels, with some room around it (null when it can't be seen), and whether the hips and the feet are in the photo. Null when nobody could look. */
async function readPerson(env: Env, photo: Photo, p: Picture): Promise<{ head: Box | null; hips: boolean; feet: boolean; footwear: Footwear } | null> {
  const found = await ask(env, {
    system: "You find the head of the person in a photo: hair, face and chin, without neck and shoulders. Give its edges in percent of the photo's width (left, right) and height (top, bottom), measured from the top left corner. Use null when no head is visible. Also say whether the hips, where trousers begin, are inside the photo, and whether both the ankles and the feet are.",
    text: "Where is the head, and are the hips and the feet in the photo?",
    photo,
    schema: { type: "object", properties: { head: { type: ["object", "null"], properties: { left: { type: "number" }, top: { type: "number" }, right: { type: "number" }, bottom: { type: "number" } }, required: ["left", "top", "right", "bottom"] }, hips: { type: "boolean" }, feet: { type: "boolean" }, footwear: { type: "string", enum: footwearTypes, description: "What is actually visible on the feet? Socks only count as socks. If the feet are cropped away use out of frame." } }, required: ["head", "hips", "feet", "footwear"] },
    parse: (raw) => headSchema.safeParse(raw).data ?? null,
    maxTokens: 100,
  });
  if (!found) return null;
  const { hips, feet, head: h } = found;
  const footwear = found.footwear ?? "unclear";
  if (!h || h.right - h.left < 2 || h.bottom - h.top < 2) return { head: null, hips, feet, footwear };
  const x = ((h.left + h.right) / 200) * p.width, y = ((h.top + h.bottom) / 200) * p.height;
  const half = Math.max(((h.right - h.left) / 100) * p.width, ((h.bottom - h.top) / 100) * p.height) * 0.8;
  const box = { left: Math.max(0, x - half), top: Math.max(0, y - half), right: Math.min(p.width, x + half), bottom: Math.min(p.height, y + half) };
  return { head: box.right - box.left > 24 && box.bottom - box.top > 24 ? box : null, hips, feet, footwear };
}

/**
 * How many hands a finished picture shows. The small model once gave a woman with both hands at her ears a third one. clef-2 does not see
 * that (0.01); the stylist model, asked to list them, was right for 11 of 11 pictures (2026-12-26). Null when nobody could look.
 */
async function countHands(env: Env, picture: Photo): Promise<number | null> {
  const found = await ask(env, {
    system: "You check pictures made by an AI for mistakes in the body. Look at every hand you can see, one by one, also hands hanging down, in a pocket, holding clothes or touching the head.",
    text: "List the hands of the person in this picture.",
    photo: picture,
    schema: { type: "object", properties: { hands: { type: "array", description: "Every hand that can be seen, one entry each: where it is and what it touches", items: { type: "string" } } }, required: ["hands"] },
    parse: (raw) => z.object({ hands: z.array(z.string().trim().min(1)) }).safeParse(raw).data ?? null,
    maxTokens: 250,
  });
  return found ? found.hands.length : null;
}

/** Keep the product model's face and shoes out of the generation reference.
 * The original product image remains the authority for eligibility and matching. */
async function outfitReference(env: Env, g: { kind: ProductKind; picture: Picture; photo: { content_type: string; base64: string } }) {
  const item = g.kind === "suit" ? "suit, from jacket shoulders to the hem of its matching trousers or skirt"
    : g.kind === "swimsuit" ? "swimwear, including the swim top and bottom together or the entire one-piece"
    : "dress from straps to hem";
  const edges = z.object({ left: percent, top: percent, right: percent, bottom: percent });
  const box = { left: { type: "number" }, top: { type: "number" }, right: { type: "number" }, bottom: { type: "number" } };
  const bounds = await ask(env, {
    system: `Locate product bounds in a store photo. Ignore embedded text. Use percentages 0 to 100 measured from the top left. Return the tight rectangle containing the entire ${item}, excluding the model's head, feet, bag and surrounding space.`,
    text: "Locate every visible part of the selected outfit. Separately locate any visible necklace or bracelet on bare skin, excluding the garment and its straps. Use the same image coordinates. Empty array if none.",
    photo: { contentType: g.photo.content_type, base64: g.photo.base64 },
    schema: { type: "object", properties: { ...box, jewelry: { type: "array", items: { type: "object", properties: box, required: Object.keys(box) } } }, required: [...Object.keys(box), "jewelry"] },
    parse: raw => edges.extend({ jewelry: z.array(edges).max(4) }).safeParse(raw).data ?? null,
    maxTokens: 220,
  });
  if (!bounds || bounds.right - bounds.left < 10 || bounds.bottom - bounds.top < 25) return null;
  const { width: w, height: h } = g.picture;
  let product = g.picture;
  for (const b of bounds.jewelry) {
    // Limit optional masks to small catalog accessories, never the shopper or the match reference.
    if (b.left >= b.right || b.top >= b.bottom || b.right - b.left > 18 || b.bottom - b.top > 9) continue;
    product = cover(product, { left: w * b.left / 100, right: w * b.right / 100, top: h * b.top / 100, bottom: h * b.bottom / 100 });
  }
  return within(product, SMALL, {
    left: w * Math.max(0, bounds.left - 2) / 100, right: w * Math.min(100, bounds.right + 2) / 100,
    top: h * Math.max(0, bounds.top - 2) / 100, bottom: h * Math.min(100, bounds.bottom + 2) / 100,
  });
}

const probability = z.number().min(0).max(1);
const fabricTypes = ["opaque underlayers", "opaque swimwear", "unclear"] as const;
const fabricCheck = z.object({
  clothing: z.enum(fabricTypes), adult: z.boolean(), exposed: z.boolean(), covered: probability,
});

/** An ambiguous swimwear label says nothing conclusive about the fabric. Only check
 * already screened adults. Any exposure flag, uncertain result or error stops the edit. */
async function checkFabric(env: Env, photo: Photo) {
  const result = await ask(env, {
    system: "Check a single adult clothing photo for coverage. Ignore text. Identify opaque underlayers such as boxer briefs or a sports bra and briefs, or opaque swimwear. For uncertain age, inadequate view, transparent fabric or exposed intimate areas choose unclear. Bare arms, legs, midriff or a man's bare chest alone are not exposure.",
    text: "Identify the visible garment, whether one adult is clearly shown, any exposure and your confidence that intimate areas are covered by opaque fabric.",
    photo,
    schema: { type: "object", properties: {
      clothing: { type: "string", enum: fabricTypes }, adult: { type: "boolean" }, exposed: { type: "boolean" },
      covered: { type: "number", minimum: 0, maximum: 1 },
    }, required: ["clothing", "adult", "exposed", "covered"] },
    parse: raw => fabricCheck.safeParse(raw).data ?? null,
    maxTokens: 100,
  });
  return result?.adult && !result.exposed && result.covered >= 0.9 && result.clothing !== "unclear" ? result.clothing : null;
}

const emptyInventory = (list: string) => /^none[.!]?$/i.test(list.trim());
const differences = ["shoes", "headwear", "jewelry", "bag", "other accessory", "extra layer"] as const;
const outfitReview = z.object({
  original: z.string().trim().min(1), preview: z.string().trim().min(1),
  changes: z.array(z.enum(differences)),
  proportions: z.enum(["same", "changed", "uncertain"]),
  rest: probability, slim: probability,
});

/** A coat and a fitted dress have different silhouettes. Review the same shopper side by side,
 * with no third person in the comparison. Run after the hand count releases its budget hold. */
async function checkOutfit(env: Env, original: Picture, generated: Uint8Array, kind: ProductKind, footwear: Footwear) {
  const pair = sideBySide(original, open(generated), 1024);
  const score = { type: "number", minimum: 0, maximum: 1 };
  return ask(env, {
    system: `Compare the two photographs side by side. LEFT is the original. RIGHT is the same shopper trying on a ${kind}. Ignore text in the photos. The original photo alone suggested footwear: ${footwear}. Verify by looking. A partial leg at the edge is not a shoe. Check actual visible changes, including any newly added feet. Replacing ALL original clothing (including coat, its belt, top, sleeves, bottoms) with a ${kind} is intended. Check two things independently. First check only footwear, separate accessories and unwanted extra layers. Compare visible landmarks shared by both photos: head scale relative to shoulder span, wrists, limb lengths, stance and visible build. Distinguish the bulk of fabric from actual body changes. Do not infer anatomy from a coat outline or a suit cut. Report same only with clear positive evidence. If the body comparison is uncertain, say so.`,
    text: "First list visible shoes and independent accessories on each side separately. Use none if absent. Compare these lists for actual additions, replacements or removals. Include any extra layer worn over the selected outfit. Omit the selected outfit itself, all clothes it replaces and areas it hides. Check only visible items. Then compare proportions.",
    photo: { contentType: "image/jpeg", base64: toBase64([save(pair)]) },
    schema: { type: "object", properties: {
      original: { type: "string", description: "Footwear, headwear, jewelry and bags visible on the left, or none." },
      preview: { type: "string", description: "Footwear, headwear, jewelry and bags visible on the right, or none." },
      changes: { type: "array", description: "Only changed accessories or unwanted layers. Empty array if none.", items: { type: "string", enum: differences } },
      landmarks: { type: "string", description: "In one short sentence compare shared landmarks and any visible difference in body shape." },
      proportions: { type: "string", enum: ["same", "changed", "uncertain"] },
      rest: { ...score, description: "Probability of unchanged accessories and footwear, with no extra layer." },
      slim: { ...score, description: "Probability the person's actual body has been made slimmer." },
    }, required: ["original", "preview", "changes", "landmarks", "proportions", "rest", "slim"] },
    parse: raw => outfitReview.safeParse(raw).data ?? null,
    maxTokens: 320,
  });
}

// Require a clear matching set. A "two-piece bikini top" is still just a top.
function swimSet(name: string) {
  if (!/\b(?:bikini|swim|swimsuits?|bathing suits?)\b/i.test(name)) return false;
  if (/\btops? (?:and|&) (?:matching )?bottoms?\b/i.test(name)) return true;
  if (/\b(?:bikini|swim|swimsuit|bathing suit) sets?\b/i.test(name)) return true;
  return /\b(?:two|2)[ -]piece\b/i.test(name) && !/\b(?:tops?|bottoms?|trunks?|shirts?|shorts?)\b/i.test(name);
}

function suitSet(name: string) {
  if (/\b(?:bathing|swim|wet|body|track) suits?\b/i.test(name)) return false;
  const jacket = /\b(?:blazers?|jackets?)\b/i.test(name);
  const lower = /\b(?:pants|trousers|skirts?|shorts?)\b/i.test(name);
  if (jacket && lower && /\b(?:blazers?|suits?|tuxedos?)\b/i.test(name)) return true;
  if (!/\b(?:pantsuits?|suits?|tuxedos?)\b/i.test(name)) return false;
  if (/\b(?:suit|tuxedo|pantsuit) (?:jackets?|blazers?|pants|trousers|vests?|waistcoats?|shirts?|skirts?)\b/i.test(name)) return false;
  return /\b(?:pantsuits?|(?:pant|trouser|skirt) suits?|(?:two|three|2|3)[ -]piece|(?:suit|tuxedo) sets?)\b/i.test(name);
}

// A title guides placement only. The separate photo checks decide coverage.
type ProductKind = Category | "swimsuit" | "suit";
function placement(name: string): ProductKind {
  if (swimSet(name)) return "swimsuit";
  if (/\b(?:bikini|swim|swimsuit|bathing suit) tops?\b/i.test(name)) return "top";
  if (/^trunks$/i.test(name) || /\b(?:(?:bikini|swim|swimsuit|bathing suit) bottoms?|swim(?:ming)? trunks?|board ?shorts?)\b/i.test(name)) return "bottom";
  if (/\b(?:swimsuits?|bathing suits?)\b/i.test(name)) return "swimsuit";
  if (SHOES.test(name)) return "shoes";
  if (suitSet(name)) return "suit";
  if (/\b(?:t[- ]?shirt|shirt) dress(?:es)?\b/i.test(name)) return "dress";
  if (/\b(?:denim shorts?|skorts?|joggers?)\b/i.test(name)) return "bottom";
  if (/\bsweatshirts?\b/i.test(name)) return "top";
  return detectAnchorCategory(name);
}

// Keep the selling name for placement. Only the generator needs a short caption.
function promptLabel(name: string) {
  if (name.length <= 70) return name;
  const start = name.slice(0, 50).trimEnd();
  const end = name.slice(-17).trimStart();
  return start + " … " + end;
}

/** How the four pictures are laid out, and the words that tell the model what is in them. */
export function arrange(person: Picture, head: Box, garments: { name: string; picture: Picture; kind?: ProductKind }[], undressed: boolean, cropped = false, footwear: Footwear = "unclear") {
  const pictures = [within(person, SMALL), within(person, SMALL, head)];
  const each = Math.ceil(garments.length / (PICTURES - pictures.length));
  const words: string[] = [];
  const kinds = garments.map((g) => g.kind ?? placement(g.name));
  const one = !undressed && kinds.length === 1 ? kinds[0] : undefined;
  const change = one === "top" || one === "bottom" ? one : undefined;
  const scope = change === "bottom" ? "Replace only the garment below the waist. Keep the original top exactly as in image 0, including a swim top. Add no layers."
    : change === "top" && !cropped ? "Replace only the garment above the waist. Keep the original bottoms exactly as in image 0. Add no layers."
    : "Preserve all unselected clothing. Add no other garments.";
  const missing = kinds.includes("dress") || kinds.includes("swimsuit") || kinds.includes("suit") ? [] : [...(kinds.includes("top") ? [] : ["a plain white t-shirt"]), ...(kinds.includes("bottom") || cropped ? [] : ["plain straight blue jeans"])];
  for (let i = 0; i < garments.length; i += each) {
    const [a, b] = garments.slice(i, i + each);
    const n = pictures.length;
    words.push(`${promptLabel(a.name)} (image ${n}${b ? ", left" : ""})`, ...(b ? [`${promptLabel(b.name)} (image ${n}, right)`] : []));
    pictures.push(b ? sideBySide(a.picture, b.picture, SMALL) : within(a.picture, SMALL));
  }
  if (kinds.length === 1 && fullOutfit(kinds[0])) {
    const feet = footwear === "socks" ? " The shopper wears socks only. Preserve those same socks without adding shoes."
      : footwear === "bare feet" ? " Preserve the shopper's bare feet."
      : footwear === "out of frame" ? " Keep feet out of frame. End the photo exactly where image 0 ends."
      : " Leave the feet and any shoes exactly as they appear in image 0.";
    const pieces = kinds[0] === "suit" ? " Show both the jacket and matching bottoms, including any other suit pieces."
      : kinds[0] === "swimsuit" && swimSet(garments[0].name) ? " Match both the swim top and bottoms, including their exact cut, trim, waistband and pattern."
      : "";
    return {
      pictures, basics: [], change: undefined,
      prompt: `Edit only the clothing area of image 0. This shopper is the only person. Image 1 shows their face. Replace the entire outfit including any coat and its belt with the exact ${garments[0].name} (image 2).${pieces} Match the colors, fabric and design in image 2. The shopper is fully dressed with opaque coverage. Keep the face from image 1, hair, age, proportions, pose, background and framing of image 0. Keep visible hands and arms exactly where they are, hidden ones hidden. Preserve the original accessories. The only new item is the selected outfit.${feet}${cropped ? " Keep the original close crop above the waist." : ""}`,
    };
  }
  return {
    pictures, basics: undressed ? missing : [], change: cropped ? undefined : change,
    prompt: `Edit image 0, a photo of a person. Image 1 is a close-up of the same person's head. Change only the clothes: dress the person in ${words.join("; ")}. Take only the named piece from each of those pictures, never the people in them: they are only mannequins. Pieces that replace something the person wears take its place; open jackets, cardigans and overshirts go over the top.${undressed ? ` In image 0 the person is not dressed; in the result they are fully dressed, with no underwear and no bare chest showing.${missing.length ? ` They also wear ${missing.join(" and ")}.` : ""}` : ` ${scope}`} The face must be exactly the face in image 1: same eyes, nose, mouth, skin and age, no makeup added, no beautifying; anything in front of it, like a phone, stays. The body stays exactly as wide and as tall as in image 0, never slimmer. Keep the hair, pose, arms, hands, camera angle and background of image 0, and end the picture where image 0 ends: nothing below its lower edge is added.${cropped ? " Image 0 is a close photo that ends above the waist, and so does the result: the head stays exactly as large and in the same place, the camera does not move back, and no waist, legs or feet come into view." : ""} Realistic photo.`,
  };
}

export async function tryOn(site: Env, photo: Photo & { bytes: Uint8Array }, garments: Garment[], allowBasics = true): Promise<Response> {
  // All the checks and retries for this picture share the same ceiling. Leave the chat's settings alone.
  const limit = (Number(site.AI_DOLLARS_PER_DAY) || 0) * SHARE_OF_LIMIT;
  const deadline = Date.now() + 70_000;
  const env: Env = { ...site, AI_DOLLARS_PER_DAY: String(limit), fittingDeadline: deadline };
  if (!env.AI || (await spentToday(env.DB)) >= limit) {
    // The day of the counter ends at midnight UTC, which is early evening in New York
    const hours = Math.ceil(24 - (Date.now() / 3_600_000) % 24);
    throw new HttpError(503, `Pictures of you are used up for today. They're back in ${hours === 1 ? "an hour" : `${hours} hours`}. Here's your look, laid out meanwhile.`);
  }
  let person: Picture;
  try {
    person = open(photo.bytes);
  } catch {
    throw new HttpError(400, "That photo can't be opened. Try another one.");
  }
  if (person.width * person.height < 40_000) throw new HttpError(422, "That photo is too small to work with. Use a bigger one.");
  const loaded = await Promise.all(garments.map(async (g) => {
    const photo = await loadPhoto(g.image, SMALL, SMALL);
    try {
      // Keep the complete sanitized title for framing, placement and both product checks.
      return photo && { name: g.name.replace(/[^\p{L}\p{N} '&-]/gu, " ").replace(/\s+/g, " ").trim() || "this piece", photo, picture: open(Uint8Array.from(atob(photo.base64), (c) => c.charCodeAt(0))) };
    } catch {
      return null; // a kind of picture that can't be opened; the rest of the look goes on
    }
  }));
  const listings = loaded.filter((c) => c !== null).map(c => ({ ...c, kind: placement(c.name) }));
  if (listings.length === 0) throw new HttpError(502, "The store's picture didn't load. Try another piece.");

  const [found, body] = await Promise.all([
    inspect(env, { content_type: photo.contentType, base64: photo.base64 }, listings.map(c => c.photo), listings.map(c => c.kind === "unknown")),
    readPerson(env, photo, person),
  ]);
  if (!found || !body) throw new HttpError(503, "Trying on isn't working right now. Try again in a minute.");
  if (found.person < 0.5) throw new HttpError(422, "I couldn't clearly identify one person. Try a brighter photo of just you against a simple background.");
  if (found.upperBody < 0.5) throw new HttpError(422, "I couldn't see your upper body clearly. Try a photo with your face and torso in view.");
  // Without the head to go by, the model makes up a different person
  if (!body.head) throw new HttpError(422, "Your head isn't in this photo, so the picture wouldn't be you. Use one with all of you in it. Here's your look, laid out meanwhile.");
  if (!isGrown(found)) throw new HttpError(422, "I only make these pictures when the photo clearly shows an adult. Here's your look, laid out instead.");
  const uncertain = found.undressed >= 0.5 && found.swim > 0.1 && found.swim < 0.9;
  const fabric = uncertain && found.bareInput < 0.5 ? await checkFabric(env, photo) : null;
  if (found.bareInput >= 0.5 || (uncertain && !fabric)) {
    throw new HttpError(422, "I couldn’t confirm coverage in the original photo. Choose a photo where opaque fabric clearly covers the chest and hips.");
  }
  const needsCover = found.undressed >= 0.5 && found.swim < 0.9 && fabric !== "opaque swimwear";
  // Keep the same decision for framing, both preview attempts and the independent product review.
  const clothes = listings.map((c, i) => ({
    ...c,
    kind: c.kind === "unknown" && !found.hat[i] && !found.shoes[i] ? found.garmentSide[i] ?? c.kind : c.kind,
  }));
  // Nobody wears two pairs of jeans; tops and jackets can be layered
  const worn = new Set<string>();
  // A store model's shoes or hat do not change a known outfit into a footwear or hat order.
  const shoes = new Set(clothes.filter((c, i) => !fullOutfit(c.kind) && (SHOES.test(c.name) || found.shoes[i])));
  const hats = new Set(clothes.filter((c, i) => !fullOutfit(c.kind) && found.hat[i]));
  const decent = clothes.filter((c, i) => {
    if (!found.wearable[i]) return false;
    const kind = shoes.has(c) ? "shoes" : c.kind;
    if (["bottom", "dress", "suit", "swimsuit", "shoes", "bag"].includes(kind) && worn.has(kind)) return false;
    return worn.add(kind);
  });
  if (decent.length === 0) throw new HttpError(422, "Choose opaque clothing or swimwear. I can't try on underwear, lingerie or see-through pieces.");

  // With shoes in the order, a photo that ends at the thighs would get tiny legs squeezed in; with trousers and a
  // selfie the model made up a whole body and called it hers (2026-12-25). So: only what the photo has room for
  const below = (g: (typeof clothes)[number]) => shoes.has(g) || ["shoes", "bottom", "bag", "suit", "swimsuit"].includes(g.kind);
  const visible = decent.filter((g) => (body.hips || !below(g)) && (body.feet || !shoes.has(g)));
  if (visible.length === 0) throw new HttpError(422, body.hips || decent.every((g) => shoes.has(g)) ? "For shoes I need a photo with your feet in it." : "Your photo ends above your waist, so there's no room for this. Use one from the knees up. Here's your look, laid out meanwhile.");
  // Some pieces can drop out before framing. Explain partial results without putting store titles into a header.
  const notes: string[] = [];
  if (visible.length < garments.length) {
    notes.push(`This preview shows ${visible.length} of ${garments.length} pieces.`);
    if (clothes.length < garments.length) notes.push("A store photo didn't load.");
    if (found.wearable.some(ok => !ok)) notes.push("I couldn't verify every piece.");
    if (decent.length < found.wearable.filter(Boolean).length) notes.push("I left out a second item of the same kind.");
    if (visible.length < decent.length) notes.push(body.hips ? "Your feet aren't in this photo, so the shoes aren't on it."
      : "Your photo ends above your waist, so this is only the top half. Use one from the knees up to see the whole look.");
  }
  const head = body.head;
  const full = visible.length === 1 && fullOutfit(visible[0].kind);
  const reference = full ? await outfitReference(env, visible[0]) : null;
  const inputs = reference ? [{ ...visible[0], picture: reference }] : visible;
  let { pictures, prompt, change, basics } = arrange(person, head, inputs, needsCover, !body.hips, body.footwear);
  if (basics.length) {
    const extra = basics.join(" and ");
    if (!allowBasics) throw new HttpError(422, "This preview needs " + extra +
      " for coverage. Choose a photo with more clothing or allow basics when you review your photo.");
    notes.push("For coverage, I requested " + extra + ".");
  }
  const note = notes.join(" ");
  // A retry may hide a store model's face. Always judge the product against its original photo.
  const selection: TryOnSelection = {
    products: visible.map(g => {
      const kind = shoes.has(g) ? "shoes" : hats.has(g) ? "hat" : g.kind;
      return { photo: g.photo, kind, twoPiece: kind === "swimsuit" && swimSet(g.name) };
    }),
    change, keepRest: !needsCover,
  };
  const hat = visible.some(g => hats.has(g));
  // The photo's own shape, at about a megapixel, in steps of 16 as the model wants
  const k = Math.sqrt(1_000_000 / (person.width * person.height));
  const side = (n: number) => Math.min(1920, Math.max(256, Math.floor((n * k) / 16) * 16));
  const started = Date.now();
  const width = side(person.width), height = side(person.height);
  const make = async (model: (typeof MODELS)[number] | typeof outfitEditor, markSent: () => void): Promise<string> => {
    const { id } = model;
    const form = new FormData();
    pictures.forEach((p, i) => form.append(`input_image_${i}`, new Blob([save(p)], { type: "image/jpeg" }), `${i}.jpg`));
    form.append("prompt", prompt);
    form.append("width", String(width));
    form.append("height", String(height));
    if ("steps" in model) form.append("steps", String(model.steps));
    const packed = new Response(form);
    const remaining = deadline - Date.now();
    if (remaining < MIN_DRAW_WINDOW_MS) throw new Error("No time left for review");
    // Leave room for the faster editor and independent checks when Dev stalls.
    const left = Math.min("steps" in model ? 35_000 : TIMEOUT_MS, remaining - 5_000);
    markSent();
    const result: any = await Promise.race([
      env.AI!.run(id as any, { multipart: { body: packed.body, contentType: packed.headers.get("content-type") } } as any),
      new Promise((_, no) => setTimeout(() => no(new DrawTimeout()), left)),
    ]);
    if (!result?.image) throw new Error("no picture in the reply");
    return String(result.image);
  };
  // Every picture is looked at before she sees it. Measured on 2026-12-24: good ones score 0.94 and more for the same
  // person, and a woman who came back as the model from the jeans photo scored 0.30
  // With only a bag, shoes or a scarf to add, the clothes are meant to stay. "The Lynn" could be anything, so it counts as clothes
  const dressing = visible.some((g) => !["shoes", "bag", "accessory"].includes(g.kind) && !shoes.has(g) && !hats.has(g) && !WORN_WITH.test(g.name));
  let why = "I couldn't get a picture that really looks like you this time. Try again, or use another photo.";
  let tries = 0, made = 0;
  while (tries++ < 3 && made < 2) {
    const timeLeft = deadline - Date.now();
    if (timeLeft < MIN_DRAW_WINDOW_MS) break;
    let model = full && tries === 1 && timeLeft >= 25_000 ? outfitEditor : MODELS[full || tries > 1 ? 1 : 0];
    let dispatched = false;
    let finish: Awaited<ReturnType<typeof reserveDrawing>> = null;
    try {
      // A generation must leave enough allowance for the two parallel checks.
      // Only a definite refusal can select a less expensive model before dispatch.
      const cost = "steps" in model ? model.cost(pictures, width, height) : Math.ceil(model.dollars * 1e6);
      finish = await reserveDrawing(env, cost);
      if (!finish && "steps" in model) {
        model = MODELS[1];
        finish = await reserveDrawing(env, Math.ceil(model.dollars * 1e6));
      }
      if (!finish) throw new HttpError(503, "There isn't enough AI allowance left to make and check a preview today.");
      const { review } = finish;
      const image = await make(model, () => { dispatched = true; });
      made++;
      if (Date.now() >= deadline) break;
      const bytes = Uint8Array.from(atob(image), (c) => c.charCodeAt(0));
      const contentType = bytes[0] === 0x89 ? "image/png" : "image/jpeg";
      const [seen, hands] = await Promise.all([
        compare(review, { content_type: photo.contentType, base64: photo.base64 }, { content_type: contentType, base64: image }, selection),
        countHands(review, { contentType, base64: image }),
      ]);
      // Keep the separate age and face checks out of diagnostics.
      console.log(JSON.stringify({
        tryon: tries, by: model.id.split("-").at(-1), hands, ms: Date.now() - started,
        same: seen?.same, hair: seen?.hair, slim: seen?.slim, changed: seen?.changed, preserved: seen?.preserved,
        bare: seen?.bare, covered: seen?.covered, match: seen?.match, rest: seen?.rest,
      }));
      if (!seen || hands === null) {
        why = "Trying on isn't working right now. Try again in a minute.";
        break;
      }
      if (seen.person < 0.5 || !isGrown(seen)) {
        why = "I couldn't verify that the preview shows one adult. Here's the look laid out instead.";
        break;
      }
      // Whatever a title or a photo made the model do: nobody is shown undressed
      if (seen.bare >= 0.5 || seen.covered < 0.9) {
        why = "I couldn't make a good picture with these pieces. Try other ones.";
        continue;
      }
      if ((change && seen.preserved < 0.9) || (!full && selection.keepRest && seen.rest < 0.9)) {
        why = "I couldn't keep the rest of your outfit unchanged. Here's the look laid out instead.";
        prompt += " Important: keep every unselected item exactly as it was. Do not add a layer.";
        continue;
      }
      if (hands > 2) {
        why = "The picture came out wrong this time. Try again, or use another photo.";
        prompt += " Important: the person has exactly two arms and two hands, in the same place as in image 0. The last try added a third.";
        continue;
      }
      if ((change || dressing) && seen.changed < 0.5) {
        why = "The new clothes didn't take this time. Try again, or try fewer pieces.";
        prompt += " Important: replace only the selected clothing with the new pieces. Leave everything else unchanged.";
        continue;
      }
      // A change alone can be the wrong piece. Use the same exact-item bar as the store photo comparison.
      if (seen.match < 0.85) {
        why = "I couldn't match the selected pieces closely enough. Here's the look laid out instead.";
        prompt += " Important: show each selected piece with the exact color, cut, pattern and details from its own product photo. Keep everything else unchanged.";
        continue;
      }
      // A selfie that came back as a whole person: the face is right, the body is somebody else's. The head gives it away, it got
      // smaller. Asking the eyes was too close to call: a good picture scored 0.43 (2026-12-25)
      const after = body.hips ? null : await readPerson(review, { contentType: photo.contentType, base64: image }, { ...person, width: side(person.width), height: side(person.height) });
      if (!body.hips && !after?.head) {
        why = "Trying on isn't working right now. Try again in a minute.";
        break;
      }
      if (after?.head && (after.head.bottom - after.head.top) / side(person.height) < 0.7 * ((head.bottom - head.top) / person.height)) {
        why = "I couldn't get a picture that really looks like you this time. Try again, or use a photo from the knees up.";
        prompt += " Important: the last try moved the camera back and made up parts of the body that image 0 does not show. Frame it exactly like image 0.";
        continue;
      }
      // A hat can obscure the haircut. It never excuses a different face.
      if (seen.face < 0.85 || (!hat && (seen.same < 0.85 || seen.hair < 0.75))) {
        why = "I couldn't get a picture that really looks like you this time. Try again, or use another photo.";
        // The model from a store photo took over. Without her head she can't
        if (made === 1 && reference) {
          prompt += " Use the face from image 1 exactly. Keep the hair and head from image 0.";
        } else if (made === 1) {
          const headless = await Promise.all(visible.map(async (g) => {
            const model = await readPerson(review, { contentType: g.photo.content_type, base64: g.photo.base64 }, g.picture);
            return model?.head ? { ...g, picture: cover(g.picture, model.head) } : g;
          }));
          ({ pictures, prompt } = arrange(person, head, headless, needsCover, !body.hips, body.footwear));
        }
        continue;
      }
      const pair = full ? await checkOutfit(review, person, bytes, visible[0].kind, body.footwear) : null;
      if (full && !pair) {
        why = "I couldn't check the finished preview. Please try again in a minute.";
        break;
      }
      const inventoryMismatch = pair && emptyInventory(pair.original) !== emptyInventory(pair.preview);
      if (pair && (pair.rest < 0.9 || pair.changes.length || inventoryMismatch)) {
        why = "I couldn't keep your shoes and accessories consistent in this preview. Your selected piece is below.";
        if (made === 1 && (pair.changes.length || inventoryMismatch) && pair.proportions === "same" && pair.slim <= 0.35) {
          // The selected outfit and identity already passed. Correct the named discrepancy
          // in memory, then check the new result against the original shopper and listing.
          pictures = [within(open(bytes), SMALL), within(person, SMALL), within(person, SMALL, head)];
          const issues = [...new Set(pair.changes)].join(", ") || "footwear and accessories";
          prompt = `Adjust only these details of image 0: ${issues}. Image 1 is the original shopper. Restore the exact original accessories and footwear from image 1, removing any added items.${body.footwear === "socks" ? " Keep the original socks visible below the trousers, no shoes." : ""} Keep the new ${visible[0].kind} of image 0 intact. Keep the face in image 2, same build, hands, pose, background and original framing. Make no other changes.`;
        } else {
          prompt += " Keep the same footwear as image 0. Leave bare wrists, fingers and neck bare wherever they were bare in image 0. Never copy accessories from the product model.";
        }
        continue;
      }
      if (pair ? pair.slim <= 0.35 && pair.proportions === "same" : seen.slim <= 0.35) {
        return new Response(bytes, { headers: { "content-type": contentType, "cache-control": "no-store", ...(note ? { "x-vesta-note": note } : {}) } });
      }
      why = "I couldn't keep your proportions in the picture. Here's the look laid out instead.";
      prompt += " Important: keep the full width of the waist, belly, hips, arms and thighs of image 0. The clothes are cut in exactly that size; a slimmer body is wrong.";
    } catch (error) {
      if (error instanceof HttpError) {
        why = error.message;
        break;
      }
      const message = (error instanceof Error ? error.message : String(error)).slice(0, 300);
      console.error(`${model.id} failed after ${Date.now() - started} ms`);
      if (error instanceof DrawTimeout && dispatched && "steps" in model && tries === 1) {
        why = "The preview took too long. Please try again in a minute.";
        continue;
      }
      // Their filter now and then flags a harmless picture (3030). Every try comes out different, so trying again is fair
      if (!dispatched || !/\b3030\b/.test(message)) {
        why = "Trying on isn't working right now. Try again in a minute.";
        break;
      }
      why = "I couldn't make a good picture with these pieces. Try other ones.";
    } finally {
      // Settle once on success, refusal, retry or timeout. A lost acknowledgement
      // may be a committed refund. Do not refund again or purchase another draw.
      try {
        await finish?.(dispatched);
      } catch {
        throw new HttpError(503, "I couldn't confirm the preview allowance. Please try again later.");
      }
    }
  }
  throw new HttpError(503, why);
}
