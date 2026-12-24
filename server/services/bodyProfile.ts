/**
 * Fit profile: turns stored rows into what the API returns and what chat needs.
 */
import type { BodyProfileRow, InsertBodyProfile } from "@shared/schema";
import {
  BODY_SHAPES,
  FIT_PREFERENCES,
  HEIGHT_BAND_LABELS,
  PROFILE_AUDIENCES,
  SHAPE_LABELS,
  SHAPE_SUMMARIES,
  VERTICAL_PROPORTIONS,
  classifyShape,
  heightBandFor,
  type BodyProfileInput,
  type BodyShape,
  type FitContext,
  type FitPreference,
  type ProfileAudience,
  type VerticalProportion,
} from "@shared/bodyProfile";
import { fitGuidelines } from "./fitStyling";
import type { PhotoFitResult } from "./bodyPhoto";

const oneOf = <T extends string>(allowed: readonly T[], value: unknown): T | null =>
  typeof value === "string" && (allowed as readonly string[]).includes(value) ? (value as T) : null;

export function rowAudience(row: BodyProfileRow): ProfileAudience {
  return oneOf(PROFILE_AUDIENCES, row.audience) ?? "any";
}

/** The parts of a stored profile that change which cuts are suggested. */
export function rowToFit(row: BodyProfileRow): FitContext {
  return {
    shape: oneOf(BODY_SHAPES, row.shape),
    heightBand: heightBandFor(row.heightCm, rowAudience(row)),
    verticalProportion: oneOf(VERTICAL_PROPORTIONS, row.verticalProportion),
    fitPreference: oneOf(FIT_PREFERENCES, row.fitPreference),
  };
}

/** What GET /api/body-profile returns. */
export function rowToView(row: BodyProfileRow) {
  const fit = rowToFit(row);
  return {
    audience: rowAudience(row),
    shape: fit.shape ?? null,
    shapeLabel: fit.shape ? SHAPE_LABELS[fit.shape] : null,
    shapeSummary: fit.shape ? SHAPE_SUMMARIES[fit.shape] : null,
    heightCm: row.heightCm ?? null,
    heightBand: fit.heightBand ?? null,
    heightBandLabel: fit.heightBand ? HEIGHT_BAND_LABELS[fit.heightBand] : null,
    measurements: row.measurements ?? {},
    verticalProportion: fit.verticalProportion ?? null,
    fitPreference: fit.fitPreference ?? null,
    source: row.source,
    confidence: row.confidence ?? null,
    observation: row.observation ?? null,
    guidelines: fitGuidelines(fit),
    updatedAt: row.updatedAt,
  };
}
export type BodyProfileView = ReturnType<typeof rowToView>;

type ProfileValues = Omit<InsertBodyProfile, "id" | "sessionId" | "createdAt" | "updatedAt">;

/**
 * A profile the shopper saved by hand. A shape they picked wins; otherwise it is
 * worked out from the three measurements; otherwise it stays unknown.
 */
export function valuesFromInput(input: BodyProfileInput): ProfileValues {
  const measurements = input.measurements ?? {};
  const computed = classifyShape(measurements);
  const shape: BodyShape | null = input.shape ?? computed;
  return {
    audience: input.audience ?? "any",
    shape,
    heightCm: input.heightCm != null ? Math.round(input.heightCm) : null,
    measurements,
    verticalProportion: input.verticalProportion ?? null,
    fitPreference: input.fitPreference ?? null,
    source: input.shape ? "manual" : computed ? "measurements" : "manual",
    confidence: null,
    observation: null,
  };
}

/**
 * A profile read from a photo. Height, measurements, audience and fit preference
 * cannot be seen in a photo, so whatever the shopper already saved is kept.
 */
export function valuesFromPhoto(
  result: PhotoFitResult,
  existing: BodyProfileRow | undefined,
  extras: { audience?: ProfileAudience; heightCm?: number | null } = {},
): ProfileValues {
  return {
    audience: extras.audience ?? (existing ? rowAudience(existing) : "any"),
    shape: result.shape,
    heightCm: extras.heightCm != null ? Math.round(extras.heightCm) : existing?.heightCm ?? null,
    measurements: existing?.measurements ?? {},
    verticalProportion: result.verticalProportion as VerticalProportion,
    fitPreference: (oneOf(FIT_PREFERENCES, existing?.fitPreference) as FitPreference | null) ?? null,
    source: "photo",
    confidence: result.confidence,
    observation: result.observation || null,
  };
}
