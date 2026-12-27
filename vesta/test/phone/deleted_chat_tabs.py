"""Delete one guest chat in tab B while tab A can still send or receive its question.
Run after building Vesta. All requests are intercepted in isolated offline contexts.
"""
import json
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

DIST = Path(__file__).resolve().parents[2] / "dist"
ORIGIN = "https://vesta.test"
SCOPE = "a" * 32

# The photo field holds only the word SYNTHETIC. No picker, file, model or remote server is involved.
SEED = """async scope => {
    const db = await new Promise((resolve, reject) => {
        const r = indexedDB.open("vesta-" + scope, 1);
        r.onupgradeneeded = () => ["chats", "notes", "saved", "closet"].forEach(k => r.result.createObjectStore(k));
        r.onsuccess = () => resolve(r.result);
        r.onerror = reject;
    });
    const tx = db.transaction(["chats", "notes"], "readwrite");
    for (const id of ["remove", "keep"]) {
        const turns = [{ask: id, reply: "Previous answer", rails: []}];
        tx.objectStore("chats").put({id, title: id, turns, updatedAt: Date.now()}, id);
    }
    tx.objectStore("notes").put([{
        id: "pending", chatId: "remove", state: "waiting", at: Date.now(), tries: 0, unsent: true,
        photoReviewed: true,
        request: {message: "Queued question", photoIntent: "look", photo: "data:image/jpeg;base64,U1lOVEhFVElD"}
    }], "outbox");
    await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onabort = reject; });
    db.close();
}"""

# Delay delivery of a completed read, not the transaction. Tab B must be free to commit.
DELAY_READ = """{
    window.connected = true;
    const get = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function(key) {
        const result = get.call(this, key);
        const tx = this.transaction;
        if (this.name === "notes" && key === "outbox" && tx.mode === "readonly") {
            IDBObjectStore.prototype.get = get;
            const done = tx.oncomplete;
            tx.oncomplete = event => { window.releaseRead = () => done.call(tx, event); };
        }
        return result;
    };
}"""

# Hold just the first mocked response after the request has been observed.
DELAY_REPLY = """{
    const original = window.fetch;
    window.fetch = async (...args) => {
        const response = await original(...args);
        if (new URL(response.url).pathname === "/api/chat") {
            window.fetch = original;
            await new Promise(resolve => { window.releaseReply = resolve; });
        }
        return response;
    };
}"""

SNAPSHOT = """async () => {
    const db = await new Promise((resolve, reject) => {
        const r = indexedDB.open("vesta-" + document.documentElement.dataset.vestaVisitor);
        r.onsuccess = () => resolve(r.result);
        r.onerror = reject;
    });
    const tx = db.transaction(["chats", "notes"]);
    const old = tx.objectStore("chats").get("remove");
    const kept = tx.objectStore("chats").get("keep");
    const queue = tx.objectStore("notes").get("outbox");
    await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onabort = reject; });
    db.close();
    return {chat: !!old.result, otherTurns: kept.result?.turns.length,
            queued: (queue.result || []).some(q => q.chatId === "remove")};
}"""

DELETED = {"chat": False, "otherTurns": 1, "queued": False}
RECONNECT = "window.connected = true; dispatchEvent(new Event('online'))"


def exercise(browser, mode):
    ctx = browser.new_context(viewport={"width": 384, "height": 740}, is_mobile=True, has_touch=True,
                              service_workers="block", offline=True)
    ctx.set_default_timeout(8000)
    ctx.add_init_script("Object.defineProperty(navigator, 'onLine', {get: () => !!window.connected})")
    errors, posts = [], []

    def serve(route):
        req = route.request
        path = urlsplit(req.url).path
        if not req.url.startswith(ORIGIN + "/"):
            errors.append("external request")
            return route.abort()
        if path.startswith("/api/") and req.headers.get("x-vesta-visitor") != SCOPE and path != "/api/health":
            errors.append("wrong workspace")
        if path == "/api/chat" and req.method == "POST":
            posts.append((req.frame.page == a, bool(req.post_data_json.get("photo"))))
            event = dict(step="done", ask="Queued question", reply="Late answer", rails=[])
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
        if path == "/shop/campaign.webp":
            return route.fulfill(path=DIST / "shop" / "campaign.webp")
        if req.resource_type == "image":
            return route.fulfill(content_type="image/svg+xml", body='<svg xmlns="http://www.w3.org/2000/svg"/>')
        asset = (DIST / path.lstrip("/")).resolve()
        if DIST in asset.parents and asset.is_file() and asset.suffix in (".js", ".css", ".woff2"):
            return route.fulfill(path=asset)
        return route.fulfill(status=404)

    ctx.route("**/*", serve)
    ctx.on("page", lambda page: page.on("pageerror", lambda e: errors.append(e.name)))
    try:
        b, a = ctx.new_page(), ctx.new_page()
        b.goto(ORIGIN + "/seed")
        b.evaluate(SEED, SCOPE)
        b.goto(ORIGIN + "/")
        expect(b.get_by_role("button", name="Try now", exact=True)).to_be_visible()
        if mode == "startup":
            a.add_init_script(DELAY_READ)
        if mode == "reply":
            a.add_init_script(DELAY_REPLY)
        a.goto(ORIGIN + "/")
        if mode == "startup":
            a.wait_for_function("typeof window.releaseRead === 'function'")
        else:
            expect(a.get_by_role("button", name="Try now", exact=True)).to_be_visible()
        assert a.evaluate(SNAPSHOT) == {"chat": True, "otherTurns": 1, "queued": True}
        if mode == "reply":
            a.evaluate(RECONNECT)
            a.wait_for_function("typeof window.releaseReply === 'function'")
        expected = [(True, True)] if mode == "reply" else []
        b.bring_to_front()
        b.get_by_role("button", name="Past chats", exact=True).click()
        b.locator("dialog[open]").get_by_role("button", name="Delete chat: remove", exact=True).click()
        # Check shared storage from A before allowing it to continue. A hidden row alone proves nothing.
        b.wait_for_function("async () => { const s = await (" + SNAPSHOT + ")(); return !s.chat && !s.queued; }")
        assert a.evaluate(SNAPSHOT) == DELETED and posts == expected, (mode, posts)
        a.bring_to_front()
        a.evaluate({"startup": "releaseRead()", "reply": "releaseReply()", "reconnect": RECONNECT}[mode])
        # Allow any unintended send, reply and follow-up write to finish before checking for absence.
        a.wait_for_timeout(700)
        final = a.evaluate(SNAPSHOT)
        assert not errors and posts == expected and final == DELETED, (mode, errors, posts, final)
        expect(a.get_by_text("Late answer", exact=True)).to_have_count(0)
        notice = a.get_by_text("This chat was deleted.", exact=True)
        expect(notice).to_be_visible()
        bounds = notice.evaluate("""node => {
            const r = node.getBoundingClientRect(), top = document.querySelector('header.side').getBoundingClientRect().bottom;
            return [r.top, r.bottom, top, innerHeight];
        }""")
        assert bounds[0] >= bounds[2] - 1 and bounds[1] <= bounds[3], (mode, bounds)
        print(browser.browser_type.name, "PASS deleted chat", mode)
    finally:
        ctx.close()


if __name__ == "__main__":
    with sync_playwright() as api:
        for engine in (api.chromium, api.webkit):
            with engine.launch(headless=True) as browser:
                for scenario in ("reconnect", "startup", "reply"):
                    exercise(browser, scenario)
