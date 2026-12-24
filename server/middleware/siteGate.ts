/**
 * The lock on a shared link (SITE_PASSWORD): nothing is served without the password.
 * Also caps chat messages per day for the whole site, because each one costs money.
 */
import { createHash, timingSafeEqual } from "crypto";
import type { NextFunction, Request, Response } from "express";
import { createRateLimiter } from "./rateLimit";

const digest = (text: string) => createHash("sha256").update(text).digest();

export function siteGate({ password, chatsPerDay = 300 }: { password: string; chatsPerDay?: number }) {
  if (!password) throw new Error("siteGate needs a password");
  const expected = digest(password);
  const wrong = createRateLimiter({ windowMs: 10 * 60_000, max: 20 });
  const chats = createRateLimiter({ windowMs: 24 * 60 * 60_000, max: chatsPerDay });

  return (req: Request, res: Response, next: NextFunction) => {
    const sent = /^Basic\s+(\S+)$/i.exec(req.headers.authorization || "")?.[1];
    const given = sent ? Buffer.from(sent, "base64").toString("utf8").replace(/^[^:]*:/, "") : "";
    if (!sent || !timingSafeEqual(digest(given), expected)) {
      if (sent && !wrong.hit(req.ip || "unknown").allowed) return res.status(429).send("Too many wrong passwords. Try again in 10 minutes.");
      return res.status(401).set("WWW-Authenticate", 'Basic realm="Vesta AI", charset="UTF-8"').send("Password needed.");
    }
    if (req.method === "POST" && /^\/api\/chat\/?$/i.test(req.path) && !chats.hit("site").allowed) {
      return res.status(429).json({ message: "That's all the chat messages for today. Try again tomorrow." });
    }
    next();
  };
}
