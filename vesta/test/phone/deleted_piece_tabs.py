"""Offline two-tab Closet regression. Only a synthetic green rectangle and the local build."""
from base64 import b64decode
from pathlib import Path
from os import getenv
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

DIST = Path(__file__).resolve().parents[2] / "dist"
SITE = "https://vesta.test"
REMOVED = "This piece was removed."
REPLY = "Fixture answer"


def snapshot(page):
    """Verify committed state from the other tab, independent of the React cards."""
    return page.evaluate("""async () => {
      const scope = document.documentElement.dataset.vestaVisitor;
      const db = await new Promise((ok, fail) => {
        const req = indexedDB.open('vesta' + (scope ? '-' + scope : ''));
        req.onsuccess = () => ok(req.result); req.onerror = fail;
      });
      const tx = db.transaction(['closet', 'notes']);
      const closet = tx.objectStore('closet').getAll();
      const queue = tx.objectStore('notes').get('outbox');
      await new Promise((ok, fail) => { tx.oncomplete = ok; tx.onabort = fail; });
      db.close();
      const photo = closet.result[0]?.photo;
      const image = photo && await new Promise((ok, fail) => {
        const reader = new FileReader();
        reader.onload = () => ok(reader.result); reader.onerror = fail;
        reader.readAsDataURL(new Blob([photo.bytes], {type: photo.type}));
      });
      return [closet.result.length, queue.result?.length ?? 0, image];
    }""")


