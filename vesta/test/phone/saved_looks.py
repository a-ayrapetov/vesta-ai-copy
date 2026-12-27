"""Run after npm run build and node test/phone/fake.mjs. Never contacts a merchant or model."""
import json
import os
import tempfile
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright


base = os.environ.get("B", "http://127.0.0.1:8898")
assert urlsplit(base).hostname in {"localhost", "127.0.0.1"}
shots = Path(tempfile.mkdtemp())
icon = Path(__file__).resolve().parents[2] / "dist" / "icon-192.png"
items = []
for i, (name, price) in enumerate([
    ("Blue shirt", 3450), ("Black jeans", 4100), ("Boots", 7500),
    ("Leather jacket", 9500), ("Black hat", 1500), ("Brown boots", 4100)
]):
    image = f"https://cdn.shopify.com/s/files/1/{i}.jpg"
    items.append(dict(id=f"shop-{i}", name=name, image=image, images=[image], priceCents=price,
                      store="Example", url=f"https://example.com/item?variant={i}", sizes=["S", "M"],
                      currency="USD", about=""))


def exercise(browser, width):
    context = browser.new_context(viewport={"width": width, "height": 740}, has_touch=True,
                                  is_mobile=True, service_workers="block")
    p = context.new_page()
    p.set_default_timeout(5000)
    errors, posts = [], []
    p.on("pageerror", lambda error: errors.append(error.name))

    def local(route):
        req = route.request
        if req.url.startswith("https://cdn.shopify.com/"):
            return route.fulfill(path=icon)
        if not req.url.startswith(base + "/"):
            return route.abort()
        if req.method == "POST":
            posts.append(urlsplit(req.url).path)
            if posts[-1] == "/api/search":
                result = dict(step="done", reply="Store results.", ask="blue", rails=[dict(label="Clothes", items=items)])
                return route.fulfill(content_type="application/x-ndjson", body=json.dumps(result) + "\n")
            return route.abort()
        return route.continue_()

    p.route("**/*", local)
    button = lambda name: p.get_by_role("button", name=name, exact=True)
    p.goto(base)
    p.fill("textarea", "blue")
    button("Search stores directly without AI").click()
    for item in items:
        button("Save: " + item["name"]).click()
    p.get_by_role("link", name="Saved", exact=True).click()
    expect(p.locator(".wall .card")).to_have_count(6)
    for item in items[:4]:
        button("Add to look: " + item["name"]).click()
    expect(button("Add to look: Black hat")).to_be_disabled()
    expect(p.locator(".look-total")).to_have_text("$245.50")
    button("Remove from look: Leather jacket").click()
    button("Add to look: Black hat").click()
    expect(p.locator(".look-total")).to_have_text("$165.50")
    button("Review 4 pieces for $165.50").click()
    expect(p.get_by_label("Look name", exact=True)).to_be_in_viewport()
    p.get_by_label("Look name", exact=True).fill("Rainy evening")
    button("Save look").click()
    expect(button("Rainy evening")).to_be_visible()
    p.reload()
    button("Rainy evening").click()
    expect(p.locator(".look-total")).to_have_text("$165.50")
    p.evaluate("window.scrollTo(0,0)")
    p.screenshot(path=shots / f"{browser.browser_type.name}-{width}.png")
    button("View Blue shirt").click()
    expect(p.locator("dialog[open] a.main")).to_have_attribute("href", items[0]["url"])
    p.locator("dialog[open] .sheet-close").click()
    button("Try on this look").click()
    expect(p.locator("dialog[open] h2")).to_have_text("This look on you")
    p.locator("dialog[open] .sheet-close").click()
    button("Remove from look: Blue shirt").click()
    button("Update look").click()
    expect(p.get_by_role("status")).to_contain_text("updated")
    p.reload()
    button("Rainy evening").click()
    expect(p.locator(".look-total")).to_have_text("$131")
    button("Remove from saved: Black hat").click()
    expect(p.locator(".look-total")).to_have_text("$116")
    expect(p.locator(".wall .card")).to_have_count(5)
    button("Add to look: Brown boots").click()
    expect(button("Try on this look")).to_have_count(0)
    button("Remove from look: Brown boots").click()
    expect(button("Try on this look")).to_be_visible()
    stale = context.new_page()
    stale.route("**/*", local)
    stale.goto(p.url)
    stale.get_by_role("button", name="Rainy evening", exact=True).click()
    stale.get_by_label("Look name", exact=True).fill("Earlier draft")
    button("Delete look").click()
    button("Cancel").click()
    expect(button("Rainy evening")).to_be_visible()
    button("Delete look").click()
    button("Confirm removal").click()
    expect(button("Rainy evening")).to_have_count(0)
    stale.get_by_role("button", name="Update look", exact=True).click()
    expect(stale.get_by_role("status")).to_contain_text("removed in another tab")
    stale.screenshot(path=shots / f"{browser.browser_type.name}-{width}-conflict.png")
    stale.reload()
    expect(stale.locator(".wall .card")).to_have_count(5)
    expect(stale.get_by_role("button", name="Earlier draft", exact=True)).to_have_count(0)
    stale.close()
    expect(p.locator(".wall .card")).to_have_count(5)
    button("Add to look: Boots").click()
    p.evaluate("document.documentElement.style.fontSize='200%'")
    assert p.evaluate("document.documentElement.scrollWidth <= innerWidth")
    assert not errors and posts == ["/api/search"], (errors, posts)
    print(browser.browser_type.name, width, "OK", shots)
    context.close()


