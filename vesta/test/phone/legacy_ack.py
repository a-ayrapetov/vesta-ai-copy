"""Verify local import and Forget when the legacy server cannot confirm erasure. All traffic intercepted."""
import os
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

DIST = Path(os.environ.get("VESTA_TEST_DIST", Path(__file__).resolve().parents[2] / "dist")).resolve()
SITE = "https://vesta.test"
SCOPE = "a" * 32
PIECE = dict(id="shop-sample", name="Sample coat", url="https://seller.test/coat",
             image="/sample.svg", images=["/sample.svg"], sizes=["L"], about="", priceCents=3000)


def exercise(browser, mode):
    guest = mode == "guest"
    migration = mode == "import"
    ctx = browser.new_context(offline=True, service_workers="block", is_mobile=True, has_touch=True,
                              viewport={"width": 384, "height": 740})
    ctx.set_default_timeout(5000)
    ctx.add_init_script("""{
      const put = IDBObjectStore.prototype.put, send = window.fetch;
      const transaction = IDBDatabase.prototype.transaction, writes = new WeakMap(), committed = new Set();
      window.acknowledgements = [];
      IDBDatabase.prototype.transaction = function(...args) {
        const tx = transaction.apply(this, args);
        if (args[2]?.durability === 'strict') {
          const keys = new Set();
          writes.set(tx, keys);
          tx.addEventListener('complete', () => keys.forEach(key => committed.add(key)));
        }
        return tx;
      };
      IDBObjectStore.prototype.put = function(value, key) {
        writes.get(this.transaction)?.add(key);
        return put.call(this, value, key);
      };
      window.fetch = (url, options) => {
        if (url === '/api/me' && options?.method === 'DELETE')
          window.acknowledgements.push(committed.has('moved') && committed.has('shop-sample'));
        return send(url, options);
      };
    }""")
    deletes, faults = [], []

    def serve(route):
        req = route.request
        if not req.url.startswith(SITE + "/"):
            faults.append("external request")
            return route.abort()
        path = urlsplit(req.url).path
        if req.method == "DELETE" and path == "/api/me":
            deletes.append(path)
            if guest:
                faults.append("guest deletion")
            if len(deletes) == (1 if migration else 2):
                if mode == "offline":
                    return route.abort("internetdisconnected")
                if mode == "unconfirmed":
                    return route.fulfill(json={"ok": False})
                return route.fulfill(status=503, json={"message": "Fixture failure"})
            return route.fulfill(json={"ok": True})
        if req.method != "GET":
            faults.append("unexpected write")
            return route.abort()
        if path.startswith("/api/"):
            if guest and path in ("/api/saved", "/api/closet", "/api/chats", "/api/fit"):
                faults.append("guest import")
            if path == "/api/fit":
                return route.fulfill(body="null", content_type="application/json")
            return route.fulfill(json=[PIECE] if path == "/api/saved" else [])
        if path in ("/", "/saved", "/fit"):
            html = (DIST / "index.html").read_text(encoding="utf8")
            if guest:
                html = html.replace("<html ", f'<html data-vesta-visitor="{SCOPE}" ', 1)
            return route.fulfill(body=html, content_type="text/html")
        if req.resource_type == "image":
            return route.fulfill(body='<svg xmlns="http://www.w3.org/2000/svg" width="30" height="30"/>',
                                 content_type="image/svg+xml")
        asset = (DIST / path.lstrip("/")).resolve()
        return route.fulfill(path=asset) if DIST in asset.parents and asset.is_file() else route.fulfill(status=404)

    ctx.route("**/*", serve)
    page = ctx.new_page()
    page.on("pageerror", lambda e: faults.append(e.name))
    button = lambda name: page.get_by_role("button", name=name, exact=True)
    try:
        page.goto(SITE + ("/fit" if guest else "/saved"))
        if not guest:
            expect(button("Add to look: Sample coat")).to_be_visible()
            assert page.evaluate("acknowledgements") == [True] and len(deletes) == 1, (page.evaluate("acknowledgements"), deletes)
        if not migration:
            if not guest:
                page.locator('nav a[href="/fit"]').tap()
            page.once("dialog", lambda dialog: dialog.accept())
            button("Delete everything Vesta knows about me").tap()
        if guest:
            expect(page.locator(".welcome")).to_be_visible()
            assert not deletes and not faults
            return
        if not migration:
            page.wait_for_function("() => window.acknowledgements.length === 2 || location.pathname === '/'")
        expect(page.get_by_role("alert")).to_contain_text("confirm", timeout=2200)
        assert page.evaluate("""async () => {
          const db = await new Promise(ok => {
            const req = indexedDB.open("vesta"); req.onsuccess = () => ok(req.result);
          });
          const tx = db.transaction(["notes", "saved"]);
          const moved = tx.objectStore("notes").get("moved"), count = tx.objectStore("saved").count();
          await new Promise(ok => tx.oncomplete = ok);
          db.close();
          return [moved.result, count.result];
        }""") == [True, int(migration)]
        if os.getenv("VESTA_ACK_SHOTS") and mode in ("import", "refused"):
            name = browser.browser_type.name + "-" + mode + ".png"
            page.screenshot(path=Path(os.environ["VESTA_ACK_SHOTS"]) / name)
        page.evaluate("dispatchEvent(new Event('online'))")
        page.wait_for_timeout(150)
        assert len(deletes) == (1 if migration else 2)
        if migration:
            page.reload()
            expect(button("Add to look: Sample coat")).to_be_visible()
        else:
            expect(page.locator(".app")).to_have_count(0)
            button("Continue" if mode == "offline" else "Retry server deletion").tap()
            expect(page.locator(".welcome")).to_be_visible()
            page.locator('nav a[href="/saved"]').tap()
            expect(page.get_by_text("Nothing here yet.", exact=False)).to_be_visible()
        assert len(deletes) == (1 if migration else 2 if mode == "offline" else 3)
        assert not faults, faults
    finally:
        ctx.close()


if __name__ == "__main__":
    failures = []
    with sync_playwright() as api:
        for engine in (api.chromium, api.webkit):
            with engine.launch(headless=True) as browser:
                for mode in ("import", "refused", "offline", "unconfirmed", "guest"):
                    try:
                        exercise(browser, mode)
                        print(engine.name, mode, "PASS", flush=True)
                    except Exception as exc:
                        failures.append((engine.name, mode))
                        print(engine.name, mode, "FAIL", type(exc).__name__, str(exc)[:230], flush=True)
    if failures:
        raise SystemExit(f"{len(failures)} acknowledgement checks failed")
