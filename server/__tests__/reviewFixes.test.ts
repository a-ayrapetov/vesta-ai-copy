/**
 * One test per finding of the 2026-12-23 review (docs/REVIEW_2026-12-23.md).
 * Each was run against the old code first and failed for the reason in its name.
 */
import { describe, it, expect, vi } from "vitest";
import { readFileSync, readdirSync, statSync } from "fs";
import path from "path";
import sharp from "sharp";
import {
  buildRetrievalPlan,
  detectAnchorCategory,
  extractColorTerms,
  extractStyleTags,
} from "../services/fashionIntent";
import { prepareConversationHistory } from "../services/fashionAi";
import { chatRequestSchema, parseLimit, sanitizeClickSource } from "../validation";
import { historyForRequest } from "@shared/chatHistory";
import { errorHandler } from "../middleware/errorHandler";
import { inspectImage } from "../services/imageCheck";
import { wardrobeObjectKey } from "../services/wardrobe";

const msg = (role: "user" | "assistant", content: string, extra: object = {}) => ({
  id: Math.random().toString(36).slice(2),
  role,
  content,
  timestamp: "2026-12-23T00:00:00.000Z",
  ...extra,
});

describe("garment, color and style words match whole words only", () => {
  it("does not find 'hat' in 'what', 'tee' in 'meet' or 'top' in 'stop'", () => {
    expect(detectAnchorCategory("what suits a pear shape")).toBe("unknown");
    expect(detectAnchorCategory("let's meet and stop there")).toBe("unknown");
  });
  it("still finds real garments, singular and plural", () => {
    expect(detectAnchorCategory("show me a hat")).toBe("accessory");
    expect(detectAnchorCategory("party dresses")).toBe("dress");
    expect(detectAnchorCategory("white sneakers")).toBe("shoes");
    expect(detectAnchorCategory("a t-shirt")).toBe("top");
  });
  it("does not find 'red' in 'tailored' or 'gold' in 'golden hour'", () => {
    expect(extractColorTerms("a tailored blazer I preferred at golden hour")).toEqual([]);
    expect(extractColorTerms("red shoes and a navy coat")).toEqual(["red", "navy"]);
  });
  it("does not find 'chic' in 'Chicago' or 'party' in 'partygoers'", () => {
    expect(extractStyleTags("a store in Chicago for partygoers")).toEqual([]);
    expect(extractStyleTags("chic office looks")).toEqual(["office", "chic"]);
  });
  it("still matches across a hyphen: navy-blue, party-ready", () => {
    expect(extractColorTerms("a navy-blue coat")).toEqual(["blue", "navy"]);
    expect(extractStyleTags("a party-ready dress")).toEqual(["party"]);
  });
});

describe("a color named inside an outfit request is not a color question", () => {
  it("'suggest a casual navy outfit' is a style request in navy", () => {
    const plan = buildRetrievalPlan("Suggest a casual navy outfit", false, []);
    expect(plan.intent).toBe("style");
    expect(plan.styleTags).toContain("casual");
    expect(plan.colors).toContain("navy");
  });
  it("treats navy like any other color: black gave 'style', navy gave 'color'", () => {
    const black = buildRetrievalPlan("a casual black outfit", false, []);
    const navy = buildRetrievalPlan("a casual navy outfit", false, []);
    expect(navy.intent).toBe(black.intent);
  });
  it("keeps real color questions as color questions", () => {
    expect(buildRetrievalPlan("what colors go with navy", false, []).intent).toBe("color");
    expect(buildRetrievalPlan("a pastel palette for spring", false, []).intent).toBe("color");
  });
});

