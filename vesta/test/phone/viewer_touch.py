"""Run after npm run build. All routes, including the seller, stay offline."""
import os
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright
from shop_to_saved import DIST, ITEM, ORIGIN


def exercise(browser, width, height):
    name = f"{browser.browser_type.name}-{width}x{height}"
    ctx = browser.new_context(viewport=dict(width=width, height=height), is_mobile=True,
                              has_touch=True, service_workers="block", offline=True)
    page = ctx.new_page()
    page.set_default_timeout(5000)
    photos = [ORIGIN + "/blue", ORIGIN + "/red"]
    item = dict(ITEM, image=photos[0], images=photos)
    other = dict(ITEM, id="shop-89", name="Cap", image=ORIGIN + "/green",
                 images=[ORIGIN + "/green", ORIGIN + "/orange"], url=ORIGIN + "/other")
    visits, sellers, errors = [], [], []
    page.on("pageerror", lambda error: errors.append(error.name))

    def serve(route):
        req = route.request
        path = urlsplit(req.url).path
        if req.url == item["url"]:
            sellers.append(req.url)
            return route.fulfill(content_type="text/html", body="Fixture store")
        if not req.url.startswith(ORIGIN + "/"):
            errors.append("unexpected origin")
            return route.abort()
        if path == "/shop":
            html = (DIST / "shop/index.html").read_text(encoding="utf8")
            return route.fulfill(content_type="text/html", body=html.replace("<html ", "<html data-visitor-mode ", 1))
        if path in ("/shop/store.css", "/shop/start.js", "/shop/store.js"):
            return route.fulfill(path=DIST / path[1:])
        if path in ("/blue", "/red", "/green", "/orange"):
            svg = f'<svg xmlns="http://www.w3.org/2000/svg" width="80" height="100"><rect width="80" height="100" fill="{path[1:]}"/></svg>'
            return route.fulfill(content_type="image/svg+xml", body=svg)
        if path == "/api/store-search":
            return route.fulfill(json={"items": [other, item]})
        if path == "/api/visitor" and req.method == "POST":
            visits.append(req.post_data_json)
            return route.fulfill(json={"mode": "visitor", "scope": "a" * 32})
        if path in ("/", "/saved"):
            return route.fulfill(content_type="text/html", body="Fixture destination")
        return route.fulfill(status=404)

    ctx.route("**/*", serve)
    opener = page.locator(".inspect").last
    viewer = page.locator("#viewer")
    close = viewer.get_by_role("button", name="Close")
    thumbs = page.locator("#angles button")
    photo = page.locator("#piece-image")
    fit, save = page.locator("#piece-try"), page.locator("#piece-save")
    shop = page.locator("#piece-store")

    def results():
        page.goto(ORIGIN + "/shop")
        page.get_by_role("button", name="Black boots under $200", exact=True).tap()
        opener.evaluate("e => e.scrollIntoView({block: 'center'})")

    def miss(x, y):
        # Verify the physical point before the browser snaps the tap to a nearby control.
        x, y = round(x), round(y)
        assert page.evaluate("""([x,y]) => {
            const hit = document.elementFromPoint(x, y);
            return hit?.closest('#viewer') && !hit.closest('button, a');
        }""", [x, y])
        page.touchscreen.tap(x, y)
        page.wait_for_timeout(400)  # allow the delayed synthetic click
        assert not visits and not sellers and viewer.is_visible(), (name, x, y, visits, sellers)
        expect(photo).to_have_attribute("src", photos[0])

    def between(left, right):
        a, b = left.bounding_box(), right.bounding_box()
        miss((a["x"] + a["width"] + b["x"]) / 2, a["y"] + a["height"] / 2)

    try:
        page.goto(ORIGIN + "/shop")
        page.keyboard.press("Tab")
        expect(page.locator(".skip")).to_be_focused(timeout=2000)
        page.keyboard.press("Enter")
        expect(page.locator("#query")).to_be_focused()
        results()
        y = page.evaluate("scrollY")
        # The first dialog's close event can arrive after the next product opens.
        page.locator(".inspect").first.tap()
        opener.evaluate("e => { document.querySelector('#viewer').close(); e.click(); }")
        expect(page.locator("#piece-name")).to_have_text(item["name"])
        assert thumbs.locator("img").evaluate_all("images => images.map(i => i.src)") == photos
        page.keyboard.press("Escape")
        expect(opener).to_be_focused()
        # Traverse the actual links. Calling locator.press on the seller would focus it for us.
        page.keyboard.press("Tab")
        expect(opener.locator("..").get_by_role("link")).to_be_focused(timeout=2000)
        page.keyboard.press("Shift+Tab")
        expect(opener).to_be_focused()
        page.keyboard.press("Enter")
        expect(close).to_be_focused()
        # Travel past the two thumbnails and the two fitting actions.
        for control in (thumbs.first, thumbs.last, fit, save):
            page.keyboard.press("Tab")
            expect(control).to_be_focused(timeout=2000)
        page.keyboard.press("Tab")
        expect(shop).to_be_focused(timeout=2000)
        page.keyboard.press("Escape")
        expect(opener).to_be_focused()
        opener.tap()
        close.tap()
        expect(opener).to_be_focused()
        assert page.evaluate("scrollY") == y
        opener.tap()
        expect(thumbs).to_have_count(2)
        viewer.locator("img").evaluate_all("images => Promise.all(images.map(i => i.decode()))")
        if folder := os.getenv("VESTA_VIEWER_SHOTS"):
            page.screenshot(path=Path(folder) / f"{name}.png")
        between(thumbs.first, thumbs.last)
        between(fit, save)
        box = fit.bounding_box()
        miss(box["x"] + box["width"] / 2, box["y"] - 4)
        shop.evaluate("e => e.scrollIntoView({block: 'nearest'})")
        box = shop.bounding_box()
        miss(box["x"] + box["width"] / 2, box["y"] + box["height"] + 4)
        thumbs.last.tap()
        expect(photo).to_have_attribute("src", photos[1])
        thumbs.first.tap()
        expect(photo).to_have_attribute("src", photos[0])
        with ctx.expect_page() as popup:
            shop.tap()
        expect(popup.value).to_have_url(item["url"])
        popup.value.close()
        assert sellers == [item["url"]] and not visits
        for action, button, path, key in [("try", fit, "/", "fitting"), ("save", save, "/saved", "selection")]:
            if action == "save":
                results()
                opener.tap()
            button.tap()
            expect(page).to_have_url(ORIGIN + path)
            choice = page.evaluate("k => JSON.parse(sessionStorage.getItem(k))", "vesta-guest-" + key)
            assert choice["action"] == action and choice["item"]["url"] == item["url"]
        assert visits == [{}, {}] and not errors, (visits, errors)
        print(name, "PASS rapid reopen, gaps, Escape, touch close, focus, scroll, thumbnails, seller, try and save", flush=True)
    finally:
        ctx.close()


if __name__ == "__main__":
    with sync_playwright() as api:
        for engine in (api.chromium, api.webkit):
            browser = engine.launch()
            try:
                for width, height in ((320, 480), (384, 740)):
                    exercise(browser, width, height)
            finally:
                browser.close()
