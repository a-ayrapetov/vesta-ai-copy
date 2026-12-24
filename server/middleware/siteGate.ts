/**
 * The lock on a shared link (SITE_PASSWORD): nothing is served without the password.
 * A link with ?key=<password> signs the visitor in once, so nobody has to type it.
 * Also caps chat messages per day for the whole site, because each one costs money.
 */
import { createHash, createHmac, timingSafeEqual } from "crypto";
import type { NextFunction, Request, Response } from "express";
import { createRateLimiter } from "./rateLimit";

const digest = (text: string) => createHash("sha256").update(text).digest();

export function siteGate({ password, chatsPerDay = 300 }: { password: string; chatsPerDay?: number }) {
  if (!password) throw new Error("siteGate needs a password");
  const expected = digest(password);
  // The cookie proves the password was given without carrying it; a new password voids it
  const pass = createHmac("sha256", password).update("vesta-gate").digest("hex");
  const wrong = createRateLimiter({ windowMs: 10 * 60_000, max: 20 });
  const chats = createRateLimiter({ windowMs: 24 * 60 * 60_000, max: chatsPerDay });

  return (req: Request, res: Response, next: NextFunction) => {
    const cookie = /(?:^|;\s*)vesta_gate=([^;]+)/.exec(req.headers.cookie || "")?.[1];
    const signedIn = Boolean(cookie) && timingSafeEqual(digest(cookie!), digest(pass));
    const key = typeof req.query.key === "string" ? req.query.key : undefined;
    if (key !== undefined && timingSafeEqual(digest(key), expected)) {
      const secure = req.secure ? "; Secure" : "";
      res.setHeader("Set-Cookie", `vesta_gate=${pass}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${60 * 60 * 24 * 90}${secure}`);
      return res.redirect(302, `/${req.path.replace(/^[\/\\]+/, "")}`); // one slash: never off this site
    }
    const sent = /^Basic\s+(\S+)$/i.exec(req.headers.authorization || "")?.[1];
    const given = sent ? Buffer.from(sent, "base64").toString("utf8").replace(/^[^:]*:/, "") : "";
    if (!signedIn && (!sent || !timingSafeEqual(digest(given), expected))) {
      if ((sent || key !== undefined) && !wrong.hit(req.ip || "unknown").allowed) return res.status(429).send("Too many wrong passwords. Try again in 10 minutes.");
      return res.status(401).set("WWW-Authenticate", 'Basic realm="Vesta AI", charset="UTF-8"').send("Password needed.");
    }
    if (req.method === "POST" && /^\/api\/chat\/?$/i.test(req.path) && !chats.hit("site").allowed) {
      return res.status(429).json({ message: "That's all the chat messages for today. Try again tomorrow." });
    }
    next();
  };
}
