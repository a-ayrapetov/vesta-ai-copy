/**
 * Body measurements from one full-length, front-facing photo, without any AI service.
 *
 * The browser finds the body outline and joints (client/src/lib/bodyPhoto.ts);
 * this file does the arithmetic: outline widths as a share of body height, then
 * chest, waist and hip circumference from those widths.
 *
 * The width-to-circumference lines were fitted on ANSUR II, the public US Army
 * body survey (1,986 women, 4,082 men; https://www.openlab.psu.edu/ansur2/).
 * With exact widths the mean error is about 2 to 3 cm; with 3% width error about
 * 2.5 to 3.5 cm. Clothes, shoes and pose add more, so the result is a starting
 * point the shopper checks before saving, never a final answer.
 * Soldiers are not the general public: expect larger errors for other builds.
 */
import type { ProfileAudience } from "./bodyProfile";

export interface Point { x: number; y: number; visibility?: number }

export interface BodyOutline {
  /** One value per pixel, row by row; above 0.5 means "person". */
  mask: ArrayLike<number>;
  width: number;
  height: number;
  /** The 33 MediaPipe pose landmarks, x and y from 0 to 1. */
  landmarks: Point[];
}

/** Widths as a share of body height. */
export interface BodyWidths { shoulders: number; waist: number; hips: number; armsTouching: boolean }

export interface PhotoMeasurements {
  bust: number;
  waist: number;
  hips: number;
  confidence: "low" | "medium";
  note: string;
}

/** The photo cannot be measured; the message is written for the shopper. */
export class PhotoMeasureError extends Error {}

// [shoulder width, waist width, hip width, constant], all as shares of height
type Line = [number, number, number, number];
const LINES: Record<"feminine" | "masculine", { bust: Line; waist: Line; hips: Line }> = {
  feminine: {
    bust: [1.3939, 1.1415, 0.0401, -0.0229],
    waist: [0.6185, 2.609, -0.1213, -0.0965],
    hips: [0.5619, 0.0927, 2.1834, -0.0198],
  },
  masculine: {
    bust: [1.5299, 1.1699, -0.1624, -0.0273],
    waist: [0.4049, 2.8062, 0.0111, -0.1059],
    hips: [0.518, 0.3909, 1.9739, -0.0313],
  },
};

const L = { nose: 0, shoulders: [11, 12], elbows: [13, 14], wrists: [15, 16], hips: [23, 24], ankles: [27, 28] } as const;
/** Half the thickness of an arm as a share of height, used to cut a touching arm off the outline. */
const ARM_HALF = 0.024;
/** Length of a hand as a share of height. */
const HAND = 0.11;

const mean = (a: number, b: number) => (a + b) / 2;
const median = (v: number[]) => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)];

