import type { Express } from "express";
import { createServer, type Server } from "http";
import { storage } from "./storage";
import { z } from "zod";
import { messageSchema } from "@shared/schema";
import { generateFashionResponse } from "./services/fashionAi";
import {
  processVirtualTryOn,
  resolveVtoProvider,
  hostedVtoConfigured,
  TryOnInputError,
} from "./services/virtualTryOn";
import { getDeepFashionRecommendations, getDeepFashionOutfits } from "./services/deepFashion";
import { chatRequestSchema, imageDataSchema, parseLimit, sanitizeClickSource } from "./validation";
import { decodeBase64Image, inspectImage } from "./services/imageCheck";
import { bodyProfileInputSchema, PROFILE_AUDIENCES } from "@shared/bodyProfile";
import {
  analyzeBodyPhoto,
  PhotoAnalysisUnavailableError,
  PhotoNotUsableError,
} from "./services/bodyPhoto";
import {
  rowAudience,
  rowToFit,
  rowToView,
  valuesFromInput,
  valuesFromPhoto,
} from "./services/bodyProfile";
import { recommendForFit } from "./services/catalog";
import { shopPicksForFit } from "./services/stylist";
import { searchShops, shopSearchEnabled } from "./services/shopSearch";
import { createRateLimiter } from "./middleware/rateLimit";
import { isSafeHttpUrl } from "@shared/safeUrl";
import { objectStorage } from "./services/objectStorage";
import { inferCategoryFromTitle, wardrobeObjectKey } from "./services/wardrobe";

const WARDROBE_TAGS = ["casual", "business", "colorful", "festive", "other"] as const;


/**
 * ADDED: rows carry `sessionId`, which is the value of the HttpOnly vesta_sid
 * cookie. Sending it back in JSON handed the cookie to page scripts, the one
 * thing HttpOnly exists to prevent. Every row leaves through this.
 */
function withoutSession<T extends { sessionId?: unknown }>(row: T): Omit<T, "sessionId"> {
  const { sessionId: _secret, ...rest } = row;
  return rest;
}