def different_offers(browser):
    """Two direct searches can share a product ID while pointing to different sizes."""
    context = browser.new_context(viewport={"width": 384, "height": 740}, has_touch=True,
                                  is_mobile=True, service_workers="block")
    def search(size):
        page = context.new_page()
        page.set_default_timeout(5000)
        offer = dict(items[2], sizes=[str(size)], url=f"https://example.com/boot?variant={size}")
        def serve(route):
            req = route.request
            if req.url.startswith("https://cdn.shopify.com/"):
                return route.fulfill(path=icon)
            if not req.url.startswith(base + "/"):
                return route.abort()
            if req.method == "POST":
                assert urlsplit(req.url).path == "/api/search"
                answer = dict(step="done", reply="Boots", ask=f"size {size}", rails=[dict(label="Boots", items=[offer])])
                return route.fulfill(content_type="application/x-ndjson", body=json.dumps(answer) + "\n")
            return route.continue_()
        page.route("**/*", serve)
        page.goto(base)
        page.fill("textarea", f"boots size {size}")
        page.get_by_role("button", name="Search stores directly without AI").click()
        expect(page.locator(".card-save").last).to_be_visible()
        return page
    eight, nine = search(8), search(9)
    eight.locator(".card-save").last.click()
    expect(eight.locator(".card-save").last).to_have_attribute("aria-pressed", "true")
    nine.locator(".card-save").last.click()
    expect(nine.get_by_role("alert").filter(has_text="different offer")).to_be_visible()
    assert nine.locator(".card .problem").last.evaluate("""notice => {
      const box = notice.getBoundingClientRect()
      return document.elementFromPoint(box.left + 5, box.bottom - 3) === notice
    }"""), "The reply bar covers the end of the warning"
    expect(nine.locator(".card-save").last).to_have_attribute("aria-pressed", "false")
    nine.screenshot(path=shots / f"{browser.browser_type.name}-384-offer.png")
    nine.locator(".card-open").last.click()
    sheet = nine.locator("dialog[open]")
    expect(sheet.get_by_role("button", name="Save", exact=True)).to_have_attribute("aria-pressed", "false")
    sheet.get_by_role("button", name="Save", exact=True).click()
    expect(sheet.get_by_role("alert").filter(has_text="different offer")).to_be_visible()
    sheet.locator(".sheet-close").click()
    nine.get_by_role("link", name="Saved", exact=True).click()
    nine.reload()
    nine.locator(".card-open").click()
    expect(nine.locator("dialog[open] a.main")).to_have_attribute("href", "https://example.com/boot?variant=8")
    context.close()
    print(browser.browser_type.name, "two sizes OK", flush=True)


with sync_playwright() as api:
    for engine in [api.chromium, api.webkit]:
        browser = engine.launch()
        different_offers(browser)
        for width in [384, 320]:
            exercise(browser, width)
        browser.close()
