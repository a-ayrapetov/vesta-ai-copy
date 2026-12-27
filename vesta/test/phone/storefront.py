"""Guest storefront regression. Run with the phone suite's Python + Playwright.

No Worker, credentials or live catalog required. Set STOREFRONT_SHOTS to an
existing output directory to also capture the 384 x 740 review pictures.
"""
import json
import os
import re
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Event, Thread

from playwright.sync_api import expect, sync_playwright

SHOP = Path(__file__).resolve().parents[2] / "client" / "public" / "shop"
PHOTO = "https://cdn.shopify.com/example.webp"
SECOND_PHOTO = "https://cdn.shopify.com/back.webp"
SEARCH = "/api/store-search"
ITEMS = [
    dict(id=f"shop-{i}", name=name, store="Example", priceCents=price, currency="USD",
         sizes=[size], image=PHOTO, images=[PHOTO, SECOND_PHOTO] if i == 0 else [PHOTO], url=f"https://store.example/products/{i}")
    for i, (name, price, size) in enumerate([
        ("Wool coat", 12000, "M"), ("Cotton coat", 8000, "S"), ("Linen coat", 10000, "M")
    ])
]


class Store(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def respond(self, status, kind, data):
        self.send_response(status)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        asset = self.server.assets.get(self.path.split("?")[0])
        if asset:
            self.respond(200, *asset)
        else:
            self.send_error(404)

    def do_POST(self):
        if self.path != SEARCH or self.headers.get_content_type() != "application/json":
            self.send_error(400)
            return
        payload = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        self.server.calls.append(payload)
        # Keep the first click in flight until the second has landed.
        if not self.server.ready.wait(8):
            self.send_error(504)
        elif payload.get("message") in ("invalid search", "too many requests"):
            self.respond(400 if payload["message"] == "invalid search" else 429, "application/json", b'{}')
        elif self.server.fail_once:
            self.server.fail_once = False
            self.respond(503, "application/json", b'{"error":"Stores unavailable"}')
        else:
            items = [] if payload == {"message": "empty shelf"} else ITEMS
            self.respond(200, "application/json", json.dumps({"items": items}).encode())


def exercise(browser, server, width, height):
    origin = f"http://127.0.0.1:{server.server_port}"
    phone = width < 600
    context = browser.new_context(viewport={"width": width, "height": height},
                                  is_mobile=phone, has_touch=phone, service_workers="block")
    errors, calls = [], []
    server.calls = calls
    server.fail_once = False
    server.ready = Event()
    server.ready.set()
    offline = False

    def guard(route):
        url = route.request.url
        if url in (PHOTO, SECOND_PHOTO):
            route.fulfill(content_type="image/webp", body=server.assets["/shop/campaign.webp"][1])
        elif url == origin + SEARCH:
            if offline:
                route.abort("internetdisconnected")
            else:
                route.continue_()
        elif url.startswith(origin + "/") and url[len(origin):].split("?")[0] in server.assets:
            # Serve the exact file bytes. Desktop HTTP filters can inject their own scripts on localhost.
            kind, data = server.assets[url[len(origin):].split("?")[0]]
            route.fulfill(content_type=kind, body=data)
        else:
            errors.append("Unexpected request to " + url.split("?")[0])
            route.abort()

    context.route("**/*", guard)
    page = context.new_page()
    page.set_default_timeout(5000)
    page.on("pageerror", lambda error: errors.append(str(error)))
    query = page.locator("#query")
    cards = page.locator("#products > article")
    status = page.locator("#status")
    retry = page.locator("#retry")

    def fits():
        assert page.evaluate("w => innerWidth === w && document.documentElement.scrollWidth <= w", width)

    def shot(label):
        if width >= 384 and os.getenv("STOREFRONT_SHOTS"):
            output = Path(os.environ["STOREFRONT_SHOTS"])
            page.screenshot(path=output / f"store-{browser.browser_type.name}-{width}-{label}.png")

    def submit(message):
        query.fill(message)
        query.press("Enter")

    try:
        page.goto(origin + "/")
        expect(query).to_be_visible()
        expect(page.locator("input[type=password]:visible")).to_have_count(0)
        expect(status).to_have_attribute("aria-live", re.compile("polite|assertive"))
        fits()
        shot("home")
        submit("   ")
        query.fill("")
        query.press_sequentially("blue coats")
        assert not calls, "Typing or blank input triggered a search"
        query.press("Enter")
        expect(cards).to_have_count(3)
        assert calls == [{"message": "blue coats"}]
        for i, item in enumerate(ITEMS):
            card = cards.nth(i)
            expect(card).to_contain_text(item["name"])
            links = card.locator("a[href]").evaluate_all("aa => aa.map(a => [a.href, a.rel])")
            assert links and all(url == item["url"] and {"noopener", "noreferrer"} <= set(rel.split())
                                 for url, rel in links), links
        photo = cards.first.locator("img").first
        photo.scroll_into_view_if_needed()
        page.wait_for_function("() => document.querySelector('#products article img')?.naturalWidth > 0")
        fits()
        shot("results")

        cover = cards.first.locator(".inspect")
        cover.focus()
        page.keyboard.press("Enter")
        viewer = page.locator("#viewer")
        expect(viewer).to_be_visible()
        expect(viewer.locator("#piece-store")).to_have_attribute("href", ITEMS[0]["url"])
        viewer.locator("#angles button").nth(1).click()
        expect(viewer.locator("#piece-image")).to_have_attribute("src", SECOND_PHOTO)
        fits()
        shot("detail")
        page.keyboard.press("Escape")
        expect(cover).to_be_focused()
        cards.nth(1).locator(".inspect").click()
        expect(viewer.locator("#angles")).to_be_hidden()
        viewer.get_by_role("button", name="Close").click()

        page.locator("#sort").select_option("low")
        expect(cards.first).to_contain_text("Cotton coat")
        page.locator("#price").select_option("100")
        expect(cards).to_have_count(2)
        page.locator("#size").select_option("M")
        expect(cards).to_have_count(1)
        expect(cards.first).to_contain_text("Linen coat")
        page.locator("#reset").click()
        expect(cards).to_have_count(3)
        assert len(calls) == 1, "Filtering requested another search"
        fits()

        submit("empty shelf")
        expect(status).to_contain_text("No matches")
        expect(cards).to_have_count(0)
        page.locator("#home").click()
        chip = page.locator("[data-query]:visible").first
        starter = chip.get_attribute("data-query")
        chip.tap() if phone else chip.click()
        expect(cards).to_have_count(3)
        assert calls[-1] == {"message": starter}

        server.fail_once = True
        submit("brown boots")
        expect(retry).to_be_visible()
        fits()
        retry.click()
        expect(retry).to_be_hidden()
        expect(cards).to_have_count(3)
        assert calls[-2:] == [{"message": "brown boots"}] * 2

        submit("invalid search")
        expect(status).to_contain_text("different description")
        expect(retry).to_be_hidden()
        submit("too many requests")
        expect(page.locator("#hint")).to_contain_text("minute")
        expect(retry).to_be_visible()

        offline = True
        context.set_offline(True)
        submit("green jackets")
        expect(retry).to_be_visible()
        assert calls[-1] == {"message": "too many requests"}
        offline = False
        context.set_offline(False)
        retry.click()
        expect(retry).to_be_hidden()
        expect(cards).to_have_count(3)
        assert calls[-1] == {"message": "green jackets"}

        query.fill("red coats")
        server.ready.clear()
        with page.expect_response(origin + SEARCH):
            page.locator("#search button[type=submit]").dblclick()
            server.ready.set()
        expect(cards).to_have_count(3)
        assert calls.count({"message": "red coats"}) == 1, calls
        assert not context.cookies() and page.url == origin + "/"
        assert not errors, errors
        fits()
        print(f"{browser.browser_type.name} {width}x{height} OK, {len(calls)} local requests")
    finally:
        server.ready.set()
        context.close()


def main():
    cache = Path(r"D:\VestaCache\playwright")
    if cache.is_dir():
        os.environ.setdefault("PLAYWRIGHT_BROWSERS_PATH", str(cache))
    with ThreadingHTTPServer(("127.0.0.1", 0), Store) as server:
        server.assets = {
            "/": ("text/html; charset=utf-8", (SHOP / "index.html").read_bytes()),
            "/manifest.webmanifest": ("application/manifest+json", (SHOP.parent / "manifest.webmanifest").read_bytes()),
            "/apple-touch-icon.png": ("image/png", (SHOP.parent / "apple-touch-icon.png").read_bytes()),
            "/icon.svg": ("image/svg+xml", (SHOP.parent / "icon.svg").read_bytes()),
            "/shop/store.css": ("text/css", (SHOP / "store.css").read_bytes()),
            "/shop/store.js": ("text/javascript", (SHOP / "store.js").read_bytes()),
            "/shop/start.js": ("text/javascript", (SHOP / "start.js").read_bytes()),
            "/shop/campaign.webp": ("image/webp", (SHOP / "campaign.webp").read_bytes()),
        }
        Thread(target=server.serve_forever, daemon=True).start()
        try:
            with sync_playwright() as pw:
                for engine in (pw.chromium, pw.webkit):
                    with engine.launch() as browser:
                        for width, height in [(320, 568), (384, 740), (1440, 900)]:
                            exercise(browser, server, width, height)
        finally:
            server.shutdown()


if __name__ == "__main__":
    main()
