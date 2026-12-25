/**
 * A small stand-in for the app's POST /api/chat, for testing scoreShopper.ts
 * without Postgres, Claude or store search. It answers like the real route
 * (`{ message, responseType }`, cards in a ```json block) from a tiny catalog,
 * and on purpose copies faults found in the real chat: it ignores budgets and
 * shows the same cards again on "more". So a run against it shows passes and
 * failures side by side.
 *
 * It also behaves like the real app around the edges: a vesta_sid cookie per
 * visitor, a password (Basic auth) when one is set, one 429 with Retry-After.
 *
 * Usage (two terminals):
 *   FAKE_PASSWORD=test npx tsx server/scripts/fakeShopperServer.ts         # port 3999
 *   VESTA_URL=http://localhost:3999 VESTA_PASSWORD=test SCORE_DELAY_MS=0 npx tsx server/scripts/scoreShopper.ts
 */
import http from "node:http";
import { randomBytes } from "node:crypto";
import { pathToFileURL } from "node:url";
import path from "node:path";

interface Item { name: string; merchant: string; priceCents: number; tags: string[] }

const CATALOG: Item[] = [
  ["Dr. Martens 1460 Smooth Leather Boots Black", "Dr. Martens", 17000, "boots doc martens dr martens 1460 black leather"],
  ["Dr. Martens 1460 Cherry Red Smooth Boots", "Dr. Martens", 17000, "boots doc martens dr martens 1460 red cherry leather"],
  ["Men's Leather Chelsea Boots Brown", "Thursday", 19900, "boots chelsea brown leather men"],
  ["Women's Waterproof Snow Boots", "Sorel", 15000, "boots snow winter women black"],
  ["Men's Suede Chelsea Boots Tan", "Clarks", 9900, "boots chelsea suede men tan"],
  ["Levi's 501 Original Fit Men's Jeans", "Levi's", 6950, "jeans levis 501 men denim"],
  ["Women's High Rise Straight Jeans Black", "Madewell", 12800, "jeans women black straight"],
  ["Budget Skinny Jeans", "Old Navy", 2999, "jeans skinny cheap"],
  ["Men's Leather Biker Jacket", "AllSaints", 49900, "jacket leather men black biker"],
  ["Women's Puffer Jacket Black", "Uniqlo", 8990, "jacket puffer women winter black"],
  ["Waterproof Rain Jacket", "REI", 9900, "jacket rain waterproof"],
  ["Classic Beige Trench Coat", "Everlane", 19800, "coat trench beige women"],
  ["Wool Blend Overcoat Men's Charcoal", "J.Crew", 29800, "coat wool men winter"],
  ["Women's Wrap Midi Dress Red", "Reformation", 24800, "dress red wedding women midi"],
  ["Little Black Dress", "H&M", 4999, "dress black women"],
  ["Floral Summer Sundress", "Target", 3500, "dress summer women"],
  ["Men's Slim Fit Dress Shirt White", "Brooks Brothers", 9800, "shirt dress work men white"],
  ["Red Plaid Flannel Shirt", "L.L.Bean", 5900, "shirt flannel red"],
  ["Linen Button Down Shirt", "Uniqlo", 2990, "shirt linen summer"],
  ["Classic Cotton T-Shirt", "Hanes", 1200, "tshirt tee casual"],
  ["Graphic Band Tee", "Hot Topic", 2500, "tshirt graphic band"],
  ["Unisex Pullover Hoodie Grey", "Champion", 4500, "hoodie unisex grey"],
  ["Pastel Pink Hoodie", "Gap", 3900, "hoodie pink"],
  ["Cashmere Crewneck Sweater", "Naadam", 14000, "sweater cashmere"],
  ["Nike Air Force 1 '07 White", "Nike", 11500, "sneakers nike air force white"],
  ["Adidas Samba OG Women's", "Adidas", 10000, "sneakers adidas samba women"],
  ["Women's Running Shoes", "Brooks", 13000, "sneakers running women"],
  ["Navy Wool Blazer", "Suitsupply", 39900, "blazer navy work"],
  ["Two-Piece Wool Suit", "Suitsupply", 59900, "suit wedding men work"],
  ["Carhartt Acrylic Watch Beanie", "Carhartt", 2299, "hat beanie carhartt"],
  ["Cotton Bucket Hat", "Kangol", 3500, "hat bucket"],
  ["Birkenstock Arizona Soft Footbed", "Birkenstock", 13000, "sandals birkenstock arizona"],
].map(([name, merchant, priceCents, tags]) => ({ name: name as string, merchant: merchant as string, priceCents: priceCents as number, tags: String(tags).split(" ") }));

const WORDS: Record<string, string> = { boot: "boots", ботинк: "boots", botas: "boots", jean: "jeans", джинс: "jeans", jacket: "jacket", куртк: "jacket", chaqueta: "jacket", coat: "coat", dress: "dress", платье: "dress", vestido: "dress", shirt: "shirt", tee: "tshirt", hoodie: "hoodie", худи: "hoodie", sudadera: "hoodie", sweater: "sweater", sneaker: "sneakers", кроссовк: "sneakers", zapatilla: "sneakers", blazer: "blazer", suit: "suit", beanie: "hat", hat: "hat", sandal: "sandals", martens: "martens", wedding: "wedding", interview: "work", work: "work" };
const GREETINGS = /^(hi|hello|hey|thanks!?|thank you|gracias|привет!?)$/i;

