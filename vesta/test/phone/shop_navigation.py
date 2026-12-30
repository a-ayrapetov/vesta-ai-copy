"""Back, Forward and slow sign-in checks on the public shop. All traffic is intercepted."""
import asyncio
import json
import os
from pathlib import Path
from urllib.parse import urlsplit
from playwright.async_api import async_playwright, expect

PUBLIC = Path(__file__).resolve().parents[2] / "client/public"
ORIGIN = "https://vesta.test"
SHOP = ORIGIN + "/shop"


def product(n, name, size, cents):
    image = f"{ORIGIN}/shop/campaign.webp"
    return dict(id=f"shop-{n}", name=name, sizes=[size], image=image, images=[image],
                priceCents=cents, currency="USD", url=f"https://seller.test/p?variant={n}")


async def exercise(browser, width, scenario):
    context = await browser.new_context(viewport={"width": width, "height": 740},
                                        is_mobile=width < 500, has_touch=True, service_workers="block")
    page = await context.new_page()
    page.set_default_timeout(2600)
    requests, errors = [], []
    page.on("pageerror", lambda e: errors.append(e.name))
    waiting = asyncio.Queue()
    boots = [product(1, "Black boots", "8", 8900), product(2, "Blue cap", "L", 2900)]
    shirt = product(3, "Linen shirt", "M", 6900)
    checks = 0

    async def respond(route):
        nonlocal checks
        req = route.request
        path = urlsplit(req.url).path
        if not req.url.startswith(ORIGIN + "/"):
            errors.append("unexpected origin")
            return await route.abort()
        if path == "/prior":
            return await route.fulfill(body="<p>previous site</p>", content_type="text/html")
        if path == "/shop":
            return await route.fulfill(path=PUBLIC / "shop/index.html", headers={"cache-control": "no-store"})
        if req.method == "GET" and path in ("/manifest.webmanifest", "/apple-touch-icon.png", "/icon.svg"):
            return await route.fulfill(path=PUBLIC / path[1:])
        if path in ("/shop/start.js", "/shop/store.js", "/shop/store.css", "/shop/campaign.webp"):
            return await route.fulfill(path=PUBLIC / path[1:])
        if path == "/api/store-search":
            words = req.post_data_json["message"]
            requests.append(words)
            if words in ("black leather boots", "black leather boots size 9"):
                return await route.fulfill(json={"items": []})
            if words == "slow":
                return await waiting.put(route)
            if words == "boots size 12":
                return await route.fulfill(json={"items": boots, "requestedSize": "12"})
            return await route.fulfill(json={"items": [shirt] if words == "linen" else boots})
        if path == "/saved" and req.method == "GET":
            return await route.fulfill(body="<h1>Saved</h1>", content_type="text/html")
        if path == "/saved" and req.method == "HEAD":
            checks += 1
            if checks == 1:
                return await waiting.put(route)
            return await route.fulfill(status=401)
        errors.append(path)
        return await route.abort()

    async def search(words):
        await page.locator("#query").fill(words)
        await page.locator("#query").press("Enter")

    async def back():
        await page.go_back(wait_until="commit")
        assert page.url == SHOP, "Back left the shop"

    await context.route("**/*", respond)
    try:
        await page.goto(ORIGIN + "/prior")
        await page.goto(SHOP)
        if scenario == "skip to search":
            await page.keyboard.press("Tab")
            await expect(page.locator(".skip")).to_be_focused()
            await page.keyboard.press("Enter")
            await expect(page.locator("#query")).to_be_focused()
            await page.keyboard.type("boots size 9")
            await page.keyboard.press("Enter")
            await expect(page.locator("article")).to_have_count(2)
            await page.go_back(wait_until="commit")
            await expect(page.locator("#results")).to_be_hidden(timeout=1400)
            await expect(page.locator("#query")).to_have_value("")
            assert page.url == SHOP
            await page.go_forward(wait_until="commit")
            await expect(page.locator("article")).to_have_count(2)
            assert requests == ["boots size 9"] and not errors, (requests, errors)
            return
        await page.locator('[data-query^="Black boots"]').tap()
        await expect(page.locator("article")).to_have_count(2)
        if scenario == "empty catalog":
            await search("black leather boots size 9")
            await expect(page.locator("#status")).to_have_text("No matches")
            await expect(page.locator("#hint button")).to_have_count(0)
            await search("black leather boots")
            expand = page.get_by_role("button", name="Search boots", exact=True)
            await expect(expand).to_be_visible(timeout=1800)
            assert requests[-1] == "black leather boots" and len(requests) == 3
            if width == 384 and browser.browser_type.name == "chromium" and os.getenv("VESTA_PROOF"):
                await page.screenshot(path=str(Path(os.environ["VESTA_PROOF"]) / "shop-empty.png"))
            await expand.tap()
            await expect(page.locator("article")).to_have_count(2)
            await page.go_back(wait_until="commit")
            await expect(page.locator("#query")).to_have_value("black leather boots")
            await expect(expand).to_be_visible()
            assert len(requests) == 4 and requests[-1] == "boots" and not errors
            return
        if scenario == "size recovery":
            await search("boots size 12")
            await expect(page.locator("#status")).to_have_text("No matches")
            size = page.locator("#size")
            price = page.locator("#price")
            await expect(size).to_have_value("12")
            await page.locator("#sort").select_option("low")
            await price.select_option("50")
            other = page.get_by_role("button", name="Show all sizes", exact=True)
            await expect(other).to_be_visible(timeout=3000)
            await other.tap()
            await expect(page.locator("article h3")).to_have_text("Blue cap")
            await expect(price).to_have_value("50")
            await expect(size).to_have_value("")
            await expect(size).to_be_focused()
            await expect(page.locator("#sort")).to_have_value("low")
            await expect(other).to_have_count(0)
            await page.locator("#reset").tap()
            await expect(size).to_have_value("12")
            await expect(page.locator("#status")).to_have_text("No matches")
            await other.tap()
            await expect(page.locator("article")).to_have_count(2)
            await size.select_option("8")
            await price.select_option("50")
            await page.get_by_role("button", name="Remove price limit", exact=True).tap()
            await expect(price).to_have_value("")
            await expect(size).to_have_value("8")
            await expect(page.locator("article h3")).to_have_text("Black boots")
            assert requests == ["Black boots under $200", "boots size 12"]
            assert not errors, errors
        elif scenario == "history":
            await page.locator("#size").select_option("8")
            await page.locator("#price").select_option("100")
            await page.locator("#sort").select_option("low")
            await search("linen")
            await expect(page.locator("article h3")).to_have_text("Linen shirt")
            assert page.url == SHOP
            assert "linen" not in json.dumps(await page.evaluate("history.state"))
            await context.set_offline(True)
            await back()
            await expect(page.locator("article h3")).to_have_text("Black boots")
            assert [await page.locator("#" + id_).input_value() for id_ in ("size", "price", "sort")] == ["8", "100", "low"]
            assert "boots" not in json.dumps(await page.evaluate("history.state"))
            await back()
            await expect(page.locator("#results")).to_be_hidden()
            await expect(page.locator("#query")).to_have_value("")
            await page.go_forward()
            await expect(page.locator("article h3")).to_have_text("Black boots")
            await page.go_forward()
            await expect(page.locator("article h3")).to_have_text("Linen shirt")
            assert requests == ["Black boots under $200", "linen"]
        elif scenario == "restore valid query":
            await search("linen")
            await expect(page.locator("article h3")).to_have_text("Linen shirt")
            await search("x")
            assert not await page.locator("#query").evaluate("q => q.validity.valid")
            await back()
            await expect(page.locator("#query")).to_have_value("Black boots under $200")
            assert await page.locator("#query").evaluate("q => q.validity.valid")
            await page.locator("#query").press("Enter")
            await expect(page.locator("article")).to_have_count(2)
            assert len(requests) == 3
        elif scenario == "recreated page":
            await page.goto(ORIGIN + "/saved")
            await back()
            await page.locator("#query").wait_for()
            if await page.locator("#query").input_value():
                await expect(page.locator("article")).to_have_count(2)
            else:
                await expect(page.locator(".sub").first).to_contain_text("previous search")
                await search("linen")
                await expect(page.locator("article h3")).to_have_text("Linen shirt")
            assert "boots" not in json.dumps(await page.evaluate("history.state")).lower()
            assert requests in (["Black boots under $200"], ["Black boots under $200", "linen"])
        elif scenario == "pending search":
            await search("slow")
            late = await asyncio.wait_for(waiting.get(), 2)
            await back()
            await late.fulfill(json={"items": [shirt]})
            await expect(page.locator("article")).to_have_count(2)
            await page.go_forward()
            await expect(page.locator("#retry")).to_be_visible()
            await expect(page.locator("#query")).to_have_value("slow")
            assert len(requests) == 2
        elif scenario == "switch choice":
            await page.locator(".save").first.tap()
            late = await asyncio.wait_for(waiting.get(), 2)
            await page.locator(".save").last.tap()
            await expect(page.locator("#access-note")).to_contain_text("Blue cap")
            await late.fulfill(status=401)
            await expect(page.locator(".save").first).to_be_enabled()
            await expect(page.locator("#access-note")).to_contain_text("Blue cap", timeout=500)
            await back()
            await expect(page.locator("#access")).to_be_hidden()
        elif scenario == "leave choice":
            await page.locator(".save").first.tap()
            late = await asyncio.wait_for(waiting.get(), 2)
            await search("linen")
            await expect(page.locator("article h3")).to_have_text("Linen shirt")
            await late.fulfill(status=200)
            await page.wait_for_timeout(180)
            assert page.url == SHOP and not await page.evaluate("sessionStorage.getItem('vesta-selection')")
        assert not errors, errors
    finally:
        await context.close()


async def main():
    failures = []
    async with async_playwright() as p:
        for engine, width in [(p.chromium, 320), (p.webkit, 320), (p.chromium, 384), (p.webkit, 384), (p.chromium, 1280)]:
            browser = await engine.launch()
            try:
                for scenario in ("empty catalog", "size recovery", "history", "recreated page", "restore valid query", "pending search", "switch choice", "leave choice", "skip to search"):
                    try:
                        await exercise(browser, width, scenario)
                        print("PASS", engine.name, width, scenario)
                    except Exception as exc:
                        failures.append((engine.name, width, scenario))
                        print("FAIL", *failures[-1], type(exc).__name__, str(exc)[:140])
            finally:
                await browser.close()
    assert not failures, failures


if __name__ == "__main__":
    asyncio.run(main())
