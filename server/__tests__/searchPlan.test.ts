/** Claude picks the searches. The paid API is replaced; everything after it is real. */
import { describe, it, expect, vi } from "vitest";
import { planSearch } from "../services/searchPlan";

const reply = (input: unknown) => ({ content: [{ type: "tool_use", id: "t", name: "search_stores", input }] });
const client = (create: any) => ({ messages: { create } }) as any;

describe("planSearch", () => {
  it("returns the searches Claude asked for", async () => {
    const create = vi.fn(async () => reply({ searches: ["dr martens 1460 brown"], audience: "masculine", colors: ["Brown"], max_price_usd: 150 }));
    expect(await planSearch(client(create), "brown docs under 150", [])).toEqual({ searches: ["dr martens 1460 brown"], audience: "masculine", colors: ["brown"], maxPriceUsd: 150 });
  });
  it("tells Claude which items were already shown, without the raw product JSON", async () => {
    const create = vi.fn(async (_: any) => reply({ searches: [], audience: "any", colors: [] }));
    const history = [{ id: "a", role: "assistant" as const, timestamp: "", content: 'Here.\n\n```json\n{"outfits":[{"id":"shop-1","name":"Pink Knit Pant","imageUrl":"https://x"}]}\n```' }];
    await planSearch(client(create), "garbage", history);
    const sent = create.mock.calls[0][0].messages[0].content;
    expect(sent).toContain("showed: Pink Knit Pant");
    expect(sent).not.toContain("imageUrl");
  });
  it("gives null for a malformed plan and tries the spare model when the first is gone", async () => {
    expect(await planSearch(client(vi.fn(async () => reply({ searches: "boots" }))), "x", [])).toBeNull();
    const create = vi.fn().mockRejectedValueOnce(Object.assign(new Error("gone"), { status: 404 })).mockResolvedValueOnce(reply({ searches: ["boots"], audience: "any", colors: [] }));
    expect((await planSearch(client(create), "boots", []))!.searches).toEqual(["boots"]);
  });
  it("passes other API errors to the caller", async () => {
    await expect(planSearch(client(vi.fn(async () => { throw Object.assign(new Error("busy"), { status: 429 }); })), "x", [])).rejects.toMatchObject({ status: 429 });
  });
});