export async function registerRoutes(app: Express): Promise<Server> {
  // ADDED: requests per minute per client IP on /api/chat. EDIT via CHAT_RATE_LIMIT_PER_MIN.
  // ADDED: try-ons per minute per client IP. EDIT via VTO_RATE_LIMIT_PER_MIN.
  const tryOnLimiter = createRateLimiter({
    windowMs: 60_000,
    max: Number(process.env.VTO_RATE_LIMIT_PER_MIN) || 10,
  });
  // ADDED: wardrobe items one browser may keep. EDIT via WARDROBE_MAX_ITEMS.
  const wardrobeMaxItems = Number(process.env.WARDROBE_MAX_ITEMS) || 200;

  const chatLimiter = createRateLimiter({
    windowMs: 60_000,
    max: Number(process.env.CHAT_RATE_LIMIT_PER_MIN) || 20,
  });

  // Health check for Docker / load balancers
  app.get('/api/health', async (_req, res) => {
    return res.json({
      status: 'ok',
      storageMode: process.env.STORAGE_MODE || 'local',
      pythonServiceConfigured: Boolean(process.env.PYTHON_SERVICE_URL),
      vtoProvider: resolveVtoProvider(),
      vtoHostedConfigured: hostedVtoConfigured(),
    });
  });

  // One real store item for each style on the Trends page (the store search is cached)
  const TREND_SEARCHES = { blazers: "oversized blazer", sustainable: "organic cotton clothing", accessories: "statement necklace" };
  app.get('/api/trends', async (_req, res) => {
    if (!shopSearchEnabled()) return res.json({});
    const found = await Promise.allSettled(Object.values(TREND_SEARCHES).map((query) => searchShops({ query })));
    const items = Object.keys(TREND_SEARCHES).flatMap((key, i) => {
      const result = found[i];
      const item = result.status === "fulfilled" ? result.value[0] : undefined;
      return item ? [[key, { name: item.name, imageUrl: item.imageUrl, link: item.affiliateUrl, merchant: item.merchant }]] : [];
    });
    return res.json(Object.fromEntries(items));
  });

  // Chat endpoint
  app.post('/api/chat', async (req, res) => {
    try {
      // CHANGED: size and type limits (validation.ts), then a per-IP throttle so
      // only valid requests that would reach the paid Claude API are counted.
      const validatedData = chatRequestSchema.parse(req.body);

      const limit = chatLimiter.hit(req.ip || 'unknown');
      if (!limit.allowed) {
        res.setHeader('Retry-After', String(limit.retryAfterSec));
        return res.status(429).json({
          message: `You're sending messages quickly. Try again in ${limit.retryAfterSec} seconds.`,
        });
      }

      const wardrobe = await storage.listWardrobeItems(req.sessionId);
      // ADDED: the shopper's saved fit profile personalises chat without being asked
      const profileRow = await storage.getBodyProfile(req.sessionId);
      const fitProfile = profileRow
        ? { fit: rowToFit(profileRow), audience: rowAudience(profileRow) }
        : null;

      // Process the message with Claude (with or without image)
      const response = await generateFashionResponse(
        validatedData.message,
        validatedData.history || [],
        validatedData.imageData,
        wardrobe,
        fitProfile
      );

      return res.json(response);
    } catch (error) {
      console.error('Error processing chat request:', error);
      if (error instanceof z.ZodError) {
        // CHANGED: lead with the plain reason (e.g. image too large) so the UI can show it
        const reason = error.errors[0]?.message || 'Invalid request data';
        return res.status(400).json({ message: reason, errors: error.errors });
      }
      return res.status(500).json({ message: 'Error processing your request' });
    }
  });

  /**
   * ADDED: fit profile ("use your body, get clothing options").
   * One profile per browser session, like the cart and wardrobe. The body photo
   * is analysed in memory and never stored or logged; only the result is kept.
   */
  // Photo analysis is a paid Claude vision call: its own, tighter throttle.
  const photoLimiter = createRateLimiter({
    windowMs: 60_000,
    max: Number(process.env.BODY_PHOTO_RATE_LIMIT_PER_MIN) || 5,
  });

  app.get('/api/body-profile', async (req, res) => {
    try {
      const row = await storage.getBodyProfile(req.sessionId);
      return res.json({ success: true, profile: row ? rowToView(row) : null });
    } catch (error) {
      console.error('Error loading fit profile:', error);
      return res.status(500).json({ message: 'Error loading fit profile' });
    }
  });

  app.put('/api/body-profile', async (req, res) => {
    try {
      const input = bodyProfileInputSchema.parse(req.body);
      const row = await storage.upsertBodyProfile(req.sessionId, valuesFromInput(input));
      return res.json({ success: true, profile: rowToView(row) });
    } catch (error) {
      if (error instanceof z.ZodError) {
        const first = error.errors[0];
        const field = first?.path.join('.') || 'profile';
        return res.status(400).json({ message: `${field}: ${first?.message || 'invalid value'}`, errors: error.errors });
      }
      console.error('Error saving fit profile:', error);
      return res.status(500).json({ message: 'Error saving fit profile' });
    }
  });

  app.post('/api/body-profile/photo', async (req, res) => {
    try {
      const body = z
        .object({
          imageData: imageDataSchema,
          audience: z.enum(PROFILE_AUDIENCES).optional(),
          heightCm: z.number().min(120).max(230).nullable().optional(),
        })
        .parse(req.body);

      const limit = photoLimiter.hit(req.ip || 'unknown');
      if (!limit.allowed) {
        res.setHeader('Retry-After', String(limit.retryAfterSec));
        return res.status(429).json({
          message: `Too many photo checks. Try again in ${limit.retryAfterSec} seconds.`,
        });
      }

      const result = await analyzeBodyPhoto(body.imageData);
      const existing = await storage.getBodyProfile(req.sessionId);
      const row = await storage.upsertBodyProfile(
        req.sessionId,
        valuesFromPhoto(result, existing, { audience: body.audience, heightCm: body.heightCm }),
      );
      return res.json({ success: true, profile: rowToView(row) });
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: error.errors[0]?.message || 'Invalid photo', errors: error.errors });
      }
      if (error instanceof PhotoNotUsableError) {
        return res.status(422).json({ message: error.message, code: 'photo_not_usable' });
      }
      if (error instanceof PhotoAnalysisUnavailableError) {
        return res.status(503).json({ message: error.message, code: 'photo_analysis_unavailable' });
      }
      // Never log the request body here: it is the shopper's photo
      console.error('Error analysing body photo:', error instanceof Error ? error.message : 'unknown error');
      return res.status(500).json({ message: 'Error analysing the photo' });
    }
  });

  app.delete('/api/body-profile', async (req, res) => {
    try {
      const removed = await storage.deleteBodyProfile(req.sessionId);
      return res.json({ success: true, removed });
    } catch (error) {
      console.error('Error deleting fit profile:', error);
      return res.status(500).json({ message: 'Error deleting fit profile' });
    }
  });

  /** Catalog ranked for the saved profile, each card with the reason its cut suits it. */
  app.get('/api/body-profile/recommendations', async (req, res) => {
    try {
      const row = await storage.getBodyProfile(req.sessionId);
      if (!row) {
        return res.json({ success: true, hasProfile: false, picks: [] });
      }
      const limit = Math.min(Math.max(parseInt(String(req.query.limit || '12'), 10) || 12, 1), 48);
      const category = typeof req.query.category === 'string' ? req.query.category : undefined;
      const picks = shopSearchEnabled()
        ? await shopPicksForFit(rowToFit(row), rowAudience(row), limit, category)
        : await recommendForFit(rowToFit(row), rowAudience(row), limit, { category });
      return res.json({ success: true, hasProfile: true, picks });
    } catch (error) {
      console.error('Error building fit recommendations:', error);
      return res.status(500).json({ message: 'Error building fit recommendations' });
    }
  });

  // Save chat history endpoint
  app.post('/api/chat/history', async (req, res) => {
    try {
      const requestSchema = z.object({
        messages: z.array(messageSchema),
        userId: z.number().optional()
      });

      const validatedData = requestSchema.parse(req.body);
      const localUser = await storage.ensureLocalUser();
      
      const chatHistory = await storage.createChatHistory({
        userId: localUser.id,
        sessionId: req.sessionId, // CHANGED: owned by this browser
        messages: validatedData.messages
      });
      
      return res.json({ 
        success: true,
        chatHistoryId: chatHistory.id 
      });
    } catch (error) {
      console.error('Error saving chat history:', error);
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: 'Invalid chat history data', errors: error.errors });
      }
      return res.status(500).json({ message: 'Error saving chat history' });
    }
  });
  
  // Get chat history by ID
  app.get('/api/chat/history/:id', async (req, res) => {
    try {
      const historyId = parseInt(req.params.id);
      
      if (isNaN(historyId)) {
        return res.status(400).json({ message: 'Invalid chat history ID' });
      }
      
      const chatHistory = await storage.getChatHistory(historyId, req.sessionId);
      
      if (!chatHistory) {
        return res.status(404).json({ message: 'Chat history not found' });
      }
      
      return res.json(withoutSession(chatHistory));
    } catch (error) {
      console.error('Error retrieving chat history:', error);
      return res.status(500).json({ message: 'Error retrieving chat history' });
    }
  });
  
  // Chat histories for this browser. CHANGED: :userId is kept for client
  // compatibility but no longer selects whose chats are returned.
  app.get('/api/chat/histories/:userId', async (req, res) => {
    try {
      const userId = parseInt(req.params.userId);

      if (isNaN(userId)) {
        return res.status(400).json({ message: 'Invalid user ID' });
      }

      const chatHistories = await storage.getChatHistoriesForSession(req.sessionId);
      
      return res.json(chatHistories.map(withoutSession));
    } catch (error) {
      console.error('Error retrieving chat histories:', error);
      return res.status(500).json({ message: 'Error retrieving chat histories' });
    }
  });
  
  // Update chat history
  app.put('/api/chat/history/:id', async (req, res) => {
    try {
      const historyId = parseInt(req.params.id);
      
      if (isNaN(historyId)) {
        return res.status(400).json({ message: 'Invalid chat history ID' });
      }
      
      const requestSchema = z.object({
        messages: z.array(messageSchema)
      });
      
      const validatedData = requestSchema.parse(req.body);
      
      const updatedHistory = await storage.updateChatHistory(
        historyId,
        req.sessionId,
        validatedData.messages
      );
      
      if (!updatedHistory) {
        return res.status(404).json({ message: 'Chat history not found' });
      }
      
      return res.json({ 
        success: true,
        chatHistory: withoutSession(updatedHistory)
      });
    } catch (error) {
      console.error('Error updating chat history:', error);
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: 'Invalid chat history data', errors: error.errors });
      }
      return res.status(500).json({ message: 'Error updating chat history' });
    }
  });

  // Virtual try-on endpoint
  app.post('/api/virtual-try-on', async (req, res) => {
    try {
      // CHANGED: same size and type limits as chat images (was any string up to
      // the 25 MB body limit), and a per-address throttle: in hosted mode every
      // call is billed by the try-on provider.
      const requestSchema = z.object({
        userPhoto: imageDataSchema,
        productImage: imageDataSchema,
        productName: z.string().trim().max(200).optional(),
      });

      const validatedData = requestSchema.parse(req.body);

      const limit = tryOnLimiter.hit(req.ip || 'unknown');
      if (!limit.allowed) {
        res.setHeader('Retry-After', String(limit.retryAfterSec));
        return res.status(429).json({
          message: `Too many try-ons. Try again in ${limit.retryAfterSec} seconds.`,
        });
      }
      
      // Process virtual try-on
      const result = await processVirtualTryOn({
        userPhoto: validatedData.userPhoto,
        productImage: validatedData.productImage,
        productName: validatedData.productName || 'Product',
      });
      
      return res.json(result);
    } catch (error) {
      if (error instanceof z.ZodError) {
        const reason = error.errors[0]?.message || 'Invalid request data';
        return res.status(400).json({ message: reason, errors: error.errors });
      }
      if (error instanceof TryOnInputError) {
        return res.status(400).json({ message: error.message });
      }
      // Message only: the error object can carry the request, which holds photos
      console.error('Error processing virtual try-on:', error instanceof Error ? error.message : error);
      return res.status(500).json({ 
        message: error instanceof Error ? error.message : 'Error processing virtual try-on' 
      });
    }
  });

  // Get fashion recommendations from DeepFashion-MultiModal dataset
  app.get('/api/recommendations', async (req, res) => {
    try {
      const query = req.query.query as string | undefined;
      const limit = parseLimit(req.query.limit, 12, 48); // CHANGED: was unbounded
      
      let outfits;
      if (query) {
        // Get items based on query
        outfits = getDeepFashionOutfits(query, limit);
      } else {
        // Get diverse items from all categories
        outfits = getDeepFashionRecommendations(limit);
      }
      
      return res.json({
        success: true,
        outfits: outfits,
        count: outfits.length
      });
    } catch (error) {
      console.error('Error getting recommendations:', error);
      return res.status(500).json({ 
        message: error instanceof Error ? error.message : 'Error getting recommendations' 
      });
    }
  });

  /**
   * Persisted wardrobe (session-scoped like cart). Uploads go through objectStorage.
   * Items are never shoppable — chat may reference them; catalog remains affiliate-only.
   */
  app.get('/api/wardrobe', async (req, res) => {
    try {
      const items = await storage.listWardrobeItems(req.sessionId);
      return res.json({ success: true, items: items.map(withoutSession) });
    } catch (error) {
      console.error('Error listing wardrobe:', error);
      return res.status(500).json({ message: 'Error listing wardrobe' });
    }
  });

  app.post('/api/wardrobe', async (req, res) => {
    try {
      const body = z
        .object({
          imageData: z.string().min(32),
          title: z.string().trim().min(1).max(120).optional(),
          tag: z.enum(WARDROBE_TAGS).optional(),
          category: z.string().trim().max(40).optional(),
          colors: z.array(z.string().trim().min(1).max(40)).max(8).optional(),
        })
        .parse(req.body);

      const buffer = decodeBase64Image(body.imageData);
      if (buffer.length < 32) {
        return res.status(400).json({ message: 'Image data is empty or invalid' });
      }
      if (buffer.length > 12 * 1024 * 1024) {
        return res.status(400).json({ message: 'Image too large (max 12MB)' });
      }
      // CHANGED: the type used to be whatever the upload said it was ("data:image/..."),
      // so any file could be stored and served from /uploads. The bytes are now
      // decoded; the stored extension and type come from what the file really is.
      const image = await inspectImage(buffer);
      if (!image) {
        return res.status(400).json({ message: 'Please upload a JPEG, PNG, GIF or WebP photo' });
      }
      // ADDED: a ceiling, so one browser cannot fill the disk
      if ((await storage.countWardrobeItems(req.sessionId)) >= wardrobeMaxItems) {
        return res.status(400).json({
          message: `Your wardrobe is full (${wardrobeMaxItems} items). Remove one to add another.`,
        });
      }

      await objectStorage.ensureReady();
      // CHANGED: folder is a hash of the session, not the session cookie value itself
      const key = wardrobeObjectKey(req.sessionId, image.ext);
      const stored = await objectStorage.putObject(key, buffer, image.contentType);

      const title = body.title || `Wardrobe item`;
      const category =
        body.category && body.category !== "unknown"
          ? body.category
          : inferCategoryFromTitle(title);

      try {
        const localUser = await storage.ensureLocalUser();
        const item = await storage.createWardrobeItem({
          sessionId: req.sessionId,
          userId: localUser.id,
          title,
          imageKey: stored.key,
          imageUrl: stored.url,
          category,
          tag: body.tag || "other",
          colors: body.colors || [],
        });

        return res.status(201).json({ success: true, item: withoutSession(item) });
      } catch (dbError) {
        // Avoid orphan files when the DB insert fails after putObject
        try {
          await objectStorage.deleteObject(stored.key);
        } catch (cleanupError) {
          console.error('Error cleaning up wardrobe upload after DB failure:', cleanupError);
        }
        throw dbError;
      }
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: 'Invalid wardrobe upload', errors: error.errors });
      }
      console.error('Error uploading wardrobe item:', error);
      return res.status(500).json({ message: 'Error uploading wardrobe item' });
    }
  });

  app.patch('/api/wardrobe/:id', async (req, res) => {
    try {
      const id = parseInt(req.params.id, 10);
      if (isNaN(id)) {
        return res.status(400).json({ message: 'Invalid wardrobe item id' });
      }

      const body = z
        .object({
          title: z.string().trim().min(1).max(120).optional(),
          tag: z.enum(WARDROBE_TAGS).optional(),
          category: z.string().trim().max(40).optional(),
          colors: z.array(z.string().trim().min(1).max(40)).max(8).optional(),
        })
        .parse(req.body);

      if (
        body.title === undefined &&
        body.tag === undefined &&
        body.category === undefined &&
        body.colors === undefined
      ) {
        return res.status(400).json({ message: 'No wardrobe fields to update' });
      }

      const updated = await storage.updateWardrobeItem(req.sessionId, id, body);
      if (!updated) {
        return res.status(404).json({ message: 'Wardrobe item not found' });
      }
      return res.json({ success: true, item: withoutSession(updated) });
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: 'Invalid wardrobe update', errors: error.errors });
      }
      console.error('Error updating wardrobe item:', error);
      return res.status(500).json({ message: 'Error updating wardrobe item' });
    }
  });

  app.delete('/api/wardrobe/:id', async (req, res) => {
    try {
      const id = parseInt(req.params.id, 10);
      if (isNaN(id)) {
        return res.status(400).json({ message: 'Invalid wardrobe item id' });
      }

      const removed = await storage.deleteWardrobeItem(req.sessionId, id);
      if (!removed) {
        return res.status(404).json({ message: 'Wardrobe item not found' });
      }
      try {
        await objectStorage.deleteObject(removed.imageKey);
      } catch (cleanupError) {
        // Row is already gone; log orphan file for ops rather than failing the client
        console.error('Error deleting wardrobe image file:', cleanupError);
      }
      return res.json({ success: true, item: withoutSession(removed) });
    } catch (error) {
      console.error('Error deleting wardrobe item:', error);
      return res.status(500).json({ message: 'Error deleting wardrobe item' });
    }
  });

  /**
   * Affiliate product catalog (online-only). Filters: audience, category, color, style, search.
   * Cart / checkout handoff is Milestone 3 — this returns shoppable affiliateUrl only.
   */
  app.get('/api/catalog', async (req, res) => {
    try {
      const limit = Math.min(parseInt(String(req.query.limit || '24'), 10) || 24, 100);
      const offset = Math.max(parseInt(String(req.query.offset || '0'), 10) || 0, 0);
      const audience = typeof req.query.audience === 'string' ? req.query.audience : undefined;
      const category = typeof req.query.category === 'string' ? req.query.category : undefined;
      const color = typeof req.query.color === 'string' ? req.query.color : undefined;
      const style = typeof req.query.style === 'string' ? req.query.style : undefined;
      const search = typeof req.query.search === 'string' ? req.query.search : undefined;
      // alias gender → audience
      const gender = typeof req.query.gender === 'string' ? req.query.gender : undefined;
      const resolvedAudience = audience || gender;

      const query = {
        audience: resolvedAudience,
        category,
        color,
        style,
        search,
        limit,
        offset,
        activeOnly: true,
      };

      const [items, total] = await Promise.all([
        storage.listProducts(query),
        storage.countProducts(query),
      ]);

      return res.json({
        success: true,
        total,
        limit,
        offset,
        products: items.map((p) => ({
          id: p.id,
          externalId: p.externalId,
          merchant: p.merchant,
          title: p.title,
          description: p.description,
          imageUrl: p.imageUrl,
          affiliateUrl: p.affiliateUrl,
          priceCents: p.priceCents,
          currency: p.currency,
          category: p.category,
          audience: p.audience,
          colors: p.colors,
          styleTags: p.styleTags,
        })),
      });
    } catch (error) {
      console.error('Error listing catalog:', error);
      return res.status(500).json({
        message: error instanceof Error ? error.message : 'Error listing catalog',
      });
    }
  });

  /**
   * Cart — staging only. Vesta never takes payment; checkout is handed off to
   * the merchant via the affiliate link (see GET /api/go/:productId).
   * Ownership always comes from the session cookie, never from the request body.
   */
  async function cartPayload(sessionId: string) {
    const cart = await storage.getOrCreateCart(sessionId);
    const lines = await storage.getCartLines(cart.id);

    const itemCount = lines.reduce((sum, line) => sum + line.quantity, 0);
    const priced = lines.filter((line) => typeof line.product.priceCents === 'number');
    const subtotalCents = priced.reduce(
      (sum, line) => sum + (line.product.priceCents as number) * line.quantity,
      0
    );
    const currency = priced[0]?.product.currency || 'USD';

    // Affiliate carts span merchants, so checkout is per merchant
    const merchants = new Map<string, typeof lines>();
    for (const line of lines) {
      const key = line.product.merchant;
      if (!merchants.has(key)) merchants.set(key, []);
      merchants.get(key)!.push(line);
    }

    return {
      itemCount,
      subtotalCents,
      currency,
      hasUnpricedItems: priced.length !== lines.length,
      merchants: Array.from(merchants.entries()).map(([merchant, items]) => ({
        merchant,
        items: items.map((line) => ({
          itemId: line.itemId,
          quantity: line.quantity,
          productId: line.product.id,
          title: line.product.title,
          imageUrl: line.product.imageUrl,
          priceCents: line.product.priceCents,
          currency: line.product.currency,
          isActive: line.product.isActive,
          checkoutUrl: `/api/go/${line.product.id}?source=cart`,
        })),
      })),
    };
  }

  app.get('/api/cart', async (req, res) => {
    try {
      return res.json({ success: true, cart: await cartPayload(req.sessionId) });
    } catch (error) {
      console.error('Error loading cart:', error);
      return res.status(500).json({ message: 'Error loading cart' });
    }
  });

  app.post('/api/cart/items', async (req, res) => {
    try {
      const body = z
        .object({
          productId: z.number().int().positive(),
          quantity: z.number().int().min(1).max(20).optional(),
        })
        .parse(req.body);

      const product = await storage.getProductById(body.productId);
      if (!product || !product.isActive) {
        return res.status(404).json({ message: 'Product not available' });
      }

      const cart = await storage.getOrCreateCart(req.sessionId);
      await storage.addCartItem(cart.id, product.id, body.quantity ?? 1);

      return res.json({ success: true, cart: await cartPayload(req.sessionId) });
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: 'Invalid cart item', errors: error.errors });
      }
      console.error('Error adding cart item:', error);
      return res.status(500).json({ message: 'Error adding cart item' });
    }
  });

  app.patch('/api/cart/items/:itemId', async (req, res) => {
    try {
      const itemId = parseInt(req.params.itemId, 10);
      if (isNaN(itemId)) {
        return res.status(400).json({ message: 'Invalid item id' });
      }

      const body = z.object({ quantity: z.number().int().min(0).max(20) }).parse(req.body);
      const cart = await storage.getOrCreateCart(req.sessionId);

      const changed =
        body.quantity === 0
          ? await storage.removeCartItem(cart.id, itemId)
          : await storage.setCartItemQuantity(cart.id, itemId, body.quantity);

      if (!changed) {
        return res.status(404).json({ message: 'Cart item not found' });
      }

      return res.json({ success: true, cart: await cartPayload(req.sessionId) });
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: 'Invalid quantity', errors: error.errors });
      }
      console.error('Error updating cart item:', error);
      return res.status(500).json({ message: 'Error updating cart item' });
    }
  });

  app.delete('/api/cart/items/:itemId', async (req, res) => {
    try {
      const itemId = parseInt(req.params.itemId, 10);
      if (isNaN(itemId)) {
        return res.status(400).json({ message: 'Invalid item id' });
      }

      const cart = await storage.getOrCreateCart(req.sessionId);
      const removed = await storage.removeCartItem(cart.id, itemId);
      if (!removed) {
        return res.status(404).json({ message: 'Cart item not found' });
      }

      return res.json({ success: true, cart: await cartPayload(req.sessionId) });
    } catch (error) {
      console.error('Error removing cart item:', error);
      return res.status(500).json({ message: 'Error removing cart item' });
    }
  });

  app.delete('/api/cart', async (req, res) => {
    try {
      const cart = await storage.getOrCreateCart(req.sessionId);
      await storage.clearCart(cart.id);
      return res.json({ success: true, cart: await cartPayload(req.sessionId) });
    } catch (error) {
      console.error('Error clearing cart:', error);
      return res.status(500).json({ message: 'Error clearing cart' });
    }
  });

  /**
   * Outbound affiliate handoff. Records the click first-party (needed to
   * reconcile network reports) then redirects to the merchant.
   */
  app.get('/api/go/:productId', async (req, res) => {
    try {
      const productId = parseInt(req.params.productId, 10);
      if (isNaN(productId)) {
        return res.status(400).json({ message: 'Invalid product id' });
      }

      const product = await storage.getProductById(productId);
      if (!product) {
        return res.status(404).json({ message: 'Product not found' });
      }

      // ADDED: second check after ingest; never redirect to a non-web link
      if (!isSafeHttpUrl(product.affiliateUrl)) {
        console.error(`Refusing redirect for product ${product.id}: affiliateUrl is not http(s)`);
        return res.status(422).json({ message: 'This product link is unavailable' });
      }

      const source = sanitizeClickSource(req.query.source); // CHANGED: was stored as sent, any length
      try {
        await storage.logProductClick(product.id, req.sessionId, source);
      } catch (logError) {
        // Never block the handoff on analytics
        console.error('Error logging product click:', logError);
      }

      return res.redirect(302, product.affiliateUrl);
    } catch (error) {
      console.error('Error handling affiliate redirect:', error);
      return res.status(500).json({ message: 'Error handling affiliate redirect' });
    }
  });

  const httpServer = createServer(app);
  return httpServer;
}
