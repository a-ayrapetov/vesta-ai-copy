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
  /** Set by every deploy, so it can tell when the new version is the one that answers. */
  BUILD?: string;
  /** Workers AI models, best first; prices are in ai.ts. */
  AI_MODELS?: string;
  /** Account-local Cloudflare gateway with Workers AI Unified Billing. */
  AI_GATEWAY?: string;
  /** The most AI may cost in a day, for the whole site. After that chat goes on without AI. */
  AI_DOLLARS_PER_DAY?: string;
  /** Pictures of a shopper one internet address may ask for in a day. 40 when not set. */
  PICTURES_PER_ADDRESS?: string;
  /** Only the exact value on permits shoppers to start local-only sessions from the storefront. */
  VISITOR_MODE?: string;
  /** Set for a single local visitor request by the Worker, never taken from the client. */
  visitLimits?: import("./data").VisitLimits;
  /** Only a fitting request sets this. Leave time to deliver the result before the phone times out. */
  fittingDeadline?: number;
  /** Only a drawing's reviewers can use the allowance already held for it. */
  reserveReview?: (maximum: number) => ReturnType<typeof import("./data").reserveAI>;
}

/** An answer with a status and a message written for the shopper. */
export class HttpError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}
