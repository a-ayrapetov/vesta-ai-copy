// Cache static resources only. An unmarked app document opens the member database.
// Without a fresh server decision this browser could belong to a different shopper.
const SHELL = "shell-shared-__VERSION__", FILES = __FILES__;
const PICTURES = "pictures", ENGINE = "engine-1", MAX_PICTURES = 800;

function offline() {
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1"><title>Vesta | Offline</title>
    <style>body{background:#faf8f4;color:#341720;font:18px/1.5 system-ui;margin:12vh auto;padding:24px;max-width:28em}
    h1{font:44px/1 Georgia,serif}a{color:#751a38;display:inline-block;padding:14px 0}</style></head>
    <body><main><h1>Vesta</h1><p>Reconnect to open your wardrobe. Your saved items are still on this device.</p>
    <a href="/">Try again</a></main></body></html>`, { status: 503, headers: {
    "content-type": "text/html; charset=utf-8", "cache-control": "no-store",
    "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
  } });
}

self.addEventListener("install", e => {
  // No account, network response or private asset is required for a protective update.
  e.waitUntil(caches.open(SHELL).then(c => c.put("/", offline())).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(names => Promise.all(names.filter(n =>
    n.startsWith("shell-") && n !== SHELL).map(n => caches.delete(n)))).then(() => self.clients.claim()));
});

async function page(request) {
  try {
    return await fetch(request, { cache: "no-store" });
  } catch {
    return offline();
  }
}

async function keptFirst(request, cacheName) {
  const kept = await caches.match(request, { cacheName }).catch(() => null);
  if (kept) return kept;
  const fresh = await fetch(request);
  if (fresh.ok && !/^text\/html/i.test(fresh.headers.get("content-type") || "")) {
    await caches.open(cacheName).then(c => c.put(request, fresh.clone())).catch(() => {});
  }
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
  if (url.origin !== location.origin || /^\/(api\/|mcp|vesta\.apk|download\/|\.well-known\/|sw\.js)/.test(url.pathname)) return;
  if (request.mode === "navigate") return e.respondWith(page(request));
  if (url.pathname === "/") return;
  // The body reader is 23 MB; it is kept the first time somebody uses it
  if (/^\/(vendor|models)\//.test(url.pathname)) return e.respondWith(keptFirst(request, ENGINE));
  if (FILES.includes(url.pathname)) e.respondWith(keptFirst(request, SHELL));
});
