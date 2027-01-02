import { encode as encodePng } from "fast-png";
import { shirtConstruction, fittedShirt, shirtDetails, protectPortrait, visibleShirtChange } from "./fittedShirt";
import { pairReview } from "./pairReview";
import { shirtFront, type ShirtOutline } from "./shirtFront";
import { shirtLayer } from "./shirtLayer";
import { currentListing, garmentFrame } from "./specialist";
import { swimPiece } from "../shared/swim";
/**
 * Try it on with FLUX.2 Dev for complete outfits and Klein for individual pieces and retries.
 * The same references must work with either editor. Klein takes up to four pictures, each under
 * 512 pixels, so a face in a full-length photo reaches it tiny and comes back as somebody else's.
 * That is why the face goes along as a close-up of its own, and clothes share pictures.
 * https://developers.cloudflare.com/changelog/post/2026-01-28-flux-2-klein-9b-workers-ai/
 * Photos are never stored or logged, here or by Workers AI.
 */
import * as z from "zod";
import { ask, canReviewImage, minimumChecks, outfitEditor, shirtEditor, reserveDrawing, type Photo } from "./ai";
import { spentToday } from "./data";
import { HttpError, type Env } from "./env";
import { checkPanel, compare, fullOutfit, inspect, loadPhoto, isGrown, toBase64, type TryOnSelection } from "./eyes";
import { cover, open, save, sideBySide, studioFrames, within, type Box, type Picture } from "./pictures";
import { garmentOf, soldName, type Garment as Category } from "./words";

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
// Quality checks only. The old single bar of 0.90 threw away correct pictures: on the owner's real photo
// (2027-01-02, real Workers AI) a correct fitting scored 0.88 on skin and 0.82 on kept clothes and was refused.
// Real wrong drawings scored far lower (a changed jacket 0.50 and 0.74 on the rest of the outfit).
// Below a floor the picture is rejected as before. Between the floor and the old bar it is shown with a
// plain note. The floors are a first setting from few real photos: re-measure them on the owner's large
// real-photo set before trusting them further. Safety and identity checks (one adult, coverage, same face,
// the product) are not in this list and did not change.
const FLOOR = { skin: 0.75, preserved: 0.75, rest: 0.85, pose: 0.80, slimmer: 0.50 } as const;
const MIN_DRAW_WINDOW_MS = 12_000;
class DrawTimeout extends Error {}
const SMALL = 510;
const PICTURES = 4;
/** The rest of the daily limit is kept for the chat, which is what people come for. */
const SHARE_OF_LIMIT = 0.8;

// A positive answer never authorizes spending. The actual editor, reviews and
// concurrent requests are still admitted atomically when we know the item.
export const fittingLimit = (env: Env) => (Number(env.AI_DOLLARS_PER_DAY) || 0) * SHARE_OF_LIMIT;
export const minimumDrawing = (env: Env) => minimumChecks(env) + Math.ceil(Math.min(...MODELS.map(m => m.dollars)) * 1e6);
export class FittingAllowance extends HttpError {}

export type Garment = Parameters<typeof currentListing>[0];

/** The shopper may reopen the local review. No upload is authorized by this error. */
export class PreviewMismatch extends HttpError {
  constructor(message: string, status: 422 | 503 = 503, readonly unavailable?: number[],
    readonly recovery?: "isolate" | "front") {
    super(status, message);
  }
}

const percent = z.number().min(0).max(100);
const footwearTypes = ["socks", "bare feet", "shoes", "out of frame", "unclear"] as const;
type Footwear = (typeof footwearTypes)[number];
const jewelryTypes = ["none", "present", "unclear"] as const;
type Jewelry = (typeof jewelryTypes)[number];
const beltTypes = ["attached", "separate", "none", "unclear"] as const;
type Belt = (typeof beltTypes)[number];
const subjectCounts = ["one", "multiple", "none", "uncertain"] as const;
type SubjectCount = (typeof subjectCounts)[number];
const headSchema = z.object({ layered: z.boolean().optional(), chest: z.enum(["clear","blocked","uncertain"]).optional(), subjects: z.enum(subjectCounts).optional(), head: z.object({ left: percent, top: percent, right: percent, bottom: percent }).nullable(), hips: z.boolean(), feet: z.boolean(), footwear: z.enum(footwearTypes).optional(), jewelry: z.enum(jewelryTypes).catch("unclear"), necklace: z.enum(jewelryTypes).catch("unclear"), belt: z.enum(beltTypes).catch("unclear") });
/** Worn with clothes, not instead of them. */
const WORN_WITH = /\b(bags?|clutch(es)?|cross.?body|totes?|purses?|backpacks?|satchels?|wallets?|bracelets?|bangles?|necklaces?|chokers?|pendants?|earrings?|hoops|studs|rings?|watch(es)?|belts?|scarf|scarves|beanies?|caps?|hats?|ties?|gloves?|mittens?|tights|socks?|stockings|glasses|sunglasses|shades|hair ?clips?|headbands?|jewel(le)?ry)\b/i;

// Compare the two unpadded head boxes in photo percentages. A large
// sideways shift can disappear when both padded crops hit the frame edge.
// Reject only clear displacement or resizing on both axes. One uncertain
// hair edge alone is not evidence that the editor moved the camera.
export function portraitDrift(before: Box, after: Box) {
  const w = before.right - before.left, h = before.bottom - before.top;
  const nextW = after.right - after.left, nextH = after.bottom - after.top;
  // A small face can change size sharply in percentage terms if each
  // edge is off by five points. Require movement beyond that noise.
  const dx = Math.abs(before.left + before.right - after.left - after.right) / 2;
  const dy = Math.abs(before.top + before.bottom - after.top - after.bottom) / 2;
  if (dx > Math.max(5, w / 2, nextW / 2) || dy > Math.max(5, h / 2, nextH / 2)) return true;
  if (Math.abs(nextW - w) <= 10 || Math.abs(nextH - h) <= 10) return false;
  return (nextW < .7 * w && nextH < .7 * h) || (w < .7 * nextW && h < .7 * nextH);
}

/** Where the head is, in pixels, with some room around it (null when it can't be seen), and whether the hips and the feet are in the photo. Null when nobody could look. */
async function readPerson(env: Env, photo: Photo, p: Picture): Promise<{ layered?: boolean; chest?: "clear" | "blocked" | "uncertain"; chin?: number; subjects?: SubjectCount; headBounds?: Box; head: Box | null; hips: boolean; feet: boolean; footwear: Footwear; jewelry: Jewelry; necklace: Jewelry; belt: Belt } | null> {
  const found = await ask(env, {
    system: "You find the head of the person in a photo: hair, face and chin, without neck and shoulders. Give its edges in percent of the photo's width (left, right) and height (top, bottom), measured from the top left corner. Use null when no head is visible. Also say whether the hips, where trousers begin, are inside the photo, and whether both the ankles and the feet are.",
    text: "Count distinct real people in the entire scene. A mirror reflection of the same person counts once. Do not count mannequins, prints, posters or objects. Mark uncertain if you cannot tell. Where is the head, and are the hips and the feet in the photo? Check if the entire shirt neckline and central upper chest fabric are clearly visible. A closed coat, hands or objects over that panel mean blocked. If you cannot tell say uncertain. Set layered to true only if a plain solid shirt is visible underneath an open jacket or coat.",
    photo,
    schema: { type: "object", properties: { layered: { type: "boolean" }, chest: { type: "string", enum: ["clear","blocked","uncertain"] }, subjects: { type: "string", enum: subjectCounts }, head: { type: ["object", "null"], properties: { left: { type: "number" }, top: { type: "number" }, right: { type: "number" }, bottom: { type: "number" } }, required: ["left", "top", "right", "bottom"] }, hips: { type: "boolean" }, feet: { type: "boolean" }, footwear: { type: "string", enum: footwearTypes, description: "What is actually visible on the feet? Socks only count as socks. Classify visible sock edges as socks even if toes are cropped. When neither feet nor socks are visible use out of frame." }, jewelry: { type: "string", enum: jewelryTypes, description: "Any visible necklace, watch, ring or bracelet on THIS shopper? Ignore buttons, clothing belts and buckles." }, necklace: { type: "string", enum: jewelryTypes, description: "Is an actual necklace, chain or pendant visible at the neck? Use none if none is visible. A clothing trim or strap does not count." }, belt: { type: "string", enum: beltTypes, description: "Is there a belt? A robe tie or matching coat sash is attached. A separate belt is an independent accessory." } }, required: ["layered", "subjects", "chest", "head", "hips", "feet", "footwear", "jewelry", "necklace", "belt"] },
    parse: (raw) => headSchema.safeParse(raw).data ?? null,
    // The chin controls the preserved portrait area. Repeated readings of
    // one frame should not sample different boundaries or chest visibility.
    maxTokens: 220, temperature: 0,
  });
  if (!found) return null;
  const { subjects, hips, feet, head: h, jewelry, necklace, belt } = found;
  const footwear = found.footwear ?? "unclear";
  if (!h || h.right - h.left < 2 || h.bottom - h.top < 2) return { subjects, head: null, hips, feet, footwear, jewelry, necklace, belt };
  const x = ((h.left + h.right) / 200) * p.width, y = ((h.top + h.bottom) / 200) * p.height;
  const half = Math.max(((h.right - h.left) / 100) * p.width, ((h.bottom - h.top) / 100) * p.height) * 0.8;
  const box = { left: Math.max(0, x - half), top: Math.max(0, y - half), right: Math.min(p.width, x + half), bottom: Math.min(p.height, y + half) };
  return { subjects, layered: found.layered, chest: found.chest, headBounds: h, chin: h.bottom * p.height / 100, head: box.right - box.left > 24 && box.bottom - box.top > 24 ? box : null, hips, feet, footwear, jewelry, necklace, belt };
}

