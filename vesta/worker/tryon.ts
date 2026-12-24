/**
 * Virtual try-on: dress the shopper's photo in a product picture.
 *
 * One function, tryOn(): photo bytes in, finished picture bytes out, plus what it cost.
 *
 * 1. Cloudflare first: Pruna "P-Image Try-On", called with env.AI.run, billed to the
 *    Cloudflare account. https://developers.cloudflare.com/ai/models/pruna/p-image-try-on/
 *    Price on that page: $0.015 per picture for the first garment, $0.008 per extra garment.
 *    Pruna's terms: uploads and outputs deleted within 1 hour, provider copies within 7 days.
 *    https://docs.api.pruna.ai/terms
 * 2. Spare: FASHN tryon-v1.6, plain HTTPS with FASHN_API_KEY, only if the key is set.
 *    https://docs.fashn.ai/api-reference/tryon-v1-6  $0.075 per picture, failed runs free:
 *    https://help.fashn.ai/plans-and-pricing/api-pricing
 *    Privacy: https://docs.fashn.ai/api-overview/data-retention-privacy
 *
 * Photos are never stored and never logged: they go out as base64 inside the request,
 * the result comes back as base64 (both providers), and error messages are scrubbed of
 * any data URI before they leave this file. Nothing here writes to R2, D1 or the console.
 */

export type TryOnErrorKind =
  /** The photo or product picture is unusable: not an image, empty, too big, no body found. */
  | "bad_photo"
  /** The account behind the provider has no money left. */
  | "no_credit"
  /** The provider did not answer in time. */
  | "timeout"
  /** Too many requests right now; trying again later should work. */
  | "busy"
  /** No provider is set up (no AI binding, no key, key rejected, plan missing). */
  | "not_configured"
  /** Anything else the provider got wrong. */
  | "provider";

export class TryOnError extends Error {
  constructor(
    readonly kind: TryOnErrorKind,
    message: string,
    readonly provider?: ProviderName,
  ) {
    super(message);
    this.name = "TryOnError";
  }
  /** The HTTP status a route should answer with. */
  get status(): number {
    return { bad_photo: 422, no_credit: 402, timeout: 504, busy: 429, not_configured: 503, provider: 502 }[this.kind];
  }
}

export type ProviderName = "cloudflare" | "fashn";

export interface TryOnEnv {
  AI?: Ai;
  /** Spare provider. Set with `wrangler secret put FASHN_API_KEY`, never in wrangler.jsonc. */
  FASHN_API_KEY?: string;
  /** Order to try, default "cloudflare,fashn". */
  TRYON_PROVIDERS?: string;
  /** Optional AI Gateway id for the Cloudflare call. Its request logging is switched off. */
  TRYON_GATEWAY?: string;
}

export type Bytes = ArrayBuffer | Uint8Array;

export interface TryOnResult {
  image: Uint8Array;
  contentType: string;
  /** What this picture cost, in US dollars, from the provider's published price. */
  costUsd: number;
  provider: ProviderName;
}

export interface TryOnOptions {
  /** Give up after this long, per provider. Default 60 seconds. */
  timeoutMs?: number;
  /** For tests. Defaults to the global fetch. */
  fetch?: typeof fetch;
  /** For tests: time between FASHN status checks. Default 1500 ms. */
  pollMs?: number;
}

export const CLOUDFLARE_MODEL = "pruna/p-image-try-on";
/** One garment picture per call, so the first-garment price. */
export const CLOUDFLARE_PRICE_USD = 0.015;
export const FASHN_MODEL = "tryon-v1.6";
export const FASHN_PRICE_USD = 0.075;
const FASHN_API = "https://api.fashn.ai/v1";

/** Our own limit, to keep requests small: 10 MB per picture. */
export const MAX_PHOTO_BYTES = 10 * 1024 * 1024;

export async function tryOn(env: TryOnEnv, person: Bytes, garment: Bytes, options: TryOnOptions = {}): Promise<TryOnResult> {
  const personImg = checkImage(person, "Your photo");
  const garmentImg = checkImage(garment, "The product picture");

  const order = (env.TRYON_PROVIDERS || "cloudflare,fashn").split(",").map((p) => p.trim().toLowerCase());
  let firstError: TryOnError | undefined;
  for (const name of order) {
    if (name !== "cloudflare" && name !== "fashn") continue;
    if (name === "cloudflare" && !env.AI) continue;
    if (name === "fashn" && !env.FASHN_API_KEY) continue;
    try {
      return name === "cloudflare"
        ? await viaCloudflare(env, personImg, garmentImg, options)
        : await viaFashn(env.FASHN_API_KEY!, personImg, garmentImg, options);
    } catch (error) {
      const e = asTryOnError(error, name);
      // A bad photo stays bad with every provider, so there is no point paying the spare
      if (e.kind === "bad_photo") throw e;
      firstError ??= e;
    }
  }
  throw firstError ?? new TryOnError("not_configured", "Try-on is not set up: there is no Workers AI binding and no FASHN_API_KEY.");
}

