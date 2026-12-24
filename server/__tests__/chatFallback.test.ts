/**
 * How chat behaves when the Claude API is missing, throttled or misconfigured.
 * The Anthropic SDK is the one thing replaced (it is a paid external API); the
 * chat service, intent planner, catalog search and database are real.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const create = vi.fn();
vi.mock("@anthropic-ai/sdk", () => ({
  default: class FakeAnthropic {
    messages = { create };
  },
}));

const hasDb = Boolean(process.env.DATABASE_URL);
if (!hasDb) console.warn("SKIP chatFallback: DATABASE_URL not set");

/** A complete Messages API response, as the SDK returns it. */
const claudeReply = (text: string) => ({
  id: "msg_test",
  type: "message",
  role: "assistant",
  model: "claude-haiku-4-5",
  content: [{ type: "text", text }],
  stop_reason: "end_turn",
  stop_sequence: null,
  usage: { input_tokens: 10, output_tokens: 5 },
});
const apiError = (status: number, headers: Record<string, string> = {}) =>
  Object.assign(new Error(`API error ${status}`), { status, headers });

const CLAUDE_TEXT = "Claude says: try the navy blazer.";

describe.skipIf(!hasDb)("chat and the Claude API", () => {
  let generateFashionResponse: typeof import("../services/fashionAi").generateFashionResponse;

  async function freshChatService(apiKey: string) {
    vi.resetModules();
    process.env.ANTHROPIC_API_KEY = apiKey;
    ({ generateFashionResponse } = await import("../services/fashionAi"));
  }

  beforeEach(() => {
    create.mockReset();
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("does not call the API at all when no key is set", async () => {
    await freshChatService("");
    const out = await generateFashionResponse("recommend an office outfit");
    expect(create).not.toHaveBeenCalled();
    expect(out.message.length).toBeGreaterThan(0);
  });

  it("treats the placeholder from .env.example as no key", async () => {
    await freshChatService("your_anthropic_api_key");
    await generateFashionResponse("recommend an office outfit");
    expect(create).not.toHaveBeenCalled();
  });

  it("goes back to Claude after a rate limit passes, instead of staying on canned answers until restart", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    await freshChatService("sk-test");
    // Headers object, as the SDK's APIError carries them
    create.mockRejectedValueOnce(
      Object.assign(new Error("API error 429"), { status: 429, headers: new Headers({ "retry-after": "30" }) })
    );
    create.mockResolvedValue(claudeReply(CLAUDE_TEXT));

    const first = await generateFashionResponse("recommend an office outfit");
    expect(first.message).not.toContain(CLAUDE_TEXT); // rule-based answer for this one

    // Inside the wait: no new API calls
    vi.advanceTimersByTime(10_000);
    await generateFashionResponse("recommend an office outfit");
    expect(create).toHaveBeenCalledTimes(1);

    // After the wait: Claude answers again
    vi.advanceTimersByTime(25_000);
    const later = await generateFashionResponse("recommend an office outfit");
    expect(later.message).toContain(CLAUDE_TEXT);
  });

  it("stops hammering the API with a rejected key, then retries after five minutes", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    await freshChatService("sk-wrong");
    create.mockRejectedValue(apiError(401));

    await generateFashionResponse("recommend an office outfit");
    await generateFashionResponse("recommend an office outfit");
    await generateFashionResponse("recommend an office outfit");
    expect(create).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(5 * 60_000 + 1000);
    await generateFashionResponse("recommend an office outfit");
    expect(create).toHaveBeenCalledTimes(2);
  });

  it("keeps trying on a one-off server error (no wait for a single 500)", async () => {
    await freshChatService("sk-test");
    create.mockRejectedValueOnce(apiError(500));
    create.mockResolvedValue(claudeReply(CLAUDE_TEXT));
    await generateFashionResponse("recommend an office outfit");
    const next = await generateFashionResponse("recommend an office outfit");
    expect(next.message).toContain(CLAUDE_TEXT);
  });

  it("reads the text when the model puts a thinking block before it (Haiku 5.5 does)", async () => {
    await freshChatService("sk-test");
    const reply = claudeReply(CLAUDE_TEXT);
    create.mockResolvedValue({ ...reply, content: [{ type: "thinking", thinking: "", signature: "x" }, ...reply.content] });
    expect((await generateFashionResponse("recommend an office outfit")).message).toContain(CLAUDE_TEXT);
  });

  it("falls back to its own words when the model returns no text at all", async () => {
    await freshChatService("sk-test");
    create.mockResolvedValue({ ...claudeReply(""), content: [] });
    expect((await generateFashionResponse("recommend an office outfit")).message).not.toMatch(/couldn't generate/);
  });

  it("sends Claude a conversation that opens with the shopper, not the app's welcome line", async () => {
    await freshChatService("sk-test");
    create.mockResolvedValue(claudeReply(CLAUDE_TEXT));
    const at = "2026-12-23T00:00:00.000Z";
    await generateFashionResponse("and shoes?", [
      { id: "1", role: "assistant", content: "Hi there! I'm your fashion assistant.", timestamp: at },
      { id: "2", role: "user", content: "show me office dresses for women", timestamp: at },
      { id: "3", role: "assistant", content: "Here are dresses.", timestamp: at },
    ]);
    const sent = create.mock.calls[0][0].messages;
    expect(sent.map((m: any) => m.role)).toEqual(["user", "assistant", "user"]);
    expect(sent[sent.length - 1].content).toBe("and shoes?");
  });
});
