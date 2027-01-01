/**
 * Fit profile: the few facts about a shopper's proportions that change which
 * cuts suit them. Shared by server and client.
 *
 * Privacy: a body photo is only ever analysed in memory. What is stored is this
 * profile (shape, height band, the numbers the shopper typed), never the photo.
 */
import { z } from "zod";

export const BODY_SHAPES = [
  "hourglass",
  "pear",
  "inverted_triangle",
  "rectangle",
  "apple",
] as const;
export type BodyShape = (typeof BODY_SHAPES)[number];

export const HEIGHT_BANDS = ["petite", "regular", "tall"] as const;
export type HeightBand = (typeof HEIGHT_BANDS)[number];

export const VERTICAL_PROPORTIONS = ["balanced", "long_torso", "long_legs"] as const;
export type VerticalProportion = (typeof VERTICAL_PROPORTIONS)[number];

export const FIT_PREFERENCES = ["fitted", "regular", "relaxed"] as const;
export type FitPreference = (typeof FIT_PREFERENCES)[number];

export const PROFILE_AUDIENCES = ["feminine", "masculine", "any"] as const;
export type ProfileAudience = (typeof PROFILE_AUDIENCES)[number];

export const PROFILE_SOURCES = ["photo", "measurements", "manual"] as const;
export type ProfileSource = (typeof PROFILE_SOURCES)[number];

/** What retrieval and the mentor prompt need; a saved profile or a one-off chat mention. */
export interface FitContext {
  /** Whose clothes: the same shape gets different advice for men's and women's cuts. */
  audience?: ProfileAudience;
  shape?: BodyShape | null;
  heightBand?: HeightBand | null;
  verticalProportion?: VerticalProportion | null;
  fitPreference?: FitPreference | null;
  /** Beyond the sizes most stores stop at: plus size, big and tall. */
  large?: boolean;
}

// The phone derives these categories before asking Vesta for recommendations.
// Reject unexpected fields, including exact measurements or client text.
export const fitSummarySchema = z.strictObject({
  audience: z.enum(PROFILE_AUDIENCES),
  shape: z.enum(BODY_SHAPES).nullable(),
  heightBand: z.enum(HEIGHT_BANDS).nullable(),
  verticalProportion: z.enum(VERTICAL_PROPORTIONS).nullable(),
  fitPreference: z.enum(FIT_PREFERENCES).nullable(),
  large: z.boolean(),
});

/** Circumferences in centimetres. `bust` doubles as chest. */
export interface BodyMeasurements {
  bust?: number;
  waist?: number;
  hips?: number;
}

export const SHAPE_LABELS: Record<BodyShape, string> = {
  hourglass: "Hourglass",
  pear: "Pear (triangle)",
  inverted_triangle: "Inverted triangle",
  rectangle: "Rectangle",
  apple: "Apple (oval)",
};

export const SHAPE_SUMMARIES: Record<BodyShape, string> = {
  hourglass: "Shoulders and hips are about even, with a clearly narrower waist.",
  pear: "Hips are wider than the shoulders and bust.",
  inverted_triangle: "Shoulders or bust are wider than the hips.",
  rectangle: "Shoulders, waist and hips are close to the same width.",
  apple: "The midsection is the fullest part; legs and arms are often slimmer.",
};

export const HEIGHT_BAND_LABELS: Record<HeightBand, string> = {
  petite: "Petite / shorter",
  regular: "Regular height",
  tall: "Tall",
};

const cm = z.number().min(30).max(250);

export const bodyMeasurementsSchema = z
  .object({ bust: cm.optional(), waist: cm.optional(), hips: cm.optional() })
  .strict();

/** What the shopper can save by hand (PUT /api/body-profile). */
export const bodyProfileInputSchema = z
  .object({
    audience: z.enum(PROFILE_AUDIENCES).optional(),
    /** Leave out to have it worked out from the measurements. */
    shape: z.enum(BODY_SHAPES).nullable().optional(),
    heightCm: z.number().min(120).max(230).nullable().optional(),
    measurements: bodyMeasurementsSchema.optional(),
    verticalProportion: z.enum(VERTICAL_PROPORTIONS).nullable().optional(),
    fitPreference: z.enum(FIT_PREFERENCES).nullable().optional(),
  })
  .strict();
export type BodyProfileInput = z.infer<typeof bodyProfileInputSchema>;

const CM_PER_INCH = 2.54;

/**
 * Shape from bust, waist and hip circumference.
 *
 * Thresholds are the widely published FFIT-derived calculator rules (Female
 * Figure Identification Technique, NC State), in inches: 3.6 for a bust/hip
 * difference that counts, 9 (bust) or 10 (hips) for a defined waist. Checked
 * 2026-12-23 against calculator.net/body-type-calculator.html. The seven FFIT
 * shapes are folded into five: top hourglass -> hourglass, bottom hourglass and
 * spoon -> pear.
 *
 * "apple" is our own rule (FFIT's oval needs measurements we do not ask for):
 * the waist is within 5% of the larger of bust and hips.
 *
 * These rules were built on women's measurements. For a masculine profile a
 * 9 inch waist drop is rare, so the drop needed for "hourglass" is not reached
 * and results fall to rectangle / inverted triangle / pear / apple, which is
 * the usual menswear set. It is a starting point the shopper can override.
 *
 * Returns null when any of the three numbers is missing.
 */
export function classifyShape(m: BodyMeasurements): BodyShape | null {
  if (!m.bust || !m.waist || !m.hips) return null;
  const bust = m.bust / CM_PER_INCH;
  const waist = m.waist / CM_PER_INCH;
  const hips = m.hips / CM_PER_INCH;

  if (waist >= 0.95 * Math.max(bust, hips)) return "apple";

  const definedWaist = bust - waist >= 9 || hips - waist >= 10;
  if (hips - bust >= 3.6) return "pear";
  if (bust - hips >= 3.6) return bust - waist >= 9 ? "hourglass" : "inverted_triangle";
  // bust and hips within 3.6 in of each other
  if (hips - bust > 2 && hips - waist >= 7) return "pear"; // FFIT "spoon"
  return definedWaist ? "hourglass" : "rectangle";
}

/**
 * Height band. Women's petite ranges are cut for 5'4" (163 cm) and under and
 * tall ranges usually start at 5'9" (175 cm): Stitch Fix, Macy's and New Look
 * size guides, read 2026-12-23. The masculine cut-offs (170 / 188 cm) are the
 * common "short" and "tall" menswear ranges and are a convention, not a standard.
 */
export function heightBandFor(
  heightCm: number | null | undefined,
  audience: ProfileAudience = "any",
): HeightBand | null {
  if (!heightCm) return null;
  const [petiteMax, tallMin] = audience === "masculine" ? [170, 188] : [163, 175];
  if (heightCm <= petiteMax) return "petite";
  if (heightCm >= tallMin) return "tall";
  return "regular";
}