// ---------- pictures ----------

interface Image {
  bytes: Uint8Array;
  contentType: string;
}

function checkImage(input: Bytes, label: string): Image {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.byteLength === 0) throw new TryOnError("bad_photo", `${label} is empty.`);
  if (bytes.byteLength > MAX_PHOTO_BYTES) throw new TryOnError("bad_photo", `${label} is larger than 10 MB. Please use a smaller picture.`);
  const contentType = sniff(bytes);
  if (!contentType) throw new TryOnError("bad_photo", `${label} is not a JPEG, PNG or WebP picture.`);
  return { bytes, contentType };
}

/** Reads the first bytes of the file, so a renamed PDF or a broken upload is caught here, for free. */
export function sniff(b: Uint8Array): string | undefined {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return "image/png";
  if (b.length >= 12 && ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 12) === "WEBP") return "image/webp";
  return undefined;
}

const ascii = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.subarray(from, to));

function toDataUri(img: Image): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < img.bytes.length; i += chunk) binary += String.fromCharCode(...img.bytes.subarray(i, i + chunk));
  return `data:${img.contentType};base64,${btoa(binary)}`;
}

function fromDataUri(uri: string): Image | undefined {
  const m = /^data:([\w.+/-]+);base64,(.*)$/s.exec(uri);
  if (!m) return undefined;
  const binary = atob(m[2]);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return { bytes, contentType: m[1] === "image/jpg" ? "image/jpeg" : m[1] };
}

/** The finished picture arrives as a data URI, or (Cloudflare's schema allows it) a presigned URL. */
async function readResult(value: unknown, provider: ProviderName, f: typeof fetch, signal: AbortSignal): Promise<Image> {
  if (typeof value !== "string" || !value) throw new TryOnError("provider", "The try-on service answered without a picture.", provider);
  if (value.startsWith("data:")) {
    const img = fromDataUri(value);
    if (img && img.bytes.length) return img;
    throw new TryOnError("provider", "The try-on service sent back a picture that could not be read.", provider);
  }
  if (!/^https:\/\//.test(value)) throw new TryOnError("provider", "The try-on service sent back an unknown kind of picture link.", provider);
  const res = await f(value, { signal });
  if (!res.ok) throw new TryOnError("provider", `Could not download the finished picture (HTTP ${res.status}).`, provider);
  const bytes = new Uint8Array(await res.arrayBuffer());
  return { bytes, contentType: sniff(bytes) ?? res.headers.get("content-type") ?? "image/jpeg" };
}

// ---------- Cloudflare: Pruna P-Image Try-On ----------

async function viaCloudflare(env: TryOnEnv, person: Image, garment: Image, options: TryOnOptions): Promise<TryOnResult> {
  const timeoutMs = options.timeoutMs ?? 60_000;
  return withTimeout(timeoutMs, "cloudflare", async (signal) => {
    const inputs = {
      person_image: toDataUri(person),
      garment_images: [toDataUri(garment)],
      output_format: "jpg",
    };
    const aiOptions: AiOptions = { signal };
    // collectLog false keeps the photo out of AI Gateway's request logs
    if (env.TRYON_GATEWAY) aiOptions.gateway = { id: env.TRYON_GATEWAY, collectLog: false, skipCache: true };
    const raw: any = await (env.AI!.run as (m: string, i: Record<string, unknown>, o?: AiOptions) => Promise<unknown>)(CLOUDFLARE_MODEL, inputs, aiOptions);
    // Documented reply: { state: "Completed", result: { image: "data:image/png;base64,..." } }
    if (raw?.state && raw.state !== "Completed") {
      throw new TryOnError("provider", `The try-on model did not finish (state: ${String(raw.state).slice(0, 40)}).`, "cloudflare");
    }
    const img = await readResult(raw?.result?.image ?? raw?.image, "cloudflare", options.fetch ?? fetch, signal);
    return { image: img.bytes, contentType: img.contentType, costUsd: CLOUDFLARE_PRICE_USD, provider: "cloudflare" };
  });
}

/**
 * Cloudflare errors arrive as thrown messages with a code in them, for example
 * "AiGatewayError: 7003: User Input Error". Codes from
 * https://developers.cloudflare.com/workers-ai/platform/errors/ and
 * https://developers.cloudflare.com/ai-gateway/reference/troubleshooting
 */
export function classifyCloudflare(message: string): TryOnErrorKind {
  const m = message.toLowerCase();
  if (/\b(2052|2021|3036)\b/.test(m) || /insufficient|balance|free allocation|out of credit/.test(m)) return "no_credit";
  if (/\b(3007|3008)\b/.test(m) || /timed? ?out|aborted/.test(m)) return "timeout";
  if (/\b(3040|2018)\b/.test(m) || /capacity|rate limit|too many requests/.test(m)) return "busy";
  if (/\b(2049|2042|5035|3023|2044|2009|5007|3042)\b/.test(m) || /workers paid|not enabled|credential/.test(m)) return "not_configured";
  if (/\b(7003|5004|3006)\b/.test(m) || /user input error|invalid image|too large|decode/.test(m)) return "bad_photo";
  return "provider";
}

// ---------- FASHN (spare) ----------

async function viaFashn(key: string, person: Image, garment: Image, options: TryOnOptions): Promise<TryOnResult> {
  const f = options.fetch ?? fetch;
  const timeoutMs = options.timeoutMs ?? 60_000;
  const pollMs = options.pollMs ?? 1500;
  return withTimeout(timeoutMs, "fashn", async (signal) => {
    const headers = { "content-type": "application/json", authorization: `Bearer ${key}` };
    const run = await f(`${FASHN_API}/run`, {
      method: "POST",
      headers,
      signal,
      body: JSON.stringify({
        model_name: FASHN_MODEL,
        inputs: {
          model_image: toDataUri(person),
          garment_image: toDataUri(garment),
          category: "auto",
          // base64 out: FASHN keeps no CDN copy and keeps only a "<base64>" placeholder in its records
          return_base64: true,
          output_format: "jpeg",
        },
      }),
    });
    const started: any = await readJson(run);
    if (!run.ok) throw fashnHttpError(run.status, started);
    if (started?.error || !started?.id) throw fashnRuntimeError(started?.error);

    const id = encodeURIComponent(String(started.id));
    for (;;) {
      await sleep(pollMs, signal);
      const res = await f(`${FASHN_API}/status/${id}`, { headers: { authorization: `Bearer ${key}` }, signal });
      const status: any = await readJson(res);
      if (!res.ok) throw fashnHttpError(res.status, status);
      if (status?.status === "completed") {
        const img = await readResult(status.output?.[0], "fashn", f, signal);
        return { image: img.bytes, contentType: img.contentType, costUsd: FASHN_PRICE_USD, provider: "fashn" as const };
      }
      if (status?.status === "failed") throw fashnRuntimeError(status.error);
      // starting, in_queue, processing: keep waiting
    }
  });
}

/** https://docs.fashn.ai/api-overview/error-handling */
function fashnHttpError(status: number, body: any): TryOnError {
  const name = String(body?.error ?? "");
  if (status === 401) return new TryOnError("not_configured", "The FASHN key was refused. Check FASHN_API_KEY.", "fashn");
  if (name === "OutOfCredits") return new TryOnError("no_credit", "The FASHN account has no credits left.", "fashn");
  if (status === 429) return new TryOnError("busy", "FASHN is busy right now. Please try again in a minute.", "fashn");
  if (status === 400) return new TryOnError("bad_photo", "FASHN could not use one of the pictures.", "fashn");
  return new TryOnError("provider", `FASHN answered HTTP ${status}${name ? ` (${name.slice(0, 40)})` : ""}.`, "fashn");
}

function fashnRuntimeError(error: any): TryOnError {
  const name = String(error?.name ?? "");
  const why = typeof error?.message === "string" ? `: ${scrub(error.message)}` : "";
  if (["ImageLoadError", "PoseError", "InputValidationError", "ContentModerationError"].includes(name)) {
    const hint = name === "PoseError" ? " No body was found in the photo. Please use a clear, full photo of one person." : "";
    return new TryOnError("bad_photo", `FASHN could not use the pictures (${name}${why}).${hint}`, "fashn");
  }
  return new TryOnError("provider", `FASHN failed${name ? ` (${name}${why})` : ""}.`, "fashn");
}

// ---------- shared ----------

async function readJson(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return undefined;
  }
}

