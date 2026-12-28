"""Run after npm run build. Exercise real IndexedDB commits and aborts entirely offline."""
import os
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

dist = Path(os.environ.get("VESTA_TEST_DIST", Path(__file__).resolve().parents[2] / "dist")).resolve()
assert (dist / "index.html").is_file()
base = "http://127.0.0.1:8932"

# Queue harmless reads in the same transaction until the test releases the write.
# A deadline protects against a failed test leaving the transaction alive.
delay = """() => {
  const get = IDBObjectStore.prototype.get;
  IDBObjectStore.prototype.get = function(key) {
    const result = get.call(this, key);
    if (key === "saved-looks" && this.transaction.mode === "readwrite" && window.pauseWrite) {
      const start = performance.now();
      window.held = true;
      const hold = () => {
        if (window.pauseWrite && performance.now() - start < 5000) {
          get.call(this, "__pause").onsuccess = hold;
          return;
        }
        if (window.failWrite) this.transaction.abort();
        window.held = false;
      };
      hold();
    }
    return result;
  };
}"""


def exercise(browser):
    ctx = browser.new_context(viewport={"width": 390, "height": 782}, is_mobile=True,
                              has_touch=True, service_workers="block")
    shelf = [dict(id="shop-" + str(i), name=title, image="/icon-512.png", images=["/icon-512.png"],
                  priceCents=2500, store="Example", sizes=["S", "M"], url=f"https://example.invalid/{i}", about="")
             for i, title in enumerate(["Blue shirt", "Black jeans"])]

    def serve(route):
        req = route.request
        if not req.url.startswith(base + "/"):
            return route.abort()
        path = urlsplit(req.url).path
        if path.startswith("/api/"):
            if path == "/api/fit":
                return route.fulfill(content_type="application/json", body="null")
            if req.method == "DELETE" and path == "/api/me":
                shelf.clear()
                return route.fulfill(json={"ok": True})
            assert req.method == "GET", path
            return route.fulfill(json={"/api/saved": shelf, "/api/health": {"status": "ok"}}.get(path, []))
        file = (dist / path.lstrip("/")).resolve()
        return route.fulfill(path=file if dist in file.parents and file.is_file() else dist / "index.html")

    ctx.route("**/*", serve)
    p = ctx.new_page()
    errors = []
    p.on("pageerror", lambda error: errors.append(error.name))
    p.set_default_timeout(5000)
    button = lambda text: p.get_by_role("button", name=text, exact=True)
    name = p.get_by_label("Look name", exact=True)
    take_out = button("Take out Blue shirt")
    p.goto(base + "/saved")
    button("Add to look: Blue shirt").tap()
    button("Add to look: Black jeans").tap()
    p.evaluate(delay)

    def slow(action, abort=False):
        p.evaluate("window.pauseWrite = true")
        button(action).tap()
        p.wait_for_function("window.held && document.querySelector('.look-actions button').disabled")
        try:
            assert p.locator(".look-builder").get_attribute("aria-busy") == "true"
            assert not name.is_editable(), "rename still accepted"
            assert take_out.is_disabled(), "removal still accepted"
            if action == "Confirm removal":
                assert button("Cancel").is_disabled(), "a confirmed deletion still offers cancellation"
            assert p.evaluate("window.held")
        finally:
            p.evaluate("fail => { window.failWrite = fail; window.pauseWrite = false; }", abort)
        p.wait_for_function("!window.held")
        if abort:
            expect(p.locator(".look-notice")).to_contain_text("could not")
        if abort or action != "Confirm removal":
            expect(name).to_be_editable()
            expect(take_out).to_be_enabled()
        print(browser.browser_type.name, action, "abort" if abort else "commit", flush=True)

    name.fill("Beach")
    slow("Save look")
    button("Beach").wait_for()
    name.fill("Boardwalk")
    slow("Update look", abort=True)
    expect(name).to_have_value("Boardwalk")
    expect(button("Beach")).to_be_visible()
    expect(p.locator(".look-total")).to_have_text("$50")
    slow("Update look")
    button("Boardwalk").wait_for()
    take_out.tap()
    button("Update look").tap()
    expect(button("Update look")).to_be_enabled()
    p.reload()
    button("Boardwalk").tap()
    expect(p.locator(".look-total")).to_have_text("$25")
    button("Add to look: Blue shirt").tap()
    p.evaluate(delay)
    button("Delete look").tap()
    slow("Confirm removal", abort=True)
    expect(button("Delete look")).to_be_enabled()
    p.reload()
    button("Boardwalk").tap()
    expect(p.locator(".look-total")).to_have_text("$25")
    button("Add to look: Blue shirt").tap()
    p.evaluate(delay)
    button("Delete look").tap()
    button("Cancel").tap()
    expect(button("Boardwalk")).to_be_visible()
    button("Delete look").tap()
    slow("Confirm removal")
    expect(button("Boardwalk")).to_have_count(0)
    p.reload()
    expect(p.locator(".wall .card")).to_have_count(2)
    expect(button("Boardwalk")).to_have_count(0)
    button("Add to look: Blue shirt").tap()
    expect(name).to_be_editable()
    assert not errors, errors
    ctx.close()


with sync_playwright() as api:
    for engine in [api.chromium, api.webkit]:
        options = ({"args": ["--disable-gpu", "--disable-webgl"]} if engine == api.chromium else
                   {"env": {**os.environ, "WEBKIT_DISABLE_COMPOSITING_MODE": "1", "WEBKIT_DISABLE_DMABUF_RENDERER": "1"}})
        browser = engine.launch(headless=True, **options)
        try:
            exercise(browser)
        finally:
            browser.close()