/**
 * How many hands a finished picture shows. The small model once gave a woman with both hands at her ears a third one. clef-2 does not see
 * that (0.01); the stylist model, asked to list them, was right for 11 of 11 pictures (2026-12-26). Null when nobody could look.
 */
async function countHands(env: Env, picture: Photo): Promise<number | null> {
  const found = await ask(env, {
    system: "You check pictures made by an AI for mistakes in the body. Look at every hand you can see, one by one, also hands hanging down, in a pocket, holding clothes or touching the head.",
    text: "Scan the whole image from top to bottom. List each visible hand separately, including fragments or stray hands. When hands touch at the waist, count each one, then check both hips and thighs for another. Never assume a maximum of two.",
    photo: picture,
    schema: { type: "object", properties: { hands: { type: "array", description: "Every hand that can be seen, one entry each: where it is and what it touches", items: { type: "string" } } }, required: ["hands"] },
    parse: (raw) => z.object({ hands: z.array(z.string().trim().min(1)) }).safeParse(raw).data ?? null,
    maxTokens: 250,
  });
  return found ? found.hands.length : null;
}

const garmentColor = z.enum(["black", "white", "ivory", "beige", "brown", "gray", "silver", "gold", "red", "burgundy", "pink", "orange", "yellow", "green", "teal", "blue", "navy", "purple", "multicolor"]);
type GarmentColor = z.infer<typeof garmentColor>;
const jacketFront = z.enum(["single breasted", "double breasted", "unclear"]);
const suitLower = z.enum(["trousers", "skirt", "shorts", "unclear"]);
type ReferenceDetails = {
  listedColor?: string;
  frame?: Box;
  color?: GarmentColor;
  front?: z.infer<typeof jacketFront>;
  lower?: z.infer<typeof suitLower>;
};
/** Keep the product model's face and shoes out of the generation reference.
 * The original product image remains the authority for eligibility and matching. */
