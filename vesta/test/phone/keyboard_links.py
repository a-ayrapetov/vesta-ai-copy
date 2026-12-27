"""Tab through the built shop, app and dialogs offline. Never focus a target for the browser."""
from io import BytesIO
import os
from pathlib import Path
from urllib.parse import urlsplit

from PIL import Image
from playwright.sync_api import expect, sync_playwright

from shop_to_saved import DIST, ITEM, ORIGIN


def exercise(browser):
    ctx = browser.new_context(viewport={"width": 384, "height": 740}, is_mobile=True, has_touch=True,
                              offline=True, service_workers="block")
    p = ctx.new_page()
    issues = []
    p.on("pageerror", lambda error: issues.append(error.name))
    png = BytesIO()
    Image.new("RGB", (384, 480), "teal").save(png, format="PNG")
    item = dict(ITEM, image=ORIGIN + "/marker.png", images=[ORIGIN + "/marker.png"])

    def mock(route):
        req = route.request
        if req.method == "GET" and req.url == item["url"]:
            return route.fulfill(content_type="text/html", body="Fixture seller")
        if req.method != "GET" or not req.url.startswith(ORIGIN + "/"):
            issues.append("unexpected request")
            return route.abort()
        path = urlsplit(req.url).path
        if path in ("/shop", "/", "/saved"):
            file = DIST / ("shop/index.html" if path == "/shop" else "index.html")
            flag = "data-visitor-mode" if path == "/shop" else 'data-vesta-visitor="' + "a" * 32 + '"'
            return route.fulfill(content_type="text/html", body=file.read_text("utf8").replace("<html ", "<html " + flag + " ", 1))
        if path == "/privacy":
            return route.fulfill(content_type="text/html", body="Fixture notice")
        if path == "/api/ideas":
            return route.fulfill(json=[{"title": "Boots", "ask": "Boots", "items": [item]}])
        if path.startswith("/api/"):
            return route.fulfill(json=[])
        if req.resource_type == "image":
            return route.fulfill(content_type="image/png", body=png.getvalue())
        asset = (DIST / path.lstrip("/")).resolve()
        if DIST in asset.parents and asset.is_file():
            return route.fulfill(path=asset)
        return route.fulfill(status=404)

    ctx.route("**/*", mock)

    def reach(target):
        target.wait_for()
        for _ in range(28):
            p.keyboard.press("Tab")
            if target.evaluate("el => el === document.activeElement"):
                p.keyboard.press("Shift+Tab")
                expect(target).not_to_be_focused()
                p.keyboard.press("Tab")
                expect(target).to_be_focused()
                # A sticky input or navigation bar can cover a focused, wrapped link.
                if target.evaluate("el => el.matches('a')"):
                    p.wait_for_function("""el => [...el.getClientRects()].every(box =>
                        el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)))""",
                        arg=target.element_handle(), timeout=2000)
                return
        raise AssertionError(f"Tab skipped {target}")

    def open_tab(target, destination, label):
        reach(target)
        if folder := os.getenv("VESTA_KEYBOARD_SHOTS"):
            p.screenshot(path=Path(folder) / f"{browser.browser_type.name}-{label}.png", animations="disabled")
        with ctx.expect_page() as opened:
            p.keyboard.press("Enter")
        expect(opened.value).to_have_url(destination)
        assert opened.value.evaluate("window.opener === null")
        opened.value.close()

    try:
        p.goto(ORIGIN + "/shop")
        reach(p.locator("a.wordmark"))
        reach(p.locator('footer a[href="/privacy"]'))
        p.keyboard.press("Enter")
        expect(p).to_have_url(ORIGIN + "/privacy")

        for path, ready in [("/saved", "main a.button"), ("/", ".welcome .card-open")]:
            p.goto(ORIGIN + path)
            p.locator(ready).first.wait_for()
            for selector in ["a.wordmark", "a.shop-link", *[f'nav a[href="{to}"]' for to in ("/", "/fit", "/closet", "/saved")]]:
                reach(p.locator(selector))
            if path == "/saved":
                reach(p.get_by_role("link", name="Find something"))
            reach(p.locator("a.wordmark"))
            p.keyboard.press("Enter")
            expect(p).to_have_url(ORIGIN + "/shop")
            expect(p.locator("#photo-start")).to_be_visible()
            expect(p.locator("#query")).to_be_visible()
            p.go_back()
            expect(p).to_have_url(ORIGIN + path)
            p.locator(ready).first.wait_for()

        open_tab(p.locator('.welcome a[href="/privacy"]'), ORIGIN + "/privacy", "privacy")
        reach(p.locator(".welcome .card-open").first)
        p.keyboard.press("Enter")
        open_tab(p.locator("dialog[open] .sheet-text a"), item["url"], "seller")
        reach(p.get_by_role("button", name="Try it on", exact=True))
        p.keyboard.press("Enter")
        open_tab(p.locator(".tryon .seller-link"), item["url"], "fitting")
        p.locator(".tryon input[type=file]").first.set_input_files(
            {"name": "marker.png", "mimeType": "image/png", "buffer": png.getvalue()})
        open_tab(p.locator(".people .photo-notice a"), ORIGIN + "/privacy", "notice")
        p.keyboard.press("Escape")
        expect(p.locator(".people[open]")).to_have_count(0)
        assert not issues, issues
        print(browser.browser_type.name, "PASS shop, navigation, Saved, privacy, both seller links and photo review")
    finally:
        ctx.close()


if __name__ == "__main__":
    with sync_playwright() as api:
        for engine in (api.chromium, api.webkit):
            with engine.launch() as browser:
                exercise(browser)
