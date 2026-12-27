"""Use the shop while store.js is still loading. No network, photo or AI access."""
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import expect, sync_playwright

DIST = Path(__file__).resolve().parents[2] / "dist"
SITE = "https://vesta.test"
BOOTS = "Black boots under $200"


def check(browser, case):
    native = case.startswith("native")
    ctx = browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True,
                              has_touch=True, offline=True, service_workers="block",
                              user_agent="VestaAndroid/1.4" if native else None)
    ctx.set_default_timeout(6000)
    held, calls, errors = [], [], []
    scope = "a" * 32

    def serve(route):
        request = route.request
        path = urlsplit(request.url).path
        if not request.url.startswith(SITE + "/"):
            errors.append("external request")
            return route.abort()
        if request.method == "POST":
            if path == "/api/store-search" and list(request.post_data_json) == ["message"]:
                calls.append(request.post_data_json["message"])
                return route.fulfill(json={"items": []})
            if path == "/api/visitor" and request.post_data_json == {}:
                calls.append("visitor")
                return route.fulfill(json={"mode": "visitor", "scope": scope})
            errors.append("unexpected write")
            return route.abort()
        if path == "/shop":
            page = (DIST / "shop/index.html").read_text("utf8")
            return route.fulfill(content_type="text/html", body=page.replace("<html ", "<html data-visitor-mode ", 1))
        if path == "/shop/store.js":
            held.append(route)
            return
        if path == "/":
            return route.fulfill(content_type="text/html", body="<title>Stylist</title>")
        file = (DIST / path.lstrip("/")).resolve()
        if DIST in file.parents and file.is_file():
            return route.fulfill(path=file)
        return route.fulfill(status=404)

    ctx.route("**/*", serve)
    page = ctx.new_page()
    page.on("pageerror", lambda error: errors.append(error.name))
    try:
        page.goto(SITE + "/shop" + ("#find-my-look" if native else ""), wait_until="commit")
        boots = page.locator(".ideas button").first
        query = page.locator("#query")
        boots.wait_for()
        assert len(held) == 1
        goal = []
        if case == "native":
            goal = ["visitor"]
        elif case == "native-draft":
            query.fill("draft")
        elif case == "skip":
            page.locator(".skip").focus()
            page.keyboard.press("Enter")
            expect(query).to_be_focused()
            assert page.url == SITE + "/shop"
        elif case in ("photo", "stylist"):
            page.locator("#photo-start" if case == "photo" else "#studio").tap()
            goal = ["visitor"]
        elif case in ("typed", "edit"):
            query.fill("blue shirt")
            query.press("Enter")
            if case == "edit":
                query.fill("changed my mind")
            else:
                goal = ["blue shirt"]
        else:
            boots.tap()
            if case == "replace":
                page.locator(".ideas button").last.tap()
                goal = ["Silk dresses"]
            elif case == "repeat":
                boots.tap()
                goal = [BOOTS]
            elif case in ("cancel", "native-cancel"):
                page.keyboard.press("Escape")
            elif case in ("single", "native-back"):
                goal = [BOOTS]
        assert not calls
        if case == "error":
            held[0].abort()
            expect(page.locator("#shop-start a")).to_be_visible()
        else:
            held[0].fulfill(path=DIST / "shop/store.js")
            if goal == ["visitor"]:
                page.wait_for_url(SITE + ("/#photo" if case in ("photo", "native") else "/"))
            else:
                page.wait_for_load_state("domcontentloaded")
                expect(page.locator("#shop-start")).to_be_hidden()
                if goal:
                    expect(page.locator("#results")).to_be_visible()
                if case == "edit":
                    expect(query).to_have_value("changed my mind")
                if case == "native-draft":
                    expect(query).to_have_value("draft")
                if case == "native-back":
                    page.go_back()
                    expect(boots).to_be_visible()
                assert page.url == SITE + "/shop"
        page.wait_for_timeout(150)
        assert calls == goal and not errors, (case, calls, errors)
        print(browser.browser_type.name, case, "PASS", flush=True)
    finally:
        ctx.close()


if __name__ == "__main__":
    with sync_playwright() as pw:
        for engine in (pw.chromium, pw.webkit):
            with engine.launch() as browser:
                for action in ("single", "repeat", "replace", "typed", "edit", "skip", "photo", "stylist",
                               "cancel", "error", "native", "native-back", "native-draft", "native-cancel"):
                    check(browser, action)
