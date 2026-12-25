import { expect, test } from "vitest";
import { mergeFit, scoreFit } from "../worker/fit";

test("a man's saved fit stays a man's when the chat adds to it", () => {
  const merged = mergeFit({ audience: "masculine", shape: "rectangle", heightBand: "petite", verticalProportion: null, fitPreference: null } as any, null);
  expect(merged?.audience).toBe("masculine");
  expect(scoreFit(["pleated", "high-rise", "belted"], merged!).reasons.join(" ")).not.toMatch(/curve/);
});
