/**
 * Review findings that need the running app and a real Postgres (DATABASE_URL).
 * Each test failed against the old code for the reason in its name.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { Server } from "http";
import type { AddressInfo } from "net";
import sharp from "sharp";
import os from "os";
import path from "path";
import fs from "fs/promises";

const hasDb = Boolean(process.env.DATABASE_URL);
if (!hasDb) console.warn("SKIP reviewFixes.integration: DATABASE_URL not set");

const b64 = (buf: Buffer) => buf.toString("base64");
const dataUrl = (type: string, buf: Buffer) => `data:${type};base64,${b64(buf)}`;

describe.skipIf(!hasDb)("review fixes (real server, real database)", () => {
  let server: Server;
  let base: string;
  let storage: typeof import("../storage").storage;
  let uploadsRoot: string;
  let png: Buffer;
  let jpeg: Buffer;
  const NOT_AN_IMAGE = Buffer.from("<html><script>alert(1)</script></html>".repeat(4));

  async function listen(app: Server): Promise<string> {
    await new Promise<void>((resolve) => app.listen(0, "127.0.0.1", resolve));
    return `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
  }

  beforeAll(async () => {
    uploadsRoot = await fs.mkdtemp(path.join(os.tmpdir(), "vesta-uploads-"));
    process.env.STORAGE_LOCAL_ROOT = uploadsRoot;
    process.env.STORAGE_MODE = "local";
    process.env.ANTHROPIC_API_KEY = "";
    process.env.VTO_PROVIDER = "overlay";
    process.env.VTO_RATE_LIMIT_PER_MIN = "6";
    process.env.WARDROBE_MAX_ITEMS = "3";
    delete process.env.TRUST_PROXY;
    png = await sharp({ create: { width: 16, height: 16, channels: 3, background: "#336699" } }).png().toBuffer();
    jpeg = await sharp({ create: { width: 16, height: 16, channels: 3, background: "#993366" } }).jpeg().toBuffer();

    const { createApp } = await import("../app");
    const { ensureWardrobeItemsTable } = await import("../db");
    await ensureWardrobeItemsTable();
    ({ storage } = await import("../storage"));
    ({ server } = await createApp());
    base = await listen(server);
  });

  afterAll(async () => {
    await new Promise((resolve) => server?.close(resolve));
    const { closeDb } = await import("../db");
    await closeDb();
    await fs.rm(uploadsRoot, { recursive: true, force: true });
  });

  /** A browser: keeps the vesta_sid cookie the server hands out. */
  function browser(root = () => base) {
    let cookie = "";
    const call = async (p: string, init: RequestInit = {}) => {
      const res = await fetch(root() + p, {
        redirect: "manual",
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
    return Object.assign(call, { token: () => cookie.split("=")[1] ?? "" });
  }
  const post = (b: ReturnType<typeof browser>, p: string, body: unknown) =>
    b(p, { method: "POST", body: JSON.stringify(body) });

  describe("virtual try-on", () => {
    it("still works for two real images", async () => {
      const res = await post(browser(), "/api/virtual-try-on", {
        userPhoto: b64(jpeg),
        productImage: b64(png),
        productName: "Test tee",
      });
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body).toMatchObject({ success: true, mode: "overlay" });
      const out = await sharp(Buffer.from(body.resultImage, "base64")).metadata();
      expect(out).toMatchObject({ format: "png", width: 16, height: 16 });
    });

    it("answers 400 with a plain reason when a 'photo' is not an image, not a 500 with a library error", async () => {
      const res = await post(browser(), "/api/virtual-try-on", {
        userPhoto: b64(NOT_AN_IMAGE),
        productImage: b64(png),
      });
      expect(res.status).toBe(400);
      expect((await res.json()).message).toMatch(/your photo .* JPEG, PNG, GIF or WebP/i);
    });

    it("refuses an unsupported image type named in a data URL", async () => {
      const res = await post(browser(), "/api/virtual-try-on", {
        userPhoto: dataUrl("image/bmp", png),
        productImage: b64(png),
      });
      expect(res.status).toBe(400);
    });

    it("throttles repeated try-ons from one client (each one can cost money in hosted mode)", async () => {
      const b = browser();
      const statuses: number[] = [];
      for (let i = 0; i < 8; i++) {
        statuses.push((await post(b, "/api/virtual-try-on", { userPhoto: b64(jpeg), productImage: b64(png) })).status);
      }
      expect(statuses).toContain(429);
      expect(statuses.filter((s) => s === 200).length).toBeLessThanOrEqual(6);
    });
  });

  describe("wardrobe uploads", () => {
    const upload = (b: ReturnType<typeof browser>, imageData: string, title = "Blue tee") =>
      post(b, "/api/wardrobe", { imageData, title });

    it("stores a real photo under its true type, even when the label lies", async () => {
      const b = browser();
      const res = await upload(b, dataUrl("image/png", jpeg)); // says PNG, is JPEG
      expect(res.status).toBe(201);
      const { item } = await res.json();
      expect(item.imageUrl).toMatch(/\.jpg$/);
      const saved = await fs.readFile(path.join(uploadsRoot, item.imageUrl.replace(/^\/uploads\//, "")));
      expect((await sharp(saved).metadata()).format).toBe("jpeg");
    });

    it("refuses a file that only claims to be an image", async () => {
      const res = await upload(browser(), dataUrl("image/png", NOT_AN_IMAGE));
      expect(res.status).toBe(400);
      expect((await res.json()).message).toMatch(/JPEG, PNG, GIF or WebP/);
    });

    it("refuses SVG", async () => {
      const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><script>alert(1)</script></svg>');
      expect((await upload(browser(), dataUrl("image/svg+xml", svg))).status).toBe(400);
    });

    it("never puts the session cookie value in an image URL or in any response", async () => {
      const b = browser();
      const created = await (await upload(b, dataUrl("image/png", png))).text();
      const listed = await (await b("/api/wardrobe")).text();
      const token = b.token();
      expect(token).toMatch(/^[a-f0-9]{64}$/);
      expect(created).not.toContain(token);
      expect(listed).not.toContain(token);
      expect(JSON.parse(listed).items[0]).not.toHaveProperty("sessionId");
    });

    it("stops at the per-browser item limit with a plain message", async () => {
      const b = browser();
      const statuses: number[] = [];
      for (let i = 0; i < 4; i++) statuses.push((await upload(b, dataUrl("image/png", png), `Item ${i}`)).status);
      expect(statuses).toEqual([201, 201, 201, 400]);
      const res = await upload(b, dataUrl("image/png", png));
      expect((await res.json()).message).toMatch(/wardrobe is full/i);
    });
  });

  describe("wardrobe items uploaded before the fix", () => {
    it("can be moved out of folders named after the session cookie, once", async () => {
      const { rehomeWardrobeKeys } = await import("../services/wardrobeRehome");
      const session = "c".repeat(64);
      const oldKey = `wardrobe/${session}/old-item.png`;
      await fs.mkdir(path.join(uploadsRoot, "wardrobe", session), { recursive: true });
      await fs.writeFile(path.join(uploadsRoot, oldKey), png);
      const row = await storage.createWardrobeItem({
        sessionId: session,
        userId: null,
        title: "Old upload",
        imageKey: oldKey,
        imageUrl: `/uploads/${oldKey}`,
        category: "top",
        tag: "other",
        colors: [],
      });

      const first = await rehomeWardrobeKeys();
      const moved = await storage.getWardrobeItem(session, row.id);
      const again = await rehomeWardrobeKeys();
      await storage.deleteWardrobeItem(session, row.id);

      expect(first.moved).toBeGreaterThanOrEqual(1);
      expect(moved!.imageKey).not.toContain(session);
      expect(moved!.imageUrl).toBe(`/uploads/${moved!.imageKey}`);
      expect((await fs.readFile(path.join(uploadsRoot, moved!.imageKey))).equals(png)).toBe(true);
      await expect(fs.access(path.join(uploadsRoot, oldKey))).rejects.toThrow();
      expect(again.moved).toBe(0); // safe to run twice
    });
  });

  describe("chat history responses", () => {
    it("do not hand the session cookie value to page scripts", async () => {
      const b = browser();
      const message = { id: "1", role: "user", content: "hello", timestamp: new Date().toISOString() };
      const { chatHistoryId } = await (await post(b, "/api/chat/history", { messages: [message] })).json();
      const one = await (await b(`/api/chat/history/${chatHistoryId}`)).text();
      const all = await (await b("/api/chat/histories/1")).text();
      const token = b.token();
      expect(one).not.toContain(token);
      expect(all).not.toContain(token);
      expect(JSON.parse(one).messages).toHaveLength(1); // still returns the chat
    });
  });

  describe("catalog", () => {
    it("returns products in a stable order, so paging cannot skip or repeat one after an update", async () => {
      const row = (n: number) => ({
        externalId: `order-${n}`,
        merchant: "OrderTestMerchant",
        title: `Zzorder item ${n}`,
        description: "",
        imageUrl: "https://example.com/i.jpg",
        affiliateUrl: "https://example.com/buy",
        priceCents: 100,
        currency: "USD",
        category: "top",
        audience: "any",
        colors: [],
        styleTags: [],
        isActive: true,
        raw: null,
      });
      for (const n of [1, 2, 3]) await storage.upsertProduct(row(n));
      await storage.upsertProduct({ ...row(1), priceCents: 200 }); // an update moves the row on disk
      const ids = (await storage.listProducts({ search: "Zzorder" })).map((p) => p.id);
      for (const n of [1, 2, 3]) await storage.upsertProduct({ ...row(n), isActive: false });
      expect(ids).toEqual([...ids].sort((a, b) => a - b));
      expect(ids).toHaveLength(3);
    });

    it("records a click with a clean source label, whatever the link says", async () => {
      const product = await storage.upsertProduct({
        externalId: "click-1",
        merchant: "ClickTestMerchant",
        title: "Zzclick item",
        description: "",
        imageUrl: "https://example.com/i.jpg",
        affiliateUrl: "https://example.com/buy",
        priceCents: 100,
        currency: "USD",
        category: "top",
        audience: "any",
        colors: [],
        styleTags: [],
        isActive: true,
        raw: null,
      });
      const res = await browser()(`/api/go/${product.id}?source=${"x".repeat(3000)}`);
      expect(res.status).toBe(302);
      const { db } = await import("../db");
      const { productClicks } = await import("@shared/schema");
      const { eq, desc } = await import("drizzle-orm");
      const [click] = await db
        .select()
        .from(productClicks)
        .where(eq(productClicks.productId, product.id))
        .orderBy(desc(productClicks.id))
        .limit(1);
      await storage.upsertProduct({ ...product, isActive: false, raw: null });
      expect(click.source).toBe("unknown");
    });
  });

  describe("behind a reverse proxy (TRUST_PROXY=1)", () => {
    it("throttles each visitor separately instead of everyone as one address", async () => {
      process.env.TRUST_PROXY = "1";
      process.env.CHAT_RATE_LIMIT_PER_MIN = "1";
      const { createApp } = await import("../app");
      const { server: proxied } = await createApp();
      const root = await listen(proxied);
      try {
        const chat = (ip: string) =>
          fetch(root + "/api/chat", {
            method: "POST",
            headers: { "Content-Type": "application/json", "X-Forwarded-For": ip },
            body: JSON.stringify({ message: "hi there" }),
          }).then((r) => r.status);
        expect(await chat("203.0.113.1")).toBe(200);
        expect(await chat("203.0.113.1")).toBe(429);
        expect(await chat("203.0.113.2")).toBe(200);
      } finally {
        await new Promise((resolve) => proxied.close(resolve));
        delete process.env.TRUST_PROXY;
      }
    });

    it("ignores X-Forwarded-For when TRUST_PROXY is not set (a visitor cannot dodge the limit by faking it)", async () => {
      process.env.CHAT_RATE_LIMIT_PER_MIN = "1";
      const { createApp } = await import("../app");
      const { server: direct } = await createApp();
      const root = await listen(direct);
      try {
        const chat = (ip: string) =>
          fetch(root + "/api/chat", {
            method: "POST",
            headers: { "Content-Type": "application/json", "X-Forwarded-For": ip },
            body: JSON.stringify({ message: "hi there" }),
          }).then((r) => r.status);
        expect(await chat("203.0.113.1")).toBe(200);
        expect(await chat("203.0.113.2")).toBe(429);
      } finally {
        await new Promise((resolve) => direct.close(resolve));
      }
    });
  });
});