/** Keeps photos out of error messages, even if a provider echoes the request back. */
function scrub(message: string): string {
  return message.replace(/data:[^\s"']{0,40};base64,[A-Za-z0-9+/=]+/g, "[image]").slice(0, 200);
}

function asTryOnError(error: unknown, provider: ProviderName): TryOnError {
  if (error instanceof TryOnError) return error;
  const message = scrub(error instanceof Error ? error.message : String(error));
  if (provider === "cloudflare") {
    const kind = classifyCloudflare(message);
    const text: Record<TryOnErrorKind, string> = {
      no_credit: "The Cloudflare account has no AI credit left for try-on.",
      timeout: "The try-on model took too long.",
      busy: "The try-on model is busy right now. Please try again in a minute.",
      not_configured: "Try-on is not set up on the Cloudflare account.",
      bad_photo: "The try-on model could not use one of the pictures.",
      provider: "The try-on model failed.",
    };
    return new TryOnError(kind, `${text[kind]} (${message})`, provider);
  }
  return new TryOnError("provider", `The try-on service failed (${message}).`, provider);
}

async function withTimeout<T>(ms: number, provider: ProviderName, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new TryOnError("timeout", `The try-on service did not answer within ${Math.round(ms / 1000)} seconds.`, provider));
    }, ms);
  });
  try {
    return await Promise.race([work(controller.signal), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new TryOnError("timeout", "The try-on service did not answer in time.", "fashn"));
    const t = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => {
      clearTimeout(t);
      reject(new TryOnError("timeout", "The try-on service did not answer in time.", "fashn"));
    }, { once: true });
  });
}
