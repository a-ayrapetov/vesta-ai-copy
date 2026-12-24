import { describe, it, expect, vi, afterEach } from "vitest";
import { tryOn, TryOnError, classifyCloudflare, sniff, CLOUDFLARE_MODEL, CLOUDFLARE_PRICE_USD, FASHN_PRICE_USD, MAX_PHOTO_BYTES, type TryOnEnv } from "../worker/tryon";

/**
 * Replies are copied from the providers' own docs, read 2026-12-24:
 * - Cloudflare, Pruna P-Image Try-On: https://developers.cloudflare.com/ai/models/pruna/p-image-try-on/
 *   { "state": "Completed", "result": { "image": "data:image/png;base64,..." } }
 *   The docs cut the base64 short, so a real 1x1 PNG stands in for the "...".
 * - FASHN: https://docs.fashn.ai/api-reference/tryon-v1-6 (run reply),
 *   https://docs.fashn.ai/api-overview/api-fundamentals (status replies),
 *   https://docs.fashn.ai/api-overview/error-handling (401 body, failed status).
 */

const PNG_1x1 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const pngBytes = () => Uint8Array.from(atob(PNG_1x1), (c) => c.charCodeAt(0));
const jpegBytes = () => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);

const CF_DOC_REPLY = { state: "Completed", result: { image: `data:image/png;base64,${PNG_1x1}` } };
const FASHN_RUN_REPLY = { id: "123a87r9-4129-4bb3-be18-9c9fb5bd7fc1-u1", error: null };
const FASHN_COMPLETED = { id: "123a87r9-4129-4bb3-be18-9c9fb5bd7fc1-u1", status: "completed", output: [`data:image/jpeg;base64,${btoa(String.fromCharCode(...jpegBytes()))}`], error: null };
const FASHN_FAILED = { id: "123a87r9-4129-4bb3-be18-9c9fb5bd7fc1-u1", status: "failed", error: { name: "ImageLoadError", message: "Error loading model image: Invalid URL format" } };
const FASHN_401 = { error: "UnauthorizedAccess", message: "Unauthorized: Invalid token" };

const aiReturning = (reply: unknown) => ({ run: vi.fn(async () => reply) }) as unknown as Ai & { run: ReturnType<typeof vi.fn> };
const aiThrowing = (message: string) => ({ run: vi.fn(async () => { throw new Error(message); }) }) as unknown as Ai & { run: ReturnType<typeof vi.fn> };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** A fake FASHN: answers /run and then /status with the given replies, in order. */
function fakeFashn(...replies: Response[]) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const f = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    const next = replies.shift();
    if (!next) throw new Error("no more replies");
    return next;
  }) as unknown as typeof fetch;
  return { f, calls };
}

afterEach(() => vi.restoreAllMocks());

