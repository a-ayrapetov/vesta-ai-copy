import { sellerFrame } from "./sellerFrame";
import { displayable, replayable } from "./recentFitting";
import { drawPhoto } from "./photoCanvas";
import { localKey, visitorScope } from "./workspace";
import type { ChatEvent, ChatRequest, Item, Turn } from "../shared/types";
import { specialistPhoto } from "../shared/specialist";
import { fitSummarySchema, type BodyProfileInput } from "../shared/bodyProfile";
import { fitContext } from "../worker/fit";
import { isCurrentPage, StorageError, whileSavedPhoto, whileUnnamed, reviewedFit, withFit, sameFit, withQuestion, queueCurrent, QUESTION_LIFETIME } from "./store";

/** No connection, or one that never answers, as in a tunnel. Then the same thing can simply be sent again later. */
export class Offline extends Error {
  constructor() { super("No connection. Check your internet and try again."); }
}
/** The preview failed its final quality check. A new send needs a fresh review. */
export class PhotoReviewRequired extends Error {
  constructor(message: string, readonly unavailable?: number[], readonly recovery?: "isolate" | "front" | "local") { super(message); }
}
const PATIENCE_MS = 75_000;

async function send(method: string, path: string, body?: unknown, accept?: string, stop?: AbortSignal, patience?: number): Promise<Response> {
  if (method === "POST" && !await isCurrentPage()) throw new StorageError("Your data was deleted.");
  return dispatch(method, path, body, accept, stop, patience);
}

export class ExpiredPhoto extends StorageError {}

async function dispatch(method: string, path: string, body?: unknown, accept = "application/json", stop?: AbortSignal, patience = PATIENCE_MS,
  photoAt?: number): Promise<Response> {
  let res: Response;
  const signal = AbortSignal.any ? AbortSignal.any([AbortSignal.timeout(patience), ...(stop ? [stop] : [])]) : stop;
  const serialized = body ? JSON.stringify(body) : undefined;
  // Ownership, deletion checks and preparing the request can use up the final
  // moment of the original approval. No await before initiating this fetch.
  if (photoAt !== undefined && !queueCurrent(photoAt, QUESTION_LIFETIME)) throw new ExpiredPhoto();
  try {
    res = await fetch(`/api/${path}`, { method, ...(path === "tryon" || path === "tryon-ready" ? {redirect:"error" as const} : {}), headers: { accept, ...(visitorScope ? { "x-vesta-visitor": visitorScope } : {}), ...(body ? { "content-type": "application/json" } : {}) }, body: serialized, signal });
  } catch {
    throw new Offline();
  }
  if (res.ok) return res;
  const details = await res.json().catch(() => null) as { message?: unknown; unavailable?: unknown; recovery?: unknown; localOnly?: unknown } | null;
  const message = typeof details?.message === "string" ? details.message.trim() : "";
  const review = res.headers.get("X-Vesta-Review");
  if (path === "tryon" && method === "POST" && res.status === 503 && details?.localOnly === true && message) {
    if (!await isCurrentPage()) throw new StorageError("Your data was deleted.");
    throw new PhotoReviewRequired(message, undefined, "local");
  }
  if (message && method === "POST" && path === "tryon" &&
      ((res.status === 503 && review === "photo") || (res.status === 422 && review === "selection"))) {
    if (!await isCurrentPage()) throw new StorageError("Your data was deleted.");
    // The previous Worker supplied only its numbered English refusal.
    const legacy = /^Pieces? ([1-4](?:, [1-4])*) unavailable[.]/i.exec(message);
    const slots = details?.unavailable ?? legacy?.[1].split(", ").map(Number);
    if (review === "selection" && Array.isArray(slots) && slots.length && slots.length <= 4 &&
        slots.every((n, i) => Number.isInteger(n) && n >= 1 && n <= 4 && (i === 0 || n > slots[i - 1]))) {
      throw new PhotoReviewRequired(message, slots);
    }
    const recovery = details?.recovery;
    throw new PhotoReviewRequired(message, undefined, review === "selection" && (recovery === "isolate" || recovery === "front") ? recovery : undefined);
  }
  throw new Error(message || "Something broke. Try again.");
}

/** The sign-in page of a hotel's or a train's wifi answers everything with a page of its own. That is no connection. */
export const api = async <T,>(method: string, path: string, body?: unknown): Promise<T> => (await send(method, path, body)).json().catch(() => { throw new Offline(); }) as Promise<T>;

/** Reconnecting tabs may both remember the same unnamed piece. */
export async function suggestClosetName(id: string, photo: string, immediate = false) {
  const suggest = () => whileUnnamed(id, immediate, async () => {
    const response = await dispatch("POST", "name", { photo });
    return response.json().catch(() => { throw new Offline(); }) as Promise<{ name: string }>;
  });
  return navigator.locks ? navigator.locks.request(localKey("vesta-name-" + id), { ifAvailable: true },
    lock => lock ? suggest() : undefined) : suggest();
}

