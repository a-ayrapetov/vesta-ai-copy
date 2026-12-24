export interface Env {
  DB: D1Database;
  PHOTOS: R2Bucket;
  ASSETS: Fetcher;
  AI?: Ai;
  LIMITER?: RateLimit;
  /** The password in the link. Without it the site answers nobody. */
  SITE_KEY?: string;
  /** Signs the visitor cookie. Changing it gives every visitor a fresh, empty account. */
  SESSION_SECRET?: string;
  ANTHROPIC_API_KEY?: string;
  BRAINS?: string;
  CLAUDE_MODEL?: string;
  CLOUDFLARE_MODEL?: string;
  AI_CHATS_PER_DAY?: string;
  SHOP_COUNTRY?: string;
  SHOP_CURRENCY?: string;
}

/** An answer with a status and a message written for the shopper. */
export class HttpError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}