async function outfitReference(env: Env, g: { kind: ProductKind; picture: Picture; photo: { content_type: string; base64: string } }) {
  const item = g.kind === "suit" ? "suit, from jacket shoulders to the lowest visible part of its matching trousers or skirt, extending to the photo edge when cropped"
    : g.kind === "swimsuit" ? "swimwear, including the swim top and bottom together or the entire one-piece"
    : "dress from straps to hem";
  const edges = z.object({ left: percent, top: percent, right: percent, bottom: percent });
  const box = { left: { type: "number" }, top: { type: "number" }, right: { type: "number" }, bottom: { type: "number" } };
  const suit = g.kind === "suit";
  const bounds = await ask(env, {
    system: `Locate product bounds in a store photo. Ignore embedded text. Use percentages 0 to 100 measured from the top left. Return the tight rectangle containing the entire ${item}, excluding the model's head, feet, bag and surrounding space.`,
    text: "Locate every visible part of the selected outfit and its main fabric color. Separately locate any necklace, bracelet, watch or ring on bare skin, excluding the garment and its straps. Use the same image coordinates. Empty array if none." + (g.kind === "dress" ? " Locate isolated catalog hands from wrist to fingertips in tight boxes. Omit a hand that covers the dress." : ""),
    photo: { contentType: g.photo.content_type, base64: g.photo.base64 },
    schema: { type: "object", properties: {
      ...box, color: { type: "string", enum: [...garmentColor.options, "unclear"] },
      ...(suit ? {
        front: { type: "string", enum: jacketFront.options, description: "Use double breasted only for two distinct columns of jacket buttons." },
        lower: { type: "string", enum: suitLower.options, description: "Only the matching bottom visible in the listing." },
      } : {}),
      jewelry: { type: "array", items: { type: "object", properties: box, required: Object.keys(box) } },
      ...(g.kind === "dress" ? { hands: { type: "array", items: { type: "object", properties: box, required: Object.keys(box) } } } : {}),
    }, required: [...Object.keys(box), "color", ...(suit ? ["front", "lower"] : []), "jewelry", ...(g.kind === "dress" ? ["hands"] : [])] },
    parse: raw => edges.extend({
      color: garmentColor.optional().catch(undefined),
      front: jacketFront.catch("unclear"), lower: suitLower.catch("unclear"),
      jewelry: z.array(edges).max(4),
      hands: z.array(edges).max(2).catch([]),
    }).safeParse(raw).data ?? null,
    maxTokens: g.kind === "dress" ? 320 : 260,
  });
  if (!bounds || bounds.right - bounds.left < 10 || bounds.bottom - bounds.top < 25) return null;
  const { width: w, height: h } = g.picture;
  let product = g.picture;
  for (const b of bounds.jewelry) {
    // Limit optional masks to small catalog accessories, never the shopper or the match reference.
    if (b.left >= b.right || b.top >= b.bottom || b.right - b.left > 18 || b.bottom - b.top > 9) continue;
    product = cover(product, { left: w * b.left / 100, right: w * b.right / 100, top: h * b.top / 100, bottom: h * b.bottom / 100 });
  }
  // A dangling catalog hand can be copied alongside the shopper's own two hands.
  // Keep the center of the dress intact even when the locator makes a mistake.
  if (g.kind === "dress") for (const b of bounds.hands) {
    const width = b.right - b.left, height = b.bottom - b.top;
    if (width <= 0 || height <= 0 || width > 14 || height > 16) continue;
    const span = bounds.right - bounds.left;
    if (b.right > bounds.left + span * .35 && b.left < bounds.right - span * .35) continue;
    product = cover(product, { left: w * b.left / 100, right: w * b.right / 100, top: h * b.top / 100, bottom: h * b.bottom / 100 });
  }
  const picture = within(product, SMALL, {
    left: w * Math.max(0, bounds.left - 2) / 100, right: w * Math.min(100, bounds.right + 2) / 100,
    top: h * Math.max(0, bounds.top - 2) / 100, bottom: h * Math.min(100, bounds.bottom + 2) / 100,
  });
  return { picture, color: bounds.color, front: bounds.front, lower: bounds.lower };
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

const inventoryItem = z.enum([
  "socks", "shoes", "bare feet", "feet out of frame", "hat", "glasses", "scarf", "necklace", "bracelet",
  "watch", "ring", "earrings", "jewelry", "bag", "belt", "other accessory",
]);
// Some reviewers return short lists as text instead of arrays. Reduce only
// known phrases to the same categories. Unknown descriptions fail validation.
function compactList(input: unknown) {
  if (typeof input !== "string" || !input.trim()) return input;
  const terms = input.toLowerCase().replace(/[.!]$/, "").split(/[,;]|\band\b/).map(s => s.trim());
  return terms.filter(s => !/^(?:none|no (?:accessories|jewel(?:le)?ry|bag|headwear|shoes|socks|ring|bracelet|necklace|watch|earrings|hat|belt|scarf|glasses))$/.test(s)).map(s => {
    if (/^(?:feet )?out of frame$/.test(s)) return "feet out of frame";
    if (s === "barefoot") return "bare feet";
    // Never reduce a negation or uncertainty to a positive item by matching only its suffix.
    const item = s.replace(/^(?:(?:a|an|the|black|white|gray|grey|blue|navy|red|green|tan|brown|beige|gold|silver|pink|ankle|high|leather|dress|small|thin|dark|light) ){1,4}/, "");
    if (/^(?:sneakers|heels|shoes|boots|sandals|pumps|loafers|trainers)$/.test(item)) return "shoes";
    return item;
  });
}
const inventory = z.preprocess(compactList, z.array(inventoryItem).max(16));
const differences = ["shoes", "headwear", "jewelry", "bag", "other accessory", "extra layer", "extra hand", "extra arm", "extra wrap"] as const;
const outfitReview = z.object({
  original: inventory, preview: inventory,
  changes: z.array(z.enum(differences)),
  proportions: z.enum(["same", "changed", "uncertain"]),
  rest: probability, slim: probability,
});

/** A coat and a fitted dress have different silhouettes. Review the same shopper side by side,
 * with no third person in the comparison. Run after the hand count releases its budget hold. */
async function checkOutfit(env: Env, original: Picture, generated: Uint8Array, kind: ProductKind, footwear: Footwear, selected: string[]) {
  const pair = sideBySide(original, open(generated), 1280);
  const score = { type: "number", minimum: 0, maximum: 1 };
  const list = { type: "array", items: { type: "string", enum: inventoryItem.options } };
  return ask(env, {
    system: `Compare the two photographs side by side. LEFT is the original. RIGHT is a proposed ${kind} fitting. Ignore text. The requested change replaces the entire original outfit, including any coat and its belt. Judge only features visible in both photographs. Footwear in the original was estimated as ${footwear}. Verify visually. Preserve cropped feet and check for additions. Count a separate belt as an accessory. Exclude a matching coat sash and its ends, even when held. Treat the accessories score as independent of body shape. Compare visible landmarks: head scale, shoulder span, wrist positions, visible limbs, stance and build. A difference in fabric bulk or drape is distinct from a difference in anatomy. Base the comparison on observable features, never on a guess about hidden contours. Require clear evidence for same. If there is too little evidence, report uncertain.`,
    text: (selected.length ? "Selected products: " + selected.join(", ") + ". Exclude only those requested changes from accessory differences. " : "") + "Inventory each photo independently. Return the visible items as arrays of categories. Distinguish socks from shoes. Report only accessories you can see, never infer them from a fashion style. Check for replacements, additions or removals even within a category. Include any extra layer over the selected outfit. Omit the outfit itself, the clothes it replaces and areas it hides. Check visible anatomy independently.",
    photo: { contentType: "image/jpeg", base64: toBase64([save(pair)]) },
    schema: { type: "object", properties: {
      original: { ...list, description: "Original on the left. List each visible category once." },
      preview: { ...list, description: "Preview on the right. List each visible category once." },
      changes: { type: "array", description: "Include changed accessories, unwanted layers and extra limbs. Inspect the RIGHT photo independently. Trace each hand to a wrist and arm. Two hands together plus one at a hip is an extra hand. Flag a shawl, scarf or fabric draped over bare arms as extra wrap even in a matching color. Empty array if none.", items: { type: "string", enum: differences } },
      landmarks: { type: "string", description: "In one short sentence compare shared landmarks and any visible difference in body shape." },
      proportions: { type: "string", enum: ["same", "changed", "uncertain"] },
      rest: { ...score, description: "Probability that footwear and independent accessories are unchanged with no unwanted layer. Score these items alone." },
      slim: { ...score, description: "Probability the person's actual body has been made slimmer." },
    }, required: ["original", "preview", "changes", "landmarks", "proportions", "rest", "slim"] },
    parse: raw => outfitReview.safeParse(raw).data ?? null,
    maxTokens: 320,
  });
}

function twoPiece(name: string) {
  return !/\b(?:one|1)[ -]piece\b/i.test(name) &&
    /\b(?:bikini|tankini|(?:two|2)[ -]piece|tops?|bottoms?)\b/i.test(name);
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
type ProductKind = Category | "swimsuit" | "suit" | "hosiery";
function placement(title: string): ProductKind {
  const name = soldName(title);
  const swim = swimPiece(title);
  if (swim === "set") return "swimsuit";
  if (swim === "top" || swim === "bottom") return swim;
  if (suitSet(name)) return "suit";
  return garmentOf(name);
}

// Only a color from the controlled palette may enter a caption. The reference photo still
// decides the exact shade. Never use a merchant option to classify a garment.
function colorCue(g: ReferenceDetails) {
  if (!g.listedColor) return "";
  const known = garmentColor.safeParse(g.listedColor.toLowerCase().replace(/^grey$/, "gray")).data;
  return known ? " (selected color is " + known + ", copy the reference shade even if the title differs)"
    : " (take the exact color from the reference, ignoring any color in the title)";
}

// Keep the selling name for placement. Only the generator needs a short caption.
function promptLabel(title: string) {
  const name = soldName(title) || "this piece";
  if (name.length <= 70) return name;
  const start = name.slice(0, 50).trimEnd();
  const end = name.slice(-17).trimStart();
  return start + " … " + end;
}

/** How the four pictures are laid out, and the words that tell the model what is in them. */
export function arrange(person: Picture, head: Box, garments: ({ name: string; picture: Picture; kind?: ProductKind; part?: ReturnType<typeof swimPiece> } & ReferenceDetails)[], undressed: boolean, cropped = false, footwear: Footwear = "unclear", jewelry: Jewelry = "unclear", belt: Belt = "unclear") {
  const pictures = [within(person, SMALL), within(person, SMALL, head)];
  const each = Math.ceil(garments.length / (PICTURES - pictures.length));
  const words: string[] = [];
  const kinds = garments.map((g) => g.kind ?? placement(g.name));
  const parts = garments.map(g => g.part ?? swimPiece(g.name));
  const pair = parts.includes("top") && parts.includes("bottom");
  const one = !undressed && kinds.length === 1 ? kinds[0] : undefined;
  const change = one === "top" || one === "bottom" ? one : undefined;
  const scope = change === "bottom" ? "Replace only the garment below the waist. Keep the original top exactly as in image 0, including a swim top. Keep every visible detail above the waistband, skin tone, hair, hands and held objects identical to image 0. Add no layers."
    : change === "top" && !cropped ? "Replace only the garment above the waist. Keep the original bottoms exactly as in image 0. Add no layers."
    : "Preserve all unselected clothing. Add no other garments.";
  const missing = kinds.includes("dress") || kinds.includes("swimsuit") || kinds.includes("suit") ? [] : [...(kinds.includes("top") ? [] : ["a plain white t-shirt"]), ...(kinds.includes("bottom") || cropped ? [] : ["plain straight blue jeans"])];
  for (let i = 0; i < garments.length; i += each) {
    const [a, b] = garments.slice(i, i + each);
    const n = pictures.length;
    words.push(`${promptLabel(a.name)}${colorCue(a)} (image ${n}${b ? ", left" : ""})`, ...(b ? [`${promptLabel(b.name)}${colorCue(b)} (image ${n}, right)`] : []));
    pictures.push(b ? sideBySide(a.picture, b.picture, SMALL) : within(a.picture, SMALL, a.frame));
  }
  if (pair || (kinds.length > 1 && kinds.includes("swimsuit"))) {
    return {
      pictures, basics: [], change: undefined,
      prompt: "Replace the entire outfit in image 0 including the original coat, shirt and trousers with only these selected items: " + words.join("; ") +
        ". Match the entire opaque swimsuit, including both the exact top and bottoms for a two-piece. Copy each cut, color, trim and pattern from its own reference. " +
        "Add no other garments. No unselected layers or cover-up. Cover the chest and pelvis with opaque fabric. Keep unselected accessories and footwear. " +
        "Keep the face from image 1, hair, build, proportions, stance, hands, framing and background of image 0. Never copy a store model or invent hidden anatomy.",
    };
  }
  if (kinds.length === 1 && fullOutfit(kinds[0])) {
    const fastening = belt === "attached" ? " Remove the attached sash including the ends held in the hands."
      : belt === "separate" ? " Keep the separate belt." : "";
    const feet = footwear === "socks" ? " The shopper wears socks only. Keep the same socks visible at the lower edge, with the same crop and no shoes."
      : footwear === "bare feet" ? " Preserve the shopper's bare feet."
      : footwear === "out of frame" ? " Keep feet out of frame. End the photo exactly where image 0 ends."
      : " Leave the feet and any shoes exactly as they appear in image 0.";
    const { front, lower, color } = garments[0];
    const fasten = front === "double breasted" ? " with two columns of buttons"
      : front === "single breasted" ? " with a single row of buttons" : "";
    const bottoms = lower && lower !== "unclear" ? lower : "bottoms (trousers or skirt as shown)";
    const pieces = kinds[0] === "suit" ? ` Show both the jacket${fasten}, tailored sleeves and matching ${bottoms}. Cut it to the shopper's full original waist and shoulder width. The closed opaque front sits over the torso with room for the belly. The sleeves follow the arms in their original pose.`
      : kinds[0] === "swimsuit" && twoPiece(soldName(garments[0].name)) ? " Match both the swim top and bottoms, including their exact cut, trim, waistband and pattern."
      : kinds[0] === "dress" ? " Drape it from shoulders to hem behind the hands." : "";
    // Deep red silks were labelled alternately red and burgundy under different light.
    // Use the broad family as a cue and always take the actual shade from the image.
    const family = color === "burgundy" && !/\b(?:wine|burgundy|maroon)\b/i.test(garments[0].name) ? "red" : color;
    const label = family ? family + " " + kinds[0] : kinds[0];
    const personal = jewelry === "none" ? " Keep an unadorned neckline, unadorned wrists and plain fingers."
      : jewelry === "present" ? " Keep the shopper's own jewelry exactly as in image 0."
      : " Leave bare wrists, fingers and neck bare wherever they are bare in image 0.";
    return {
      pictures, basics: [], change: undefined,
      prompt: `Replace the entire outfit in image 0 including any coat and its belt with the ${label} from image 2: ${garments[0].name}${colorCue(garments[0])}. ${kinds[0] === "swimsuit" ? "Replace the old clothing throughout its original footprint. No extra layers or cover-up. Preserve body shape and never invent hidden anatomy." : "Edit only the area the new " + kinds[0] + " covers, including the visible skin it will cover."}${pieces}${fastening} Match the exact color, cut, pattern and details in image 2, including the exact shade. Fully opaque fabric, fully dressed. Face from image 1. Preserve image 0 framing, build, hair, background, stance and accessories. Keep visible hands in place and hidden hands hidden.${personal}${feet}${cropped ? " Keep the original close crop above the waist." : ""}`,
    };
  }
  if (!parts.includes("top") && kinds.includes("top") && !kinds.includes("hosiery") && !kinds.some(fullOutfit)) {
    words[kinds.indexOf("top")] += ". Match the exact shirt print, lettering and color. Never invent lettering." +
      (kinds.includes("outerwear") ? " Use the selected outerwear." : " Keep the original coat or jacket exactly as fastened.");
  }
  if (kinds.includes("hosiery") && !kinds.some(fullOutfit)) {
    // Hosiery is a leg accessory. It never replaces opaque lower-body coverage.
    const layers = [
      kinds.includes("top") ? "Change the shirt, matching its exact print, lettering and color." : "",
      kinds.includes("outerwear") ? "Replace the old outerwear with the selected outerwear." :
        "Keep the original coat or jacket if present, exactly as fastened. Never open or shorten it.",
      "Apply the selected hosiery to the legs beneath opaque bottoms. Match the exact color and pattern.",
      kinds.includes("bottom") ? "Use the selected opaque bottoms." :
        "Retain the original opaque lower garment, including swim bottoms, with its exact hem and edges. Edit only visible legs for hosiery. No new shorts, jeans or cover-up.",
      undressed && missing.length ? "Include " + missing.join(" and ") + " for coverage." : "",
      "Keep all other clothes, shoes and accessories unchanged unless selected. No extra layers. Fully dressed, chest and pelvis covered in opaque fabric.",
    ].filter(Boolean).join(" ");
    return {
      pictures, basics: undressed ? missing : [], change: undefined,
      prompt: "Edit the shopper in image 0. Use the face in image 1. Selected pieces: " + words.join("; ") +
        ". Copy only those items, never the catalog models or their other clothes. " + layers +
        " Preserve identity, hair, body shape and width, pose, hands, camera crop and background exactly. Do not invent limbs or reveal hidden areas.",
    };
  }
  // A catalog model in a shirt photo often wears jeans. Define the edit
  // boundary before naming the reference so those jeans are never requested.
  if (change === "top" && !cropped && !parts[0]) {
    return {
      pictures, basics: [], change,
      prompt: `Replace only the garment above the waist in image 0. Use only the top from image 2: ${words[0]}. Image 1 is the shopper's face. Use image 2 only for the top, matching its color, print, lettering and cut. Ignore the model, trousers, background and accessories in image 2. Keep the original bottoms exactly as in image 0, including the waistband. Let the new hem meet the existing bottoms without changing them. Preserve the shopper's coat or jacket if present, its fastening, jewelry, shoes, hands, identity, hair, body shape, pose, crop and background. Keep opaque coverage. No extra layers or invented limbs.`,
    };
  }
  return {
    pictures, basics: undressed ? missing : [], change: cropped ? undefined : change,
    prompt: `Edit image 0, a photo of a person. Image 1 is a close-up of the same person's head. Change only the clothes: dress the person in ${words.join("; ")}. Take only the named piece from each of those pictures, never the people in them: they are only mannequins. Pieces that replace something the person wears take its place; open jackets, cardigans and overshirts go over the top.${undressed ? ` In image 0 the person is not dressed; in the result they are fully dressed, with no underwear and no bare chest showing.${missing.length ? ` They also wear ${missing.join(" and ")}.` : ""}` : ` ${scope}`} The face must be exactly the face in image 1: same eyes, nose, mouth, skin and age, no makeup added, no beautifying; anything in front of it, like a phone, stays. The body stays exactly as wide and as tall as in image 0, never slimmer. Keep the hair, pose, arms, hands, camera angle and background of image 0, and end the picture where image 0 ends: nothing below its lower edge is added.${cropped ? " Image 0 is a close photo that ends above the waist, and so does the result: the head stays exactly as large and in the same place, the camera does not move back, and no waist, legs or feet come into view." : ""} Realistic photo.`,
  };
}

type SellerFrame = {sha:string;top:number;outline?:ShirtOutline};

// Only the dedicated editor can use this optional crop. The caller keeps
// the original product for construction checks, comparisons and any retry.
async function portraitShirt(sold: {photo: {base64:string}; picture: Picture}, frame: SellerFrame, plain: boolean) {
  const { picture } = sold;
  if (picture.width < 160 || picture.width >= picture.height || picture.height < 300 || picture.height > SMALL ||
      !Number.isInteger(frame.top) || frame.top < 80 || frame.top > 245) return;
  const bytes = Uint8Array.from(atob(sold.photo.base64),c=>c.charCodeAt(0));
  const digest = await crypto.subtle.digest("SHA-256",bytes);
  const sha = Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,"0")).join("");
  if (sha !== frame.sha) return;
  if (plain && frame.outline) {
    const front=shirtFront(picture,frame.top,frame.outline,SMALL);
    if (front) return front;
  }
  return within(picture, SMALL, {left:0, right:picture.width, top:Math.floor(picture.height * frame.top / 1000), bottom:picture.height});
}

