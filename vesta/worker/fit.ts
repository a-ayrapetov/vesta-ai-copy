/**
 * Fit styling: turns a fit profile into (1) plain guidelines the shopper and the
 * mentor prompt can read and (2) a score for how well a product's cut suits it.
 *
 * Deterministic on purpose: no AI call, no tokens, same answer every time, and
 * every recommendation can say why. The pairings are standard stylist
 * conventions (balance the wider half, mark or skim the waist, keep lengths in
 * proportion to height). They are suggestions, never rules about what anyone
 * "should" wear, and the copy says so.
 */
import { classifyShape, heightBandFor, HEIGHT_BAND_LABELS, SHAPE_LABELS, SHAPE_SUMMARIES, type BodyProfileInput, type BodyShape, type FitContext, type FitPreference, type HeightBand, type ProfileAudience, type VerticalProportion } from "../shared/bodyProfile";

/** Cut words we can recognise in a product title or description. */
const FIT_TAG_PATTERNS: Record<string, RegExp> = {
  "v-neck": /\bv[- ]?neck/i,
  "scoop-neck": /\bscoop[- ]?neck/i,
  "boat-neck": /\b(boat|bateau)[- ]?neck/i,
  "crew-neck": /\bcrew(?:[- ]?neck)?\b/i,
  "off-shoulder": /\boff[- ](?:the[- ])?shoulder/i,
  wrap: /\bwrap\b/i,
  peplum: /\bpeplum\b/i,
  belted: /\b(belted|tie[- ]waist|waist tie)\b/i,
  empire: /\bempire\b/i,
  "a-line": /\ba[- ]line\b/i,
  "fit-and-flare": /\bfit[- ](?:and|&)[- ]flare\b/i,
  sheath: /\bsheath\b/i,
  shift: /\bshift\b/i,
  bodycon: /\bbody[- ]?con\b/i,
  pencil: /\bpencil\b/i,
  pleated: /\bpleat(?:ed|s)?\b/i,
  "high-rise": /\bhigh[- ](?:rise|waist(?:ed)?)\b/i,
  "mid-rise": /\bmid[- ]rise\b/i,
  "low-rise": /\blow[- ]rise\b/i,
  "straight-leg": /\bstraight(?:[- ]leg)?\b/i,
  "wide-leg": /\b(wide[- ]leg|palazzo|culottes?)\b/i,
  bootcut: /\bboot[- ]?cut\b/i,
  flare: /\bflared?\b/i,
  skinny: /\bskinny\b/i,
  slim: /\bslim\b/i,
  tapered: /\btapered?\b/i,
  structured: /\b(structured|tailored|padded shoulder)/i,
  fitted: /\b(fitted|form[- ]fitting)\b/i,
  relaxed: /\b(relaxed|oversized|loose|slouchy|boxy)\b/i,
  cropped: /\bcrop(?:ped)?\b/i,
  longline: /\b(longline|long[- ]line|duster)\b/i,
  mini: /\bmini\b/i,
  midi: /\bmidi\b/i,
  maxi: /\bmaxi\b/i,
  "petite-range": /\bpetite\b/i,
  "tall-range": /\btall\b/i,
  "plus-range": /\b(plus[- ]size|curve|big (?:and|&) tall)\b/i,
};

export const FIT_TAGS = Object.keys(FIT_TAG_PATTERNS);

/** Cut tags found in free text (title + description). */
export function deriveFitTags(text: string): string[] {
  const tags: string[] = [];
  for (const [tag, pattern] of Object.entries(FIT_TAG_PATTERNS)) {
    if (pattern.test(text)) tags.push(tag);
  }
  // "fit and flare" contains "flare": keep the more specific tag only
  if (tags.includes("fit-and-flare")) return tags.filter((t) => t !== "flare");
  return tags;
}

interface Rule {
  /** Cuts that work with this trait. */
  favor: string[];
  /** Cuts that work against the same goal; ranked lower, never hidden. */
  soften: string[];
  /** The goal, as a sentence fragment: "they ___". */
  goal: string;
  /** The same for trousers, where the first one is about the shoulders. */
  below?: string;
  /** One line of advice per garment group, shown in the UI and given to the mentor. */
  advice: string[];
}

