"""Local-only photo draft. Use the shop portrait and the real on-device picker."""
import json
import os
import re
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import expect, sync_playwright
from people import DIST, ORIGIN, POLICY, fixture, check_pixels


def exercise(browser, width, height):
    engine = browser.browser_type.name
    ctx = browser.new_context(viewport=dict(width=width, height=height), is_mobile=width < 900,
                              has_touch=True, offline=True, service_workers="block", reduced_motion="reduce")
    ctx.add_init_script("Object.defineProperty(navigator, 'onLine', {get: () => true})")
    errors, posts = [], []

    def route(r):
        u = r.request.url
        if u.startswith("blob:" + ORIGIN + "/"):
            return r.continue_()
        if not u.startswith(ORIGIN + "/"):
            errors.append("unexpected origin")
            return r.abort()
        path = urlsplit(u).path
        if r.request.method != "GET":
            posts.append((path, r.request.post_data_json))
            if path != "/api/chat":
                return r.abort()
            if width == 384 and len(posts) == 1:
                return r.abort()
            reply = dict(step="done", ask=posts[-1][1]["message"], reply="Here is your look.", rails=[])
            return r.fulfill(content_type="application/x-ndjson", body=json.dumps(reply)+"\n")
        if path == "/":
            html = (DIST / "index.html").read_text("utf8")
            html = html.replace("<html ", '<html data-vesta-visitor="' + "a"*32 + '" ')
            return r.fulfill(content_type="text/html", body=html, headers={"Content-Security-Policy": POLICY})
        if path.startswith("/api/"):
            return r.fulfill(content_type="application/json", body="null" if path == "/api/fit" else "[]")
        asset = DIST / path.lstrip("/")
        return r.fulfill(path=asset) if asset.is_file() else r.fulfill(status=404)

    ctx.route("**/*", route)
    page = ctx.new_page()
    page.on("pageerror", lambda e: errors.append(e.name))
    page.set_default_timeout(10000)
    def shot(label):
        if folder := os.getenv("VESTA_DRAFT_SHOTS"):
            page.screenshot(path=Path(folder) / f"{engine}-{width}-{label}.png")
    def button(name):
        return page.get_by_role("button", name=name, exact=True)
    def fits():
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    try:
        page.goto(ORIGIN)
        page.locator(".welcome input[type=file]").first.set_input_files(DIST / "shop/campaign.webp")
        img = page.locator(".attached img")
        img.wait_for()
        img.evaluate("img => img.decode()")
        shot("photo")
        assert img.bounding_box()["height"] >= min(height * .26, 250), "draft shrank to a thumbnail"
        expect(img).to_have_css("object-fit", "contain")
        expect(page.locator(".composer h1")).to_be_focused(timeout=800)
        expect(page.locator('.composer a[href="/privacy"]')).to_be_visible(timeout=800)
        review = button("Review photo")
        expect(review).to_be_visible()
        expect(review).to_have_accessible_description("Your photo stays here until you confirm.")
        expect(page.locator(".store-search")).to_have_count(0)
        fits()
        assert review.evaluate("""b => b.getBoundingClientRect().bottom <=
            (innerWidth >= 960 ? innerHeight : document.querySelector('nav').getBoundingClientRect().top)""")
        text = page.locator(".composer textarea")
        text.fill("Just the jacket under $100")
        review.tap()
        expect(page.locator("#pick-name")).to_have_text("How should I use this photo?", timeout=6500)
        expect(button("Style me")).to_have_accessible_description(
            re.compile("Use my photo to suggest outfits.*send the whole photo to Vesta now"))
        expect(button("I like this outfit")).to_be_visible()
        shot("confirm")
        button("Cancel selection").tap()
        expect(img).to_have_count(0)
        choose = page.locator(".composer-row input").first
        expect(choose).to_be_focused(timeout=1000)
        expect(text).to_have_value("Just the jacket under $100")
        assert not posts
        choose.set_input_files(DIST / "shop/campaign.webp")
        img.wait_for()
        choose.set_input_files(dict(name="bad.jpg", mimeType="image/jpeg", buffer=b"bad"))
        expect(page.locator(".composer [role=alert]")).to_be_visible()
        expect(choose).to_be_focused(timeout=1000)
        expect(img).to_have_count(0)
        choose.set_input_files(fixture(page))
        button("Group photo? Pick a person").tap()
        button("Person 2").tap()
        expect(button("I like this outfit")).to_have_accessible_description(
            re.compile("Find similar pieces in stores.*Only this selection goes to Vesta when you tap Send to stylist"))
        shot("cutout")
        button("I like this outfit").tap()
        img.wait_for()
        check_pixels(img.get_attribute("src"), "red")
        expect(text).to_have_value("Just the jacket under $100")
        expect(page.locator(".composer h1")).to_have_text("Find similar pieces")
        expect(button("Send to stylist")).to_have_accessible_description("Only this selection goes to Vesta.")
        shot("selection")
        assert not posts
        button("Send to stylist").tap()
        if width == 384:
            retry = button("Send it again")
            expect(retry).to_be_visible()
            page.evaluate("window.dispatchEvent(new Event('online'))")
            assert len(posts) == 1
            retry.tap()
        expect(page.locator(".turn .reply")).to_have_text("Here is your look.")
        expected = 2 if width == 384 else 1
        assert len(posts) == expected and posts[0][0] == "/api/chat"
        body = posts[0][1]
        assert body["photoIntent"] == "look" and body["message"] == "Just the jacket under $100"
        assert all(path == "/api/chat" and req["photoIntent"] == "look" and req["photo"] == body["photo"] for path, req in posts)
        check_pixels(body["photo"], "red")
        choose.set_input_files(DIST / "shop/campaign.webp")
        img.wait_for()
        expect(img).to_be_in_viewport()
        page.evaluate("document.documentElement.style.fontSize = '200%'")
        fits()
        button("Remove photo").tap()
        expect(img).to_have_count(0)
        expect(choose).to_be_focused(timeout=1000)
        expect(page.locator(".turn .reply")).to_have_text("Here is your look.")
        assert not errors and len(posts) == expected, errors
        print(engine, width, "PASS review, cancel, replace, note, selected person only, remove, 200% text", flush=True)
    except Exception:
        shot("failure")
        raise
    finally:
        ctx.close()


if __name__ == "__main__":
    with sync_playwright() as pw:
        for kind in (pw.chromium, pw.webkit):
            browser = kind.launch()
            try:
                for w, h in ((384, 740), (320, 480), (430, 844), (1280, 800)):
                    exercise(browser, w, h)
            finally:
                browser.close()
