/**
 * Photo -> fit profile. One Claude vision call that must answer through a tool,
 * so the result is structured data instead of prose we would have to parse.
 *
 * Privacy: the photo is passed to the Anthropic API and nowhere else. It is not
 * written to disk, not logged and not stored; only the fields below are kept.
 */
import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { BODY_SHAPES, VERTICAL_PROPORTIONS, type BodyShape, type VerticalProportion } from "@shared/bodyProfile";
import { getClaudeModels } from "./claudeModels";

export interface PhotoFitResult {
  shape: BodyShape;
  verticalProportion: VerticalProportion;
  confidence: "low" | "medium" | "high";
  observation: string;
}

/** The photo cannot be used; `message` is safe to show the shopper. */
export class PhotoNotUsableError extends Error {}
/** The AI service is not configured or failed; the shopper can enter measurements instead. */
export class PhotoAnalysisUnavailableError extends Error {}

const TOOL_NAME = "record_fit_profile";

const toolInputSchema = z.object({
  usable: z.boolean(),
  unusable_reason: z.string().max(300).optional(),
  shape: z.enum(BODY_SHAPES).optional(),
  vertical_proportion: z.enum(VERTICAL_PROPORTIONS).optional(),
  confidence: z.enum(["low", "medium", "high"]).optional(),
  observation: z.string().max(400).optional(),
});

const SYSTEM_PROMPT = `You are a clothing fitter. From one photo you record the proportions that decide which garment cuts suit a person, the way a tailor would, and nothing else.

Record your answer by calling ${TOOL_NAME}. Do not write any other text.

When the photo is usable (one clothed adult, body visible from at least the shoulders to the knees, roughly facing the camera):
- shape: compare shoulder width, waist and hip width.
  hourglass = shoulders and hips about even, clearly narrower waist
  pear = hips wider than shoulders
  inverted_triangle = shoulders wider than hips
  rectangle = shoulders, waist and hips close to the same width
  apple = midsection is the fullest part
- vertical_proportion: balanced, long_torso or long_legs.
- confidence: low when loose clothing, pose, angle or cropping hides the outline; say which in the observation.
- observation: one neutral sentence about proportions only, for example "Shoulders and hips look about even with a defined waist; the loose jacket makes this a medium-confidence read."

Set usable=false with a short unusable_reason when: no person, more than one person, the body is not visible from shoulders to knees, the person is not clothed, the image is too dark or blurred, or the person appears to be a child.

Never mention or estimate weight, size, age, health, attractiveness, ethnicity or identity. Never describe anything as a flaw.`;

function splitDataUrl(imageData: string): { mediaType: string; base64: string } {
  const comma = imageData.indexOf(",");
  if (imageData.startsWith("data:") && comma !== -1) {
    const mediaType = imageData.slice(5, comma).split(";")[0] || "image/jpeg";
    return { mediaType, base64: imageData.slice(comma + 1) };
  }
  return { mediaType: "image/jpeg", base64: imageData };
}

/** The part of the Anthropic client this module uses; tests pass a fake. */
export interface MessagesClient {
  messages: { create(params: any): Promise<any> };
}

let defaultClient: MessagesClient | null = null;
function getDefaultClient(): MessagesClient {
  if (!defaultClient) {
    defaultClient = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY || "" });
  }
  return defaultClient;
}

export interface AnalyzeOptions {
  client?: MessagesClient;
  models?: string[];
  /** Defaults to whether ANTHROPIC_API_KEY is set. */
  configured?: boolean;
}

/**
 * @throws PhotoNotUsableError when the model says the photo cannot be read
 * @throws PhotoAnalysisUnavailableError when there is no key, the API fails, or the answer is malformed
 */
export async function analyzeBodyPhoto(
  imageData: string,
  options: AnalyzeOptions = {},
): Promise<PhotoFitResult> {
  const configured = options.configured ?? Boolean(process.env.ANTHROPIC_API_KEY);
  if (!configured) {
    throw new PhotoAnalysisUnavailableError(
      "Photo analysis is not set up on this server. Enter your measurements or pick a shape instead.",
    );
  }

  const client = options.client ?? getDefaultClient();
  const models = options.models ?? getClaudeModels();
  const { mediaType, base64 } = splitDataUrl(imageData);

  let response: any;
  let lastError: any;
  for (const model of models) {
    try {
      response = await client.messages.create({
        model,
        max_tokens: 400,
        system: SYSTEM_PROMPT,
        tools: [
          {
            name: TOOL_NAME,
            description: "Record the garment-fit proportions read from the photo.",
            input_schema: {
              type: "object",
              properties: {
                usable: { type: "boolean", description: "False when the photo cannot be used." },
                unusable_reason: { type: "string", description: "Short reason, shown to the shopper." },
                shape: { type: "string", enum: [...BODY_SHAPES] },
                vertical_proportion: { type: "string", enum: [...VERTICAL_PROPORTIONS] },
                confidence: { type: "string", enum: ["low", "medium", "high"] },
                observation: { type: "string", description: "One neutral sentence about proportions." },
              },
              required: ["usable"],
            },
          },
        ],
        tool_choice: { type: "tool", name: TOOL_NAME },
        messages: [
          {
            role: "user",
            content: [
              { type: "image", source: { type: "base64", media_type: mediaType, data: base64 } },
              { type: "text", text: "Record the fit profile for the person in this photo." },
            ],
          },
        ],
      });
      break;
    } catch (error: any) {
      lastError = error;
      // Same rule as chat: only a missing model moves on to the next one
      if (error?.status === 404 && model !== models[models.length - 1]) continue;
      break;
    }
  }

  if (!response) {
    // Status only: never log the request, it contains the photo
    console.error(`Body photo analysis failed: status=${lastError?.status ?? "n/a"} ${lastError?.name ?? ""}`);
    throw new PhotoAnalysisUnavailableError(
      "Photo analysis is unavailable right now. Enter your measurements or pick a shape instead.",
    );
  }

  const toolUse = Array.isArray(response.content)
    ? response.content.find((block: any) => block?.type === "tool_use" && block?.name === TOOL_NAME)
    : undefined;
  const parsed = toolInputSchema.safeParse(toolUse?.input);
  if (!parsed.success) {
    console.error("Body photo analysis returned no usable tool call");
    throw new PhotoAnalysisUnavailableError(
      "Photo analysis did not return a result. Try again, or enter your measurements instead.",
    );
  }

  const out = parsed.data;
  if (!out.usable || !out.shape) {
    throw new PhotoNotUsableError(
      out.unusable_reason ||
        "That photo could not be read. Use a clear, front-facing photo that shows you from shoulders to knees.",
    );
  }

  return {
    shape: out.shape,
    verticalProportion: out.vertical_proportion ?? "balanced",
    confidence: out.confidence ?? "low",
    observation: out.observation ?? "",
  };
}