const SHAPE_RULES: Record<BodyShape, Rule> = {
  pear: {
    favor: ["a-line", "fit-and-flare", "wrap", "bootcut", "wide-leg", "straight-leg", "high-rise", "structured", "boat-neck", "off-shoulder", "cropped", "belted"],
    soften: ["skinny", "pencil", "tapered", "low-rise", "longline"],
    goal: "balance your hips with your shoulders and show your waist",
    advice: [
      "Tops and jackets: structure or detail at the shoulder (tailored blazers, boat necks) balances the hips.",
      "Bottoms: A-line skirts and straight, bootcut or wide legs fall cleanly from the hip. A high rise marks the waist.",
      "Dresses: wrap, A-line and fit-and-flare shapes follow the waist and skim the hips.",
    ],
  },
  inverted_triangle: {
    favor: ["v-neck", "scoop-neck", "wrap", "a-line", "fit-and-flare", "pleated", "wide-leg", "flare", "bootcut", "straight-leg", "peplum"],
    soften: ["boat-neck", "off-shoulder", "structured", "skinny", "pencil"],
    goal: "add shape below the waist and soften the shoulder line",
    advice: [
      "Tops: V and scoop necks break up the shoulder line. Keep shoulders soft rather than padded.",
      "Bottoms: pleats, A-line skirts and wide or flared legs add volume where it balances you.",
      "Dresses: fit-and-flare and A-line shapes even out top and bottom.",
    ],
  },
  rectangle: {
    favor: ["belted", "wrap", "peplum", "fit-and-flare", "a-line", "pleated", "high-rise", "structured", "empire", "flare"],
    soften: ["shift", "relaxed"],
    goal: "create a waist and add curve",
    advice: [
      "Tops and jackets: belts, wraps and peplums create a waist. Tailored pieces add shape.",
      "Bottoms: a high rise plus pleats or a flare gives the hip line some curve.",
      "Dresses: wrap, belted and fit-and-flare cuts define the middle.",
    ],
  },
  hourglass: {
    favor: ["wrap", "belted", "fitted", "high-rise", "pencil", "sheath", "bodycon", "fit-and-flare", "v-neck", "structured", "straight-leg", "bootcut"],
    soften: ["shift", "relaxed", "empire", "low-rise"],
    goal: "follow your waist instead of hiding it",
    advice: [
      "Tops: fitted and wrap styles follow your waist. V necks work well.",
      "Bottoms: high-rise cuts sit at the narrowest point; pencil skirts and straight or bootcut legs follow the hip.",
      "Dresses: wrap, sheath and belted cuts keep the proportion you already have.",
    ],
  },
  apple: {
    favor: ["v-neck", "empire", "a-line", "wrap", "shift", "straight-leg", "bootcut", "longline", "relaxed", "mid-rise", "high-rise"],
    soften: ["cropped", "bodycon", "peplum", "low-rise"],
    goal: "lengthen the torso and skim the midsection",
    advice: [
      "Tops: V necks and longer lengths draw a long line down the torso.",
      "Bottoms: straight or bootcut legs with a comfortable mid or high rise keep the line smooth.",
      "Dresses: empire, A-line, wrap and shift cuts skim the middle instead of clinging.",
    ],
  },
};

/** The same shapes in men's cuts. */
const MENS_SHAPE_RULES: Record<BodyShape, Rule> = {
  inverted_triangle: {
    favor: ["v-neck", "crew-neck", "straight-leg", "relaxed", "bootcut", "mid-rise"],
    soften: ["skinny", "structured"],
    goal: "balance your shoulders",
    below: "match the width up top",
    advice: ["Shirts and jackets: soft shoulders and a straight body. Skip the padding.", "Trousers: straight, relaxed or bootcut legs match the width up top."],
  },
  rectangle: {
    favor: ["structured", "slim", "tapered", "straight-leg", "cropped"],
    soften: ["relaxed", "longline"],
    goal: "add shape at the shoulders",
    below: "keep the line clean",
    advice: ["Shirts and jackets: structured shoulders, chest pockets and layers add shape up top. Trucker jackets and overshirts work well.", "Trousers: straight or lightly tapered legs keep the line clean."],
  },
  pear: {
    favor: ["structured", "crew-neck", "straight-leg", "bootcut"],
    soften: ["skinny", "tapered"],
    goal: "bring the eye up to your shoulders",
    below: "fall cleanly from the hip",
    advice: ["Shirts and jackets: structure at the shoulder, lighter colors and detail on top.", "Trousers: straight or bootcut legs in darker colors fall cleanly from the hip."],
  },
  apple: {
    favor: ["v-neck", "structured", "straight-leg", "mid-rise", "longline"],
    soften: ["skinny", "slim", "cropped"],
    goal: "draw one long, straight line",
    advice: ["Shirts and jackets: V necks and open layers draw a long line. Let shirts hang straight from the shoulder.", "Trousers: a mid rise and straight legs sit well and fall clean."],
  },
  hourglass: {
    favor: ["fitted", "slim", "structured", "straight-leg"],
    soften: ["relaxed"],
    goal: "follow your shape",
    advice: ["Shirts and jackets: darted shirts and tailored jackets follow your shape.", "Trousers: straight or slim legs with room at the thigh."],
  },
};
const MENS_HEIGHT_ADVICE: Partial<Record<HeightBand, string[]>> = {
  petite: ["Height: shorter jackets, trousers that just touch the shoe and one color from top to toe make a longer line."],
  tall: ["Height: longer shirts and coats sit where they should. Tall ranges add length in the leg, sleeve and body."],
};

