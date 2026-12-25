/**
 * Affiliate catalog search — reuses FashionQueryPlan scoring ideas from DeepFashion.
 * Prefer these rows in chat; fall back to DeepFashion when empty.
 * M3.5: no silent general / audience-only fill for focused intents.
 */

import type { Product } from "@shared/schema";
import type { FashionOutfit } from "../../client/src/lib/types";
import {
  FashionQueryPlan,
  FashionAudience,
  GarmentCategory,
} from "./fashionIntent";
import type { MatchQuality } from "./deepFashion";
import { storage } from "../storage";
import type { FitContext, ProfileAudience } from "@shared/bodyProfile";
import { hasFitSignal, productFitTags, scoreFit } from "./fitStyling";

function productMatchesAudience(
  productAudience: string,
  planAudience: FashionAudience
): boolean {
  if (planAudience === "any") return true;
  if (productAudience === "any" || productAudience === "unknown") return true;
  return productAudience === planAudience;
}

export function productToOutfit(product: Product, fitNote?: string): FashionOutfit {
  return {
    ...(fitNote ? { fitNote } : {}),
    id: `product-${product.id}`,
    name: product.title,
    description: product.description || product.title,
    imageUrl: product.imageUrl,
    productId: product.id,
    affiliateUrl: product.affiliateUrl,
    priceCents: product.priceCents ?? undefined,
    currency: product.currency,
    merchant: product.merchant,
    source: "affiliate",
  };
}

function scoreProduct(product: Product, plan: FashionQueryPlan): number {
  if (!productMatchesAudience(product.audience, plan.audience || "any")) {
    return -1;
  }

  let score = 0;
  const category = (product.category || "unknown") as GarmentCategory;
  const colors = (product.colors || []).map((c) => c.toLowerCase());
  const styles = (product.styleTags || []).map((s) => s.toLowerCase());
  const haystack = `${product.title} ${product.description}`.toLowerCase();

  if (plan.intent === "combine") {
    if (!plan.targetCategories.includes(category)) return -1;
    score += 8;
    if (category === "bottom") score += 2;
  } else if (plan.intent === "similar") {
    const want = plan.targetCategories[0] || plan.anchorGarment;
    if (want === "unknown") {
      score += 1;
    } else if (category === want) {
      score += 8;
    } else {
      return -1;
    }
  } else if (plan.intent === "browse") {
    const want = plan.targetCategories[0] || plan.anchorGarment;
    if (want === "unknown" || category !== want) return -1;
    score += 8;
  } else if (plan.intent === "color") {
    for (const c of plan.colors) {
      if (colors.includes(c) || haystack.includes(c)) score += 5;
    }
    if (score === 0) return -1;
  } else if (plan.intent === "style") {
    for (const s of plan.styleTags) {
      if (styles.includes(s) || haystack.includes(s)) score += 4;
    }
    if (score === 0) return -1;
  } else {
    score += 1;
  }

  if (plan.intent !== "color") {
    for (const c of plan.colors) {
      if (colors.includes(c) || haystack.includes(c)) score += 3;
    }
  }
  if (plan.intent !== "style") {
    for (const s of plan.styleTags) {
      if (styles.includes(s) || haystack.includes(s)) score += 2;
    }
  }

  return score;
}

export interface AffiliateSearchResult {
  outfits: FashionOutfit[];
  match: MatchQuality;
  categories: GarmentCategory[];
}

/**
 * Intent-aware affiliate search.
 * Combine/similar may drop color/style boosts once; never collapse to general.
 * Color with no hits → empty (palette JSON still shown by mentor).
 */
export async function searchAffiliateCatalogDetailed(
  plan: FashionQueryPlan,
  limit = 4
): Promise<AffiliateSearchResult> {
  try {
    const pool = await storage.listProducts({
      audience: plan.audience === "any" ? undefined : plan.audience,
      limit: 200,
      offset: 0,
    });

    if (pool.length === 0) {
      return { outfits: [], match: "empty", categories: [] };
    }

    // ADDED: with a fit profile, cuts that suit it rank higher inside whatever the
    // plan already allows. The boost is only added to products that passed the
    // plan (score > 0), so it can never pull in a wrong category or audience.
    const fitNotes = new Map<number, string>();
    // CHANGED: once at least one allowed product suits the profile, only suiting cuts are
    // shown, the same rule as /api/body-profile/recommendations. A cut that works against
    // the profile, or one whose cut is unknown, appears only when nothing suits.
    const rank = (p: FashionQueryPlan) => {
      const scored = pool
        .map((product) => {
          const base = scoreProduct(product, p);
          if (base <= 0 || !hasFitSignal(plan.fit)) return { product, score: base, suits: false };
          const fit = scoreFit(productFitTags(product), plan.fit);
          const suits = fit.score > 0 && Boolean(fit.reasons[0]);
          if (suits) fitNotes.set(product.id, fit.reasons[0]);
          return { product, score: Math.max(base + fit.score, 0.5), suits };
        })
        .filter((x) => x.score > 0);
      const suiting = scored.filter((x) => x.suits);
      return (suiting.length > 0 ? suiting : scored)
        .sort((a, b) => b.score - a.score)
        .slice(0, limit)
        .map((x) => x.product);
    };

    let picks = rank(plan);
    let match: MatchQuality = picks.length > 0 ? "strict" : "empty";

    if (
      picks.length === 0 &&
      (plan.intent === "combine" || plan.intent === "similar") &&
      (plan.colors.length > 0 || plan.styleTags.length > 0)
    ) {
      picks = rank({ ...plan, colors: [], styleTags: [] });
      if (picks.length > 0) match = "broadened";
    }

    if (plan.intent === "browse" && picks.length < limit) {
      const extra = rank({ ...plan, colors: [], styleTags: [] });
      const seen = new Set(picks.map((p) => p.id));
      for (const product of extra) {
        if (picks.length >= limit) break;
        if (!seen.has(product.id)) {
          picks.push(product);
          seen.add(product.id);
          if (plan.styleTags.length > 0 || plan.colors.length > 0) {
            match = "broadened";
          }
        }
      }
    }

    if (picks.length === 0) {
      return { outfits: [], match: "empty", categories: [] };
    }

    return {
      outfits: picks.map((p) => productToOutfit(p, fitNotes.get(p.id))),
      match,
      categories: picks.map((p) => (p.category || "unknown") as GarmentCategory),
    };
  } catch (err) {
    console.error("Affiliate catalog search failed:", err);
    return { outfits: [], match: "empty", categories: [] };
  }
}