def exercise(browser, guest, queued, remove, naming=False):
    scope = "a" * 32 if guest else None
    ctx = browser.new_context(offline=True, service_workers="block", has_touch=True,
                              is_mobile=True, viewport={"width": 384, "height": 740})
    ctx.set_default_timeout(6500)
    ctx.add_init_script("""Object.defineProperty(navigator, 'onLine', {get: () => !!window.connected});
        window.connect = () => { window.connected = true; dispatchEvent(new Event('online')); };""")
    posts, errors, suggestions = [], [], []
    original = None

    def serve(route):
        req = route.request
        if req.url.startswith("blob:" + SITE + "/"):
            return route.continue_()
        if not req.url.startswith(SITE + "/"):
            errors.append("external request")
            return route.abort()
        path = urlsplit(req.url).path
        if path.startswith("/api/") and req.headers.get("x-vesta-visitor") != scope:
            errors.append("wrong workspace")
        if naming and req.method == "POST" and path == "/api/name":
            suggestions.append(req.post_data_json["photo"] == original)
            return route.fulfill(json={"name": "Green jacket"})
        if req.method == "POST" and path == "/api/chat":
            body = req.post_data_json
            closet = body.get("mine", {}).get("closet", [])
            posts.append((body.get("photo") == original, any(p["name"] == "Synthetic coat" for p in closet)))
            return route.fulfill(content_type="application/x-ndjson",
                                 body='{"step":"done","ask":"Fixture","reply":"Fixture answer","rails":[]}\n')
        if req.method != "GET":
            errors.append("unexpected write")
            return route.abort()
        if path in ("/", "/closet"):
            html = (DIST / "index.html").read_text(encoding="utf8")
            if guest:
                html = html.replace("<html ", f'<html data-vesta-visitor="{scope}" ', 1)
            return route.fulfill(body=html, content_type="text/html")
        if path.startswith("/api/"):
            return route.fulfill(content_type="application/json", body="null" if path == "/api/fit" else "[]")
        asset = (DIST / path.lstrip("/")).resolve()
        return route.fulfill(path=asset) if DIST in asset.parents and asset.is_file() else route.fulfill(status=404)

    ctx.route("**/*", serve)
    ctx.on("page", lambda p: p.on("pageerror", lambda e: errors.append(e.name)))
    try:
        a = ctx.new_page()
        a.goto(SITE + "/closet")
        rect = a.evaluate("""() => {
          const canvas = document.createElement('canvas');
          canvas.width = 320; canvas.height = 400;
          const pen = canvas.getContext('2d');
          pen.fillStyle = '#23804a'; pen.fillRect(14, 15, 240, 325);
          return canvas.toDataURL().split(',')[1];
        }""")
        a.locator("input[type=file]").first.set_input_files(
            dict(name="fixture.png", mimeType="image/png", buffer=b64decode(rect)))
        name = a.locator(".piece-name")
        expect(name).to_have_value("New piece")
        if naming:
            suggest = a.get_by_role("button", name="Suggest name with AI", exact=True)
            expect(suggest).to_be_disabled()
            expect(a.get_by_text("Cloudflare AI", exact=False).first).to_be_visible()
            original = snapshot(a)[2]
            a.evaluate("connect()")
            expect(suggest).to_be_enabled()
            a.evaluate("sessionStorage.setItem('connection', 'yes')")
            a.add_init_script("window.connected = sessionStorage.getItem('connection') === 'yes'")
            a.reload()
            expect(suggest).to_be_enabled()
            a.locator("input[type=file]").first.set_input_files(
                dict(name="second.png", mimeType="image/png", buffer=b64decode(rect)))
            expect(suggest).to_have_count(2)
            expect(suggest.first).to_be_enabled()
            assert a.evaluate("document.documentElement.scrollWidth <= innerWidth")
            if folder := getenv("VESTA_CLOSET_SHOTS"):
                a.screenshot(path=Path(folder) / (browser.browser_type.name + "-closet.png"))
            assert not suggestions and not errors and not posts
            suggest.last.tap()
            expect(name.last).to_have_value("Green jacket")
            expect(name.first).to_have_value("New piece")
            assert suggestions == [True] and not errors and not posts
            return
        name.fill("Synthetic coat")
        name.press("Enter")
        expect(a.get_by_text("Name saved", exact=True)).to_be_visible()
        b = ctx.new_page()
        b.goto(SITE + "/closet")
        expect(b.locator(".piece-name")).to_have_value("Synthetic coat")
        count, pending, original = snapshot(b)
        assert count == 1 and not pending and original.startswith("data:image/")
        ask = a.get_by_role("button", name="What goes with it?", exact=True)
        expect(ask).to_be_enabled()
        if queued:
            ask.tap()
            expect(a.get_by_role("button", name="Try now", exact=True)).to_be_visible()
            assert snapshot(b)[1] == 1, "Question never reached the offline queue"
        if remove:
            b.get_by_role("button", name="Remove Synthetic coat").tap()
            expect(b.locator(".piece-name")).to_have_count(0)
        assert snapshot(b)[0] == int(not remove)
        assert not posts and not errors, (posts, errors)
        a.evaluate("connect()")
        if not queued and ask.is_visible():
            ask.tap()
        # Wait for the app to handle the request. Silence alone does not prove it was blocked.
        a.wait_for_function("""([removed, reply, queued]) => document.body.innerText.includes(removed)
            || document.body.innerText.includes(reply)
            || (!queued && location.pathname === '/closet' && !document.querySelector('.piece-name'))""",
            arg=[REMOVED, REPLY, queued])
        assert posts == ([] if remove else [(True, True)]), ("chat (same photo, same name)", posts)
        if remove and (queued or name.is_visible()):
            expect(a.get_by_text(REMOVED)).to_be_visible()
        if not remove:
            expect(a.get_by_text(REPLY, exact=True)).to_be_visible()
        assert snapshot(b)[:2] == [int(not remove), 0], "Unexpected Closet or queued question after handling"
        assert not errors, errors
    finally:
        ctx.close()


if __name__ == "__main__":
    failures = []
    with sync_playwright() as pw:
        for engine in (pw.chromium, pw.webkit):
            with engine.launch(headless=True) as browser:
                exercise(browser, True, False, False, naming=True)
                print(engine.name, "PASS local add, reconnect, reload, explicit naming", flush=True)
                for guest in (True, False):
                    for queued in (False, True):
                        for remove in (True, False):
                            case = (engine.name, "visitor" if guest else "member",
                                    "reconnect" if queued else "direct", "removed" if remove else "kept")
                            try:
                                exercise(browser, guest, queued, remove)
                                print(*case, "PASS", flush=True)
                            except Exception as exc:
                                failures.append(case)
                                print(*case, "FAIL", type(exc).__name__, str(exc)[:180], flush=True)
    if failures:
        raise SystemExit(f"{len(failures)} Closet cases failed")
