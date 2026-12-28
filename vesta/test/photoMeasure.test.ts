import { describe, it, expect } from "vitest";
import { circumferences, measureFromPhoto, measureWidths, PhotoMeasureError, type BodyOutline } from "../shared/photoMeasure";

/**
 * A drawn front view, 400 x 900: head, torso with set widths, legs.
 * Body height is 800 px, so a width of 160 px is 0.20 of height.
 */
function body(opts: { shoulders?: number; waist?: number; hips?: number; arms?: "away" | "touching" | "front"; top?: number; jointGap?: number } = {}): BodyOutline {
  const { shoulders = 220, waist = 148, hips = 176, arms = "away", top = 50, jointGap = 170 } = opts;
  const width = 400, height = 900, mid = 200;
  const mask = new Float32Array(width * height);
  const fill = (y0: number, y1: number, half: (y: number) => number, cx = mid) => {
    for (let y = Math.max(0, y0); y < Math.min(height, y1); y++) {
      const h = half(y);
      for (let x = Math.round(cx - h); x <= Math.round(cx + h); x++) if (x >= 0 && x < width) mask[y * width + x] = 1;
    }
  };
  const shoulderY = top + 130, hipY = top + 400, bottom = top + 800;
  const lerp = (a: number, b: number, t: number) => a + (b - a) * Math.max(0, Math.min(1, t));
  fill(top, top + 110, () => 45); // head
  fill(top + 110, shoulderY, () => 30); // neck
  fill(shoulderY, shoulderY + 80, () => shoulders / 2); // shoulders and chest
  fill(shoulderY + 80, shoulderY + 190, (y) => lerp(shoulders / 2, waist / 2, (y - shoulderY - 80) / 80)); // down to the waist
  fill(shoulderY + 190, hipY - 30, (y) => lerp(waist / 2, hips / 2, (y - shoulderY - 200) / 40)); // waist out to the hips
  fill(hipY - 30, hipY + 40, () => hips / 2);
  fill(hipY + 40, bottom, () => 38, mid - 42); // legs
  fill(hipY + 40, bottom, () => 38, mid + 42);
  const armX = arms === "front" ? 40 : arms === "touching" ? waist / 2 + 18 : shoulders / 2 + 60;
  if (arms === "touching") for (const side of [-1, 1]) fill(shoulderY + 20, hipY + 20, () => 18, mid + side * armX);

  const landmarks = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, visibility: 0.9 }));
  const set = (i: number, x: number, y: number) => (landmarks[i] = { x: x / width, y: y / height, visibility: 0.95 });
  set(0, mid, top + 60);
  set(11, mid + jointGap / 2, shoulderY); set(12, mid - jointGap / 2, shoulderY);
  set(13, mid + armX, shoulderY + 140); set(14, mid - armX, shoulderY + 140);
  set(15, mid + armX, hipY + 10); set(16, mid - armX, hipY + 10);
  set(23, mid + 45, hipY); set(24, mid - 45, hipY);
  set(27, mid + 42, bottom - 30); set(28, mid - 42, bottom - 30);
  return { mask, width, height, landmarks };
}

describe("measureWidths", () => {
  it("reads shoulder, waist and hip width as a share of body height", () => {
    const w = measureWidths(body());
    expect(w.shoulders).toBeCloseTo(221 / 800, 2);
    expect(w.waist).toBeCloseTo(149 / 800, 2);
    expect(w.hips).toBeCloseTo(177 / 800, 2);
    expect(w.armsTouching).toBe(false);
  });
  it("does not count arms hanging against the body as waist", () => {
    const w = measureWidths(body({ arms: "touching" }));
    expect(w.armsTouching).toBe(true);
    expect(w.waist * 800).toBeGreaterThan(130);
    expect(w.waist * 800).toBeLessThan(170); // the outline there is 222 px with the arms
  });
  // Seen on 2026-12-25: a slim man with his hands at his jacket was read as 52 inches around the hips; now 40
  it("does not count hands hanging beside the hips as hips", () => {
    expect(measureWidths(body({ arms: "touching" })).hips * 800).toBeLessThan(190); // 177 px without the hands, 222 with them
  });
  it("ignores an arm held in front of the body", () => {
    const w = measureWidths(body({ arms: "front" }));
    expect(w.waist).toBeCloseTo(149 / 800, 2);
    expect(w.armsTouching).toBe(false);
  });
  it.each([
    ["the head is cut off", body({ top: -20 }), /head or feet are cut off/],
    ["the person is turned sideways", body({ jointGap: 60 }), /turned to the side/],
    ["the person is far away", { ...body(), ...shrink(body()) }, /too small/],
  ])("refuses a photo where %s, with a message for the shopper", (_name, outline, message) => {
    expect(() => measureWidths(outline as BodyOutline)).toThrow(PhotoMeasureError);
    expect(() => measureWidths(outline as BodyOutline)).toThrow(message as RegExp);
  });
  it("refuses when the feet are not visible", () => {
    const b = body();
    b.landmarks[27].visibility = 0.1;
    expect(() => measureWidths(b)).toThrow(/head to feet/);
  });
});

