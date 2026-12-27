"""Open a stale member cache, enter through Shop, then lose the connection.
Run after npm run build. All pages and account markers are local fixtures.
"""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from time import sleep
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

DIST = Path(__file__).resolve().parents[2] / "dist"
LEGACY = b"""
self.addEventListener("install", e => e.waitUntil(caches.open('shell-previous')
  .then(c => c.add('/')).then(() => self.skipWaiting())));
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", e => {
  const path = new URL(e.request.url).pathname;
  if (e.request.mode !== 'navigate' || path === '/shop') return;
  e.respondWith(Promise.race([fetch(e.request).catch(() => null),
    new Promise(done => setTimeout(done, 3000, null))]).then(reply => reply || caches.match('/')));
});
"""
MEMBER = b"<h1>Member-only boots</h1>"
GUEST = b'<html data-vesta-visitor="aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"><h1>Visitor wardrobe</h1></html>'


class LocalShop(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def answer(self, body, kind="text/html; charset=utf-8"):
        self.send_response(200)
        self.send_header("Content-Type", kind)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        try:
            self.wfile.write(body)
        except OSError:
            pass

    def do_GET(self):
        path = urlsplit(self.path).path
        if path == "/sw.js":
            script = LEGACY if self.server.old else (DIST / "sw.js").read_bytes()
            return self.answer(script, "application/javascript")
        if path == "/shop":
            html = (DIST / "shop/index.html").read_bytes()
            return self.answer(html.replace(b"<html ", b"<html data-visitor-mode ", 1))
        if path in ("/shop/start.js", "/shop/store.js", "/shop/store.css", "/shop/campaign.webp"):
            mime = {".js": "application/javascript", ".css": "text/css", ".webp": "image/webp"}[Path(path).suffix]
            return self.answer((DIST / path[1:]).read_bytes(), mime)
        if path in ("/", "/saved", "/fit"):
            if self.server.slow:
                sleep(4.5)
            return self.answer(GUEST if self.server.guest else MEMBER)
        self.send_error(404)

    def do_POST(self):
        if self.path != "/api/visitor":
            self.send_error(404)
            return
        self.server.guest = True
        self.answer(b'{"enabled":true,"mode":"visitor","scope":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}', "application/json")


def exercise(browser, server):
    origin = f"http://127.0.0.1:{server.server_port}"
    ctx = browser.new_context(viewport={"width": 384, "height": 740})
    try:
        page = ctx.new_page()
        page.set_default_timeout(12000)
        page.goto(origin + "/")
        page.evaluate("async () => { await navigator.serviceWorker.register('/sw.js'); await navigator.serviceWorker.ready; }")
        page.wait_for_function("!!navigator.serviceWorker.controller")
        assert page.evaluate("async () => (await (await caches.match('/')).text()).includes('Member-only boots')")
        server.old = False
        page.goto(origin + "/shop")
        page.locator("#studio").click()
        expect(page.get_by_text("Visitor wardrobe")).to_be_visible()
        server.slow = True
        page.goto(origin + "/saved")
        expect(page.get_by_text("Visitor wardrobe")).to_be_visible()
        assert not page.get_by_text("Member-only boots").count()
        assert not page.evaluate("async () => (await caches.keys()).includes('shell-previous')")
        ctx.set_offline(True)
        page.goto(origin + "/fit", wait_until="domcontentloaded")
        expect(page.get_by_text("Reconnect", exact=False)).to_be_visible()
        assert not page.get_by_text("Member-only boots").count()
        assert not page.locator("script").count()
        server.slow = False
        ctx.set_offline(False)
        page.get_by_role("link", name="Try again").click()
        expect(page.get_by_text("Visitor wardrobe")).to_be_visible()
        print(browser.browser_type.name, "PASS upgraded old install, delayed guest, neutral offline and reconnect")
    finally:
        ctx.close()


if __name__ == "__main__":
    with ThreadingHTTPServer(("127.0.0.1", 0), LocalShop) as local:
        local.old, local.guest, local.slow = True, False, False
        Thread(target=local.serve_forever, daemon=True).start()
        try:
            with sync_playwright() as pw:
                with pw.chromium.launch() as chromium:
                    exercise(chromium, local)
        finally:
            local.shutdown()
