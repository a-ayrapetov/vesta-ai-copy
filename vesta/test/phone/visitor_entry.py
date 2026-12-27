"""Public entry at the real root path. Each case uses a fresh offline browser context."""
import os
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright
from shop_to_saved import DIST, ORIGIN


def exercise(browser, path, action, mode):
    ctx = browser.new_context(viewport={"width": 384, "height": 740}, has_touch=True,
                              is_mobile=True, service_workers="block", offline=True)
    page = ctx.new_page()
    page.set_default_timeout(4000)
    starts, errors, documents = [], [], []
    page.on("pageerror", lambda e: errors.append(e.name))
    scope = "a" * 32
    def respond(route):
        req = route.request
        url = urlsplit(req.url)
        if req.url.startswith(ORIGIN + "/"):
            if url.path == "/api/visitor" and req.method == "POST" and req.post_data_json == {}:
                starts.append(True)
                if mode == "reject":
                    return route.fulfill(status=401)
                return route.fulfill(json={"mode": "visitor", "scope": scope, "confirmCookie": True})
            if url.path == "/api/visitor" and req.method == "GET":
                return route.fulfill(json={"mode": "visitor"})
            if url.path == "/saved" and req.method == "HEAD" and mode == "closed":
                return route.fulfill(status=401)
            if req.method == "GET" and url.path in ("/", "/shop"):
                documents.append(url.path)
                if starts and mode == "open" and url.path == "/":
                    html = (DIST / "index.html").read_text(encoding="utf8")
                    html = html.replace("<html ", f'<html data-vesta-visitor="{scope}" ', 1)
                else:
                    html = (DIST / "shop/index.html").read_text(encoding="utf8")
                    if mode != "closed":
                        html = html.replace("<html ", "<html data-visitor-mode ", 1)
                return route.fulfill(content_type="text/html", body=html)
            if req.method == "GET" and url.path == "/api/ideas":
                return route.fulfill(json=[])
            asset = (DIST / url.path.lstrip("/")).resolve()
            if req.method == "GET" and asset.is_relative_to(DIST) and asset.is_file():
                return route.fulfill(path=asset)
        errors.append((req.method, url.path))
        route.abort()

    ctx.route("**/*", respond)
    try:
        page.goto(ORIGIN + path)
        expect(page.locator("#invite-note")).to_have_js_property("hidden", mode != "closed")
        page.locator("#" + action).tap()
        password = page.locator('input[type=password]:visible')
        if mode == "closed":
            expect(password).to_be_visible()
            assert not starts
        elif mode == "reject":
            expect(page.locator(".entry-issue")).to_be_visible(timeout=1600)
            expect(password).to_have_count(0)
            expect(page.locator("#" + action)).to_be_enabled()
            assert len(starts) == 1 and len(documents) == 1
            page.locator("#member").tap()
            expect(password).to_be_visible()
        else:
            expect(page.locator("html[data-vesta-visitor] .welcome h1")).to_be_visible(timeout=2500)
            expect(page.get_by_text("Add a photo of yourself", exact=True)).to_be_visible()
            expect(page).to_have_url(ORIGIN + "/")
            expect(password).to_have_count(0)
            assert len(starts) == 1 and len(documents) == 2
            if folder := os.getenv("VESTA_ENTRY_SHOTS"):
                if path == "/" and action == "photo-start":
                    page.screenshot(path=Path(folder) / f"{browser.browser_type.name}-entry.png")
        assert not errors, errors
    finally:
        ctx.close()


if __name__ == "__main__":
    failures = []
    with sync_playwright() as pw:
        for engine in (pw.chromium, pw.webkit):
            with engine.launch() as browser:
                for path, action, mode in [
                    ("/", "photo-start", "open"), ("/", "studio", "open"),
                    ("/shop", "photo-start", "open"), ("/?start=photo", "photo-start", "open"),
                    ("/", "photo-start", "reject"), ("/", "studio", "reject"),
                    ("/", "photo-start", "closed"),
                ]:
                    try:
                        exercise(browser, path, action, mode)
                        print(engine.name, path, action, mode, "PASS")
                    except Exception as exc:
                        failures.append((engine.name, path, action, mode))
                        print(*failures[-1], "FAIL", str(exc)[:150])
    assert not failures, failures