/** The same drawing as a small figure in a tall photo. */
function shrink(b: BodyOutline) {
  const height = b.height * 4;
  const mask = new Float32Array(b.width * height);
  for (let y = 0; y < b.height; y += 4) for (let x = 0; x < b.width; x++) mask[(y / 4 + 100) * b.width + x] = b.mask[y * b.width + x];
  return { mask, height, landmarks: b.landmarks.map((p) => ({ ...p, y: (p.y * b.height) / 4 / height + 100 / height })) };
}

describe("circumferences (lines fitted on the ANSUR II survey)", () => {
  // Average width and circumference shares of height in ANSUR II, women then men
  it("gives the survey's average woman her average measurements", () => {
    const c = circumferences({ shoulders: 0.2767, waist: 0.1842, hips: 0.2174, armsTouching: false }, 163, "feminine");
    expect(c.bust).toBeCloseTo(0.5818 * 163, -0.5);
    expect(c.waist).toBeCloseTo(0.5289 * 163, -0.5);
    expect(c.hips).toBeCloseTo(0.6274 * 163, -0.5);
  });
  it("gives the survey's average man his average measurements", () => {
    const c = circumferences({ shoulders: 0.2909, waist: 0.186, hips: 0.197, armsTouching: false }, 176, "masculine");
    expect(c.bust).toBeCloseTo(0.6033 * 176, -0.5);
    expect(c.waist).toBeCloseTo(0.5359 * 176, -0.5);
    expect(c.hips).toBeCloseTo(0.5808 * 176, -0.5);
  });
  it("wider hips in the photo mean a larger hip measurement and little else", () => {
    const base = circumferences({ shoulders: 0.277, waist: 0.184, hips: 0.217, armsTouching: false }, 165, "feminine");
    const wide = circumferences({ shoulders: 0.277, waist: 0.184, hips: 0.24, armsTouching: false }, 165, "feminine");
    expect(wide.hips - base.hips).toBeGreaterThanOrEqual(7);
    expect(Math.abs(wide.bust - base.bust)).toBeLessThanOrEqual(1);
  });
});

describe("measureFromPhoto", () => {
  it("keeps one person's estimates the same across shopping departments", () => {
    const outline = body();
    const neutral = measureFromPhoto(outline, 170);
    expect(neutral).toMatchObject(circumferences(measureWidths(outline), 170, "any"));
    for (const department of ["feminine", "masculine"] as const) {
      expect(measureFromPhoto(outline, 170, department)).toEqual(neutral);
    }
  });
  it("returns measurements in centimetres with an honest confidence", () => {
    const m = measureFromPhoto(body(), 170, "feminine");
    expect(m).toMatchObject({ confidence: "medium" });
    expect(m.bust).toBeGreaterThan(80);
    expect(m.hips).toBeGreaterThan(80);
    expect(measureFromPhoto(body({ arms: "touching" }), 170, "feminine").confidence).toBe("low");
  });
  it("refuses numbers no person has (a coat, a bag, a second person in the outline)", () => {
    expect(() => measureFromPhoto(body({ shoulders: 380, waist: 360, hips: 380 }), 180, "masculine")).toThrow(/do not look right/);
  });
});