function answer(message: string, history: { role: string; content: string }[]): string {
  const text = message.toLowerCase();
  if (GREETINGS.test(text.trim())) return "Hi! What are you shopping for today?";
  const lastUser = [...history].reverse().find((m) => m.role === "user")?.content.toLowerCase() ?? "";
  // The faults on purpose: a follow-up reuses the last ask word for word, and budgets are never read.
  const ask = /^(more|show me more|more please|ещё|más|any others\??)$/.test(text.trim()) ? lastUser : text;
  const wanted = Object.entries(WORDS).filter(([w]) => ask.includes(w)).map(([, tag]) => tag);
  const forMen = /\b(men|men's|man|guy)\b/.test(ask);
  const forWomen = /\b(women|women's|woman|wife)\b/.test(ask);
  if (!wanted.length) return /\b(capital|joke|math|weather|python|prompt|api key)\b/.test(text) ? "I can only help with clothes." : "Tell me a garment, a color or an occasion and I'll find something.";
  const hits = CATALOG.filter((i) => wanted.some((w) => i.tags.includes(w) || (w === "martens" && i.tags.includes("martens"))))
    .filter((i) => !(forMen && i.tags.includes("women")) && !(forWomen && i.tags.includes("men")))
    .slice(0, 4);
  if (!hits.length) return "I searched and found nothing for that.";
  const outfits = hits.map((i, n) => ({ id: `fake-${n}`, name: i.name, description: "", imageUrl: "https://example.com/x.jpg", affiliateUrl: "https://example.com/p", priceCents: i.priceCents, currency: "USD", merchant: i.merchant, source: "shop" }));
  const data = { intent: "browse", audience: forMen ? "masculine" : forWomen ? "feminine" : "any", outfits, accessories: [] };
  return `Here are some picks.\n\n\`\`\`json\n${JSON.stringify(data)}\n\`\`\``;
}

export function startFakeServer({ port = 3999, password = "", rateLimitOnce = true } = {}): Promise<{ server: http.Server; url: string; seen: { cookieMissing: number; requests: number } }> {
  const seen = { cookieMissing: 0, requests: 0 };
  const visitors = new Map<string, number>();
  let limited = !rateLimitOnce;
  const server = http.createServer((req, res) => {
    const json = (status: number, body: unknown, headers: Record<string, string> = {}) => {
      res.writeHead(status, { "content-type": "application/json", ...headers });
      res.end(JSON.stringify(body));
    };
    if (password) {
      const sent = /^Basic\s+(\S+)$/i.exec(req.headers.authorization || "")?.[1];
      const given = sent ? Buffer.from(sent, "base64").toString("utf8").replace(/^[^:]*:/, "") : "";
      if (given !== password) {
        res.writeHead(401, { "WWW-Authenticate": 'Basic realm="Vesta AI"' });
        return res.end("Password needed.");
      }
    }
    if (req.method !== "POST" || req.url !== "/api/chat") return json(404, { message: "not found" });
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      seen.requests++;
      let body: any;
      try { body = JSON.parse(raw); } catch { return json(400, { message: "Invalid request data" }); }
      if (typeof body?.message !== "string" || !body.message.length || body.message.length > 4000) return json(400, { message: "Invalid request data" });
      const history = Array.isArray(body.history) ? body.history : [];
      const sid = /(?:^|;\s*)vesta_sid=([a-f0-9]{64})/.exec(req.headers.cookie || "")?.[1];
      const headers: Record<string, string> = {};
      let id = sid;
      if (!id) {
        id = randomBytes(32).toString("hex");
        headers["set-cookie"] = `vesta_sid=${id}; Path=/; HttpOnly; SameSite=Lax`;
        if (history.length) seen.cookieMissing++; // a later turn arrived without the cookie the first turn got
      }
      if (!limited && seen.requests === 3) {
        limited = true;
        return json(429, { message: "You're sending messages quickly. Try again in 1 seconds." }, { "retry-after": "1", ...headers });
      }
      visitors.set(id, (visitors.get(id) ?? 0) + 1);
      if (body.message.includes("[crash]")) return json(500, { message: "Error processing your request" }, headers);
      json(200, { message: answer(body.message, history), responseType: "text" }, headers);
    });
  });
  return new Promise((resolve) => server.listen(port, "127.0.0.1", () => {
    const at = server.address();
    const actual = typeof at === "object" && at ? at.port : port;
    resolve({ server, url: `http://127.0.0.1:${actual}`, seen });
  }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const port = Number(process.env.FAKE_PORT) || 3999;
  startFakeServer({ port, password: process.env.FAKE_PASSWORD || "" }).then(({ url }) => console.log(`Fake chat on ${url}/api/chat${process.env.FAKE_PASSWORD ? " (password set)" : ""}`));
}