describe("conversation history sent to Claude", () => {
  it("never starts with an assistant message (the app's own welcome line)", () => {
    const out = prepareConversationHistory([
      msg("assistant", "Hi there! I'm your fashion assistant."),
      msg("user", "show me dresses"),
      msg("assistant", "Here are dresses."),
    ]);
    expect(out[0]).toEqual({ role: "user", content: "show me dresses" });
    expect(out).toHaveLength(2);
  });
  it("is empty when there is only the welcome line", () => {
    expect(prepareConversationHistory([msg("assistant", "Hi there!")])).toEqual([]);
  });
  it("drops empty messages and keeps only role and text", () => {
    const out = prepareConversationHistory([
      msg("user", "hello", { imageData: "data:image/png;base64,AAAA" }),
      msg("assistant", "   "),
      msg("assistant", "hi"),
    ]);
    expect(out).toEqual([
      { role: "user", content: "hello" },
      { role: "assistant", content: "hi" },
    ]);
  });
  it("is bounded: last 20 messages, 8000 characters each", () => {
    const long = Array.from({ length: 60 }, (_, i) =>
      msg(i % 2 === 0 ? "user" : "assistant", `turn ${i} ` + "x".repeat(20000)),
    );
    const out = prepareConversationHistory(long);
    expect(out.length).toBeLessThanOrEqual(20);
    expect(out[0].role).toBe("user");
    expect(Math.max(...out.map((m) => m.content.length))).toBeLessThanOrEqual(8000);
    expect(out[out.length - 1].content.startsWith("turn 59")).toBe(true);
  });
});

describe("history the browser sends with each chat message", () => {
  it("does not re-upload earlier photos", () => {
    const photo = "data:image/jpeg;base64," + "A".repeat(5000);
    const out = historyForRequest([
      msg("assistant", "Hi there!"),
      msg("user", "what goes with this?", { imageData: photo }),
      msg("assistant", "Try jeans."),
    ]);
    expect(JSON.stringify(out)).not.toContain("AAAAA");
    expect(out.map((m) => m.content)).toEqual(["Hi there!", "what goes with this?", "Try jeans."]);
  });
  it("sends at most the last 40 messages", () => {
    const many = Array.from({ length: 150 }, (_, i) => msg("user", `m${i}`));
    const out = historyForRequest(many);
    expect(out).toHaveLength(40);
    expect(out[39].content).toBe("m149");
  });
  it("server drops photos from history even if a client sends them", () => {
    const parsed = chatRequestSchema.parse({
      message: "hi",
      history: [msg("user", "old", { imageData: "data:image/png;base64,AAAA" })],
    });
    expect("imageData" in parsed.history![0]).toBe(false);
  });
  it("server refuses a history message long enough to run up the bill", () => {
    const res = chatRequestSchema.safeParse({
      message: "hi",
      history: [msg("user", "x".repeat(20001))],
    });
    expect(res.success).toBe(false);
  });
});

describe("error handler", () => {
  const fakeRes = () => {
    const res: any = { statusCode: 200, body: undefined };
    res.status = (code: number) => ((res.statusCode = code), res);
    res.json = (body: unknown) => ((res.body = body), res);
    return res;
  };
  it("answers once and does not throw again", () => {
    const res = fakeRes();
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => errorHandler(new Error("boom"), {} as any, res, () => {})).not.toThrow();
    spy.mockRestore();
    expect(res.statusCode).toBe(500);
  });
  it("does not show internal error text to the visitor on a 500", () => {
    const res = fakeRes();
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    errorHandler(new Error('relation "users" does not exist'), {} as any, res, () => {});
    spy.mockRestore();
    expect(res.body).toEqual({ message: "Internal Server Error" });
  });
  it("keeps the message for a client mistake (4xx)", () => {
    const res = fakeRes();
    errorHandler(Object.assign(new Error("request entity too large"), { status: 413 }), {} as any, res, () => {});
    expect(res.statusCode).toBe(413);
    expect(res.body).toEqual({ message: "request entity too large" });
  });
});

describe("request numbers and labels are bounded", () => {
  it("parseLimit clamps to 1..max and falls back on junk", () => {
    expect(parseLimit("100000", 12, 48)).toBe(48);
    expect(parseLimit("-5", 12, 48)).toBe(1);
    expect(parseLimit("abc", 12, 48)).toBe(12);
    expect(parseLimit(undefined, 12, 48)).toBe(12);
    expect(parseLimit("7", 12, 48)).toBe(7);
  });
  it("sanitizeClickSource keeps short labels and replaces anything else", () => {
    expect(sanitizeClickSource("chat")).toBe("chat");
    expect(sanitizeClickSource("cart")).toBe("cart");
    expect(sanitizeClickSource("x".repeat(5000))).toBe("unknown");
    expect(sanitizeClickSource("<script>")).toBe("unknown");
    expect(sanitizeClickSource(undefined)).toBe("unknown");
  });
});

