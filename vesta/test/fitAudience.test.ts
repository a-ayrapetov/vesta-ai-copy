import { expect, test } from "vitest";
import { fitContext, mergeFit, scoreFit } from "../worker/fit";
import { withFitNote } from "../worker/stylist";

test("a man's saved fit stays a man's when the chat adds to it", () => {
  const merged = mergeFit({ audience: "masculine", shape: "rectangle", heightBand: "petite", verticalProportion: null, fitPreference: null } as any, null);
  expect(merged?.audience).toBe("masculine");
  expect(scoreFit(["pleated", "high-rise", "belted"], merged!).reasons.join(" ")).not.toMatch(/curve/);
});

test("a large man is not sent slim jeans that 'add shape at the shoulders'", () => {
  const { fit } = fitContext({ audience: "masculine", heightCm: 185, measurements: { bust: 137, waist: 127, hips: 132 } });
  expect(fit!.large).toBe(true);
  expect(scoreFit(["slim"], fit).score).toBeLessThan(0);
  const jeans = { id: "1", name: "Straight Leg Jeans", image: "", images: [], sizes: [], about: "" };
  expect(withFitNote(jeans, fit).fitNote ?? "").not.toMatch(/shoulder/);
  const slim = fitContext({ audience: "masculine", heightCm: 178, measurements: { bust: 100, waist: 84, hips: 98 } }).fit;
  expect(slim!.large).toBe(false);
  expect(withFitNote(jeans, slim).fitNote ?? "").not.toMatch(/shoulder/);
});