const HEIGHT_RULES: Partial<Record<HeightBand, Rule>> = {
  petite: {
    favor: ["petite-range", "cropped", "high-rise", "mini", "slim", "straight-leg", "fitted", "v-neck"],
    soften: ["maxi", "longline", "relaxed", "tall-range"],
    goal: "keep lengths in proportion to a shorter frame",
    advice: [
      "Height: shorter hems, cropped jackets and a high rise keep your legs looking long. Petite ranges are cut for 5'4\" (163 cm) and under.",
    ],
  },
  tall: {
    favor: ["tall-range", "maxi", "midi", "longline", "wide-leg", "flare"],
    soften: ["cropped", "mini", "petite-range"],
    goal: "use length a taller frame carries well",
    advice: [
      "Height: longer hems, longline layers and wide legs sit where they were designed to. Tall ranges add length in the leg, sleeve and torso.",
    ],
  },
};

const PROPORTION_RULES: Partial<Record<VerticalProportion, Rule>> = {
  long_torso: {
    favor: ["high-rise", "cropped", "belted"],
    soften: ["low-rise", "longline"],
    goal: "raise the waistline to lengthen the leg",
    advice: ["Proportion: a high rise and shorter tops raise your waistline and lengthen the leg."],
  },
  long_legs: {
    favor: ["mid-rise", "longline", "midi"],
    soften: ["cropped"],
    goal: "give the torso some length",
    advice: ["Proportion: mid-rise bottoms and longer tops give your torso more length."],
  },
};

const PREFERENCE_RULES: Partial<Record<FitPreference, Rule>> = {
  fitted: {
    favor: ["fitted", "slim", "structured", "bodycon", "sheath", "pencil"],
    soften: ["relaxed"],
    goal: "match the closer fit you prefer",
    advice: [],
  },
  relaxed: {
    favor: ["relaxed", "wide-leg", "shift", "longline"],
    soften: ["bodycon", "skinny", "fitted"],
    goal: "match the easier fit you prefer",
    advice: [],
  },
};

/** Said to nobody, only used for sorting: room comes before every other idea about cuts. */
const ROOM: Rule = { favor: ["plus-range", "relaxed", "straight-leg"], soften: ["slim", "skinny", "bodycon", "fitted", "tapered", "petite-range"], goal: "give you room to move", advice: [] };

function activeRules(fit: FitContext): Rule[] {
  const rules: Rule[] = fit.large ? [ROOM, ROOM] : [];
  const mens = fit.audience === "masculine";
  if (fit.shape) rules.push((mens ? MENS_SHAPE_RULES : SHAPE_RULES)[fit.shape]);
  const height = fit.heightBand && HEIGHT_RULES[fit.heightBand];
  if (height) rules.push(mens ? { ...height, advice: MENS_HEIGHT_ADVICE[fit.heightBand!]! } : height);
  if (fit.verticalProportion && PROPORTION_RULES[fit.verticalProportion]) {
    rules.push(PROPORTION_RULES[fit.verticalProportion]!);
  }
  if (fit.fitPreference && PREFERENCE_RULES[fit.fitPreference]) {
    rules.push(PREFERENCE_RULES[fit.fitPreference]!);
  }
  return rules;
}

export function hasFitSignal(fit: FitContext | null | undefined): fit is FitContext {
  return Boolean(fit && activeRules(fit).length > 0);
}

/** Advice lines for the profile page and the mentor prompt. */
export function fitGuidelines(fit: FitContext): string[] {
  return activeRules(fit).flatMap((r) => r.advice);
}

const pretty = (tag: string) => tag.replace(/-range$/, " range").replace(/-/g, " ");

export interface FitScore {
  /** Positive = suits the profile. Bounded so it reorders, never overrides, category and audience. */
  score: number;
  /** Shopper-facing reasons, strongest first. Empty when nothing about the cut is known. */
  reasons: string[];
  matched: string[];
  softened: string[];
}

export const MAX_FIT_BOOST = 6;

