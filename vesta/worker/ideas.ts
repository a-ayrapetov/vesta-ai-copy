/** The looks on the first screen: real store items, refreshed twice a day. */
import type { ProfileAudience } from "../shared/bodyProfile";
import type { Idea } from "../shared/types";
import { keep, recall } from "./data";
import { searchShops } from "./shop";

const FRESH_MS = 12 * 60 * 60_000;
type Look = { title: string; ask: string; queries: string[] };

// EDIT: the looks. Each query is one piece, in the words stores use.
const LOOKS: Record<"feminine" | "masculine", Look[]> = {
  feminine: [
    { title: "Dinner when it's cold out", ask: "An outfit for dinner out in winter", queries: ["satin midi skirt", "fitted cashmere sweater", "long wool coat", "heeled ankle boots"] },
    { title: "First day at the new job", ask: "What do I wear on my first day at an office job?", queries: ["tailored wide leg trousers", "silk blouse", "structured blazer", "leather loafers"] },
    { title: "Loud show, front row", ask: "An outfit for a heavy metal concert", queries: ["vintage band tee", "black leather biker jacket", "black ripped jeans", "platform combat boots"] },
    { title: "Somebody else's wedding", ask: "What do I wear to a wedding as a guest?", queries: ["floral midi wedding guest dress", "strappy block heel sandals", "satin clutch bag", "drop earrings"] },
  ],
  masculine: [
    { title: "Dinner when it's cold out", ask: "An outfit for dinner out in winter for a man", queries: ["merino turtleneck sweater", "wool overcoat", "dark selvedge jeans", "suede chelsea boots"] },
    { title: "First day at the new job", ask: "What does a man wear on his first day at an office job?", queries: ["oxford button down shirt", "unstructured navy blazer", "wool trousers", "leather derby shoes"] },
    { title: "Loud show, front row", ask: "An outfit for a heavy metal concert for a guy", queries: ["metal band t-shirt", "studded leather jacket", "black slim jeans", "combat boots"] },
    { title: "Somebody else's wedding", ask: "What does a man wear to a wedding as a guest?", queries: ["navy two piece suit", "white dress shirt", "knit tie", "brown oxford shoes"] },
  ],
};

async function build(audience: "feminine" | "masculine"): Promise<Idea[]> {
  const ideas: Idea[] = [];
  for (const look of LOOKS[audience]) {
    const found = await Promise.allSettled(look.queries.map((query) => searchShops({ query, audience })));
    const items = found.flatMap((r) => (r.status === "fulfilled" && r.value[0] ? [r.value[0]] : []));
    if (items.length >= 3) ideas.push({ title: look.title, ask: look.ask, items });
  }
  return ideas;
}

export async function getIdeas(db: D1Database, audience: ProfileAudience, later: (work: Promise<unknown>) => void): Promise<Idea[]> {
  const who = audience === "masculine" ? "masculine" : "feminine";
  const name = `ideas:${who}`;
  const refresh = async () => {
    const ideas = await build(who);
    if (ideas.length > 0) await keep(db, name, ideas);
    return ideas;
  };
  const kept = await recall<Idea[]>(db, name);
  if (!kept) return refresh();
  if (kept.age > FRESH_MS) later(refresh()); // old looks now, new ones for the next visitor
  return kept.value;
}
