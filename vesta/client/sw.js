/**
 * Lets Vesta open and be used without a connection. The app itself is kept on the phone, and so is every store photo once seen.
 * Questions, answers and photos of people never pass through here: anything under /api goes straight to the server.
 */
const SHELL = "shell-__VERSION__", FILES = __FILES__;
const PICTURES = "pictures", ENGINE = "engine-1", MAX_PICTURES = 800;

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: "reload" })))).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((names) => Promise.all(names.filter((n) => n.startsWith("shell-") && n !== SHELL).map((n) => caches.delete(n)))).then(() => self.clients.claim()));
});

/** Online: always the newest page, which also renews the sign-in. No answer in 3 seconds, or no connection: the page on the phone. */
async function page(request) {
  const kept = await caches.match("/", { cacheName: SHELL });
  const fresh = fetch(request);
  if (!kept) return fresh;
  const late = new Promise((done) => setTimeout(done, 3000, null));
  return (await Promise.race([fresh.catch(() => null), late])) || kept;
}
async function keptFirst(request, cacheName) {
  const kept = await caches.match(request);
  if (kept) return kept;
  const fresh = await fetch(request);
  if (fresh.ok && cacheName) (await caches.open(cacheName)).put(request, fresh.clone());
  return fresh;
}
async function picture(event) {
  const { url } = event.request;
  const cache = await caches.open(PICTURES);
  const kept = await cache.match(url);
  if (kept) return kept;
  const fresh = await fetch(url, { mode: "cors", credentials: "omit" });
  if (fresh.ok) {
    const copy = fresh.clone();
    event.waitUntil(cache.put(url, copy).then(async () => {
      const keys = await cache.keys();
      if (keys.length > MAX_PICTURES) await Promise.all(keys.slice(0, keys.length - MAX_PICTURES).map((k) => cache.delete(k)));
    }).catch(() => {}));
  }
  return fresh;
}

self.addEventListener("fetch", (e) => {
  const { request } = e, url = new URL(request.url);
  if (request.method !== "GET") return;
  // A visit to the public shop must never fall back to the private app shell.
  if (url.origin === location.origin && /^\/shop(?:\/|$)/.test(url.pathname)) return;
  if (url.hostname === "cdn.shopify.com") return e.respondWith(picture(e).catch(() => Response.error()));
  if (url.origin !== location.origin || /^\/(api\/|mcp|vesta\.apk|\.well-known\/|sw\.js)/.test(url.pathname)) return;
  if (request.mode === "navigate") return e.respondWith(page(request));
  // The body reader is 23 MB; it is kept the first time somebody uses it
  e.respondWith(keptFirst(request, /^\/(vendor|models)\//.test(url.pathname) ? ENGINE : undefined));
});
