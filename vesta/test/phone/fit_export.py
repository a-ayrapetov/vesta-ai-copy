"""A backup must not carry another tab's profile under an earlier opt-in."""
import json
import os
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import expect, sync_playwright

ORIGIN = "https://vesta.test"
DIST = Path(__file__).resolve().parents[2] / "dist"
GUEST = "a" * 32


def exercise(browser, stage, change):
    errors, downloads = [], []
    context = browser.new_context(viewport={"width": 360, "height": 740}, is_mobile=True,
                                  has_touch=True, service_workers="block", locale="en-GB")

    def respond(route):
        request = route.request
        if request.url.startswith("blob:" + ORIGIN + "/"):
            return route.continue_()
        path = urlsplit(request.url).path
        if request.url.startswith(ORIGIN + "/"):
            if request.method == "POST" and path == "/api/picks":
                return route.fulfill(json=[])
            if request.method == "GET" and path == "/fit":
                html = (DIST / "index.html").read_text("utf8")
                return route.fulfill(content_type="text/html", body=html.replace(
                    "<html ", f'<html data-vesta-visitor="{GUEST}" ', 1))
            asset = (DIST / path.lstrip("/")).resolve()
            if request.method == "GET" and asset.is_relative_to(DIST) and asset.is_file():
                return route.fulfill(path=asset)
        errors.append((request.method, path))
        route.abort()

    context.route("**/*", respond)
    context.add_init_script("""
        window.files = {created: 0, revoked: 0};
        for (const [method, key] of [['createObjectURL','created'], ['revokeObjectURL','revoked']]) {
          const original = URL[method];
          URL[method] = function (...args) { window.files[key]++; return original.apply(this, args); };
        }
    """)

    def tab():
        page = context.new_page()
        page.set_default_timeout(6000)
        page.on("pageerror", lambda e: errors.append(e.name))
        page.on("download", downloads.append)
        page.goto(ORIGIN + "/fit")
        page.locator("#waist").wait_for()
        return page

    def save(page, value):
        page.locator("#waist").fill(value)
        page.get_by_role("button", name="Save my fit").tap()
        status = page.locator("form [role=status]")
        if value:
            expect(status).to_have_text("Saved.")
        else:
            expect(status).to_contain_text("Add your height")

    try:
        first = tab()
        save(first, "72")
        first.locator(".transfer summary").tap()
        include = first.get_by_role("checkbox", name="Include my measurements and fit preferences")
        prepare = first.get_by_role("button", name="Prepare a copy")
        download = first.get_by_role("button", name="Download copy")
        include.check()
        expect(prepare).to_be_enabled()
        if stage == "download":
            prepare.tap()
            expect(download).to_be_enabled()
        second = tab()
        expect(second.locator("#waist")).to_have_value("72")
        if change != "replace":
            save(second, "")
        if change != "clear":
            save(second, "91" if change == "replace" else "72")

        # Exercise the action even if the first tab hasn't received a focus event.
        action = prepare if stage == "prepare" else download
        if action.is_visible() and action.is_enabled():
            action.evaluate("button => button.click()")
        reload_fit = first.get_by_role("button", name="Reload my fit")
        expect(reload_fit).to_be_visible()
        expect(include).not_to_be_checked()
        expect(include).to_be_disabled()
        expect(download).to_have_count(0)
        assert not downloads and first.evaluate("files.created") == 0, "stale file exposed"

        reload_fit.tap()
        expected = {"replace": "91", "clear": "", "reenter": "72"}[change]
        expect(first.locator("#waist")).to_have_value(expected)
        first.locator(".transfer summary").tap()
        expect(include).not_to_be_checked()
        include.check()
        prepare.tap()
        with first.expect_download() as event:
            download.tap()
        data = json.loads(event.value.path().read_text("utf8"))
        assert data["fit"]["measurements"].get("waist") == (int(expected) if expected else None)
        first.wait_for_function("files.created === 1 && files.revoked === 1")
        assert len(downloads) == 1
        assert not errors, errors
    finally:
        context.close()


if __name__ == "__main__":
    failures = []
    with sync_playwright() as api:
        for engine in (api.chromium, api.webkit):
            args = ["--disable-gpu", "--disable-background-networking"] if engine.name == "chromium" else []
            with engine.launch(headless=True, args=args, env={**os.environ, "LIBGL_ALWAYS_SOFTWARE": "1",
                                                             "WEBKIT_DISABLE_COMPOSITING_MODE": "1"}) as browser:
                for stage in ("prepare", "download"):
                    for change in ("replace", "clear", "reenter"):
                        try:
                            exercise(browser, stage, change)
                            print(engine.name, stage, change, "PASS", flush=True)
                        except Exception as error:
                            failures.append((engine.name, stage, change))
                            print(*failures[-1], "FAIL", str(error)[:350], flush=True)
    assert not failures, failures
