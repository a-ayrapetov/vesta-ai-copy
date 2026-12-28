/** One thing on the rail: a product from a store, or a piece the shopper owns. */
export interface Item {
  id: string;
  /** The store search's own id, used for "more like this". Missing on the shopper's own pieces. */
  gid?: string;
  /** Catalog identifiers are scoped to the seller. Keep the product id for existing links. */
  variantId?: string;
  sellerId?: string;
  /** Shop matched this size to the exact displayed listing. A legacy size array alone cannot prove this. */
  listedSize?: string;
  /** Color option on this particular merchant offer. A product title can describe another variant. */
  listedColor?: string;
  name: string;
  image: string;
  images: string[];
  /** Missing on the shopper's own pieces. */
  url?: string;
  store?: string;
  priceCents?: number;
  currency?: string;
  sizes: string[];
  rating?: { value: number; count: number };
  about: string;
  /** Why this cut suits the shopper's fit profile, when one is known. */
  fitNote?: string;
  owned?: boolean;
}

export interface Rail { label: string; items: Item[] }

/** One question and its answer. */
export interface Turn {
  ask: string;
  reply: string;
  rails: Rail[];
  /** What the AI noted about a photo sent with this question. The photo itself is not kept. */
  seen?: string;
  /** That photo showed the shopper, so it can be used to try clothes on. */
  you?: boolean;
  /** They asked to see an earlier answer's pieces again: how many answers back from the last one, 0 for the last. */
  again?: number;
}

export interface ChatRequest {
  message: string;
  chatId?: string;
  /** A photo of the shopper or of a garment, as a data URL. */
  photo?: string;
  /** A selected person is either a clothing reference or the shopper. Neither photo goes to a store. */
  photoIntent?: "look" | "me";
  /** Ask about a piece in the wardrobe. */
  wardrobeId?: string;
}

/** What POST /api/chat streams, one JSON object per line. */
export type ChatEvent =
  | { step: "looking"; labels: string[] }
  | ({ step: "done"; chatId: string } & Turn)
  | { step: "error"; message: string };

export interface ChatSummary { id: string; title: string; updatedAt: number }
export interface Idea { title: string; ask: string; items: Item[] }
