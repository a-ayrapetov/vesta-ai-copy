/** One thing on the rail: a product from a store, or a piece the shopper owns. */
export interface Item {
  id: string;
  /** The store search's own id, used for "more like this". Missing on the shopper's own pieces. */
  gid?: string;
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
export interface Turn { ask: string; hasPhoto?: boolean; reply: string; rails: Rail[] }

export interface ChatRequest {
  message: string;
  chatId?: string;
  /** A photo of a garment, as a data URL. */
  photo?: string;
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
