/** The app must not depend on API credit: with none left, chat still finds real clothes. */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "fs";
import path from "path";

const create = vi.fn();
vi.mock("@anthropic-ai/sdk", () => ({ default: class { messages = { create }; } }));
const MARTENS = readFileSync(path.join(__dirname, "..", "fixtures", "shop-search-martens.json"), "utf8");

beforeEach(() => {
  vi.resetModules();
  create.mockReset();
  vi.stubEnv("SHOP_SEARCH", "on");
  vi.stubEnv("ANTHROPIC_API_KEY", "sk-test");
  vi.stubGlobal("fetch", vi.fn(async () => new Response(MARTENS, { status: 200 })));
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("no credit left", () => {
  it("still answers with real products and stops calling the API for a while", async () => {
    const message = "Your credit balance is too low to access the Anthropic API.";
    create.mockRejectedValue(Object.assign(new Error(message), { status: 400, error: { type: "error", error: { type: "invalid_request_error", message } } }));
    const { generateFashionResponse } = await import("../services/fashionAi");
    for (let i = 0; i < 2; i++) {
      const out = await generateFashionResponse("i want doc's");
      expect(out.message).toContain("shop-");
      expect(out.message).toContain("dr martens");
    }
    expect(create).toHaveBeenCalledTimes(1);
  });
});
