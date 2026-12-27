"""Activate the logo and verify the destination, independently of the app router."""
import json
import os
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import expect, sync_playwright
from shop_to_saved import DIST, ORIGIN, ITEM


def check(browser, width, guest):
    ctx = browser.new_context(viewport=dict(width=width, height=740), has_touch=True,
                              is_mobile=width < 600, offline=True, service_workers="block")
    ctx.add_init_script("Object.defineProperty(navigator,'onLine',{get:()=>true})")
    p = ctx.new_page()
    p.set_default_timeout(7000)
    errors, posts, documents = [], [], []
    p.on("pageerror", lambda err: errors.append(err.name))
    case = f"{browser.browser_type.name}-{width}-{'visitor' if guest else 'member'}"

    def serve(route):
        req = route.request
        path = urlsplit(req.url).path
        if not req.url.startswith(ORIGIN + "/"):
            errors.append("unexpected origin")
            return route.abort()
        if req.method == "POST":
            posts.append(path)
            if path == "/api/chat":
                reply = dict(step="done", ask=req.post_data_json["message"], reply="Mock answer", rails=[])
                return route.fulfill(content_type="application/x-ndjson", body=json.dumps(reply)+"\n")
            if path == "/api/store-search":
                image = ORIGIN + "/shop/campaign.webp"
                return route.fulfill(json=dict(items=[dict(ITEM, image=image, images=[image])]))
        if req.method != "GET":
            errors.append("unexpected write")
            return route.abort()
        if path in ("/", "/saved", "/closet", "/fit", "/shop"):
            documents.append(path)
            html = (DIST / ("shop/index.html" if path == "/shop" else "index.html")).read_text("utf8")
            if guest:
                mark = "data-visitor-mode" if path == "/shop" else 'data-vesta-visitor="' + "a"*32 + '"'
                html = html.replace("<html ", "<html " + mark + " ", 1)
            return route.fulfill(body=html, content_type="text/html")
        if path.startswith("/api/"):
            return route.fulfill(content_type="application/json", body="null" if path == "/api/fit" else "[]")
        file = (DIST / path.lstrip("/")).resolve()
        if DIST in file.parents and file.is_file():
            return route.fulfill(path=file)
        return route.fulfill(status=404)

    def shot(label):
        if width == 384 and guest and (folder := os.getenv("VESTA_HOME_SHOTS")):
            p.screenshot(path=Path(folder) / f"{case}-{label}.png", animations="disabled")

    def visit_home():
        logo = p.locator("a.wordmark")
        before = documents.count("/shop")
        if width < 600:
            logo.tap()
        else:
            logo.focus()
            p.keyboard.press("Enter")
        expect(p).to_have_url(ORIGIN + "/shop", timeout=3000)
        expect(p.locator("#photo-start")).to_be_visible()
        expect(p.locator("#query")).to_be_visible()
        expect(p.locator("#results")).to_be_hidden()
        expect(p.locator("#query")).to_have_value("")
        assert documents.count("/shop") == before + 1, "router never loaded the storefront"
        assert not p.locator(".app, input[type=password]:visible").count()

    ctx.route("**/*", serve)
    try:
        for where in ("/saved", "/fit", "/closet", "/"):
            p.goto(ORIGIN + where)
            p.locator("nav a[aria-current]").wait_for()
            if where == "/saved":
                shot("saved")
            visit_home()
            if where == "/saved":
                p.locator(".hero img").first.evaluate("img => img.decode()")
                shot("home")
            p.go_back()
            expect(p).to_have_url(ORIGIN + where)
            expect(p.locator("nav a[aria-current]")).to_have_attribute("href", where)
        p.locator(".composer textarea").fill("Blue jacket")
        p.locator(".composer .go").click()
        answer = p.locator(".turn .reply:not([role=status])")
        expect(answer).to_have_text("Mock answer")
        visit_home()
        p.go_back()
        expect(answer).to_have_text("Mock answer")
        expect(p.locator(".turn [role=status]")).to_have_count(0)
        p.get_by_role("button", name="New chat", exact=True).click()
        expect(p.locator(".app .welcome")).to_be_visible()
        expect(p).to_have_url(ORIGIN + "/")
        if width < 600:
            p.get_by_role("button", name="Past chats").tap()
        p.get_by_role("button", name="Blue jacket", exact=True).click()
        expect(answer).to_have_text("Mock answer")
        p.locator(".shop-link").click()
        expect(p.locator("#query")).to_be_visible()
        p.locator("#query").fill("Blue boots")
        p.locator("#query").press("Enter")
        expect(p.locator("#products article")).to_have_count(1)
        visit_home()
        assert posts == ["/api/chat", "/api/store-search"] and not errors, (posts, errors)
        print(case, "PASS 6 logo destinations, Back, New chat, reopen conversation, Shop, results reset", flush=True)
    except Exception:
        shot("failure")
        raise
    finally:
        ctx.close()


if __name__ == "__main__":
    with sync_playwright() as api:
        for engine in (api.chromium, api.webkit):
            with engine.launch() as browser:
                for width in (384, 320, 1280):
                    for guest in (True, False):
                        check(browser, width, guest)
