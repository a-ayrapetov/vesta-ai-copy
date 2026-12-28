"""Check one-time queue notices and replay order using the built app, entirely offline."""
import json
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

DIST = Path(__file__).resolve().parents[2] / "dist"
ORIGIN = "https://vesta.test"
SCOPE = "b" * 32
MESSAGES = ["First question", "Second question"]

# The only photo token is the word SYNTHETIC. These three records must each produce
# one notice, never a request, and must not retain their old payload in the outbox.
SEED = """async scope => {
    const db = await new Promise((resolve, reject) => {
        const r = indexedDB.open("vesta-" + scope, 1);
        r.onupgradeneeded = () => ["chats", "notes", "saved", "closet"].forEach(k => r.result.createObjectStore(k));
        r.onsuccess = () => resolve(r.result);
        r.onerror = reject;
    });
    const tx = db.transaction("notes", "readwrite");
    const waiting = {chatId: "prior", state: "waiting", at: Date.now(), tries: 0, unsent: true};
    const photo = "data:image/jpeg;base64,U1lOVEhFVElD";
    tx.objectStore("notes").put([
        {...waiting, id: "lost", state: "asking", unsent: false, lostPhoto: true, request: {message: "Interrupted"}},
        {...waiting, id: "old", photoReviewed: true, at: Date.now() - 13 * 3600000, request: {message: "Expired", photo}},
        {...waiting, id: "legacy", request: {message: "Unreviewed", photo}}
    ], "outbox");
    await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onabort = reject; });
    db.close();
}"""

# Read a committed snapshot from a separate transaction. Never return image bytes.
QUEUE = """async () => {
    const db = await new Promise((resolve, reject) => {
        const r = indexedDB.open("vesta-" + document.documentElement.dataset.vestaVisitor);
        r.onsuccess = () => resolve(r.result);
        r.onerror = reject;
    });
    const tx = db.transaction("notes");
    const read = tx.objectStore("notes").get("outbox");
    await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onabort = reject; });
    db.close();
    return (read.result || []).map(q => [q.request.message, !!q.request.photo]);
}"""


def exercise(browser, mode):
    ctx = browser.new_context(viewport={"width": 384, "height": 740}, is_mobile=True, has_touch=True,
                              offline=True, service_workers="block")
    ctx.set_default_timeout(8000)
    ctx.add_init_script("Object.defineProperty(navigator, 'onLine', {get: () => !!window.connected})")
    errors, posts = [], []

    def serve(route):
        req = route.request
        path = urlsplit(req.url).path
        if not req.url.startswith(ORIGIN + "/"):
            errors.append("external request")
            return route.abort()
        if path.startswith("/api/") and path != "/api/health" and req.headers.get("x-vesta-visitor") != SCOPE:
            errors.append("wrong workspace")
        if path == "/api/chat" and req.method == "POST":
            body = req.post_data_json
            posts.append((body["message"], bool(body.get("photo")), bool(body.get("retryWithoutAI"))))
            event = dict(step="done", ask=body["message"], reply="Reply to " + body["message"], rails=[])
            return route.fulfill(content_type="application/x-ndjson", body=json.dumps(event) + "\n")
        if req.method != "GET":
            errors.append("unexpected write")
            return route.abort()
        if path == "/seed":
            return route.fulfill(content_type="text/html", body="<p>Setup</p>")
        if path == "/":
            html = (DIST / "index.html").read_text(encoding="utf8")
            html = html.replace("<html ", f'<html data-vesta-visitor="{SCOPE}" ', 1)
            return route.fulfill(content_type="text/html", body=html)
        if path == "/api/ideas":
            return route.fulfill(json=[])
        if path == "/api/health":
            return route.fulfill(json={"status": "ok"})
        if req.resource_type == "image":
            return route.fulfill(content_type="image/svg+xml", body='<svg xmlns="http://www.w3.org/2000/svg"/>')
        asset = (DIST / path.lstrip("/")).resolve()
        if DIST in asset.parents and asset.is_file() and asset.suffix in (".js", ".css", ".woff2"):
            return route.fulfill(path=asset)
        return route.fulfill(status=404)

    ctx.route("**/*", serve)
    page = ctx.new_page()
    page.on("pageerror", lambda e: errors.append(e.name))
    try:
        if mode == "notices":
            page.goto(ORIGIN + "/seed")
            page.evaluate(SEED, SCOPE)
            page.goto(ORIGIN + "/")
            expect(page.locator(".turn h2")).to_have_text(["Interrupted", "Expired", "Unreviewed"])
            notices = page.locator(".turn [role=alert]")
            expect(notices).to_have_text([
                "The app was closed before the answer came. Add your photo again.",
                "This photo needs a fresh review. Add your photo again.",
                "This photo needs a fresh review. Add your photo again.",
            ])
            for index in range(3):
                expect(notices.nth(index)).to_be_visible()
            expect(page.locator(".turn .sent-photo, .turn button")).to_have_count(0)
            recorded = page.evaluate(QUEUE)
            assert recorded == [], ("terminal records still on disk", recorded)
            page.reload()
            expect(page.locator(".welcome")).to_be_visible()
            expect(page.locator(".turn")).to_have_count(0)
            assert not page.evaluate(QUEUE) and not posts, posts
        else:
            page.goto(ORIGIN + "/")
            for count, words in enumerate(MESSAGES, 1):
                page.locator(".composer textarea").fill(words)
                page.locator(".composer .go").click()
                expect(page.get_by_role("button", name="Try now", exact=True)).to_have_count(count)
            ordered = [[message, False] for message in MESSAGES]
            recorded = page.evaluate(QUEUE)
            assert recorded == ordered, ("order before reload", recorded)
            page.reload()
            expect(page.get_by_role("button", name="Try now", exact=True)).to_have_count(2)
            expect(page.locator(".turn h2")).to_have_text(MESSAGES)
            assert page.evaluate(QUEUE) == ordered and not posts, posts
            page.evaluate("window.connected = true; dispatchEvent(new Event('online'))")
            expect(page.locator(".turn .reply")).to_have_text(["Reply to " + message for message in MESSAGES])
            assert posts == [(message, False, False) for message in MESSAGES], posts
            assert not page.evaluate(QUEUE)
        assert not errors, errors
        print(browser.browser_type.name, "PASS outbox", mode)
    finally:
        ctx.close()


if __name__ == "__main__":
    with sync_playwright() as api:
        for engine in (api.chromium, api.webkit):
            with engine.launch(headless=True) as browser:
                for scenario in ("notices", "order"):
                    exercise(browser, scenario)