/** How well a set of cut tags suits a profile. */
export function scoreFit(tags: string[], fit: FitContext | null | undefined, trousers = false): FitScore {
  const empty: FitScore = { score: 0, reasons: [], matched: [], softened: [] };
  if (!hasFitSignal(fit) || tags.length === 0) return empty;

  let score = 0;
  const matched = new Set<string>();
  const softened = new Set<string>();
  const reasons: string[] = [];

  for (const rule of activeRules(fit)) {
    const hits = tags.filter((t) => rule.favor.includes(t));
    const misses = tags.filter((t) => rule.soften.includes(t));
    hits.forEach((t) => matched.add(t));
    misses.forEach((t) => softened.add(t));
    score += hits.length * 2 - misses.length * 2;
    if (hits.length > 0) {
      const cuts = hits.slice(0, 2).map(pretty).join(" and ");
      reasons.push(`${cuts[0].toUpperCase()}${cuts.slice(1)} cut${hits.length > 1 ? "s" : ""}: ${hits.length > 1 ? "they help" : "helps"} ${(trousers && rule.below) || rule.goal}.`);
    }
  }

  return {
    score: Math.max(-MAX_FIT_BOOST, Math.min(MAX_FIT_BOOST, score)),
    reasons,
    matched: Array.from(matched),
    softened: Array.from(softened),
  };
}

const SHAPE_MENTIONS: [BodyShape, RegExp][] = [
  ["inverted_triangle", /\binverted[- ]triangle\b/i],
  ["hourglass", /\bhour[- ]?glass\b/i],
  ["pear", /\b(pear|triangle)[- ](?:shaped?|body|figure)\b|\bpear\b/i],
  ["apple", /\b(apple|oval)[- ](?:shaped?|body|figure)\b/i],
  ["rectangle", /\b(rectangle|rectangular|straight|athletic)[- ](?:shaped?|body|figure|build)\b/i],
];

/**
 * A shape or height the shopper names in chat ("what suits a pear shape?",
 * "petite options"). Used for that conversation when no profile is saved.
 */
export function detectFitMention(text: string): FitContext | null {
  const fit: FitContext = {};
  for (const [shape, pattern] of SHAPE_MENTIONS) {
    if (pattern.test(text)) {
      fit.shape = shape;
      break;
    }
  }
  if (/\bpetite\b/i.test(text)) fit.heightBand = "petite";
  else if (/\btall\b(?! order)/i.test(text)) fit.heightBand = "tall";
  if (/\b(oversized|relaxed fit|loose fit)\b/i.test(text)) fit.fitPreference = "relaxed";
  else if (/\b(tailored fit|fitted|slim fit)\b/i.test(text)) fit.fitPreference = "fitted";
  return hasFitSignal(fit) ? fit : null;
}

/** What the shopper names in this chat wins for this chat; the saved profile fills the rest. */
export function mergeFit(
  saved: FitContext | null | undefined,
  mentioned: FitContext | null | undefined,
): FitContext | null {
  const merged: FitContext = {
    ...((mentioned?.audience ?? saved?.audience) ? { audience: mentioned?.audience ?? saved?.audience } : {}),
    shape: mentioned?.shape ?? saved?.shape ?? null,
    heightBand: mentioned?.heightBand ?? saved?.heightBand ?? null,
    verticalProportion: saved?.verticalProportion ?? null,
    ...(saved?.large ? { large: true } : {}),
    fitPreference: mentioned?.fitPreference ?? saved?.fitPreference ?? null,
  };
  return hasFitSignal(merged) ? merged : null;
}


// ---------- a profile, as the stylist and the My fit page see it. No server in it: the phone works it out itself ----------

export function fitContext(p: BodyProfileInput | null): { fit: FitContext | null; audience: ProfileAudience } {
  if (!p) return { fit: null, audience: "any" };
  const audience = p.audience ?? "any", { bust = 0, waist = 0, hips = 0 } = p.measurements ?? {};
  // Where the ranges of most stores end: a man's 48 inch chest or 42 inch waist, a woman's US 16
  const large = audience === "masculine" ? bust >= 122 || waist >= 107 : waist >= 89 || hips >= 114;
  // The rules for shapes were made with women's numbers; a man whose waist nearly equals his chest is no rectangle
  const full = audience === "masculine" && bust > 0 && hips > 0 && waist >= 0.9 * Math.max(bust, hips);
  return {
    audience,
    fit: { audience, large, shape: p.shape ?? (full ? "apple" : classifyShape(p.measurements ?? {})), heightBand: heightBandFor(p.heightCm, audience), verticalProportion: p.verticalProportion ?? null, fitPreference: p.fitPreference ?? null },
  };
}

/** The profile as the My fit page shows it. */
export function fitView(p: BodyProfileInput | null) {
  if (!p) return null;
  const { fit } = fitContext(p);
  return {
    ...p,
    shapeFound: fit!.shape ?? null,
    shapeLabel: fit!.shape ? SHAPE_LABELS[fit!.shape] : null,
    shapeSummary: fit!.shape ? SHAPE_SUMMARIES[fit!.shape] : null,
    heightLabel: fit!.heightBand ? HEIGHT_BAND_LABELS[fit!.heightBand] : null,
    advice: fitGuidelines(fit!),
  };
}
export type FitView = NonNullable<ReturnType<typeof fitView>>;
