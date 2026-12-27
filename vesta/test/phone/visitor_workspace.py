"""Offline contract check for the Shop handoff using synthetic scopes, not real accounts."""
from urllib.parse import urlsplit
from playwright.sync_api import expect, sync_playwright
from shop_to_saved import DIST, ORIGIN, ITEM


def exercise(browser, width):
    android = browser.browser_type.name == "chromium"
    mobile = {"user_agent": "Mozilla/5.0 (Linux; Android 14) Chrome/127 Mobile"} if android else {}
    context = browser.new_context(viewport={"width": width, "height": 740}, is_mobile=True,
                                  has_touch=True, service_workers="block", offline=True, **mobile)
    page = context.new_page()
    page.set_default_timeout(7500)
    errors, writes, starts = [], [], []
    page.on("pageerror", lambda error: errors.append(error.name))
    first, second = "a" * 32, "b" * 32
    blocked = True
    current = ticket = first
    item = ITEM.copy()

    def route(response):
        req = response.request
        path = urlsplit(req.url).path
        if req.url.startswith("blob:" + ORIGIN + "/"):
            return response.continue_()
        if req.url.startswith("https://cdn.shopify.com/") and req.method == "GET":
            return response.fulfill(path=DIST / "shop/campaign.webp")
        if not req.url.startswith(ORIGIN + "/"):
            errors.append("unexpected origin")
            return response.abort()
        if path == "/shop":
            html = (DIST / "shop/index.html").read_text(encoding="utf8")
            return response.fulfill(content_type="text/html", body=html.replace("<html ", "<html data-visitor-mode ", 1))
        if path == "/api/store-search":
            assert req.method == "POST" and list(req.post_data_json) == ["message"]
            return response.fulfill(json={"items": [item]})
        if path == "/api/visitor" and req.method == "POST":
            assert req.post_data_json == {}
            starts.append(ticket)
            return response.fulfill(json={"enabled": True, "mode": "visitor", "scope": ticket, "confirmCookie": blocked})
        if path == "/api/visitor" and req.method == "GET":
            return response.fulfill(json={"enabled": True, "mode": "shop" if blocked else "visitor"})
        if path in ["/", "/saved", "/fit"]:
            html = (DIST / "index.html").read_text(encoding="utf8")
            if current:
                html = html.replace("<html ", f'<html data-vesta-visitor="{current}" ', 1)
            return response.fulfill(content_type="text/html", body=html)
        if path.startswith("/api/"):
            if req.headers.get("x-vesta-visitor") != current:
                errors.append("wrong workspace on " + path)
            if req.method not in ("GET", "DELETE"):
                writes.append(path)
            return response.fulfill(content_type="application/json", body="null" if path == "/api/fit" else "[]")
        asset = (DIST / path.lstrip("/")).resolve()
        if asset.is_relative_to(DIST) and asset.is_file():
            return response.fulfill(path=asset)
        return response.fulfill(status=404)

    context.route("**/*", route)
    cards = page.locator(".wall .card")
    room = page.locator("dialog[open] .tryon")

    def enter(fitting=False, preview=False):
        page.goto(ORIGIN + "/shop")
        page.locator('[data-query^="Black boots"]').tap()
        expect(page.locator("#products article")).to_have_count(1)
        expect(page.locator("input[type=password]:visible")).to_have_count(0)
        if preview:
            page.locator("#products .inspect").tap()
            expect(page.locator("#viewer")).to_be_visible()
            expect(page.locator("#piece-store")).to_have_attribute("href", ITEM["url"])
            page.locator("#piece-try" if fitting else "#piece-save").tap()
        else:
            page.get_by_role("button", name="Try it on" if fitting else "Save to outfit", exact=True).tap()
        expect(page).to_have_url(ORIGIN + ("/" if fitting else "/saved"))

    def cancel_photo():
        pick = room.get_by_text("Choose a photo of just you", exact=True)
        if android:
            ways = room.locator("dialog[open] .ways")
            pick.tap()
            ways.get_by_role("button", name="Close", exact=True).tap()
            expect(ways).to_be_hidden()
            expect(pick).to_be_visible()
            pick.tap()
            source = ways.get_by_text("Photos on this phone", exact=True)
        else:
            source = pick
        with page.expect_file_chooser() as chooser:
            source.tap()
        chooser.value.set_files([])
        if android:
            expect(ways).to_be_hidden()
        expect(pick).to_be_visible()
        expect(room).to_contain_text(ITEM["name"])
        if width == 384:
            # A real selection must reach review, without sending the bundled portrait.
            if android:
                pick.tap()
            with page.expect_file_chooser() as selected:
                source.tap()
            selected.value.set_files(str(DIST / "shop/campaign.webp"))
            review = page.locator("dialog.people[open]")
            expect(review.get_by_role("button", name="Use my solo photo")).to_be_visible(timeout=20000)
            assert not writes
            review.get_by_role("button", name="Cancel photo").tap()
            expect(review).to_be_hidden()
            expect(pick).to_be_visible()
            expect(room).to_contain_text(ITEM["name"])
        assert not writes

    def saved(count):
        page.goto(ORIGIN + "/saved")
        expect(page.locator("h1").first).to_be_visible()
        expect(cards).to_have_count(count)

    try:
        page.goto(ORIGIN + "/shop")
        page.locator('[data-query^="Black boots"]').tap()
        save = page.get_by_role("button", name="Save to outfit", exact=True)
        save.tap()
        expect(page.get_by_text("Allow cookies", exact=False)).to_be_visible()
        expect(save).to_be_enabled()
        assert urlsplit(page.url).path == "/shop"
        assert not page.evaluate("Object.keys(sessionStorage).some(k => k.includes('selection') || k.includes('fitting'))")
        assert not page.locator("input[type=password]:visible").count()
        blocked = False
        enter(True, preview=True)
        expect(room).to_contain_text(ITEM["name"])
        expect(room).to_contain_text("$89")
        expect(room.get_by_role("link").first).to_have_attribute("href", ITEM["url"])
        expect(room.get_by_text("Choose a photo of just you", exact=True)).to_be_visible()
        assert not writes
        cancel_photo()
        page.locator("dialog[open] .sheet-close:visible").first.tap()
        enter(preview=True)
        expect(cards).to_have_count(1)
        saved(1)
        expect(cards.first).to_contain_text(ITEM["name"])
        cards.first.locator(".card-name").tap()
        page.locator("dialog[open]").get_by_role("button", name="Try it on", exact=True).tap()
        cancel_photo()
        page.locator("dialog[open] .sheet-close:visible").first.tap()
        expect(room).to_be_hidden()
        current = second
        saved(0)
        item.update(id="shop-223", name="Other shopper's boots")
        # Shop obtained scope A. Another tab switches the device to B before the page opens.
        enter()
        expect(page.get_by_text("expired or was incomplete", exact=False)).to_be_visible()
        expect(cards).to_have_count(0)
        enter(True)
        expect(page.get_by_text("expired or was incomplete", exact=False)).to_be_visible()
        expect(room).to_have_count(0)
        current = None
        # Snapshot the first empty member view, before Playwright can miss a late cleanup.
        page.add_init_script("""{
            const key = "vesta-guest-selection";
            if (location.pathname === "/saved" && sessionStorage.getItem(key)) {
                const observer = new MutationObserver(() => {
                    if (!document.body?.textContent.includes("Nothing here yet.")) return;
                    observer.disconnect();
                    window.guestAtEmpty = sessionStorage.getItem(key) !== null;
                });
                observer.observe(document, {childList: true, subtree: true});
            }
        }""")
        enter()
        expect(page.get_by_text("Nothing here yet.", exact=False)).to_be_visible()
        expect(cards).to_have_count(0)
        assert page.evaluate("window.guestAtEmpty") is False
        assert not page.evaluate("Object.keys(sessionStorage).some(k=>k.includes('guest-selection'))")
        current = ticket = second
        enter()
        expect(cards).to_have_count(1)
        expect(cards.first).to_contain_text("Other shopper's boots")
        current = first
        saved(1)
        expect(cards.first).to_contain_text(ITEM["name"])
        expect(page.get_by_text("Other shopper's boots", exact=False)).to_have_count(0)
        assert len(starts) == 7 and not errors and not writes, (starts, errors, writes)
        print(browser.browser_type.name, width, "PASS guest fitting, photo cancellation, scope change, member switch, local saves, no uploads")
    finally:
        context.close()


if __name__ == "__main__":
    with sync_playwright() as api:
        for engine in (api.chromium, api.webkit):
            browser = engine.launch()
            try:
                for width in (320, 384, 430):
                    exercise(browser, width)
            finally:
                browser.close()