describe("tryOn with Cloudflare Workers AI", () => {
  it("sends both pictures as data URIs and returns the documented picture as bytes, with the price", async () => {
    const AI = aiReturning(CF_DOC_REPLY);
    const result = await tryOn({ AI }, jpegBytes(), pngBytes());

    expect(result.provider).toBe("cloudflare");
    expect(result.contentType).toBe("image/png");
    expect(result.image).toEqual(pngBytes());
    expect(result.costUsd).toBe(CLOUDFLARE_PRICE_USD);

    const [model, inputs, options] = AI.run.mock.calls[0];
    expect(model).toBe(CLOUDFLARE_MODEL);
    expect(inputs.person_image).toMatch(/^data:image\/jpeg;base64,/);
    expect(inputs.garment_images).toHaveLength(1);
    expect(inputs.garment_images[0]).toMatch(/^data:image\/png;base64,/);
    expect(options.signal).toBeInstanceOf(AbortSignal);
    expect(options.gateway).toBeUndefined();
  });

  it("switches off gateway logging when a gateway is named", async () => {
    const AI = aiReturning(CF_DOC_REPLY);
    await tryOn({ AI, TRYON_GATEWAY: "vesta" }, jpegBytes(), pngBytes());
    expect(AI.run.mock.calls[0][2].gateway).toEqual({ id: "vesta", collectLog: false, skipCache: true });
  });

  it("downloads the picture when the model gives a presigned URL instead", async () => {
    const AI = aiReturning({ state: "Completed", result: { image: "https://examples.aig.cloudflare.com/out.png" } });
    const f = vi.fn(async () => new Response(pngBytes(), { headers: { "content-type": "image/png" } })) as unknown as typeof fetch;
    const result = await tryOn({ AI }, jpegBytes(), pngBytes(), { fetch: f });
    expect(result.image).toEqual(pngBytes());
  });

  it("calls a non-finished state an error", async () => {
    const AI = aiReturning({ state: "Failed", result: {} });
    await expect(tryOn({ AI }, jpegBytes(), pngBytes())).rejects.toMatchObject({ kind: "provider", provider: "cloudflare" });
  });

  it("gives a clear no-credit error when the balance is gone and there is no spare", async () => {
    const AI = aiThrowing("AiGatewayError: 2052: Insufficient unified billing balance for this request");
    const error = await tryOn({ AI }, jpegBytes(), pngBytes()).catch((e) => e);
    expect(error).toBeInstanceOf(TryOnError);
    expect(error.kind).toBe("no_credit");
    expect(error.status).toBe(402);
  });

  it("times out instead of hanging", async () => {
    const AI = { run: vi.fn(() => new Promise(() => {})) } as unknown as Ai;
    await expect(tryOn({ AI }, jpegBytes(), pngBytes(), { timeoutMs: 30 })).rejects.toMatchObject({ kind: "timeout", status: 504 });
  });

  it("sorts Cloudflare's documented error codes", () => {
    expect(classifyCloudflare("AiGatewayError: 2021: Insufficient balance; add money to your gateway or use BYOK")).toBe("no_credit");
    expect(classifyCloudflare("3036: daily free allocation of 10,000 neurons")).toBe("no_credit");
    expect(classifyCloudflare("3007: Request timeout")).toBe("timeout");
    expect(classifyCloudflare("3040: Capacity temporarily exceeded, please try again.")).toBe("busy");
    expect(classifyCloudflare("5035: requires Workers Paid plan")).toBe("not_configured");
    expect(classifyCloudflare("AiGatewayError: 7003: User Input Error")).toBe("bad_photo");
    expect(classifyCloudflare("something new")).toBe("provider");
  });
});

