"""Run after npm run build. Fulfill every browser request in process, including the legacy API."""
import os
import tempfile
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

dist = Path(os.environ.get("VESTA_TEST_DIST", Path(__file__).resolve().parents[2] / "dist")).resolve()
assert (dist / "index.html").is_file()
shots = Path(tempfile.mkdtemp())
base = "http://127.0.0.1:8932"


def exercise(browser, mode):
    engine = browser.browser_type.name
    context = browser.new_context(viewport={"width": 384, "height": 740}, is_mobile=True,
                                  has_touch=True, service_workers="block")
    if mode == "denied":
        context.add_init_script("Object.defineProperty(window,'indexedDB',{get(){throw new Error('disabled')}})")
    if mode in ("aborted", "marker"):
        # Simulate disk failure on the last data record or on the final migration marker.
        failed = "fit" if mode == "aborted" else "moved"
        context.add_init_script("""const put = IDBObjectStore.prototype.put;
            IDBObjectStore.prototype.put = function(value, key) {
                const req = put.call(this, value, key);
                if (this.name === 'notes' && key === 'FAILED') this.transaction.abort();
                return req;
            };""".replace("FAILED", failed))
    old = [dict(id="shop-boot", name="Old boots", url="https://example.invalid/boots",
                store="Example", image="/icon-512.png", images=["/icon-512.png"],
                priceCents=5678, sizes=["S"], about="")]
    calls, errors = [], []

    def fixture(route):
        req = route.request
        path = urlsplit(req.url).path
        if not req.url.startswith(base + "/"):
            return route.abort()
        if path.startswith("/api/"):
            calls.append(req.method + " " + path)
            if calls[-1] == "DELETE /api/me":
                old.clear()
                return route.fulfill(json={"ok": True})
            if path == "/api/fit" and not old:
                return route.fulfill(content_type="application/json", body="null")
            return route.fulfill(json={"/api/saved": old, "/api/health": {"status": "ok"},
                                       "/api/fit": {"audience": "masculine", "heightCm": 180}}.get(path, []))
        file = (dist / path.lstrip("/")).resolve()
        if not file.is_file() or dist not in file.parents:
            file = dist / "index.html"
        return route.fulfill(path=file)

    context.route("**/*", fixture)
    p = context.new_page()
    p.set_default_timeout(5000)
    p.on("pageerror", lambda error: errors.append(error.name))
    button = lambda name: p.get_by_role("button", name=name, exact=True)
    p.goto(base + "/saved")
    if mode in ("aborted", "marker"):
        expect(p.get_by_role("alert")).to_contain_text("could not")
        assert old and "DELETE /api/me" not in calls, calls
    else:
        button("Add to look: Old boots").click()
        p.get_by_label("Look name", exact=True).fill("Concert")
        button("Save look").click()
        expect(button("Concert")).to_be_visible()
        if mode == "denied":
            assert old and "DELETE /api/me" not in calls, calls
            expect(p.get_by_role("alert")).to_contain_text("Temporary")
            expect(p.get_by_role("status")).to_contain_text("this tab")
            expect(p.get_by_text("Look saved on this device.")).to_have_count(0)
            assert p.evaluate("document.documentElement.scrollWidth <= innerWidth")
            p.evaluate("window.scrollTo(0,0)")
            p.screenshot(path=shots / f"{engine}-temporary.png")
            p.get_by_role("link", name="My fit", exact=True).click()
            button("Save my fit").click()
            expect(p.locator("form [role=status]")).to_contain_text("this tab")
            p.get_by_role("link", name="Saved", exact=True).click()
            expect(button("Concert")).to_be_visible()
        p.reload()
        expect(p.locator(".wall .card")).to_have_count(1)
        expect(button("Concert")).to_have_count(0 if mode == "denied" else 1)
        assert calls.count("DELETE /api/me") == (0 if mode == "denied" else 1), calls
        if mode == "normal":
            expect(p.get_by_role("alert")).to_have_count(0)
    assert not errors, errors
    print(engine, mode, "PASS", "legacy deletes", calls.count("DELETE /api/me"))
    context.close()


with sync_playwright() as api:
    print("Screenshots", shots)
    for engine in [api.chromium, api.webkit]:
        browser = engine.launch()
        for mode in ("denied", "aborted", "marker", "normal"):
            exercise(browser, mode)
        browser.close()