/** The shopper's photo, dressed in these pieces. The caller frees the address when done. */
export async function wear(photo: string, items: Item[], allowBasics: boolean, signal?: AbortSignal, allowPruna = false, savedSource?: string, tryOutline = false): Promise<{ address: string; picture: Blob; note: string; included: Item[]; canReplay: boolean }> {
  if (visitorScope) {
    // No photo, item or measurements in this request. A tab can close or be
    // cleared while the read is in flight. send() also rechecks ownership.
    const ready = await send("GET", "tryon-ready", undefined, undefined, signal).then(async r => {
      if (r.status !== 200 || r.redirected || !r.headers.get("cache-control")?.split(",").some(v => v.trim().toLowerCase() === "no-store")) return null;
      const status = await r.json() as {available?: unknown} | null;
      return {available:status?.available, reset:r.headers.get("x-vesta-fittings-reset")};
    }).catch(() => null);
    if (signal?.aborted) throw new Offline();
    if (!await isCurrentPage()) throw new StorageError("Your data was deleted.");
    if (ready?.available !== true) {
      const next = new Date(Date.now());
      next.setUTCHours(24,0,0,0);
      const daily = ready?.available === false && ready.reset === next.toISOString();
      const why = daily
        ? "Fitting has reached its daily limit. It resets " + next.toLocaleString(undefined, {month:"short",day:"numeric",hour:"numeric",minute:"2-digit"}) + "."
        : ready?.available === false ? "AI fitting is unavailable right now." : "I couldn't check whether AI fitting is available.";
      throw new PhotoReviewRequired(why + " Your photo stayed on this device.", undefined, "local");
    }
  }
  const frame = allowPruna && items.length === 1 ? await sellerFrame(items[0].image, signal, tryOutline) : undefined;
  if (signal?.aborted) throw new Offline();
  const payload = { photo, allowBasics, ...(allowPruna ? {allowPruna:true, sellerFrame:frame} : {}), garments: items.map(i => ({
    name:i.name, image:i.image, listedColor:i.listedColor,
    ...(specialistPhoto(i.image) ? {selection:{id:i.id,url:i.url,priceCents:i.priceCents,listedSize:i.listedSize,variantId:i.variantId}} : {}),
  })) };
  // The local source may be a group from which only the confirmed crop is
  // sent. It never belongs in the payload. Check it after both async reads.
  const res = savedSource === undefined
    ? await send("POST", "tryon", payload, "image/*", signal)
    : await whileSavedPhoto(savedSource, () => {
        if (signal?.aborted) throw new Offline();
        return dispatch("POST", "tryon", payload, "image/*", signal);
      });
  const incomplete = "I couldn't verify the preview. Review your photo before trying again.";
  if (!displayable(res, items.length, allowPruna)) throw new PhotoReviewRequired(incomplete);
  const blob = await res.blob().catch(() => { throw new Offline(); });
  if (!blob.size) throw new PhotoReviewRequired(incomplete);
  // A response can arrive after another tab cleared this workspace.
  if (!await isCurrentPage()) throw new StorageError("Your data was deleted.");
  const note = res.headers.get("x-vesta-note") ?? "";
  const positions = res.headers.get("x-vesta-included");
  // An older Worker may describe omissions without identifying the products.
  const indices = positions?.split(",") ?? [];
  const included = positions === null ? (note && items.length > 1 ? [] : items)
    : items.filter((_, index) => indices.includes(String(index)));
  if (!included.length || (positions !== null && included.length !== indices.length)) {
    throw new PhotoReviewRequired("I couldn't verify which pieces are in the preview. Review your selection and try again.");
  }
  const warning = included.length < items.length && !note
    ? `Only ${included.length} of ${items.length} selected pieces are in this preview.` : note;
  return { address: URL.createObjectURL(blob), picture: blob, note: warning, included, canReplay: replayable(res, items.length, allowPruna) };
}

// Keep exact values here for the local avatar and stale-tab checks. Only the
// categories used for matching clothes belong on a recommendation request.
function forRecommendations(profile: BodyProfileInput | null) {
  return profile ? fitSummarySchema.parse(fitContext(profile).fit) : null;
}

/** An old recommendation cannot be sent, or arrive as current, after a fit edit. */
export async function fitResults<T>(path: "picks" | "similar", fit: BodyProfileInput | null, gid?: string): Promise<T> {
  let version: string | undefined;
  const response = await withFit(fit, stamp => {
    version = stamp;
    return dispatch("POST", path, { gid, fit: forRecommendations(fit) });
  });
  const result = await response.json().catch(() => { throw new Offline(); });
  return reviewedFit(fit, version, result as T);
}