describe("bad photos are caught before anything is sent", () => {
  it("refuses something that is not a picture", async () => {
    const AI = aiReturning(CF_DOC_REPLY);
    const pdf = new TextEncoder().encode("%PDF-1.7 not a photo");
    await expect(tryOn({ AI }, pdf, pngBytes())).rejects.toMatchObject({ kind: "bad_photo", status: 422 });
    expect(AI.run).not.toHaveBeenCalled();
  });

  it("refuses an empty or oversized picture", async () => {
    const AI = aiReturning(CF_DOC_REPLY);
    await expect(tryOn({ AI }, new Uint8Array(), pngBytes())).rejects.toMatchObject({ kind: "bad_photo" });
    const huge = new Uint8Array(MAX_PHOTO_BYTES + 1);
    huge.set(jpegBytes());
    await expect(tryOn({ AI }, jpegBytes(), huge)).rejects.toMatchObject({ kind: "bad_photo" });
    expect(AI.run).not.toHaveBeenCalled();
  });

  it("knows JPEG, PNG and WebP", () => {
    expect(sniff(jpegBytes())).toBe("image/jpeg");
    expect(sniff(pngBytes())).toBe("image/png");
    expect(sniff(new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8 "))).toBe("image/webp");
    expect(sniff(new TextEncoder().encode("GIF89a"))).toBeUndefined();
  });

  it("does not pay the spare when Cloudflare says a picture is unusable", async () => {
    const AI = aiThrowing("AiGatewayError: 7003: User Input Error");
    const { f } = fakeFashn();
    await expect(tryOn({ AI, FASHN_API_KEY: "test" }, jpegBytes(), pngBytes(), { fetch: f })).rejects.toMatchObject({ kind: "bad_photo" });
    expect(f).not.toHaveBeenCalled();
  });
});

describe("FASHN spare", () => {
  it("is used when Cloudflare has no credit, and returns the documented reply as bytes", async () => {
    const AI = aiThrowing("AiGatewayError: 2052: Insufficient unified billing balance for this request");
    const { f, calls } = fakeFashn(json(FASHN_RUN_REPLY), json({ ...FASHN_COMPLETED, status: "processing", output: undefined }), json(FASHN_COMPLETED));
    const result = await tryOn({ AI, FASHN_API_KEY: "test-key" }, jpegBytes(), pngBytes(), { fetch: f, pollMs: 1 });

    expect(result.provider).toBe("fashn");
    expect(result.costUsd).toBe(FASHN_PRICE_USD);
    expect(result.image).toEqual(jpegBytes());

    expect(calls[0].url).toBe("https://api.fashn.ai/v1/run");
    const body = JSON.parse(String(calls[0].init?.body));
    expect(body.model_name).toBe("tryon-v1.6");
    expect(body.inputs.return_base64).toBe(true);
    expect(body.inputs.model_image).toMatch(/^data:image\/jpeg;base64,/);
    expect((calls[0].init?.headers as Record<string, string>).authorization).toBe("Bearer test-key");
    expect(calls[1].url).toBe(`https://api.fashn.ai/v1/status/${FASHN_RUN_REPLY.id}`);
    expect(calls).toHaveLength(3);
  });

  it("turns the documented failed status into a bad-photo error", async () => {
    const { f } = fakeFashn(json(FASHN_RUN_REPLY), json(FASHN_FAILED));
    const error = await tryOn({ FASHN_API_KEY: "k" }, jpegBytes(), pngBytes(), { fetch: f, pollMs: 1 }).catch((e) => e);
    expect(error.kind).toBe("bad_photo");
    expect(error.message).toContain("ImageLoadError");
  });

  it("explains a refused key", async () => {
    const { f } = fakeFashn(json(FASHN_401, 401));
    await expect(tryOn({ FASHN_API_KEY: "wrong" }, jpegBytes(), pngBytes(), { fetch: f })).rejects.toMatchObject({ kind: "not_configured", provider: "fashn" });
  });

  it("explains an empty FASHN account", async () => {
    const { f } = fakeFashn(json({ error: "OutOfCredits", message: "No API credits remaining" }, 429));
    await expect(tryOn({ FASHN_API_KEY: "k" }, jpegBytes(), pngBytes(), { fetch: f })).rejects.toMatchObject({ kind: "no_credit", status: 402 });
  });

  it("times out while polling", async () => {
    const processing = () => json({ id: FASHN_RUN_REPLY.id, status: "processing", error: null });
    const f = vi.fn(async (url: string | URL | Request) => (String(url).endsWith("/run") ? json(FASHN_RUN_REPLY) : processing())) as unknown as typeof fetch;
    await expect(tryOn({ FASHN_API_KEY: "k" }, jpegBytes(), pngBytes(), { fetch: f, pollMs: 5, timeoutMs: 40 })).rejects.toMatchObject({ kind: "timeout" });
  });
});

describe("setup and privacy", () => {
  it("says plainly when nothing is set up", async () => {
    await expect(tryOn({} as TryOnEnv, jpegBytes(), pngBytes())).rejects.toMatchObject({ kind: "not_configured", status: 503 });
  });

  it("never writes to the console and never puts photo data in an error", async () => {
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m));
    const photo = jpegBytes();
    const photoB64 = btoa(String.fromCharCode(...photo));
    // A provider that echoes the request back in its error
    const AI = { run: vi.fn(async (_m: string, inputs: any) => { throw new Error(`7003: bad input ${inputs.person_image}`); }) } as unknown as Ai;
    const error = await tryOn({ AI }, photo, pngBytes()).catch((e) => e);
    expect(error.message).not.toContain(photoB64);
    expect(error.message).toContain("[image]");
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });
});
