"""Open the built shop and private screens in one tab, with all network calls intercepted."""
from pathlib import Path
import os
from urllib.parse import urlsplit
from playwright.sync_api import expect, sync_playwright

DIST = Path(__file__).resolve().parents[2] / "dist"
ORIGIN = "https://vesta.test"
PHOTO = "https://cdn.shopify.com/example.webp"
ITEM = dict(id="shop-88", gid="gid://shopify/Product/88", name="Black ankle boots", store="Example",
            priceCents=8900, currency="USD", sizes=["8"], image=PHOTO, images=[PHOTO],
            url="https://store.example/boots?variant=88", about="Black leather")


def exercise(browser):
    context = browser.new_context(viewport={"width": 384, "height": 740}, is_mobile=True,
                                  has_touch=True, service_workers="block")
    page = context.new_page()
    page.set_default_timeout(5000)
    errors, writes = [], []
    page.on("pageerror", lambda error: errors.append(error.name))
    signed = False
    item = ITEM.copy()

    def respond(route):
        nonlocal signed
        req = route.request
        if req.url.startswith("https://cdn.shopify.com/"):
            return route.fulfill(path=DIST / "shop/campaign.webp")
        assert req.url.startswith(ORIGIN + "/")
        path = urlsplit(req.url).path
        if path == "/api/store-search":
            assert set(req.post_data_json) == {"message"}
            return route.fulfill(json={"items": [item]})
        if path == "/" and req.method == "POST":
            signed = True
            # Playwright intercepts the first URL in a redirect chain. Serve the signed-in landing page here.
            return route.fulfill(path=DIST / "index.html")
        if path == "/shop":
            return route.fulfill(path=DIST / "shop/index.html")
        if path in ("/", "/saved"):
            if not signed:
                return route.fulfill(status=401)
            return route.fulfill(path=DIST / "index.html")
        if path.startswith("/api/"):
            if req.method not in ("GET", "DELETE"):
                writes.append(path)
            return route.fulfill(content_type="application/json", body="null" if path == "/api/fit" else "[]")
        file = DIST / path.lstrip("/")
        if file.is_file():
            return route.fulfill(path=file)
        return route.fulfill(status=404)

    context.route("**/*", respond)
    save = page.get_by_role("button", name="Save to outfit", exact=True)

    fitting = page.get_by_role("button", name="Try it on", exact=True)
    room = page.locator("dialog[open] .tryon")

    def shot(name):
        if folder := os.getenv("VESTA_FITTING_SHOTS"):
            page.screenshot(path=Path(folder) / f"{browser.browser_type.name}-{name}.png")

    def search():
        page.goto(ORIGIN + "/shop")
        page.get_by_role("button", name="Black boots", exact=True).tap()
        expect(page.locator("#products article")).to_have_count(1)
        expect(save).to_be_visible(timeout=2400)

    try:
        search()
        expect(fitting).to_be_visible()
        fitting.tap()
        expect(page.locator("#access-note")).to_contain_text(ITEM["name"])
        expect(page.locator("input[type=file]")).to_have_count(0)
        shot("invite")
        page.locator("#access button[aria-label=Close]").tap()
        assert not page.evaluate("sessionStorage.getItem('vesta-selection')")
        fitting.tap()
        page.locator("#key").fill("fixture")
        page.locator("#access .primary").tap()
        expect(room).to_contain_text(ITEM["name"])
        expect(room).to_contain_text("$89")
        expect(room.get_by_role("link").first).to_have_attribute("href", ITEM["url"])
        expect(room.get_by_text("Choose a photo of just you", exact=True)).to_be_visible()
        assert not page.evaluate("sessionStorage.getItem('vesta-selection')")
        assert not writes
        shot("fitting")
        page.locator("dialog[open] .sheet-close").tap()
        expect(page.locator(".welcome")).to_be_visible()
        shot("member")
        page.goto(ORIGIN + "/saved")
        expect(page.locator(".wall .card")).to_have_count(0)
        expect(room).to_have_count(0)
        signed = False
        search()
        save.tap()
        expect(page.locator("#access")).to_be_visible()
        page.locator("#access button[aria-label=Close]").tap()
        assert not page.evaluate("sessionStorage.getItem('vesta-selection')")
        save.tap()
        page.locator("#key").fill("fixture")
        page.locator("#access button[type=submit], #access .primary").first.tap()
        expect(page).to_have_url(ORIGIN + "/saved")
        expect(page.locator(".wall .card")).to_have_count(1)
        expect(page.locator(".wall")).to_contain_text("$89")
        assert not page.evaluate("sessionStorage.getItem('vesta-selection')")
        search()
        save.tap()
        expect(page.locator(".wall .card")).to_have_count(1)
        page.reload()
        expect(page.locator(".wall .card")).to_have_count(1)
        item["url"] = "https://store.example/boots?variant=99"
        search()
        save.tap()
        expect(page.get_by_text("different offer", exact=False)).to_be_visible()
        page.locator(".wall .card-open").tap()
        expect(page.locator("dialog[open] a").first).to_have_attribute("href", ITEM["url"])
        # The cheap variant is not the one the shopper selected.
        item = dict(ITEM, id="shop-89", name="Tall ankle boots", sizes=["8", "9"], sizeOffers=[
            dict(size="8", priceCents=8900, url=ITEM["url"], image=PHOTO, images=[PHOTO], store="Store 8"),
            dict(size="9", priceCents=14900, url="https://store.example/boots?variant=90",
                 image=PHOTO, images=[PHOTO], store="Store 9"),
        ])
        item.update(url=item["sizeOffers"][1]["url"], priceCents=14900)
        search()
        page.locator("#price").select_option("100")
        expect(page.locator("#products")).to_contain_text("$89")
        expect(page.locator("#products")).to_contain_text("Size 8")
        expect(page.locator("#products article a").first).to_have_attribute("href", ITEM["url"])
        page.locator("#size").select_option("9")
        expect(page.locator("#products article")).to_have_count(0)
        page.locator("#price").select_option("")
        expect(page.locator("#products")).to_contain_text("$149")
        expect(page.locator("#products")).to_contain_text("Store 9")
        expect(page.locator("#products")).to_contain_text("Size 9")
        expect(save).to_have_accessible_description("Tall ankle boots, Size 9")
        expect(page.locator("#products article a").first).to_have_attribute("href", item["sizeOffers"][1]["url"])
        fitting.tap()
        expect(room).to_contain_text("Tall ankle boots")
        expect(room).to_contain_text("$149")
        expect(room.get_by_role("link").first).to_have_attribute("href", item["sizeOffers"][1]["url"])
        assert not writes
        page.reload()
        expect(page.locator("textarea")).to_be_visible()
        expect(room).to_have_count(0)
        search()
        page.locator("#size").select_option("9")
        save.tap()
        expect(page.locator(".wall .card")).to_have_count(2)
        chosen = page.locator(".wall .card").filter(has_text="Tall ankle boots")
        expect(chosen).to_contain_text("$149")
        chosen.locator(".card-open").tap()
        expect(page.locator("dialog[open] a").first).to_have_attribute("href", item["sizeOffers"][1]["url"])
        search()
        page.evaluate("Object.defineProperty(window,'sessionStorage',{get(){throw Error('unavailable')}})")
        save.tap()
        expect(page.get_by_text("storage", exact=False)).to_be_visible()
        expect(page).to_have_url(ORIGIN + "/shop")
        page.reload()
        page.locator("#studio").tap()
        expect(page.locator("textarea")).to_be_visible()
        assert not errors and not writes, (errors, writes)
        print(browser.browser_type.name, "OK, sign-in, cancel, save, duplicate, reload, variant, blocked storage, return to stylist")
    finally:
        context.close()


with sync_playwright() as api:
    for engine in (api.chromium, api.webkit):
        browser = engine.launch()
        exercise(browser)
        browser.close()