describe("uploaded images are checked by content, not by label", () => {
  it("recognises a real PNG and reports its true format and size", async () => {
    const png = await sharp({ create: { width: 8, height: 6, channels: 3, background: "#fff" } }).png().toBuffer();
    expect(await inspectImage(png)).toMatchObject({ format: "png", width: 8, height: 6, ext: "png" });
  });
  it("accepts AVIF, which merchant image servers often send for product photos", async () => {
    const avif = await sharp({ create: { width: 8, height: 8, channels: 3, background: "#fff" } }).avif().toBuffer();
    expect(await inspectImage(avif)).toMatchObject({ format: "avif", ext: "avif", contentType: "image/avif" });
  });
  it("rejects bytes that are not an image, whatever they claim to be", async () => {
    expect(await inspectImage(Buffer.from("<html><script>alert(1)</script></html>".repeat(4)))).toBeNull();
    expect(await inspectImage(Buffer.alloc(0))).toBeNull();
  });
  it("rejects SVG (can carry script) even though it is an image", async () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>alert(1)</script></svg>');
    expect(await inspectImage(svg)).toBeNull();
  });
});

describe("wardrobe file paths", () => {
  const session = "a".repeat(64);
  it("do not contain the session cookie value", () => {
    const key = wardrobeObjectKey(session, "png");
    expect(key).not.toContain(session);
    expect(key).toMatch(/^wardrobe\/[a-f0-9]{32}\/[0-9a-f-]{36}\.png$/);
  });
  it("keep one folder per session and a new name per upload", () => {
    const a = wardrobeObjectKey(session, "jpg");
    const b = wardrobeObjectKey(session, "jpg");
    expect(path.dirname(a)).toBe(path.dirname(b));
    expect(a).not.toBe(b);
    expect(path.dirname(wardrobeObjectKey("b".repeat(64), "jpg"))).not.toBe(path.dirname(a));
  });
});

describe("static checks", () => {
  const root = path.resolve(__dirname, "..", "..");

  /** Opening tags of <Button ...> elements, with their line number. */
  function buttonTags(source: string): { tag: string; line: number }[] {
    const out: { tag: string; line: number }[] = [];
    let at = 0;
    while ((at = source.indexOf("<Button", at)) !== -1) {
      let depth = 0;
      let end = at;
      for (; end < source.length; end++) {
        const ch = source[end];
        if (ch === "{") depth++;
        else if (ch === "}") depth--;
        else if (ch === ">" && depth === 0) break;
      }
      out.push({ tag: source.slice(at, end + 1), line: source.slice(0, at).split("\n").length });
      at = end;
    }
    return out;
  }

  function tsxFiles(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
      const full = path.join(dir, name);
      if (statSync(full).isDirectory()) return name === "ui" || name === "mobile" ? [] : tsxFiles(full);
      return full.endsWith(".tsx") ? [full] : [];
    });
  }

  it("every icon-only button has a name a screen reader can announce", () => {
    const unnamed: string[] = [];
    for (const file of tsxFiles(path.join(root, "client", "src"))) {
      for (const { tag, line } of buttonTags(readFileSync(file, "utf8"))) {
        if (/size="icon"/.test(tag) && !/aria-label=/.test(tag)) {
          unnamed.push(`${path.relative(root, file)}:${line}`);
        }
      }
    }
    expect(unnamed).toEqual([]);
  });

  it("the Python try-on service does not start with the Flask debugger on", () => {
    const source = readFileSync(path.join(root, "python", "virtual_try_on_service.py"), "utf8");
    expect(source).not.toMatch(/debug\s*=\s*True/);
  });

  it("Compose publishes Postgres and the try-on service to this machine only", () => {
    const compose = readFileSync(path.join(root, "docker-compose.yml"), "utf8");
    expect(compose).toMatch(/"127\.0\.0\.1:\$\{POSTGRES_HOST_PORT:-5432\}:5432"/);
    expect(compose).toMatch(/"127\.0\.0\.1:8000:8000"/);
  });
});