export type OutfitSource = "affiliate" | "deepfashion" | "none";

/** Catalog first, DeepFashion second — shared by chat + local fallback. */
export async function resolveOutfitSuggestions(
  plan: FashionQueryPlan,
  limit: number,
  deepFashionSearch: (
    plan: FashionQueryPlan,
    limit: number
  ) => { outfits: FashionOutfit[]; match: MatchQuality; categories: GarmentCategory[] }
): Promise<{
  outfits: FashionOutfit[];
  source: OutfitSource;
  match: MatchQuality;
  categories: GarmentCategory[];
}> {
  const affiliate = await searchAffiliateCatalogDetailed(plan, limit);
  const deep = deepFashionSearch(plan, limit);

  if (plan.intent === "browse") {
    const outfits: FashionOutfit[] = [...affiliate.outfits];
    const seen = new Set(outfits.map((o) => o.id));
    // CHANGED: fit-ranked catalog picks are not padded with DeepFashion photos, which carry
    // no cut tags and so no fit reason.
    const fitRanked = hasFitSignal(plan.fit) && affiliate.outfits.some((o) => o.fitNote);
    for (const item of fitRanked ? [] : deep.outfits) {
      if (outfits.length >= limit) break;
      if (!seen.has(item.id)) {
        outfits.push(item);
        seen.add(item.id);
      }
    }
    if (outfits.length > 0) {
      const source: OutfitSource =
        affiliate.outfits.length > 0 && outfits.length > affiliate.outfits.length
          ? "affiliate"
          : affiliate.outfits.length > 0
            ? "affiliate"
            : "deepfashion";
      return {
        outfits: outfits.slice(0, limit),
        source,
        match:
          affiliate.match === "broadened" || deep.match === "broadened"
            ? "broadened"
            : outfits.length
              ? "strict"
              : "empty",
        categories: outfits
          .slice(0, limit)
          .map(() => (plan.targetCategories[0] || "unknown") as GarmentCategory),
      };
    }
  } else if (affiliate.outfits.length > 0) {
    return {
      outfits: affiliate.outfits,
      source: "affiliate",
      match: affiliate.match,
      categories: affiliate.categories,
    };
  }

  if (deep.outfits.length > 0) {
    return {
      outfits: deep.outfits,
      source: "deepfashion",
      match: deep.match,
      categories: deep.categories,
    };
  }
  return { outfits: [], source: "none", match: "empty", categories: [] };
}

export interface FitPick extends FashionOutfit {
  category: GarmentCategory;
  /** Every reason this cut suits the profile, strongest first. */
  fitReasons: string[];
  fitTags: string[];
}

/**
 * "Picked for your fit": the catalog ranked by the fit profile alone, no chat
 * needed. Only products whose cut is known to suit the profile are returned, so
 * an empty list means "nothing in the catalog matches yet", not "everything fits".
 * At most three items per garment category unless one category is asked for, so
 * one category cannot fill the page.
 */
export async function recommendForFit(
  fit: FitContext | null | undefined,
  audience: ProfileAudience = "any",
  limit = 12,
  options: { category?: string; perCategory?: number } = {},
): Promise<FitPick[]> {
  if (!hasFitSignal(fit)) return [];
  // One category asked for: show all of it. Otherwise keep the mix varied.
  const perCategory = options.category ? limit : options.perCategory ?? 3;

  const pool: Product[] = [];
  for (let offset = 0; offset < 1000; offset += 100) {
    const page = await storage.listProducts({
      audience: audience === "any" ? undefined : audience,
      category: options.category,
      limit: 100,
      offset,
    });
    pool.push(...page);
    if (page.length < 100) break;
  }

  const ranked = pool
    .map((product) => {
      const fitTags = productFitTags(product);
      return { product, fitTags, fit: scoreFit(fitTags, fit) };
    })
    .filter((x) => x.fit.score > 0)
    .sort((a, b) => b.fit.score - a.fit.score || a.product.id - b.product.id);

  const perCat = new Map<string, number>();
  const picks: FitPick[] = [];
  for (const { product, fitTags, fit: f } of ranked) {
    if (picks.length >= limit) break;
    const category = (product.category || "unknown") as GarmentCategory;
    const used = perCat.get(category) ?? 0;
    if (used >= perCategory) continue;
    perCat.set(category, used + 1);
    picks.push({
      ...productToOutfit(product, f.reasons[0]),
      category,
      fitReasons: f.reasons,
      fitTags,
    });
  }
  return picks;
}

export type { FashionAudience };
