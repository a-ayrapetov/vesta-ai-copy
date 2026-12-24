import { describe, it, expect } from "vitest";
import { classifyShape, heightBandFor } from "@shared/bodyProfile";
import {
  deriveFitTags,
  detectFitMention,
  fitGuidelines,
  formatFitForPrompt,
  mergeFit,
  productFitTags,
  scoreFit,
  MAX_FIT_BOOST,
} from "../services/fitStyling";
import { buildRetrievalPlan, detectAnchorCategory } from "../services/fashionIntent";
import { valuesFromInput } from "../services/bodyProfile";

const inch = (n: number) => n * 2.54;
const m = (bust: number, waist: number, hips: number) => ({
  bust: inch(bust),
  waist: inch(waist),
  hips: inch(hips),
});

describe("classifyShape (FFIT-derived thresholds, inches)", () => {
  it("hips at least 3.6 in wider than bust is a pear", () => {
    expect(classifyShape(m(34, 28, 40))).toBe("pear");
  });
  it("bust at least 3.6 in wider than hips without a 9 in waist drop is an inverted triangle", () => {
    expect(classifyShape(m(40, 33, 35))).toBe("inverted_triangle");
  });
  it("even bust and hips with a 9 in waist drop is an hourglass", () => {
    expect(classifyShape(m(36, 26, 36))).toBe("hourglass");
  });
  it("even bust and hips without a defined waist is a rectangle", () => {
    expect(classifyShape(m(36, 31, 37))).toBe("rectangle");
  });
  it("a waist within 5% of the widest measurement is an apple", () => {
    expect(classifyShape(m(40, 39.5, 40))).toBe("apple");
  });
  it("sits exactly on the 3.6 in boundary as a pear, just under it as not", () => {
    expect(classifyShape(m(34, 29, 37.6))).toBe("pear");
    expect(classifyShape(m(34, 29, 35.5))).toBe("rectangle");
  });
  it("returns null when a measurement is missing, never a guess", () => {
    expect(classifyShape({ bust: 90, waist: 70 })).toBeNull();
    expect(classifyShape({})).toBeNull();
  });
});

describe("heightBandFor", () => {
  it("uses 163 cm and 175 cm for feminine and unspecified profiles", () => {
    expect(heightBandFor(163, "feminine")).toBe("petite");
    expect(heightBandFor(164, "feminine")).toBe("regular");
    expect(heightBandFor(175, "any")).toBe("tall");
  });
  it("uses 170 cm and 188 cm for masculine profiles", () => {
    expect(heightBandFor(172, "masculine")).toBe("regular");
    expect(heightBandFor(170, "masculine")).toBe("petite");
    expect(heightBandFor(190, "masculine")).toBe("tall");
  });
  it("is null without a height", () => {
    expect(heightBandFor(null)).toBeNull();
  });
});

describe("deriveFitTags", () => {
  it("reads cut words from a product title and description", () => {
    expect(deriveFitTags("High-Rise Straight Jeans Dark wash straight-leg jeans")).toEqual(
      expect.arrayContaining(["high-rise", "straight-leg"]),
    );
    expect(deriveFitTags("Black Wrap Dress")).toContain("wrap");
    expect(deriveFitTags("A-Line Midi Skirt")).toEqual(expect.arrayContaining(["a-line", "midi"]));
  });
  it("does not report 'flare' for a fit-and-flare dress", () => {
    const tags = deriveFitTags("Fit-and-Flare Dress");
    expect(tags).toContain("fit-and-flare");
    expect(tags).not.toContain("flare");
  });
  it("does not find cut words inside other words", () => {
    expect(deriveFitTags("Minimalist wrapper bag, shifting colours, slimline wallet")).toEqual([]);
  });
  it("merges tags the merchant feed supplied in raw.fitTags", () => {
    expect(
      productFitTags({ title: "Trousers", description: "", raw: { fitTags: ["Wide-Leg"] } }),
    ).toEqual(["wide-leg"]);
  });
});