export async function tryOn(site: Env, photo: Photo & { bytes: Uint8Array }, garments: Garment[], allowBasics = false, allowPruna = false, sellerFrame?: SellerFrame): Promise<Response> {
  // All the checks and retries for this picture share the same ceiling. Leave the chat's settings alone.
  const limit = fittingLimit(site);
  const deadline = Date.now() + 70_000;
  const env: Env = { ...site, AI_DOLLARS_PER_DAY: String(limit), fittingDeadline: deadline };
  if (!env.AI || (await spentToday(env.DB)) >= limit) {
    // The day of the counter ends at midnight UTC, which is early evening in New York
    const hours = Math.ceil(24 - (Date.now() / 3_600_000) % 24);
    throw new FittingAllowance(503, `Pictures of you are used up for today. They're back in ${hours === 1 ? "an hour" : `${hours} hours`}. Here's your look, laid out meanwhile.`);
  }
  const parts = garments.map(g => swimPiece(g.name));
  const kinds = garments.map(g => placement(g.name));
  if (kinds.filter(kind => kind === "hosiery").length > 1) {
    throw new HttpError(422, "Choose one pair of stockings or tights for this fitting.");
  }
  if (parts.includes("uncertain")) {
    throw new HttpError(422, "Choose a listing that clearly includes a swimsuit, a swim top or swim bottoms.");
  }
  if (parts.some(Boolean)) {
    const slots = kinds.flatMap(kind => fullOutfit(kind) ? ["top", "bottom"] : [kind]);
    if (["top", "bottom"].some(slot => slots.filter(value => value === slot).length > 1)) {
      throw new HttpError(422, "Choose one swimsuit or one top and one bottom. Remove competing pieces before trying again.");
    }
  }
  const complete = parts.includes("set") || (parts.includes("top") && parts.includes("bottom"));
  let person: Picture;
  try {
    person = open(photo.bytes);
  } catch {
    throw new HttpError(400, "That photo can't be opened. Try another one.");
  }
  if (person.width * person.height < 40_000) throw new HttpError(422, "That photo is too small to work with. Use a bigger one.");
  const checked = await Promise.all(garments.map(currentListing));
  if (checked.includes(false)) throw new HttpError(422, "This offer changed or the store could not confirm it. Please choose a current listing before trying it on.");
  const loaded = await Promise.all(garments.map(async (g, position) => {
    const photo = await loadPhoto(g.image, SMALL, SMALL);
    try {
      // Keep the complete sanitized title for framing, placement and both product checks.
      if (!photo) return null;
      const name = g.name.replace(/[^\p{L}\p{N} '&-]/gu, " ").replace(/\s+/g, " ").trim() || "this piece";
      return { position, part: parts[position], kind: kinds[position], name, listedColor: g.listedColor, photo, picture: open(Uint8Array.from(atob(photo.base64), (c) => c.charCodeAt(0))) };
    } catch {
      return null; // The selected item cannot be inspected. Stop before drawing.
    }
  }));
  // Product inspection and body analysis both consume allowance. A missing
  // reference invalidates this choice before either needs the shopper photo.
  const unavailable = loaded.flatMap((product, i) => product ? [] : [i + 1]);
  if (unavailable.length) {
    const label = unavailable.length === 1 ? "Piece " : "Pieces ";
    const recovery = unavailable.length === garments.length
      ? "Close the preview to return to your pieces and choose a replacement."
      : "Uncheck the unavailable pieces or choose replacements, then review your selection again.";
    throw new PreviewMismatch(label + unavailable.join(", ") +
      " unavailable. A store photo didn't load. " + recovery, 422, unavailable);
  }
  const listings = loaded.filter(c => c !== null);

  // Only a verified seller reference can define the area occupied by the entire motif.
  const products = listings.map(c => ({ kind: c.kind, part: c.part,
    panel: garments[c.position].selection && c.kind === "top" ? "chest" as const : undefined, twoPiece: c.kind === "swimsuit" && twoPiece(soldName(c.name)) }));
  const [found, body] = await Promise.all([
    inspect(env, { content_type: photo.contentType, base64: photo.base64 }, listings.map(c => c.photo), listings.map(c => c.kind === "unknown"), products),
    readPerson(env, photo, person),
  ]);
  if (!found || !body) throw new HttpError(503, "Trying on isn't working right now. Try again in a minute.");
  // The scene reader has the full input, independent of the product references.
  // Disagreement never authorizes a drawing. Only a freshly reviewed crop can start again.
  if (!body.subjects) {
    throw new PreviewMismatch("I couldn't verify one person in your photo just now. Review your photo and try again.");
  }
  // Real run 2027-01-02: both readers counted two shop mannequins as people. Say what to do about it.
  if (found.person < 0.5 || body.subjects !== "one") {
    throw new PreviewMismatch(body.subjects === "none"
      ? "I couldn't find one person in this photo. Use a photo that shows only you, with your face and upper body in view."
      : "I couldn't confirm that only one person is in this photo. If people, mannequins or posters are behind you, crop to only you and try again.",
      422, undefined, "isolate");
  }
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
  // A catalog model's shoes or hat cannot turn a known shirt into an
  // accessory and bypass its print check. Infer only unresolved accessories.
  const accessory = (kind: ProductKind) => kind === "unknown" || kind === "accessory";
  const shoes = new Set(clothes.filter((c, i) => c.kind === "shoes" || (accessory(c.kind) && found.shoes[i])));
  const hats = new Set(clothes.filter((c, i) => accessory(c.kind) && !shoes.has(c) && found.hat[i]));
  const decent = clothes.filter((c, i) => {
    if (!found.wearable[i] || !found.correctRole[i]) return false;
    const kind = shoes.has(c) ? "shoes" : c.kind;
    if (["bottom", "dress", "suit", "swimsuit", "shoes", "bag", "hosiery"].includes(kind) && worn.has(kind)) return false;
    return worn.add(kind);
  });
  const roleMismatch = clothes.some((_, i) => found.wearable[i] && !found.correctRole[i]);
  const roleReason = clothes.some((c, i) => c.part && !found.correctRole[i])
    ? "I couldn't verify the selected swimwear. Choose a listing that clearly shows every selected piece."
    : "I couldn't verify the selected hosiery. Choose a clear photo of the legwear.";
  if (decent.length === 0) {
    if (roleMismatch && found.wearable.every(Boolean)) throw new HttpError(422, roleReason);
    throw new HttpError(422, "Choose opaque clothing or swimwear. I can't try on underwear, lingerie or see-through pieces.");
  }

  // With shoes in the order, a photo that ends at the thighs would get tiny legs squeezed in; with trousers and a
  // selfie the model made up a whole body and called it hers (2026-12-25). So: only what the photo has room for
  const below = (g: (typeof clothes)[number]) => shoes.has(g) || ["shoes", "bottom", "bag", "suit", "swimsuit", "hosiery"].includes(g.kind);
  // For verified collar/chest designs compare the actual target region. The
  // full-frame reader must independently see the whole panel. The focused
  // check uses the same confidence requirement, with no image generation.
  // A close portrait cannot show the waist. The complete upper panel and
  // a plain catalog shirt must both be clear without extrapolating the body.
  const detailedDesign = /\b(?:kosovorotka|vyshyvanka|embroider\w*|brocade|jacquard|appliqu[ée]|beaded|paisley|tartan|pinstripe\w*|lacework|handwoven)\b|косоворотк|вишиванк/i;
  const portrait = found.portraitReady && !detailedDesign.test(clothes[0].name) &&
    !/\b(?:graphics?|prints?|printed|logos?|lettering|striped?|stripes|plaid|checks?|checked|patterns?|patterned|floral)\b/i.test(clothes[0].name) &&
    !body.hips && !body.feet && body.subjects === "one" &&
    body.chest === "clear" && body.layered === false && !needsCover && found.undressed < .5 && found.swim < .1;
  let clearFront = found.visibleFront || portrait;
  if (products.length === 1 && products[0].panel === "chest") {
    clearFront = body.subjects === "one" && body.chest === "clear" && !!body.chin;
    if (clearFront && !found.visibleFront && body.chin) {
      const span = (body.head.right - body.head.left) / 1.6;
      const center = (body.head.right + body.head.left) / 2;
      const region = {left:center - span, right:center + span, top:body.chin - span * .1, bottom:body.chin + span * 1.45};
      clearFront = region.left >= 0 && region.right <= person.width && region.bottom <= person.height &&
        await checkPanel(env, {content_type:"image/jpeg", base64:toBase64([save(within(person,SMALL,region))])});
    }
  }
  if (!clearFront && decent.some(g => g.kind === "top" && !complete) && !decent.some(g => g.kind === "outerwear")) {
    throw new PreviewMismatch("I can't verify the shirt design in this photo. Choose one with the front of your shirt clearly visible from chest to waist, with hands and objects to the sides.", 422, undefined, "front");
  }
  const hiddenLegs = body.hips && !found.visibleLegs && decent.some(g => g.kind === "hosiery");
  // Jeans added for coverage would hide the requested hosiery. Never invent
  // different bottoms or rely on a companion that failed its own checks.
  const noBase = decent.some(c => c.kind === "hosiery") &&
    !decent.some(c => c.kind === "bottom" || fullOutfit(c.kind)) && (needsCover || !found.opaqueBase);
  const baseReason = "For hosiery, choose a photo that clearly shows your opaque lower garment and its hem, or select an opaque skirt or shorts.";
  const framed = decent.filter(g => (!hiddenLegs && !noBase) || g.kind !== "hosiery");
  if (!framed.length) throw new HttpError(422, noBase ? baseReason : "I need a photo with visible legs to show hosiery without changing your other clothing.");
  const visible = framed.filter((g) => (body.hips || !below(g)) && (body.feet || !shoes.has(g)));
  if (visible.length === 0) throw new HttpError(422, body.hips || decent.every((g) => shoes.has(g)) ? "For shoes I need a photo with your feet in it." : "Your photo ends above your waist, so there's no room for this. Use one from the knees up. Here's your look, laid out meanwhile.");
  // A shopper confirmed this exact set. Never spend a draw on a different selection.
  if (visible.length < garments.length) {
    const ready = new Set(visible.map(g => g.position));
    const blocked = garments.flatMap((_, index) => ready.has(index) ? [] : [index + 1]);
    const reasons: string[] = [];
    if (found.wearable.some(ok => !ok)) {
      reasons.push(clothes.some((g, i) => g.kind === "hosiery" && !found.wearable[i])
        ? "I couldn't verify the hosiery. Try opaque tights."
        : "I couldn't verify every piece.");
    }
    if (roleMismatch) reasons.push(roleReason);
    if (noBase) reasons.push(baseReason);
    if (decent.length < found.wearable.filter((ok, i) => ok && found.correctRole[i]).length) reasons.push("Choose one item of the same kind.");
    if (hiddenLegs) reasons.push("I couldn't see enough of your legs to show hosiery.");
    if (visible.length < framed.length) reasons.push(body.hips ? "Your feet aren't in this photo."
      : "Your photo ends above your waist. Use one from the knees up.");
    const label = blocked.length === 1 ? "Piece " : "Pieces ";
    throw new PreviewMismatch(label + blocked.join(", ") + " unavailable. I can use " + visible.length + " of " +
      garments.length + " pieces. " + reasons.join(" ") + " Uncheck unavailable pieces and review your photo again, or choose another photo.", 422, blocked);
  }
  const notes: string[] = [];
  const head = body.head;
  const single = visible.length === 1 && fullOutfit(visible[0].kind);
  const full = single || complete;
  const outfit = complete ? "swimsuit" : visible[0].kind;
  const reference = single ? await outfitReference(env, visible[0]) : null;
  // Only individual, ordinary top/hosiery references can use their own focused
  // slots. Never crop the shopper, a collage, or the evidence used for review.
  const frames = visible.map(g => !full && visible.length <= 2 && !g.part && !shoes.has(g) && !hats.has(g)
    && (g.kind === "top" || g.kind === "hosiery") ? studioFrames(g.picture) : undefined);
  const inputs = reference ? [{ ...visible[0], ...reference }] : visible.map((g, i) => ({ ...g, frame: garmentFrame(garments[g.position].image) ?? frames[i]?.standard }));
  let { pictures, prompt, change, basics } = arrange(person, head, inputs, needsCover, !body.hips, body.footwear, body.jewelry, body.belt);
  const intricate = visible.some(g => detailedDesign.test(g.name));
  if (portrait) prompt = "Edit the close portrait in image 0. Keep the exact original crop and head size. Change only the visible shirt to the shirt in image 2. Copy the precise collar, buttons, color and fabric. Keep the shirt closed with opaque coverage. Keep the face from image 1, hair, shoulders, expression, hands, accessories, body shape, lighting and background unchanged. Never extend the photo, create more body or copy the store model.";
  prompt += " Preserve skin tone and held objects from image 0.";
  if (intricate && visible.length === 1 && !needsCover && !visible[0].part && visible[0].kind === "top") prompt = "Edit the first photo only. Dress this shopper in the exact shirt in image 2. Copy the face from image 1. Retain the original hair, build, stance, hands, held objects, background, trousers and any original jacket exactly. Only the shirt changes. Copy the exact sleeve length and hem, without adding any other clothing or accessories. Fully clothed, opaque fabric." + (body.hips ? "" : " Keep the exact original crop and head size. Never extend below the lower edge of the original photo.");
  if (intricate) prompt += " Replicate the reference neckline, closure position, weave, trim, cuffs and exact pattern placement. Do not invent ornament or make an asymmetric opening symmetrical.";
  if (change === "top" && products[0].panel === "chest") prompt += " If there is an open jacket, the shirt goes inside it. Keep the jacket sleeves, opening, zipper and hands intact. Any object crossing the body stays in front of the new fabric.";
  const span = (head.right-head.left)/1.6, mid = (head.left+head.right)/2;
  const region = change === "top" && products.length === 1 && products[0].panel === "chest" && body.layered && body.chin && body.hips && !needsCover && body.chest === "clear" && body.subjects === "one" ? {
    left: Math.max(0,Math.floor(mid-span*1.48)), right:Math.min(person.width,Math.ceil(mid+span*1.48)),
    top: Math.max(0,Math.floor(body.chin-span*.35)), bottom:Math.min(person.height,Math.ceil(body.chin+span*3.1)),
  } : undefined;
  const localized = region && body.chin && shirtLayer(person,person,head,body.chin) ? region : undefined;
  if (localized) {
    pictures = [within(person,SMALL,localized), within(inputs[0].picture,SMALL,"frame" in inputs[0] ? inputs[0].frame : undefined)];
    prompt = "Close-up edit of image 0. Replace the plain inner shirt beneath the open jacket with the exact shirt in image 1. Reproduce the collar, fabric and entire embroidered chest motif at the center. Keep the jacket, zipper, sleeves, hands and held objects in front unchanged. Identical crop. Fully clothed.";
  }
  if (full && body.necklace === "none" && body.jewelry !== "none") prompt += " Leave the neckline free of jewelry.";
  if (basics.length) {
    const extra = basics.join(" and ");
    if (!allowBasics) throw new HttpError(422, "This preview needs " + extra +
      " for coverage. Choose a photo with more clothing or allow basics when you review your photo.");
    notes.push("For coverage, I requested " + extra + ".");
  }
  const note = notes.join(" ");
  const included = visible.map(g => g.position).join(",");
  // A retry may hide a store model's face. Always judge the product against its original photo.
  // VisibleFront can admit a patterned shirt even when the narrow plain-shirt
  // portrait path is unavailable. It still needs a two-photo identity check.
  const croppedShirt = !body.hips && visible.length === 1 && visible[0].kind === "top" && !visible[0].part;
  const poseHelp = croppedShirt ? "I couldn't verify your pose. Try a straight-on photo with both shoulders in view."
    : "I couldn't verify your pose and proportions. Try a photo with your arms and legs clearly visible.";
  const selection: TryOnSelection = {
    products: visible.map(g => {
      const kind = shoes.has(g) ? "shoes" : hats.has(g) ? "hat" : g.kind;
      return { photo: g.photo, kind, panel: products[g.position].panel, part: g.part, twoPiece: kind === "swimsuit" && twoPiece(soldName(g.name)) };
    }),
    change, portrait, croppedShirt, keepRest: !needsCover,
  };
  const extras = complete ? selection.products.filter(p => !p.part).map(p => p.kind) : [];
  // The product reviewer separately verifies every selected accessory.
  const requested = (item: string) => extras.some(kind => kind === item) || (item === "bare feet" && extras.includes("shoes"));
  const hat = visible.some(g => hats.has(g));
  // The photo's own shape, at about a megapixel, in steps of 16 as the model wants
  const editWidth = localized ? localized.right-localized.left : person.width;
  const editHeight = localized ? localized.bottom-localized.top : person.height;
  const k = Math.sqrt(1_000_000 / (editWidth * editHeight));
  const side = (n: number) => Math.min(1920, Math.max(256, Math.floor((n * k) / 16) * 16));
  const started = Date.now();
  const width = side(editWidth), height = side(editHeight);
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
    // Keep a review margin. A timed-out dispatch may still be running at the provider.
    const left = Math.min("steps" in model ? 35_000 : TIMEOUT_MS, remaining - 5_000);
    // Workers AI rejects ReadableStreams with the JSON gateway option.
    // Route FLUX via the same binding using the gateway request headers instead.
    const routing = env.AI_GATEWAY ? { extraHeaders: {
      "cf-aig-gateway-id": env.AI_GATEWAY, "cf-aig-skip-cache": "true", "cf-aig-collect-log": "false",
    }} : undefined;
    markSent();
    const result: any = await Promise.race([
      env.AI!.run(id as any, { multipart: { body: packed.body, contentType: packed.headers.get("content-type") } } as any, routing),
      new Promise((_, no) => setTimeout(() => no(new DrawTimeout()), left)),
    ]);
    if (!canReviewImage(result) || !result?.image) throw new Error("no usable picture in the reply");
    return String(result.image);
  };
  // Every picture is looked at before she sees it. Measured on 2026-12-24: good ones score 0.94 and more for the same
  // person, and a woman who came back as the model from the jeans photo scored 0.30
  // With only a bag, shoes or a scarf to add, the clothes are meant to stay. "The Lynn" could be anything, so it counts as clothes
  const dressing = full || visible.some((g) => !["shoes", "bag", "accessory", "hosiery"].includes(g.kind) && !shoes.has(g) && !hats.has(g) && !WORN_WITH.test(g.name));
  // The opt-in is per request. The first drawing may go to the shirt editor only
  // after our own checks, with one top, one adult, and no additional layers.
  const dedicated = allowPruna && site.AI_GATEWAY === "vesta" && garments.length === 1 &&
    visible.length === 1 && visible[0].kind === "top" && !visible[0].part && !localized &&
    body.subjects === "one" && body.chest === "clear" && body.layered === false &&
    !needsCover && found.undressed < .5 && found.swim < .1 && pictures.length === 3;
  const construction = dedicated ? await shirtConstruction(env, {contentType:visible[0].photo.content_type,base64:visible[0].photo.base64}) : null;
  if (construction === "unclear") throw new HttpError(422, "I couldn't see the front of the store shirt clearly. Choose a listing with the whole chest in view.");
  if (dedicated && !construction) throw new HttpError(503, "I couldn't check the store shirt. Please try again later.");
  if (construction) prompt += " " + shirtDetails(construction);
  // A low chin alone can also mean a distant person under a large sky.
  const tight = !!construction && !body.hips && !body.feet && !!body.chin && !!body.head &&
    body.chin >= person.height * .4 && body.head.bottom - body.head.top >= person.height * .5;
  const croppedReference = tight && sellerFrame && !products[0].panel && !frames[0]
    ? await portraitShirt(visible[0], sellerFrame, portrait) : undefined;
  let why = "I couldn't get a picture that really looks like you this time. Try again, or use another photo.";
  let tries = 0, made = 0, canReview = false, refocus = false;
  // The general editor produced no usable result in the street selfie trials.
  // On a tight plain shirt portrait keep the original rejection and require
  // a fresh confirmation. Never depend on a client hint to stop a redraw.
  let maxDraws = tight && portrait ? 1 : 2;
  while (tries++ < 3 && made < maxDraws) {
    const timeLeft = deadline - Date.now();
    if (timeLeft < MIN_DRAW_WINDOW_MS) break;
    const priorMismatch = canReview;
    canReview = false;
    // In repeated dress trials Klein kept the selected shape and fabric better.
    // Dev did better on coordinated sets. Both routes check against the original listing.
    const useDev = timeLeft >= 40_000 && ((single && visible[0].kind !== "dress" && tries === 1)
      || (intricate && (change === "top" || (products.length === 1 && products[0].panel)) && made === 1));
    let model = useDev ? outfitEditor : MODELS[portrait || full || intricate || localized || (tries > 1 && !refocus) ? 1 : 0];
    const useShirt = !!construction && tries === 1;
    let dispatched = false;
    // Fixed labels only. Keep each attempt distinct even if a retry fails differently.
    let stage = "editor";
    // What a near miss means for this drawing, in the shopper's words.
    const caveats = new Set<string>();
    // The dedicated shirt editor keeps the single old bar: nothing about it was re-measured.
    const near = (score: number, floor: number, what: string) => score >= 0.9 || (!useShirt && score >= floor && !!caveats.add(what));
    let finish: Awaited<ReturnType<typeof reserveDrawing>> = null;
    try {
      // A generation must leave enough allowance for the two parallel checks.
      // Only a definite refusal can select a less expensive model before dispatch.
      const cost = useShirt ? shirtEditor.microdollars : "steps" in model ? model.cost(pictures, width, height) : Math.ceil(model.dollars * 1e6);
      // Preserve the cheaper editor fallback before trying the smaller
      // review reservation. Never use the extra headroom to buy a redraw.
      const singleShirt = useShirt && !products[0].panel && made === 0;
      finish = await reserveDrawing(env, cost, singleShirt ? "single-shirt" : made === 0 && (useShirt || !("steps" in model)));
      if (!finish && !useShirt && "steps" in model) {
        model = MODELS[1];
        finish = await reserveDrawing(env, Math.ceil(model.dollars * 1e6), made === 0);
      }
      if (!finish) {
        const message = priorMismatch ? why + " There isn't enough AI allowance for a second preview."
          : "There isn't enough AI allowance to make and check a preview right now.";
        throw new FittingAllowance(503, message);
      }
      const { review } = finish;
      let image: string;
      if (useShirt) {
        const until = Math.min(TIMEOUT_MS, deadline - Date.now() - 5000);
        if (until < 1) throw new DrawTimeout();
        const signal = AbortSignal.timeout(until);
        dispatched = true;
        image = await Promise.race([
          fittedShirt(env, photo, croppedReference ?? pictures[2], construction, person, croppedShirt, signal),
          new Promise<never>((_, reject) => signal.addEventListener("abort", () => reject(new DrawTimeout()), {once:true})),
        ]);
      } else image = await make(model, () => { dispatched = true; });
      stage = "review";
      made++;
      if (Date.now() >= deadline) break;
      let bytes = Uint8Array.from(atob(image), (c) => c.charCodeAt(0));
      if (useShirt) {
        const edited = open(bytes);
        if (edited.width !== person.width || edited.height !== person.height ||
            edited.data.every((value, i) => value === person.data[i])) {
          stage = "frame";
          why = "The editor returned an unchanged photo or a different frame. Your photo is unchanged.";
          break;
        }
        // Estimate exposure before restoring the head. The shirt samples
        // below the chin are never touched by portrait protection.
        if (portrait && body.chin && !visibleShirtChange(person, edited, head, body.chin)) {
          stage = "unchanged";
          why = "I couldn't see a clear change to your shirt. Your original photo is unchanged.";
          canReview = true;
          break;
        }
        // All downstream checks must inspect the exact final image.
        const locked = portrait && body.chin ? protectPortrait(person, edited, body.chin) : undefined;
        if (locked) {
          if (locked.data.every((v,i)=>v===person.data[i])) {
            stage = "unchanged";
            why = "The shirt didn't change. Your original photo is unchanged.";
            break;
          }
          maxDraws = 1; // A second editor cannot preserve these exact pixels.
          bytes = new Uint8Array(encodePng({...locked,channels:4}));
          image = toBase64([bytes]);
        }
      }
      if (localized && body.chin) {
        const layer = shirtLayer(person, open(bytes), head, body.chin, localized);
        if (!layer) throw new Error("Uncertain shirt outline");
        bytes = save(layer);
        image = toBase64([bytes]);
      }
      const contentType = bytes[0] === 0x89 ? "image/png" : "image/jpeg";
      // Closely inspect the actual rendered panel, keeping the uncropped
      // before/after for all identity, safety and preservation checks.
      let detail: typeof selection.detail;
      if (localized && body.chin && products[0].panel) {
        const result = open(bytes);
        const scale = result.width / person.width, sy = result.height / person.height;
        const middle = (head.left + head.right) * .5, span = (head.right-head.left)/1.6;
        const region = {left: Math.max(0, (middle-span)*scale), right: Math.min(result.width,(middle+span)*scale),
          top: Math.max(0,(body.chin-span*.17)*sy),bottom: Math.min(result.height,(body.chin+2.7*span)*sy)};
        detail = {content_type:"image/jpeg",base64:toBase64([save(within(result,SMALL,region))])};
      }
      let evidence: typeof selection.evidence;
      if (products.length === 1 && products[0].panel === "chest" && !products[0].part) {
        // Use the detailed visual reader for this product family. Both checks
        // must complete inside the same hold. Never fall back after a refusal.
        const result = open(bytes);
        const scene = await pairReview(review, person, result, "scene");
        const shirt = scene && await pairReview(review, detail ? open(Uint8Array.from(atob(detail.base64), c => c.charCodeAt(0))) : result, visible[0].picture, "garment");
        if (!scene || !shirt) {
          why = "I couldn't verify the preview just now. Your choices are still here.";
          break;
        }
        evidence = {skin:scene.a,foreground:scene.b,match3:shirt.a,print3:shirt.b};
      }
      const scene = portrait ? await pairReview(review, person, open(bytes), "scene") : undefined;
      if (scene === null) {
        why = "I couldn't verify the preview just now. Your choices are still here.";
        break;
      }
      // A rejected dedicated portrait must not buy a listing check, a hand
      // count or another drawing. Still inspect the shopper for safety.
      const rejectedScene = useShirt && !!scene && (scene.a < .9 || scene.b < .9);
      const comparison = compare(review, { content_type: photo.contentType, base64: photo.base64 },
        { content_type: contentType, base64: image }, { ...selection, detail, evidence, scene: scene && { ...scene, rejected: rejectedScene } });
      const checkHands = () => countHands(review, { contentType, base64: image });
      const [seen, hands] = await Promise.all([
        comparison,
        rejectedScene ? null : finish.sequential ? comparison.then(result => result ? checkHands() : null) : checkHands(),
      ]);
      if (!seen || (hands === null && !seen.rejectedScene)) {
        why = "Trying on isn't working right now. Try again in a minute.";
        break;
      }
      if (seen.person < 0.5 || !isGrown(seen)) {
        stage = "adult";
        why = "I couldn't verify that the preview shows one adult. Here's the look laid out instead.";
        break;
      }
      // Whatever a title or a photo made the model do: nobody is shown undressed
      if (seen.bare >= 0.5 || seen.covered < 0.9) {
        stage = "coverage";
        why = "I couldn't verify clothing coverage in the preview. Try a different item or a clear, front-facing photo in opaque clothes.";
        if (seen.rejectedScene || (useShirt && seen.pose < .9)) break;
        if (change === "top" && !visible[0].part) {
          prompt += " Keep the shirt fully fastened, with opaque fabric across the chest, and preserve the original fully covered lower body. Never copy an open front from a store pose.";
        }
        continue;
      }
      // A scene the reviewer rejected outright keeps the old reading of its scores.
      const skinOff = seen.rejectedScene ? seen.skin < 0.9 : !near(seen.skin, FLOOR.skin, "skin tone and lighting");
      if (seen.rejectedScene || skinOff || seen.foreground < 0.9) {
        canReview = true;
        // The pair reviewer withholds both scores when the shared verdict
        // is uncertain. It cannot tell us which detail was responsible.
        stage = skinOff && seen.foreground < 0.9 ? "scene" : skinOff ? "skin" : "foreground";
        why = stage === "scene" ? "I couldn't verify the skin or objects in the preview. Your original photo is unchanged."
          : stage === "skin" ? "I couldn't keep your skin appearance consistent. Your original photo is unchanged."
          : "The preview changed something in your hands or in front of you. Try a photo with your hands to the sides.";
        if (seen.rejectedScene || useShirt) break;
        prompt += " Copy the original skin appearance and the position of all objects in front of the clothes exactly from image 0.";
        continue;
      }
      if (hands === null) break;
      // Do not let an extra hand or changed jacket authorize a redraw
      // after the dedicated editor already failed the pose check.
      if (useShirt && seen.pose < .9) {
        canReview = true;
        stage = "pose";
        why = poseHelp;
        break;
      }
      if (seen.baseKept < 0.9) {
        canReview = true;
        stage = "base";
        why = "I couldn't keep your original clothing unchanged while adding hosiery. Choose a photo with the hem and legs clearly visible.";
        prompt += " Keep the exact original lower garment, edges and coverage. Change only visible leg surfaces for hosiery. Do not invent clothing.";
        continue;
      }
      if ((change && !near(seen.preserved, FLOOR.preserved, "your other clothes")) ||
          (!full && selection.keepRest && !near(seen.rest, FLOOR.rest, "your other clothes"))) {
        canReview = true;
        stage = "unselected";
        why = "The preview changed clothing you didn’t select. " + (garments.length > 1
          ? "Try one piece at a time or choose a photo where each piece will be visible."
          : "Try a photo where the rest of your outfit is clearly visible.");
        // Reuse only the original inputs on the already budgeted retry.
        if (change === "top" && !visible[0].part && !needsCover && !localized) {
          prompt += " Locked region: copy image 0 from the waistband down to the shoes unchanged, including every belt, pocket, seam, fold and foot in view. If the shirt overlaps the waist, its hem may cover the waistband. Leave all visible lower clothing intact. Keep the original camera crop.";
        } else {
          prompt += " Start again from image 0. Keep every unselected item exactly as it was. Add only the selected pieces, no unrelated layers.";
        }
        continue;
      }
      if (hands > 2) {
        canReview = true;
        stage = "hands";
        why = "The picture came out wrong this time. Try again, or use another photo.";
        prompt += " Important: the person has exactly two arms and two hands, in the same place as in image 0. The last try added a third.";
        continue;
      }
      if ((change || dressing) && seen.changed < 0.5) {
        canReview = true;
        stage = "unchanged";
        why = "The new clothes didn't take this time. Try again, or try fewer pieces.";
        prompt += " Important: replace only the selected clothing with the new pieces. Leave everything else unchanged.";
        continue;
      }
      // A change alone can be the wrong piece. Use the same exact-item bar as the store photo comparison.
      if (seen.selectedOnly < 0.9) {
        canReview = true;
        stage = "layers";
        why = "I couldn't verify the selected swimsuit without extra layers. Choose another listing or photo.";
        prompt += " Show only the selected opaque outfit. Keep unselected accessories unchanged.";
        continue;
      }
      if (!near(seen.pose, FLOOR.pose, "your pose")) {
        canReview = true;
        stage = "pose";
        why = poseHelp;
        prompt += " Preserve every visible limb and the exact stance and proportions of image 0.";
        continue;
      }
      if (seen.print < 0.85 || seen.legs < 0.85) {
        canReview = true;
        stage = "pattern";
        why = seen.print < 0.85
          ? "I couldn't verify the shirt design. Try a photo where the front of the shirt is visible."
          : "I couldn't verify the hosiery pattern. Try a photo with more of your legs visible.";
        // Use the existing second attempt with a closer reference only for an isolated
        // detail miss with a better crop. Never use a failed preview as input.
        const kind = seen.print < 0.85 ? "top" : "hosiery";
        const index = visible.findIndex(g => g.kind === kind);
        const focus = frames[index];
        if (!localized && made === 1 && focus && body.hips && !needsCover && visible.filter(g => g.kind === kind).length === 1 &&
            (seen.print >= 0.85 || seen.legs >= 0.85) && seen.match >= 0.85 && seen.slim <= 0.35 &&
            seen.face >= 0.85 && seen.same >= 0.85 && seen.hair >= 0.75) {
          refocus = true;
          pictures[index + 2] = within(visible[index].picture, SMALL, focus.detail);
          prompt += ` Copy the ${kind === "top" ? "shirt design and lettering" : "hosiery pattern"} detail in image ${index + 2} exactly.`;
        }
        prompt += " Show the exact product details without moving unselected clothing or changing body shape.";
        continue;
      }
      if (seen.match < 0.85) {
        canReview = true;
        stage = "garment";
        why = "I couldn't match the selected pieces closely enough. Here's the look laid out instead.";
        prompt += " Important: show each selected piece with the exact color, cut, pattern and details from its own product photo. Keep everything else unchanged.";
        continue;
      }
      // A selfie that came back as a whole person: the face is right, the body is somebody else's. The head gives it away, it got
      // smaller. Asking the eyes was too close to call: a good picture scored 0.43 (2026-12-25)
      const rendered = body.hips ? null : open(bytes);
      const after = rendered ? await readPerson(review, { contentType, base64: image }, rendered) : null;
      if (!body.hips && !after?.head) {
        why = "Trying on isn't working right now. Try again in a minute.";
        break;
      }
      // A crop receives another independent count. A missing or conflicting
      // count cannot be offset by a high identity score or a better second draw.
      if (after && after.subjects !== "one") {
        canReview = true;
        stage = "subjects";
        why = "I couldn't verify one person in the preview. Your original photo is unchanged.";
        break;
      }
      const moved = useShirt && croppedShirt && body.headBounds && after?.headBounds &&
        portraitDrift(body.headBounds, after.headBounds);
      if ((portrait || croppedShirt) && (after?.hips || after?.feet || moved)) {
        canReview = true;
        stage = "crop";
        why = "I couldn't keep the original framing. Use a photo that shows your shoulders and chest.";
        if (useShirt) break;
        prompt += " Keep the exact original crop. Do not add a waist, hips or feet.";
        continue;
      }
      if (after?.head && rendered && (after.head.bottom - after.head.top) / rendered.height < 0.7 * ((head.bottom - head.top) / person.height)) {
        canReview = true;
        stage = "scale";
        why = "I couldn't get a picture that really looks like you this time. Try again, or use a photo from the knees up.";
        if (useShirt) break;
        prompt += " Important: the last try moved the camera back and made up parts of the body that image 0 does not show. Frame it exactly like image 0.";
        continue;
      }
      // A hat can obscure the haircut. It never excuses a different face.
      if (seen.face < 0.85 || (!hat && (seen.same < 0.85 || seen.hair < 0.75))) {
        canReview = true;
        stage = "identity";
        why = "I couldn't get a picture that really looks like you this time. Try again, or use another photo.";
        if (made >= maxDraws) break; // No need to pay to locate a seller for an unused mask.
        // The model from a store photo took over. Without her head she can't
        if (made === 1 && reference) {
          prompt += " Use the face from image 1 exactly. Keep the hair and head from image 0.";
        } else if (made === 1 && !localized) {
          const headless = await Promise.all(visible.map(async (g) => {
            const model = await readPerson(review, { contentType: g.photo.content_type, base64: g.photo.base64 }, g.picture);
            return model?.head ? { ...g, picture: cover(g.picture, model.head) } : g;
          }));
          // Mask only the seller's head. Keep the detailed clothing and framing instructions.
          pictures = arrange(person, head, headless, needsCover, !body.hips, body.footwear, body.jewelry, body.belt).pictures;
        }
        continue;
      }
      const pair = full ? await checkOutfit(review, person, bytes, outfit, body.footwear, extras) : null;
      if (full && !pair) {
        why = "I couldn't check the finished preview. Please try again in a minute.";
        break;
      }
      if (pair?.changes.some(c => c === "extra hand" || c === "extra arm" || c === "extra wrap")) {
        // Never use a draft with invented anatomy or draped fabric as the new source.
        canReview = true;
        stage = "anatomy";
        why = "I couldn't keep your pose and outfit accurate. Try a photo with both arms clearly visible.";
        prompt += " Keep two arms, no more than two hands and the original pose. Leave hidden hands hidden. No added shawl, wrap or fabric over the arms.";
        continue;
      }
      // Cross-check against the original seen alone. Side-by-side comparison can
      // incorrectly assign the same pendant to both photographs.
      const addedNecklace = (body.necklace === "none" || body.jewelry === "none") && pair?.preview.includes("necklace");
      const inventoryMismatch = pair && (addedNecklace || pair.original.some(item => !requested(item) && !pair.preview.includes(item))
        || pair.preview.some(item => !requested(item) && !pair.original.includes(item)));
      if (pair && (pair.rest < 0.9 || pair.changes.length || inventoryMismatch)) {
        canReview = true;
        stage = "accessories";
        why = "I couldn't keep your shoes and accessories consistent in this preview. Your selected piece is below.";
        if (single && made === 1 && (pair.changes.length || inventoryMismatch) && pair.proportions === "same" && pair.slim <= 0.35) {
          // The selected outfit and identity already passed. Correct the named discrepancy
          // in memory, then check the new result against the original shopper and listing.
          pictures = [within(open(bytes), SMALL), within(person, SMALL), within(person, SMALL, head)];
          const issues = [...new Set(pair.changes)].join(", ") || "footwear and accessories";
          prompt = `Adjust only these details of image 0: ${issues}. Image 1 is the original shopper. Restore the exact original accessories and footwear from image 1, removing any added items.${addedNecklace ? " Leave the neck bare, with no necklace or pendant." : ""}${body.footwear === "socks" ? " Keep the original socks visible below the trousers, no shoes." : ""} Keep the new ${visible[0].kind} of image 0 intact. Keep the face in image 2, same build, hands, pose, background and original framing. Make no other changes.`;
        } else {
          prompt += " Preserve all unselected footwear as in image 0. Leave bare wrists, fingers and neck bare wherever they were bare in image 0. Never copy accessories from the product model.";
          if (pair.proportions !== "same" || pair.slim > 0.35) {
            prompt += " Match image 0 exactly in shoulder width, head scale, limb lengths, wrists, pose and build. Fit the fabric to this body.";
          }
        }
        continue;
      }
      if (construction) {
        const actual = await shirtConstruction(review, {contentType,base64:image});
        if (!actual) {
          why = "I couldn't check the shirt details. Your photo is unchanged.";
          break;
        }
        // Enforce both confirmed buttons and confirmed plain tips. One
        // visible tip cannot establish the construction of the other.
        // The pocket check below still handles unreadable shirt fronts.
        const tips = construction.collarPoints;
        if ((tips === "both" && (actual === "unclear" || actual.collarPoints !== "both")) ||
            (tips === "neither" && actual !== "unclear" && actual.collarPoints !== "neither")) {
          stage = "collar";
          why = "I couldn't match the collar buttons on the store shirt. Your photo is unchanged.";
          canReview = true;
          break;
        }
        if (actual === "unclear" || actual.pockets !== construction.pockets) {
          stage = actual === "unclear" ? "pockets-unclear" : "pockets";
          why = "I couldn't match the pockets on the store shirt. Try another shirt or photo.";
          canReview = true;
          continue;
        }
      }
      if (pair ? pair.slim <= 0.35 && pair.proportions === "same" : seen.slim <= 0.35 || (!useShirt && seen.slim <= FLOOR.slimmer && !!caveats.add("your proportions"))) {
        stage = "approved";
        const close = caveats.size ? "Close, not exact: " + [...caveats].join(", ") + " may look a little different from your photo." : "";
        const told = [note, close].filter(Boolean).join(" ");
        return new Response(bytes, { headers: { "content-type": contentType, "cache-control": "no-store", "x-vesta-included": included, "x-vesta-editor": useShirt ? "pruna" : "flux", ...(told ? { "x-vesta-note": told } : {}) } });
      }
      stage = "proportions";
      why = "I couldn't keep your proportions in the picture. Here's the look laid out instead.";
      canReview = true;
      prompt += " Important: keep the full width of the waist, belly, hips, arms and thighs of image 0. The clothes are cut in exactly that size; a slimmer body is wrong.";
    } catch (error) {
      if (error instanceof FittingAllowance) throw error;
      canReview = false;
      if (error instanceof HttpError) {
        why = error.message;
        break;
      }
      const message = (error instanceof Error ? error.message : String(error)).slice(0, 300);
      console.error(`${useShirt ? shirtEditor.id : model.id} failed after ${Date.now() - started} ms`);
      if (error instanceof DrawTimeout) {
        why = "The preview took too long. Please try again in a minute.";
        break;
      }
      // A moderation refusal ends the request, including ambiguous provider codes.
      why = /\b3030\b/.test(message)
        ? "The image service declined this preview. Your selected pieces are still here."
        : "Trying on isn't working right now. Try again in a minute.";
      break;
    } finally {
      if (dispatched) console.log(JSON.stringify({ tryon: tries, editor: useShirt ? "pruna" : "flux", stage, ms: Date.now() - started }));
      // Settle once on success, refusal, retry or timeout. A lost acknowledgement
      // may be a committed refund. Do not refund again or purchase another draw.
      try {
        await finish?.(dispatched);
      } catch {
        throw new HttpError(503, "I couldn't confirm the preview allowance. Please try again later.");
      }
    }
  }
  throw canReview ? new PreviewMismatch(why) : new HttpError(503, why);
}