export function measureWidths({ mask, width, height, landmarks }: BodyOutline): BodyWidths {
  const at = (i: number) => ({ x: landmarks[i].x * width, y: landmarks[i].y * height, v: landmarks[i].visibility ?? 1 });
  const need = [L.nose, ...L.shoulders, ...L.hips, ...L.ankles].map(at);
  if (landmarks.length < 33 || need.some((p) => p.v < 0.5 || p.y < 0 || p.y > height)) {
    throw new PhotoMeasureError("I need to see you from head to feet. Step back and try again.");
  }
  const on = (x: number, y: number) => mask[y * width + x] > 0.5;

  // Height in pixels: first and last outline rows
  let top = -1;
  let bottom = -1;
  for (let y = 0; y < height; y++) {
    let count = 0;
    for (let x = 0; x < width; x++) if (on(x, y)) count++;
    if (count >= 3) { if (top < 0) top = y; bottom = y; }
  }
  const tall = bottom - top + 1;
  if (top < 0 || tall < height * 0.4) throw new PhotoMeasureError("You are too small in this photo. Move closer, keeping head and feet in the picture.");
  if (top <= 1 || bottom >= height - 2) {
    throw new PhotoMeasureError("Your head or feet are cut off. Leave a little space above and below and try again.");
  }

  const [s1, s2] = L.shoulders.map(at);
  const [h1, h2] = L.hips.map(at);
  const shoulderY = mean(s1.y, s2.y);
  const hipY = mean(h1.y, h2.y);
  const torso = hipY - shoulderY;
  const jointWidth = Math.abs(s1.x - s2.x);
  if (torso < tall * 0.15 || bottom - hipY < tall * 0.35) throw new PhotoMeasureError("Stand up straight, facing the camera, and try again.");
  // Shoulder joints are about 0.2 of height apart from the front, far less from the side
  if (jointWidth < tall * 0.13) throw new PhotoMeasureError("You look turned to the side. Face the camera and try again.");

  const armX = (side: 0 | 1, y: number): number | null => {
    const joints = [at(L.shoulders[side]), at(L.elbows[side]), at(L.wrists[side])];
    for (let i = 0; i < 2; i++) {
      const [a, b] = [joints[i], joints[i + 1]];
      if (y >= Math.min(a.y, b.y) && y <= Math.max(a.y, b.y) && a.y !== b.y) return a.x + ((b.x - a.x) * (y - a.y)) / (b.y - a.y);
    }
    // The hand hangs below the wrist, right where the hips are measured
    return y > joints[2].y && joints[2].y > joints[1].y && y < joints[2].y + HAND * tall ? joints[2].x : null;
  };

  let armsTouching = false;
  /** Outline width at one row, from the middle of the body outwards. */
  const rowWidth = (yRaw: number, cutArms: boolean): number => {
    const y = Math.round(yRaw);
    const t = (yRaw - shoulderY) / torso;
    const mid = Math.round(mean(s1.x, s2.x) + (mean(h1.x, h2.x) - mean(s1.x, s2.x)) * t);
    if (!on(mid, y)) return 0;
    let left = mid;
    let right = mid;
    while (left > 0 && on(left - 1, y)) left--;
    while (right < width - 1 && on(right + 1, y)) right++;
    if (cutArms) {
      for (const side of [0, 1] as const) {
        const x = armX(side, yRaw);
        if (x === null || x < left || x > right) continue;
        // An arm held in front of the body does not widen the outline: only cut one beside it
        const joint = at(L.shoulders[side]).x + (at(L.hips[side]).x - at(L.shoulders[side]).x) * t;
        if (Math.abs(x - mid) <= Math.abs(joint - mid)) continue;
        armsTouching = true;
        if (x < mid) left = Math.min(mid, Math.round(x + ARM_HALF * tall));
        else right = Math.max(mid, Math.round(x - ARM_HALF * tall));
      }
    }
    return right - left + 1;
  };
  const rows = (from: number, to: number) => Array.from({ length: 9 }, (_, i) => shoulderY + torso * (from + ((to - from) * i) / 8));

  const shoulders = Math.max(...rows(0.05, 0.25).map((y) => rowWidth(y, false)));
  const waist = median(rows(0.66, 0.78).map((y) => rowWidth(y, true)));
  const hips = Math.max(...rows(0.92, 1.12).map((y) => rowWidth(y, true)));
  if (!shoulders || !waist || !hips) throw new PhotoMeasureError("I could not follow your outline. Use a plain background and better light.");
  return { shoulders: shoulders / tall, waist: waist / tall, hips: hips / tall, armsTouching };
}

export function circumferences(w: BodyWidths, heightCm: number, audience: ProfileAudience) {
  const sets = audience === "any" ? [LINES.feminine, LINES.masculine] : [LINES[audience]];
  const cm = (part: "bust" | "waist" | "hips") =>
    Math.round((sets.reduce((sum, s) => sum + s[part][0] * w.shoulders + s[part][1] * w.waist + s[part][2] * w.hips + s[part][3], 0) / sets.length) * heightCm);
  return { bust: cm("bust"), waist: cm("waist"), hips: cm("hips") };
}

export function measureFromPhoto(outline: BodyOutline, heightCm: number, audience: ProfileAudience): PhotoMeasurements {
  const widths = measureWidths(outline);
  const c = circumferences(widths, heightCm, audience);
  // Outside this range the outline is wrong (a coat, a bag, another person), not the shopper
  if (c.bust < 60 || c.waist < 45 || c.hips < 60 || c.bust > 180 || c.waist > 180 || c.hips > 180) {
    throw new PhotoMeasureError("The numbers from this photo do not look right. Try fitted clothes, a plain background, and nothing in your hands.");
  }
  return {
    ...c,
    confidence: widths.armsTouching ? "low" : "medium",
    note:
      (widths.armsTouching ? "Your arms are against your body, so waist and hips are rougher: hold them a little away next time. " : "") +
      "Loose clothes make these numbers bigger than you are. Check them against a tape measure and correct anything that looks off.",
  };
}
