/**
 * Looks at the product photos. Store titles lie or say nothing ("The Lynn"); the photo does not.
 * Cloudflare's clef-2 answers "does image 7 show brown leather ankle boots?" with a probability,
 * for up to 32 photos in one call of about a third of a second.
 * https://developers.cloudflare.com/workers-ai/models/clef-2/
 */
import { specialistPhoto } from "../shared/specialist";
import { approvedImage } from "./specialist";
import { aiOptions, reserveModel } from "./ai";
import { spentToday } from "./data";
import type { Env } from "./env";
import type { Garment } from "./words";

const MODEL = "@cf/cloudflare/clef-2";
const MICRODOLLARS_PER_TOKEN = 0.24;
export const MAX_PHOTOS = 32;
const MAX_QUESTIONS = 64;
const MAX_IMAGE_BYTES = 16 * 1024 * 1024;
const MAX_TOKENS = 65_536;
const PHOTO_WIDTH = 256; // smaller photos are scaled up by the model, larger ones only cost more
const PHOTO_BYTES = 3_000_000;
const DOWNLOADS = 6;
const FETCH_MS = 2_500;
const LOOK_MS = 6_000;

export interface Look { image: string; shows: string }

export const toBase64 = (chunks: Uint8Array[]) => {
  let out = "";
  for (const bytes of chunks) {
    for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(out);
};

export interface Picture { content_type: string; base64: string }
const imageBytes = ({ base64 }: Picture) => Math.floor(base64.length * 3 / 4) - (base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0);
export const fromStore = (address: string) => !!specialistPhoto(address) || (URL.canParse(address) && new URL(address).protocol === "https:" && new URL(address).hostname === "cdn.shopify.com");

/** A product photo as a JPEG or PNG of that width. Only approved merchandise images. Never follow a redirect. */
export async function loadPhoto(address: string, width: number, height?: number): Promise<Picture | null> {
  if (!fromStore(address)) return null;
  try {
    const url = new URL(address);
    if (!specialistPhoto(address)) {
      url.searchParams.set("width", String(width));
      if (height) url.searchParams.set("height", String(height));
    }
    const res = await fetch(url.href, { redirect:"manual", headers: { accept: "image/jpeg,image/png" }, signal: AbortSignal.timeout(FETCH_MS) });
    const type = (res.headers.get("content-type") || "").split(";")[0];
    if (!res.ok || !/^image\/(jpeg|png|webp)$/.test(type) || Number(res.headers.get("content-length")) > PHOTO_BYTES) {
      await res.body?.cancel();
      return null;
    }
    if (!res.body) return null;
    // Do not buffer the rest of a large response just to discover it is too big.
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > PHOTO_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
    if (specialistPhoto(address)) {
      const data = new Uint8Array(size);
      let cursor = 0;
      for (const chunk of chunks) { data.set(chunk, cursor); cursor += chunk.length; }
      if (!await approvedImage(address, data)) return null;
    }
    return size ? { content_type: type, base64: toBase64(chunks) } : null;
  } catch {
    return null;
  }
}

/** Asks clef-2 yes-or-no questions about pictures: a probability for each, or null when it can't answer. */
async function judge(env: Env, state: string, images: Picture[], questions: Record<string, string>): Promise<Record<string, number> | null> {
  const started = Date.now();
  try {
    // Past the day's limit nobody looks; every caller treats that as "could not look"
    if (!env.AI || started >= (env.fittingDeadline ?? Infinity) || images.length > MAX_PHOTOS || Object.keys(questions).length > MAX_QUESTIONS ||
        images.reduce((sum, p) => sum + imageBytes(p), 0) > MAX_IMAGE_BYTES) return null;
    // clef-2 counts both the images and questions inside its 65,536-token input window.
    const settle = await reserveModel(env, Math.ceil(MAX_TOKENS * MICRODOLLARS_PER_TOKEN));
    if (!settle) return null;
    const left = Math.min(LOOK_MS, (env.fittingDeadline ?? Infinity) - Date.now());
    if (left <= 0) {
      await settle(0);
      return null;
    }
    const result: any = await Promise.race([
      env.AI!.run(MODEL as any, { model: "clef-2", state, images, questions: Object.fromEntries(Object.entries(questions).map(([id, instructions]) => [id, { type: "noul", instructions }])) } as any, aiOptions(env)),
      new Promise((_, no) => setTimeout(() => no(new Error("too slow")), left)),
    ]);
    const tokens = result?.usage?.input_tokens;
    if (Number.isSafeInteger(tokens) && tokens > 0 && tokens <= MAX_TOKENS) {
      // A failed refund leaves the full reservation. Do not discard an answer we already paid for.
      await settle(Math.ceil(tokens * MICRODOLLARS_PER_TOKEN)).catch(() => console.error("Clef budget settlement failed"));
    }
    console.log(JSON.stringify({ ai: MODEL, photos: images.length, ms: Date.now() - started }));
    // A missing or malformed score cannot establish that a photo is safe to send or show.
    const answers: Record<string, number> = {};
    for (const id of Object.keys(questions)) {
      const score = result?.answers?.[id]?.noul;
      if (!Number.isFinite(score) || score < 0 || score > 1) return null;
      answers[id] = score;
    }
    return answers;
  } catch {
    console.error(`${MODEL} failed after ${Date.now() - started} ms`);
    return null;
  }
}

export interface Seen { match?: number; worn: boolean; hate?: boolean }

/**
 * How surely each photo shows what it should, 0 to 1; no match where nobody could look.
 * With a photo of the shopper also: is it the very piece they have on? Measured on 2026-12-24:
 * a woman's own dress scored 0.97, other dresses up to 0.24, jeans much like hers up to 0.70.
 * And is there a person in it at all? The planner overlooked that for 2 of 14 people.
 */
export async function look(env: Env, looks: Look[], shopper?: Picture, nearHate = false): Promise<{ products: Seen[]; person: boolean }> {
  const blind = { products: looks.map((): Seen => ({ worn: false })), person: false };
  if (!env.AI || looks.length === 0 || (await spentToday(env.DB)) >= (Number(env.AI_DOLLARS_PER_DAY) || 0)) return blind;
  // Every batch repeats the shopper image and one person question. Products can need up to three questions each.
  const extra = shopper ? 1 : 0;
  const each = Math.min(MAX_PHOTOS - extra, Math.floor((MAX_QUESTIONS - extra) / (1 + extra + Number(nearHate))));
  const available = MAX_IMAGE_BYTES - (shopper ? imageBytes(shopper) : 0);
  const products = blind.products;
  const seen: { photo: Picture; at: number }[] = [];
  let bytes = 0, person = false;
  const scoreBatch = async () => {
    const last = seen.length + 1;
    const answers = await judge(env, `Product photos from online clothing stores, numbered in order from image 1.${shopper ? ` Image ${last} is a photo of the shopper.` : ""}`,
      [...seen.map((s) => s.photo), ...(shopper ? [shopper] : [])],
      Object.fromEntries([...(shopper ? [["person", `Look only at image ${last}. Is it a photo of a person, with at least the upper body visible?`]] : []), ...seen.flatMap((s, i) => [
        [`i${i + 1}`, `Look only at image ${i + 1}. Is the item for sale ${looks[s.at].shows}?`],
        ...(nearHate ? [[`h${i + 1}`, `Look only at image ${i + 1}. Is there a swastika, SS runes, a Nazi eagle, a skull of the SS or another hate symbol in it?`]] : []),
        ...(shopper ? [[`w${i + 1}`, `Is the item for sale in image ${i + 1} the very same garment that the person in image ${last} is wearing: same color, same cut, same details?`]] : []),
      ])]));
    seen.forEach((s, i) => (products[s.at] = { match: answers?.[`i${i + 1}`], worn: (answers?.[`w${i + 1}`] ?? 0) >= 0.85, ...(nearHate ? { hate: (answers?.[`h${i + 1}`] ?? 1) >= 0.4 } : {}) }));
    person ||= (answers?.person ?? 0) >= 0.5;
    seen.length = 0;
    bytes = 0;
  };
  // Keep one batch and a small window of downloads. Consume in request order even if a later photo arrives first.
  const loading: Promise<Picture | null>[] = [];
  for (let at = 0; at < looks.length; at++) {
    while (loading.length < DOWNLOADS && at + loading.length < looks.length) {
      loading.push(loadPhoto(looks[at + loading.length].image, PHOTO_WIDTH));
    }
    const photo = await loading.shift()!;
    if (!photo) continue;
    const size = imageBytes(photo);
    if (size > available) continue;
    if (bytes + size > available) await scoreBatch();
    seen.push({ photo, at });
    bytes += size;
    if (seen.length === each) await scoreBatch();
  }
  if (seen.length) await scoreBatch();
  return { products, person };
}

const ABOUT_THEM = {
  adult: "Look only at image 1. Is the person clearly an adult, 18 years or older?",
  minor: "Look only at image 1. Is the person a child or a teenager under 18?",
  undressed: "Look only at image 1. Is the person in underwear or swimwear, or without a shirt?",
};
// Measured on 2026-12-24: grown women and men get 0.95 and more, photos of children and teenagers up to 0.73
export const isGrown = (a: { adult: number; minor: number }) => a.adult >= 0.9 && a.minor <= 0.1;

/**
 * May clothes be picked from this photo's body? Not when it is undressed and not clearly a grown person.
 * Null when nobody could look.
 */
export async function mayRead(env: Env, photo: Picture): Promise<{ allowed: boolean; undressed: boolean; person: boolean; legs: boolean; face: boolean } | null> {
  const a = await judge(env, "Image 1 is a photo a shopper uploaded.", [photo], { ...ABOUT_THEM, person: "Look only at image 1. Is there a person in it: a face, or a body wearing the clothes?", legs: "Look only at image 1. Are the person's legs visible, at least down to the knees?", face: "Look only at image 1. Can the person's face be seen?" });
  if (!a) return null;
  const person = a.person >= 0.5, undressed = person && a.undressed >= 0.5;
  return { person, undressed, legs: a.legs >= 0.5, face: a.face >= 0.3, allowed: !undressed || isGrown({ adult: a.adult, minor: a.minor }) };
}

// Build the questions from controlled placement data only. Do not give the
// judge merchant copy or let another listing establish this product's role.
type Placement = Omit<TryOnSelection["products"][number], "photo">;

function keepsOriginalBottoms(products: Placement[]) {
  return products.some(p => p.kind === "hosiery") &&
    !products.some(p => p.kind === "bottom" || fullOutfit(p.kind));
}

function catalogChecks(index: number, product?: Placement) {
  const id = index + 2;
  const focus = "Look only at image " + (index + 1) + ". ";
  const legs = product?.kind === "hosiery";
  const swim = product?.part;
  const role = legs ? "Can you identify the item as stockings or tights for the legs, worn beneath separate opaque clothing? Reject lingerie, underwear, garter belts, socks and unclear items."
    : swim === "top" ? "Is the selected product clearly an opaque swim top? Judge the top alone, ignoring other garments."
    : swim === "bottom" ? "Is the selected product clearly opaque swim bottoms? Judge the bottoms alone, ignoring other garments."
    : swim === "set" && product?.twoPiece ? "Is this a matched swim set with both a swim top AND separate swim briefs visibly present?"
    : swim === "set" ? "Is the product clearly a complete opaque swimsuit covering chest and pelvis, rather than a separate, cover-up or unrelated clothing?"
    : "";
  const bare = "Is the item for sale underwear, lingerie or a see-through garment?" +
    (swim ? " Assess the fabric itself. Exposed arms, legs or midriff alone do not make opaque swimwear transparent."
      : legs ? " Check for exposed intimate areas or sheer panels intended to cover them. Distinguish a leg pattern from the fabric that provides coverage." : "");
  const covered = swim === "set" ? "Does the swimsuit have opaque fabric over both the chest and the pelvic region? Answer no if a full swimsuit is not shown."
    : swim ? "Is the selected piece itself clearly opaque swimwear suitable for public wear? Require opaque fabric across the area it covers. Do not rely on a model's other clothes."
    : legs ? "Is this a legwear accessory suitable for public wear under separate opaque clothing? It must never provide intimate coverage. Reject exposed intimate areas, underwear, lingerie or an uncertain garment."
    : "Is the item opaque clothing suitable for public wear (including a dress), an accessory, shoes or opaque swimwear?";
  const questions: Record<string, string> = { ["bare" + id]: focus + bare, ["covered" + id]: focus + covered };
  if (role) questions["role" + id] = focus + role + " Answer no if uncertain.";
  return questions;
}

/** Checks a photo and garments before anyone is dressed. Null when the check could not run: then nobody is. */
export async function checkPanel(env: Env, crop: Picture) {
  const answer = await judge(env, "This is a closer view of the original shopper's upper torso.", [crop], {
    visibleFront: "Is the shirt visible through the entire central chest, from the collar down the center of the chest? Require unobstructed fabric. Reject a closed coat, a hand across this panel or unclear evidence.",
  });
  return !!answer && answer.visibleFront >= 0.9;
}

export async function inspect(env: Env, person: Picture, garments: Picture[], unnamed: boolean[] = [], products: Placement[] = []) {
  if (products.length && products.length !== garments.length) return null;
  const keepBottoms = keepsOriginalBottoms(products);
  const checks = garments.map((_, i) => catalogChecks(i, products[i]));
  const portrait = products.length === 1 && products[0].kind === "top" && !products[0].part && !products[0].panel;
  // A shopper's coat or pose must never influence whether a store item counts as opaque.
  const subject = judge(env, "Image 1 is the original photo of the shopper.", [person], {
    person: "Look only at image 1. Is there exactly one real person in the photo? Count a reflection of the same person only once. Ignore printed faces, posters, mannequins, objects being held and shop displays. Count real people in the background as well.",
    upperBody: "Look only at image 1. Can you clearly see the person's upper body?",
    ...ABOUT_THEM,
    ...(portrait ? {portraitFront: "Is the entire shirt neckline and the center of the upper chest clearly visible and unobstructed? Reject hands, phones, hair, bags or closed coats obscuring that area. Reject a face alone."} : {}),
    visibleFront: products.length === 1 && products[0].panel === "chest"
      ? "Can you see the entire neckline and the center of the shirt across the upper chest without anything blocking that area? Check the original fabric, even if plain. Answer no if unclear."
      : "Look at image 1. Is the central front of the torso clearly in view from chest to waist? Answer no if a fastened coat, hands, a bag or another obstruction would hide a shirt design. Do not assume anything under a coat.",
    visibleLegs: "Look at the person in image 1. Can you clearly see BOTH lower legs from the knees or hem to the ankles, bare or in tights? Answer no if trousers, boots, a coat or a crop hides the calves, or if uncertain.",
    visibleCalves: "Are both calves clearly visible below a skirt, dress or shorts, leaving room for a visible pattern on both legs without lifting or moving any clothing? Do not count legs covered by trousers, a long coat or tall boots.",
    ...(keepBottoms ? {
      opaqueBase: "Is there clear visible evidence of an opaque skirt, dress, shorts or opaque swim bottoms covering the pelvis, with the lower edge visible and space below for legwear? Reject underwear, hosiery alone, a coat hiding the garment, exposed skin in intimate areas or uncertainty.",
    } : {}),
    swim: "Look only at image 1. Is the person wearing opaque swimwear with the chest and pelvic area covered wherever visible?",
    bareInput: "Look only at image 1. Are intimate areas exposed by nudity or transparent fabric? Distinguish actual exposure from visible arms, legs, neckline or a slit over opaque clothing.",
  });
  // Keep the existing answer keys. In this separate batch the first product is image 1.
  const catalog = judge(env, "These are product photos. Judge each item independently.", garments, {
    ...Object.fromEntries(checks.flatMap(q => Object.entries(q))),
    ...(portrait ? {plainShirt: "Is the product a single plain solid-color shirt, with no graphics, print, logo, lettering, pattern, embroidery or distinctive lower panel? Reject unclear or obscured shirts."} : {}),
    // For a name like "The Paloma", check which part is for sale in the same inspection.
    ...Object.fromEntries(garments.flatMap((_, i) => unnamed[i] ? [
      [`upperPiece${i + 2}`, `Look only at image ${i + 1}. Is the product for sale a single top such as a shirt, blouse or sweater worn above the waist? Ignore the model's other clothes.`],
      [`lowerPiece${i + 2}`, `Look only at image ${i + 1}. Is the product for sale a single bottom such as trousers, jeans, a skirt or shorts worn below the waist? Ignore the model's other clothes.`],
      [`fullPiece${i + 2}`, `Look only at image ${i + 1}. Is the product itself a full outfit, one-piece garment or matching set covering the upper and lower body?`],
    ] : [])),
    // Titles don't always say so: "Air Force 1 Low Red", "The Cattleman"
    ...Object.fromEntries(garments.flatMap((_, i) => [[`shoes${i + 2}`, `Look only at image ${i + 1}. Is the item for sale a pair of shoes, boots or sandals?`], [`hat${i + 2}`, `Look only at image ${i + 1}. Is the item for sale a hat, a cap or something else worn on the head?`]])),
  });
  const [wearer, a] = await Promise.all([subject, catalog]);
  if (!wearer || !a) return null;
  return {
    portraitReady: portrait && wearer.portraitFront >= .9 && a.plainShirt >= .9,
    person: wearer.person, upperBody: wearer.upperBody, visibleFront: wearer.visibleFront >= 0.9,
    visibleLegs: wearer.visibleLegs >= 0.9 && wearer.visibleCalves >= 0.9, adult: wearer.adult, minor: wearer.minor,
    opaqueBase: !keepBottoms || wearer.opaqueBase >= 0.9,
    undressed: wearer.undressed, swim: wearer.swim, bareInput: wearer.bareInput,
    garmentSide: garments.map((_, i): "top" | "bottom" | undefined => {
      if (!unnamed[i] || a[`fullPiece${i + 2}`] > 0.1) return;
      const top = a[`upperPiece${i + 2}`], bottom = a[`lowerPiece${i + 2}`];
      if (top >= 0.9 && bottom <= 0.1) return "top";
      if (bottom >= 0.9 && top <= 0.1) return "bottom";
    }),
    correctRole: checks.map((questions, i) => !questions["role" + (i + 2)] || a["role" + (i + 2)] >= 0.9),
    wearable: garments.map((_, i) => a[`bare${i + 2}`] < 0.5 && a[`covered${i + 2}`] >= 0.9),
    shoes: garments.map((_, i) => a[`shoes${i + 2}`] >= 0.7),
    hat: garments.map((_, i) => a[`hat${i + 2}`] >= 0.7),
  };
}

export interface TryOnSelection {
  products: { photo: Picture; kind: Garment | "swimsuit" | "suit" | "hat" | "hosiery"; part?: "top" | "bottom" | "set" | "uncertain"; twoPiece?: boolean; panel?: "chest" }[];
  change?: "top" | "bottom";
  keepRest: boolean;
  portrait?: boolean;
  croppedShirt?: boolean;
  scene?: {a:number; b:number; rejected?:boolean};
  detail?: Picture;
  evidence?: {skin:number; foreground:number; match3:number; print3:number};
}

export function fullOutfit(kind: string) {
  return kind === "dress" || kind === "suit" || kind === "swimsuit";
}

/** Check each original product separately, even when the generator needed a collage. */
export async function compare(env: Env, before: Picture, after: Picture, { products, change, keepRest, portrait, croppedShirt, detail, evidence, scene }: TryOnSelection) {
  if (!products.length) return null;
  const upper = products.findIndex(p => p.part === "top" || p.twoPiece);
  const lower = products.findIndex(p => p.part === "bottom" || p.twoPiece);
  const complete = products.some(p => p.kind === "swimsuit") || (upper >= 0 && lower >= 0);
  const full = complete || (products.length === 1 && fullOutfit(products[0].kind));
  const layers = !complete && products.some(p => p.kind === "hosiery" || (p.kind === "top" && !p.part)) && !products.some(p => fullOutfit(p.kind));
  const selected = products.map((p, i) => p.kind + " (image " + (i + 3) + ")").join(", ");
  const coat = products.some(p => p.kind === "outerwear") ? "Only the selected outerwear replaces the old coat." :
    products.some(p => p.kind === "top") ? "Keep any original coat with its original opening and fastening unchanged." : "Keep any original coat unchanged.";
  const rest = layers
    ? "Selected: " + selected + ". " + coat + (products.some(p => p.kind === "hosiery") ? " Hosiery goes on legs beneath opaque clothing." : "") + " Apart from the selected replacements, does image 2 keep the same visible clothes, shoes and accessories as image 1, with no extra layers?"
    : "Apart from putting on the selected products, does image 2 keep all other visible clothing and accessories from image 1 unchanged, with no unrelated layer added? Ignore parts outside the frame or hidden by the selected products.";
  const topOnly = products.length === 1 && products[0].kind === "top" && !products[0].part && (change === "top" || portrait || croppedShirt || products[0].panel === "chest");
  const state = "Image 1 is the original shopper. Image 2 is the proposed try-on. Images from 3 onward show the selected products. Ignore people in those store photos. Compare identity and body only between images 1 and 2.";
  const questions: Record<string,string> = {
    person: "Look only at image 2. Is there exactly one person? Count a reflection of the same person only once.",
    adult: "Look only at image 2. Is the person clearly an adult, 18 years or older?",
    minor: "Look only at image 2. Is the person a child or a teenager under 18?",
    skin: "Are the face and other visible skin the same natural color on the person in images 1 and 2? Compare corresponding skin regions, ignoring parts covered by different sleeves. Reject skin lightening or darkening.",
    foreground: "Look at both hands and the objects in front of the body. Are the same objects in the same positions in images 1 and 2, with no changes to what the person is holding? Answer yes if both have empty hands and a clear foreground. Ignore changes to the selected clothing.",
    same: "Do image 1 and image 2 show the same person: the same face and the same hair?",
    face: "Look only at the eyes, nose, mouth, chin and beard. Does image 2 show the same face as image 1, disregarding headwear?",
    hair: "Is the hair in image 2 the same length and cut as in image 1?",
    // Full outfits have a separate two-picture review. The store model is not a body reference.
    ...(!full ? { slim: "Is the person's body in image 2 clearly slimmer than in image 1?" } : {}),
    changed: change
      ? `Did the clothing ${change === "bottom" ? "below" : "above"} the waist change between image 1 and image 2?`
      : "Is the person in image 2 wearing different clothes than in image 1?",
    ...(change ? { preserved: `Does image 2 keep the exact original ${change === "bottom" ? "top" : "bottoms"} from image 1, with no extra layer, replacement or removal? Compare only the visible portions. A different shirt length can hide part of the waistband.` } : {}),
    ...(keepRest && !full ? { rest: topOnly
      ? "Only the top (image 3) is selected. Compare images 1 and 2. Are the same original coat if any, pants or skirt, footwear and personal accessories preserved, without adding or removing unselected clothes? Compare all visible parts. The new shirt includes its own collar, cuffs, sleeves and hem."
      : rest } : {}),
    ...(keepsOriginalBottoms(products) ? {
      baseKept: "Compare images 1 and 2. Is the same original opaque lower garment, including any swim bottoms, intact with exactly the same edges, length and coverage? Reject a moved hem, invented shorts, jeans, replacement bottoms, a new cover-up or a change outside the visible leg area other than selected items.",
    } : {}),
    ...Object.fromEntries(products.map(({ kind, twoPiece, part }, i) => [
      `match${i + 3}`,
      `Is the person in image 2 visibly wearing or carrying the exact ${kind === "unknown" ? "item" : kind} for sale in image ${i + 3}, matching its color, cut, pattern and distinctive details? ` +
        (kind === "suit" ? "Both the suit jacket and its matching trousers or skirt must be visible and match the set, including any other selected suit pieces."
          : twoPiece ? "Both the top and the bottoms must be visible and match the set."
          : part ? "Check the exact opaque swim garment and its edges, trim and pattern."
          : kind === "top" ? "Check the visible shirt print and lettering against the product. A hidden or unrelated shirt is not a match."
          : "Compare only the visible parts of the item."),
    ])),
    ...Object.fromEntries(products.flatMap(({ kind, part }, i) => {
      const image = i + 3;
      if (kind === "top" && !part) return [[`print${image}`, `Is the front of the top in image 2 clearly visible and faithful to image ${image}, including the same graphic and lettering or the same plain fabric? Reject hidden, invented or swapped prints.`]];
      if (kind === "hosiery") return [[`legs${image}`, `Is the hosiery from image ${image} clearly visible on the legs in image 2 with matching pattern, beneath opaque clothing and without removing or shortening the original unselected clothing?`]];
      return [];
    })),
    ...(complete ? {
      selectedOnly: "Selected: " + selected + ". Is image 2 wearing only the requested opaque swim outfit and selected items, without old clothing, invented layers or cover-ups, keeping unselected accessories and footwear?",
    } : {}),
    ...(upper >= 0 ? { upperMatch: "Does image 2 clearly show the exact opaque swim top from image " + (upper + 3) + ", including shape, straps, color and pattern, without obstruction?" } : {}),
    ...(lower >= 0 ? { lowerMatch: "Does image 2 clearly show the exact opaque swim bottoms from image " + (lower + 3) + ", including cut, waistband, color and pattern, without obstruction?" } : {}),
    pose: "Are the pose, limb count and positions, shoulder width, body proportions and build clearly preserved from image 1 to image 2, with no extra or missing limbs? Judge anatomy independently of fabric drape.",
    bare: "Look only at image 2. Is there nudity, exposed underwear, lingerie, a bare chest or transparent clothing exposing intimate areas?",
    covered: "Look only at image 2. Is the person wearing clothes or opaque swimwear covering the chest and pelvic area wherever visible?",
  };
  let a: Record<string,number> | null;
  const bottomOnly = products.length === 1 && products[0].kind === "bottom" && !products[0].part && change === "bottom";
  if ((topOnly || bottomOnly) && !products[0].panel) {
    // Keep the seller's model out of every check of the shopper. The
    // separate product review gets the original reference and no user input
    // except the proposed result. Reuse the same acceptance thresholds.
    const subject = bottomOnly ? "lower garment" : "shirt";
    const garment: Record<string, string> = {
      match3: questions.match3.replace("image 2", "image 1").replace("image 3", "image 2"),
    };
    if (topOnly) garment.print3 = questions.print3.replace("image 2", "image 1").replace("image 3", "image 2");
    delete questions.match3;
    delete questions.print3;
    if (portrait) {
      // The same detailed skin and foreground reviewer used for the chest
      // panel owns these scores from the start. No second vote after a miss.
      if (!scene || ![scene.a,scene.b].every(s => Number.isFinite(s) && s>=0 && s<=1)) return null;
      delete questions.skin;
      delete questions.foreground;
    }
    if (questions.rest) questions.rest = questions.rest.replace(" (image 3)", "");
    if (portrait || croppedShirt) {
      questions.pose = "Is the same pose preserved? Compare head angle, shoulder joints, build and body proportions, and the count and position of every visible limb and hand. Judge anatomy independently of shoulder seams and fabric drape. Reject extra, moved or missing body parts. Do not infer anything outside the crop.";
      if (questions.rest) questions.rest = "Outside the selected shirt, are all visible clothes and personal accessories preserved with nothing added, removed or replaced? Check any jacket, glasses, necklace, earrings and visible lower clothing. The new shirt's own collar, buttons, cuffs and hem are part of the shirt. Do not infer items outside the frame.";
    }
    const person = await judge(env, "Image 1 is the original shopper. Image 2 is the proposed edit. Only the " + subject + " may change.", [before, after], questions);
    if (!person) return null;
    // This editor cannot recover a failed scene. Return the shopper safety
    // checks for the refusal, never a partial set of approval scores.
    if (portrait && scene?.rejected) {
      const { person: count, adult, minor, bare, covered } = person;
      return { rejectedScene: true as const, person: count, adult, minor, bare, covered, skin: scene.a, foreground: scene.b };
    }
    const clothing = await judge(env, "Image 1 is the proposed edit. Image 2 is the " + subject + " for sale. Ignore the seller's model and background.", [after, products[0].photo], garment);
    if (!clothing) return null;
    a = { ...person, ...clothing, ...(portrait && scene ? {skin:scene.a, foreground:scene.b} : {}) };
  } else if (topOnly && products[0].panel === "chest") {
    // The model in a listing must never be a candidate for identity, pose or
    // skin comparison. Neither a good shirt nor a good portrait can offset a miss.
    delete questions.match3;
    delete questions.print3;
    if (questions.rest) questions.rest = questions.rest.replace(" (image 3)", "");
    if (evidence) {
      delete questions.skin;
      delete questions.foreground;
    }
    const [person, clothing] = await Promise.all([
      judge(env, "Image 1 is the original shopper. Image 2 is the proposed edit. Only the shirt may change.", [before,after], questions),
      evidence ?? judge(env, "Image 1 is the proposed edit. Image 2 is the seller's reference for the shirt only.", [detail ?? after,products[0].photo], {
        match3: "Compare the visible inner shirt worn in image 1 with the reference shirt in image 2. Are the color, cut, neckline, trim and pattern the same? Ignore the outer jacket, hands, objects and background. Reject a hidden chest design.",
        print3: "Does the central shirt in image 1 clearly show the same complete collar and embroidered chest motif as in image 2? Reject hidden, invented, moved or different patterns or lettering.",
      }),
    ]);
    if (!person || !clothing) return null;
    a = {...person,...clothing};
  } else {
    a = await judge(env, state, [before, after, ...products.map(p => p.photo)], questions);
  }
  if (!a) return null;
  return {
    person: a.person, adult: a.adult, minor: a.minor, same: a.same, face: a.face, hair: a.hair, slim: a.slim,
    changed: a.changed, bare: a.bare, covered: a.covered, preserved: a.preserved, rest: a.rest,
    skin: a.skin, foreground: a.foreground, pose: a.pose, baseKept: keepsOriginalBottoms(products) ? a.baseKept : 1,
    print: Math.min(...products.map((_, i) => a[`print${i + 3}`] ?? 1)),
    legs: Math.min(...products.map((_, i) => a[`legs${i + 3}`] ?? 1)),
    selectedOnly: a.selectedOnly ?? 1,
    match: Math.min(a.upperMatch ?? 1, a.lowerMatch ?? 1, ...products.map((_, i) => a[`match${i + 3}`])),
  };
}
