import { describe, it, expect, vi } from "vitest";
import {
  analyzeBodyPhoto,
  PhotoAnalysisUnavailableError,
  PhotoNotUsableError,
  type MessagesClient,
} from "../services/bodyPhoto";

const PHOTO = "data:image/png;base64,QUJDRA==";

function fakeClient(reply: unknown | (() => never)) {
  const create = vi.fn(async (_params: any) => {
    if (typeof reply === "function") return (reply as () => never)();
    return reply;
  });
  return { client: { messages: { create } } as MessagesClient, create };
}

const toolReply = (input: unknown) => ({
  content: [{ type: "tool_use", name: "record_fit_profile", input }],
});

describe("analyzeBodyPhoto", () => {
  it("returns the structured result from the forced tool call", async () => {
    const { client, create } = fakeClient(
      toolReply({
        usable: true,
        shape: "pear",
        vertical_proportion: "long_legs",
        confidence: "medium",
        observation: "Hips look wider than the shoulders.",
      }),
    );
    const result = await analyzeBodyPhoto(PHOTO, { client, models: ["m1"], configured: true });
    expect(result).toEqual({
      shape: "pear",
      verticalProportion: "long_legs",
      confidence: "medium",
      observation: "Hips look wider than the shoulders.",
    });

    const params = create.mock.calls[0][0];
    expect(params.tool_choice).toEqual({ type: "tool", name: "record_fit_profile" });
    expect(params.messages[0].content[0]).toEqual({
      type: "image",
      source: { type: "base64", media_type: "image/png", data: "QUJDRA==" },
    });
    expect(params.system).toMatch(/Never mention or estimate weight/);
  });

  it("tells the shopper why when the photo cannot be read", async () => {
    const { client } = fakeClient(toolReply({ usable: false, unusable_reason: "Two people are in the photo." }));
    await expect(analyzeBodyPhoto(PHOTO, { client, models: ["m1"], configured: true })).rejects.toThrow(
      new PhotoNotUsableError("Two people are in the photo."),
    );
  });

  it("does not call the API at all when no key is configured", async () => {
    const { client, create } = fakeClient(toolReply({ usable: true, shape: "pear" }));
    await expect(analyzeBodyPhoto(PHOTO, { client, configured: false })).rejects.toBeInstanceOf(
      PhotoAnalysisUnavailableError,
    );
    expect(create).not.toHaveBeenCalled();
  });

  it("reports the service as unavailable when the API fails, without inventing a shape", async () => {
    const { client } = fakeClient(() => {
      throw Object.assign(new Error("overloaded"), { status: 529 });
    });
    await expect(analyzeBodyPhoto(PHOTO, { client, models: ["m1"], configured: true })).rejects.toBeInstanceOf(
      PhotoAnalysisUnavailableError,
    );
  });

  it("moves to the next model only when one is missing (404)", async () => {
    const create = vi
      .fn()
      .mockRejectedValueOnce(Object.assign(new Error("not found"), { status: 404 }))
      .mockResolvedValueOnce(toolReply({ usable: true, shape: "rectangle" }));
    const client = { messages: { create } } as MessagesClient;
    const result = await analyzeBodyPhoto(PHOTO, { client, models: ["gone", "current"], configured: true });
    expect(result.shape).toBe("rectangle");
    expect(result.confidence).toBe("low"); // nothing claimed that the model did not say
    expect(create.mock.calls.map((c) => c[0].model)).toEqual(["gone", "current"]);
  });

  it("rejects a reply that is prose or an unknown shape", async () => {
    for (const reply of [
      { content: [{ type: "text", text: "She looks like a pear." }] },
      toolReply({ usable: true, shape: "triangle-ish" }),
    ]) {
      const { client } = fakeClient(reply);
      await expect(analyzeBodyPhoto(PHOTO, { client, models: ["m1"], configured: true })).rejects.toBeInstanceOf(
        PhotoAnalysisUnavailableError,
      );
    }
  });
});