/** Sends a message; `onLooking` runs as soon as Vesta knows what she is searching for. */
export async function chat(request: Omit<ChatRequest, "chatId"> & { mine: { fit?: BodyProfileInput | null; closet: { id: string; name: string }[] }; retryWithoutAI?: boolean },
  onLooking: (labels: string[]) => void, chatId: string, pieceId?: string, questionId?: string, reviewedAt?: number): Promise<Turn> {
  let sentFit: BodyProfileInput | null = null;
  let version: string | undefined;
  const res = await withQuestion(chatId, pieceId, (pieces, savedFit, stamp) => {
    version = stamp;
    const mine = { ...request.mine, fit: sameFit(request.mine.fit ?? null, savedFit) ? savedFit : null, closet: request.mine.closet.filter(piece => pieces.has(piece.id)) };
    sentFit = mine.fit;
    return dispatch("POST", "chat", { ...request, mine: { ...mine, fit: forRecommendations(sentFit) } }, "application/x-ndjson", undefined, 45_000, request.photo ? reviewedAt ?? NaN : undefined);
  }, questionId);
  const turn = await readTurn(res, onLooking);
  return sentFit ? reviewedFit(sentFit, version, turn) : turn;
}

/** Only the typed words go to the store. Never fall back to the stylist. */
export async function searchStores(message: string): Promise<Turn> {
  return readTurn(await send("POST", "search", { message }, "application/x-ndjson", undefined, 45_000));
}

async function readTurn(res: Response, onLooking?: (labels: string[]) => void): Promise<Turn> {
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  let waiting = "";
  for (;;) {
    const { value, done } = await reader.read().catch(() => { throw new Offline(); });
    waiting += value ?? "";
    const lines = waiting.split("\n");
    waiting = lines.pop()!;
    for (const line of lines.filter(Boolean)) {
      let event: ChatEvent;
      try { event = JSON.parse(line); } catch { throw new Offline(); }
      if (event.step === "looking") onLooking?.(event.labels);
      else if (event.step === "done") {
        const { ask, reply, rails, seen, you, again } = event;
        return { ask, reply, rails, ...(seen ? { seen } : {}), ...(you ? { you } : {}), ...(again === undefined ? {} : { again }) };
      }
      else throw new Error(event.message);
    }
    if (done) throw new Offline();
  }
}

/** A phone photo is several megabytes; this keeps what matters and the right way up. */
export async function shrink(file: File, max = 1200): Promise<string> {
  let canvas: HTMLCanvasElement;
  try {
    canvas = await drawPhoto(file, (image, width, height) => {
      const scale = Math.min(1, max / Math.max(width, height));
      const out = document.createElement("canvas");
      out.width = Math.max(1, Math.round(width * scale));
      out.height = Math.max(1, Math.round(height * scale));
      const pen = out.getContext("2d")!;
      pen.fillStyle = "#fff"; // a cut-out PNG would turn black as JPEG
      pen.fillRect(0, 0, out.width, out.height);
      pen.drawImage(image, 0, 0, out.width, out.height);
      return out;
    });
  } catch {
    throw new Error("This browser can't open that photo. Use a JPEG or PNG.");
  }
  return canvas.toDataURL("image/jpeg", 0.85);
}

export const photoFrom = (file: Blob): Promise<string> => new Promise((done, fail) => {
  const reader = new FileReader();
  reader.onload = () => done(String(reader.result));
  reader.onerror = () => fail(new Error("That photo can't be read."));
  reader.readAsDataURL(file);
});
export const fileFrom = async (dataUrl: string): Promise<Blob> => {
  const bytes = Uint8Array.from(atob(dataUrl.slice(dataUrl.indexOf(",") + 1)), (c) => c.charCodeAt(0));
  return new Blob([bytes], { type: /^data:([^;,]+)/.exec(dataUrl)?.[1] ?? "image/jpeg" });
};
/** A store photo no wider than it is shown: 30 KB instead of megabytes, and small enough to keep for later. */
export const photoAt = (address: string, width: number): string => {
  if (!address.startsWith("https://cdn.shopify.com/")) return address;
  const url = new URL(address);
  url.searchParams.set("width", String(width));
  return url.href;
};

export const IPHONE = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
/** Opened from its own icon, not in a browser. */
export const ANDROID_APP = /VestaAndroid\//.test(navigator.userAgent);
export const IN_APP = ANDROID_APP || /VestaIOS\//.test(navigator.userAgent) || matchMedia("(display-mode: standalone)").matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true;

/** The font draws Cyrillic the Bulgarian way unless told the text is Russian. */
export const lang = (text: string) => (/[а-яё]/i.test(text) ? "ru" : undefined);

export const money = (cents: number) => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: cents % 100 ? 2 : 0 });
