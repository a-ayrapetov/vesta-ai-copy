/**
 * Fit profile over HTTP against the real app and a real Postgres (DATABASE_URL).
 * No Claude calls: ANTHROPIC_API_KEY is blanked, so chat uses the rule-based
 * fallback and the photo route must say it is unavailable rather than guess.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { Server } from "http";
import type { AddressInfo } from "net";

const hasDb = Boolean(process.env.DATABASE_URL);
if (!hasDb) console.warn("SKIP bodyProfile.integration: DATABASE_URL not set");

const MERCHANT = "FitTestMerchant";
const inch = (n: number) => Math.round(n * 2.54 * 10) / 10;
const PEAR = { bust: inch(34), waist: inch(28), hips: inch(40) };

describe.skipIf(!hasDb)("fit profile API (real server, real database)", () => {
  let server: Server;
  let base: string;
  let storage: typeof import("../storage").storage;
  const productIds: Record<string, number> = {};

  const product = (externalId: string, title: string, category: string, audience = "feminine") => ({
    externalId,
    merchant: MERCHANT,
    title,
    description: "",
    imageUrl: "https://example.com/img.jpg",
    affiliateUrl: `https://example.com/buy/${externalId}`,
    priceCents: 5000,
    currency: "USD",
    category,
    audience,
    colors: [],
    styleTags: [],
    isActive: true,
    raw: null,
  });

  const FIXTURES = [
    product("fit-aline", "Zzfit A-Line Midi Skirt", "bottom"),
    product("fit-pencil", "Zzfit Pencil Skirt", "bottom"),
    product("fit-plain", "Zzfit Plain Skirt", "bottom"),
    product("fit-wrap", "Zzfit Wrap Dress", "dress"),
    product("fit-mens", "Zzfit Straight-Leg Jeans", "bottom", "masculine"),
  ];

  beforeAll(async () => {
    process.env.ANTHROPIC_API_KEY = "";
    process.env.CHAT_RATE_LIMIT_PER_MIN = "50";
    process.env.BODY_PHOTO_RATE_LIMIT_PER_MIN = "2";
    const { createApp } = await import("../app");
    const { ensureBodyProfilesTable } = await import("../db");
    await ensureBodyProfilesTable();
    ({ storage } = await import("../storage"));
    for (const p of FIXTURES) {
      productIds[p.externalId] = (await storage.upsertProduct(p)).id;
    }
    ({ server } = await createApp());
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    // Leave no test rows in the shopper-facing catalog
    for (const p of FIXTURES) await storage?.upsertProduct({ ...p, isActive: false });
    await new Promise((resolve) => server?.close(resolve));
    const { closeDb } = await import("../db");
    await closeDb();
  });

  /** A browser: keeps the vesta_sid cookie the server hands out. */
  function browser() {
    let cookie = "";
    return async (path: string, init: RequestInit = {}) => {
      const res = await fetch(base + path, {
        ...init,
        headers: {
          "Content-Type": "application/json",
          ...(cookie ? { Cookie: cookie } : {}),
          ...(init.headers || {}),
        },
      });
      const set = res.headers.get("set-cookie");
      if (set) cookie = set.split(";")[0];
      return res;
    };
  }
  const put = (b: ReturnType<typeof browser>, body: unknown) =>
    b("/api/body-profile", { method: "PUT", body: JSON.stringify(body) });

  it("starts with no profile and no picks", async () => {
    const b = browser();
    expect((await (await b("/api/body-profile")).json()).profile).toBeNull();
    const recs = await (await b("/api/body-profile/recommendations")).json();
    expect(recs).toMatchObject({ hasProfile: false, picks: [] });
  });

  it("saves measurements, works out the shape and height band, and returns guidelines", async () => {
    const b = browser();
    const res = await put(b, { audience: "feminine", heightCm: 160, measurements: PEAR });
    expect(res.status).toBe(200);
    const { profile } = await res.json();
    expect(profile).toMatchObject({
      shape: "pear",
      shapeLabel: "Pear (triangle)",
      heightBand: "petite",
      source: "measurements",
      audience: "feminine",
    });
    expect(profile.guidelines.length).toBeGreaterThanOrEqual(4);

    const again = await (await b("/api/body-profile")).json();
    expect(again.profile.shape).toBe("pear");
    expect(again.profile.measurements).toEqual(PEAR);
  });

  it("keeps one browser's profile away from another browser", async () => {
    const mine = browser();
    const theirs = browser();
    await put(mine, { shape: "hourglass" });
    expect((await (await theirs("/api/body-profile")).json()).profile).toBeNull();
    await theirs("/api/body-profile", { method: "DELETE" });
    expect((await (await mine("/api/body-profile")).json()).profile.shape).toBe("hourglass");
  });

  it("deletes the profile on request", async () => {
    const b = browser();
    await put(b, { shape: "apple" });
    const del = await (await b("/api/body-profile", { method: "DELETE" })).json();
    expect(del.removed).toBe(true);
    expect((await (await b("/api/body-profile")).json()).profile).toBeNull();
  });

  it("rejects impossible values with a message naming the field", async () => {
    const b = browser();
    const res = await put(b, { heightCm: 900 });
    expect(res.status).toBe(400);
    expect((await res.json()).message).toMatch(/^heightCm:/);
    expect((await put(b, { shape: "banana" })).status).toBe(400);
    expect((await put(b, { weightKg: 60 })).status).toBe(400); // unknown fields are refused, not stored
  });

  it("recommends cuts that suit the profile, with the reason, and leaves out the rest", async () => {
    const b = browser();
    await put(b, { audience: "feminine", measurements: PEAR });
    const recs = (query: string) =>
      b(`/api/body-profile/recommendations?limit=48&${query}`).then((r) => r.json());
    const { picks } = await recs("category=bottom");
    const ids = picks.map((p: any) => p.productId);
    const dresses = (await recs("category=dress")).picks.map((p: any) => p.productId);

    expect(ids).toContain(productIds["fit-aline"]);
    expect(dresses).toContain(productIds["fit-wrap"]);
    expect(picks.every((p: any) => p.category === "bottom")).toBe(true);
    expect(ids).not.toContain(productIds["fit-pencil"]); // works against a pear's balance
    expect(ids).not.toContain(productIds["fit-plain"]); // cut unknown: no claim made
    expect(ids).not.toContain(productIds["fit-mens"]); // other audience

    const aLine = picks.find((p: any) => p.productId === productIds["fit-aline"]);
    expect(aLine.fitNote).toMatch(/balance your hips/);
    expect(aLine.fitTags).toEqual(expect.arrayContaining(["a-line", "midi"]));
    expect(aLine.affiliateUrl).toBeTruthy();
  });

  it("changes the picks when the shape changes", async () => {
    const b = browser();
    await put(b, { audience: "feminine", shape: "hourglass" });
    const { picks } = await (
      await b("/api/body-profile/recommendations?limit=48&category=bottom")
    ).json();
    expect(picks.map((p: any) => p.productId)).toContain(productIds["fit-pencil"]);
  });

  it("mixes categories when none is asked for: at most three cards each", async () => {
    const b = browser();
    await put(b, { audience: "feminine", measurements: PEAR });
    const { picks } = await (await b("/api/body-profile/recommendations?limit=48")).json();
    const perCategory = new Map<string, number>();
    for (const p of picks) perCategory.set(p.category, (perCategory.get(p.category) ?? 0) + 1);
    expect(perCategory.size).toBeGreaterThan(1);
    expect(Math.max(...Array.from(perCategory.values()))).toBeLessThanOrEqual(3);
  });

  const chat = async (b: ReturnType<typeof browser>, content: string) => {
    const res = await b("/api/chat", { method: "POST", body: JSON.stringify({ message: content }) });
    expect(res.status).toBe(200);
    const { message } = await res.json();
    const json = message.match(/```json([\s\S]*?)```/);
    return { message, data: json ? JSON.parse(json[1]) : null };
  };

  it("uses the saved profile in chat: skirts are ranked by cut and say why", async () => {
    const b = browser();
    await put(b, { audience: "feminine", measurements: PEAR });
    const { data } = await chat(b, "show me zzfit skirts");
    const names: string[] = data.outfits.map((o: any) => o.name);
    // Every card shown is a cut that suits a pear, and each says why
    expect(data.outfits.length).toBeGreaterThan(0);
    expect(data.outfits.every((o: any) => /balance your hips/.test(o.fitNote || ""))).toBe(true);
    expect(names).not.toContain("Zzfit Pencil Skirt");
    expect(names).not.toContain("Zzfit Plain Skirt");
    // Still only bottoms: the profile reorders, it does not change the category
    expect(names.every((n) => /skirt|jeans|trousers/i.test(n))).toBe(true);
  });

  it("without a profile the same question gets no fit ranking (control)", async () => {
    const b = browser();
    const { data } = await chat(b, "show me zzfit skirts for women");
    expect(data.outfits.length).toBeGreaterThan(0);
    expect(data.outfits.some((o: any) => o.fitNote)).toBe(false);
  });

  it("answers 'what suits a pear shape' without a saved profile", async () => {
    const b = browser();
    const { message, data } = await chat(b, "what suits a pear shape for women");
    expect(message).toMatch(/A-line/);
    expect(message).not.toMatch(/men or women/i); // the old 'hat in what' follow-up
    expect(data.outfits.length).toBeGreaterThan(0);
    expect(data.outfits.every((o: any) => o.fitNote)).toBe(true);
  });

  describe("photo route", () => {
    const png = "data:image/png;base64," + "A".repeat(200);

    it("says photo analysis is unavailable without an API key, and stores nothing", async () => {
      const b = browser();
      const res = await b("/api/body-profile/photo", { method: "POST", body: JSON.stringify({ imageData: png }) });
      expect(res.status).toBe(503);
      const body = await res.json();
      expect(body.code).toBe("photo_analysis_unavailable");
      expect(body.message).toMatch(/measurements/);
      expect((await (await b("/api/body-profile")).json()).profile).toBeNull();
    });

    it("refuses unsupported image types before anything else", async () => {
      const b = browser();
      const res = await b("/api/body-profile/photo", {
        method: "POST",
        body: JSON.stringify({ imageData: "data:image/bmp;base64,AAAA" }),
      });
      expect(res.status).toBe(400);
      expect((await res.json()).message).toMatch(/not supported/);
    });

    it("throttles repeated photo checks", async () => {
      const b = browser();
      const post = () => b("/api/body-profile/photo", { method: "POST", body: JSON.stringify({ imageData: png }) });
      const statuses = [];
      for (let i = 0; i < 4; i++) statuses.push((await post()).status);
      expect(statuses).toContain(429);
    });
  });
});