describe("scoreFit", () => {
  it("ranks an A-line skirt above a pencil skirt for a pear shape, and says why", () => {
    const aLine = scoreFit(deriveFitTags("A-Line Midi Skirt"), { shape: "pear" });
    const pencil = scoreFit(deriveFitTags("Pencil Skirt"), { shape: "pear" });
    expect(aLine.score).toBeGreaterThan(0);
    expect(pencil.score).toBeLessThan(0);
    expect(aLine.reasons[0]).toMatch(/A line cut: helps balance your hips/);
  });
  it("reverses for an hourglass, where a pencil skirt follows the waist", () => {
    expect(scoreFit(["pencil"], { shape: "hourglass" }).score).toBeGreaterThan(0);
  });
  it("applies height: cropped suits petite, maxi suits tall", () => {
    expect(scoreFit(["cropped"], { heightBand: "petite" }).score).toBeGreaterThan(0);
    expect(scoreFit(["maxi"], { heightBand: "petite" }).score).toBeLessThan(0);
    expect(scoreFit(["maxi"], { heightBand: "tall" }).score).toBeGreaterThan(0);
  });
  it("is neutral when the cut is unknown or there is no profile", () => {
    expect(scoreFit([], { shape: "pear" }).score).toBe(0);
    expect(scoreFit(["wrap"], null).score).toBe(0);
    expect(scoreFit(["wrap"], {}).score).toBe(0);
  });
  it("is bounded so it can reorder but not override category matching (base 8)", () => {
    const many = scoreFit(
      ["a-line", "fit-and-flare", "wrap", "bootcut", "wide-leg", "high-rise", "structured"],
      { shape: "pear", heightBand: "petite", fitPreference: "fitted" },
    );
    expect(many.score).toBeLessThanOrEqual(MAX_FIT_BOOST);
    expect(MAX_FIT_BOOST).toBeLessThan(8);
  });
});

describe("guidelines and mentor prompt", () => {
  it("gives advice lines for each known trait", () => {
    const lines = fitGuidelines({ shape: "pear", heightBand: "petite" });
    expect(lines.join(" ")).toMatch(/A-line/);
    expect(lines.join(" ")).toMatch(/5'4"/);
  });
  it("adds nothing to the prompt without a profile", () => {
    expect(formatFitForPrompt(null)).toBe("");
    expect(formatFitForPrompt({})).toBe("");
  });
  it("tells the mentor the shape and forbids talk of weight or flaws", () => {
    const text = formatFitForPrompt({ shape: "apple", fitPreference: "relaxed" });
    expect(text).toMatch(/Apple \(oval\)/);
    expect(text).toMatch(/prefers a relaxed fit/);
    expect(text).toMatch(/never about weight, flaws/);
  });
});

describe("fit named in chat", () => {
  it("finds a shape, height band or fit preference in the message", () => {
    expect(detectFitMention("what suits a pear shape")).toEqual({ shape: "pear" });
    expect(detectFitMention("petite options please")).toEqual({ heightBand: "petite" });
    expect(detectFitMention("dresses for an hourglass figure")?.shape).toBe("hourglass");
    expect(detectFitMention("I have an inverted triangle body")?.shape).toBe("inverted_triangle");
    expect(detectFitMention("oversized or tailored fit")?.fitPreference).toBe("relaxed");
  });
  it("ignores messages with no fit words, including fruit-free look-alikes", () => {
    expect(detectFitMention("show me party dresses")).toBeNull();
    expect(detectFitMention("an apple green scarf")).toBeNull();
    expect(detectFitMention("that is a tall order")).toBeNull();
  });
  it("lets a shape named in chat win over the saved one, keeping the rest", () => {
    expect(mergeFit({ shape: "hourglass", heightBand: "tall" }, { shape: "pear" })).toMatchObject({
      shape: "pear",
      heightBand: "tall",
    });
  });
  it("puts the mention on the retrieval plan", () => {
    const plan = buildRetrievalPlan("what suits a pear shape", false, []);
    expect(plan.fit).toEqual({ shape: "pear" });
    expect(plan.intent).toBe("general");
    expect(plan.needsFollowUp).toBeFalsy();
  });
});

describe("detectAnchorCategory matches whole words", () => {
  it("no longer finds 'hat' in 'what', 'tee' in 'meet' or 'top' in 'stop'", () => {
    expect(detectAnchorCategory("what suits a pear shape")).toBe("unknown");
    expect(detectAnchorCategory("let's meet and stop there")).toBe("unknown");
  });
  it("still finds real garments, singular and plural", () => {
    expect(detectAnchorCategory("show me a hat")).toBe("accessory");
    expect(detectAnchorCategory("party dresses")).toBe("dress");
    expect(detectAnchorCategory("white sneakers")).toBe("shoes");
    expect(detectAnchorCategory("a t-shirt")).toBe("top");
  });
});

describe("valuesFromInput", () => {
  it("works the shape out from measurements and records where it came from", () => {
    const v = valuesFromInput({ measurements: m(34, 28, 40), heightCm: 160.4 });
    expect(v).toMatchObject({ shape: "pear", source: "measurements", heightCm: 160 });
  });
  it("lets the shopper's own choice win over the measurements", () => {
    const v = valuesFromInput({ shape: "rectangle", measurements: m(34, 28, 40) });
    expect(v).toMatchObject({ shape: "rectangle", source: "manual" });
  });
  it("leaves the shape unknown when there is nothing to go on", () => {
    expect(valuesFromInput({ fitPreference: "relaxed" }).shape).toBeNull();
  });
});
