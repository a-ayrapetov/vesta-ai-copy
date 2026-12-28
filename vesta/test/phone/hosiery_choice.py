"""Local production bundle, intercepted catalog and synthetic prices. No shopper photo."""
import json
import os
import sys
from pathlib import Path
from chat_results import cpu, expect, open_chat, sync_playwright


def illustration(url):
    # The whole catalog is synthetic, including these simple silhouettes.
    if "11.jpg" in url:
        shape = '<path d="M57 20Q80 43 103 20L125 29L148 65L121 79L112 65V140H48V65L39 79L12 65L35 29Z"/>'
    else:
        color = "#332e2d" if "12.jpg" in url else "#68404f"
        shape = "".join(f'<path fill="{color}" transform="translate({x},0)" d="M0 15H31L23 115Q23 124 37 133Q41 145 26 144L5 137Q-1 135 4 114Z"/>' for x in (40, 84))
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 160" fill="#28272a">{shape}</svg>'


def item(i, title, cents, seller):
    image = f"https://cdn.shopify.com/s/files/{i}.jpg"
    return dict(id=f"id-{i}", name=title, priceCents=cents, currency="USD", store=seller,
                sizes=["M"], listedSize="M", url=f"https://shop.invalid/offer?variant={i}",
                image=image, images=[image])


def exercise(browser, reverse, width, scale, shots):
    tee = item(11, "Motörhead England Tee", 3000, "Venue")
    lace = item(12, "Black lace-top stockings", 1399, "Bay")
    mesh = item(13, "Diamond net stay-ups", 1850, "Elm")
    rails = [dict(label="Shoes and accessories", items=[lace]), dict(label="Tights", items=[mesh])]
    if reverse:
        rails.reverse()
    rails.insert(0, dict(label="Tee", items=[tee]))
    first, second = (mesh, lace) if reverse else (lace, mesh)
    initial, after = ("$48.50", "$43.99") if reverse else ("$43.99", "$48.50")
    question = "A band tee with stockings"
    page, sends, issues = open_chat(browser, width, 640 if width == 320 else 850, scale=scale,
                                   rails=rails, question=question, illustration=illustration)
    name = f"{browser.browser_type.name}-{width}-{scale}-{int(reverse)}"
    errors = []

    def shot(part):
        if shots:
            page.screenshot(path=Path(shots) / f"{name}-{part}.png")

    def check(valid, reason):
        if not valid:
            errors.append(reason)

    try:
        group = page.locator(".wear-look")
        text = group.inner_text()
        check(initial in text and "$62.49" not in text, f"opening total {text}")
        pairs = group.get_by_role("radio")
        check(pairs.count() == 2, "no pair choice")
        check(page.evaluate("document.documentElement.scrollWidth <= innerWidth"), "chat overflows")
        shot("chat")
        if pairs.count() == 2:
            check(pairs.first.is_checked(), "wrong initial pair")
            check(all(s in text for s in (first["name"], second["name"], "Bay", "Elm")), "pair details")
            pairs.last.tap()
            expect(pairs.last).to_be_checked()
            check(after in group.inner_text(), "total did not change")
            group.get_by_role("button", name="See this look on me").tap()
            room = page.locator("dialog[open] .fitting-items")
            expect(room.locator("li")).to_have_count(2)
            contents = room.inner_text()
            check(tee["name"] in contents and second["name"] in contents and first["name"] not in contents,
                  "fitting contains wrong pair")
            shot("room")
            page.locator("dialog[open] .sheet-close").tap()
            expect(page.locator("dialog[open]")).to_have_count(0)
            expect(pairs.last).to_be_checked()
        for i in range(3):
            save = page.locator(".rail .card-save").nth(i)
            save.tap()
            expect(save).to_have_attribute("aria-pressed", "true")
        page.locator("nav").get_by_text("Saved", exact=True).tap()
        expect(page.locator(".saved-pieces .pick-piece")).to_have_count(3)
        for i in range(3):
            add = page.locator(".saved-pieces .pick-piece").nth(i)
            add.tap()
            expect(add).to_have_attribute("aria-pressed", "true")
        review = page.locator(".look-review")
        start = review.inner_text()
        check("$" not in start, f"conflicting Review total {start}")
        check(page.locator(".look-total").count() == 0, "conflicting builder total")
        fit = page.get_by_role("button", name="Try on this look", exact=True)
        check(not fit.count(), "duplicate fitting enabled")
        check(page.evaluate("document.documentElement.scrollWidth <= innerWidth"), "saved overflows")
        shot("conflict")
        review.tap()
        builder = page.locator(".look-builder")
        check("one pair" in builder.inner_text().lower(), "missing pair guidance")
        builder.get_by_role("button", name="Take out " + first["name"]).tap()
        expect(page.locator(".look-total")).to_have_text(after)
        check(after in review.inner_text(), "stale price after correction")
        check(page.locator(".saved-pieces .card").count() == 3, "removed a saved item")
        expect(fit).to_be_visible()
        fit.tap()
        expect(page.locator("dialog[open] .fitting-items li")).to_have_count(2)
        chosen = page.locator("dialog[open] .fitting-items").inner_text()
        check(second["name"] in chosen and first["name"] not in chosen, "wrong saved pair")
        check(sends == [question] and not issues, "unexpected request or page error")
    finally:
        page.context.close()
    print(json.dumps(dict(case=name, errors=errors, passed=not errors)), flush=True)
    return not errors


def variants(browser):
    tee = item(11, "Band tee", 3000, "Venue")
    a = item(12, "Classic thigh‑highs", 1399, "Bay")
    b = item(13, "Black tights", 1850, "Elm")
    c = dict(a, variantId="99", listedColor="Plum", priceCents=1600, store="Dune")
    a.update(variantId="12", listedColor="Black")
    # Same listing ID, URL, title and size. Different offers. Repeating the exact same offer must not add a row.
    rails = [dict(label="Shirts", items=[tee]), dict(label="Tights", items=[a, b]),
             dict(label="Boots and stockings", items=[c]), dict(label="More styles", items=[b])]
    page, sends, issues = open_chat(browser, 320, 640, rails=rails, question="Band tee and tights",
                                   illustration=illustration)
    try:
        group = page.locator(".wear-look")
        expect(group.get_by_role("radio")).to_have_count(2)
        group.get_by_role("button", name="Show all 3 pairs").tap()
        expect(group.get_by_role("radio")).to_have_count(3)
        group.get_by_role("radio", name="Classic thigh‑highs, Color Plum", exact=False).tap()
        expect(group).to_contain_text("$46 together")
        group.get_by_role("button", name="See this look on me").tap()
        selected = page.locator("dialog[open] .fitting-items li")
        expect(selected).to_have_count(2)
        for value in ("Classic thigh‑highs", "Plum", "Dune", "$16"):
            expect(selected.last).to_contain_text(value)
        assert len(sends) == 1 and not issues
    finally:
        page.context.close()
    print(json.dumps(dict(case=browser.browser_type.name + "-variants", passed=True)), flush=True)


if __name__ == "__main__":
    results = []
    with sync_playwright() as pw:
        for engine in (pw.chromium, pw.webkit):
            with cpu(engine) as b:
                for width, scale in ((320, 100), (384, 200), (1280, 100)):
                    if "--quick" in sys.argv and width != 320:
                        continue
                    for reverse in (False, True):
                        results.append(exercise(b, reverse, width, scale, os.getenv("VESTA_SHOTS")))
                if "--quick" not in sys.argv:
                    variants(b)
    assert all(results)
