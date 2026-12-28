"""Run after npm run build. All traffic stays in the offline browser fixture."""
import json
import os
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright
from people import DIST, POLICY, check_pixels, fixture

ORIGIN = "http://127.0.0.1:9741"
FORGET = "Delete everything Vesta knows about me"


def snapshot(page):
    return page.evaluate("""async () => {
      const db = await new Promise((ok, fail) => {
        const req = indexedDB.open('vesta'+(document.documentElement.dataset.vestaVisitor ? '-'+document.documentElement.dataset.vestaVisitor : '')); req.onsuccess = () => ok(req.result); req.onerror = fail;
      });
      const tx = db.transaction(['notes','chats','closet','saved']);
      const notes = tx.objectStore('notes');
      const reads = {
        queue: notes.get('outbox'), me: notes.get('me'), fit: notes.get('fit'),
        claims: notes.get('recent-sends'), moved: notes.get('moved'),
        chats: tx.objectStore('chats').count(), closet: tx.objectStore('closet').count(),
        saved: tx.objectStore('saved').count()
      };
      await new Promise((ok, fail) => { tx.oncomplete = ok; tx.onabort = fail; });
      db.close();
      return Object.fromEntries(Object.entries(reads).map(([name, r]) => [name, r.result]));
    }""")


def exercise(browser, mode, guest=False):
    assert not guest or mode not in ("pending", "late")
    scope = "c" * 32 if guest else None
    engine = browser.browser_type.name + ("-guest" if guest else "")
    temporary = mode in ("memory", "isolated")
    ctx = browser.new_context(viewport={"width": 384, "height": 740}, is_mobile=True,
                              has_touch=True, service_workers="block", offline=True)
    ctx.add_init_script("Object.defineProperty(navigator,'onLine',{get:()=>!!window.connected})")
    if temporary:
        ctx.add_init_script("""Object.defineProperty(window,'indexedDB',{get(){throw Error('disabled')}});
            Object.defineProperty(window,'BroadcastChannel',{value:undefined});""")
    if mode == "isolated":
        ctx.add_init_script("Object.defineProperty(window,'localStorage',{get(){throw Error('disabled')}})")
    posts, errors, deletes = [], [], []

    def serve(route):
        req = route.request
        if req.url.startswith("blob:" + ORIGIN + "/"):
            return route.continue_()
        if not req.url.startswith(ORIGIN + "/"):
            errors.append("external request")
            return route.abort()
        path = urlsplit(req.url).path
        if path.startswith("/api/") and req.headers.get("x-vesta-visitor") != scope:
            errors.append("wrong workspace")
        if req.method == "POST":
            posts.append((path, bool(req.post_data_json.get("photo"))))
            reply = dict(step="done", ask="Queued photo", reply="Late reply", rails=[])
            return route.fulfill(content_type="application/x-ndjson", body=json.dumps(reply) + "\n")
        if req.method == "DELETE":
            deletes.append(path)
            return route.fulfill(json={"ok": True})
        if path.startswith("/api/"):
            return route.fulfill(content_type="application/json", body="null" if path == "/api/fit" else "[]")
        if path in ("/", "/fit"):
            shell = (DIST / "index.html").read_text(encoding="utf8")
            if guest:
                shell = shell.replace("<html ", f'<html data-vesta-visitor="{scope}" ', 1)
            return route.fulfill(body=shell, content_type="text/html", headers={"Content-Security-Policy": POLICY})
        asset = (DIST / path.lstrip("/")).resolve()
        return route.fulfill(path=asset) if asset.is_file() and DIST in asset.parents else route.fulfill(status=404)

    ctx.route("**/*", serve)
    ctx.on("page", lambda page: page.on("pageerror", lambda e: errors.append(e.name)))
    ctx.set_default_timeout(15000)
    try:
        a = ctx.new_page()
        if mode in ("missed", "late", "reply"):
            # Simulate a sleeping tab missing the immediate notice.
            a.add_init_script("""Object.defineProperty(window, 'BroadcastChannel', {value: undefined});
                addEventListener('storage', e => e.stopImmediatePropagation());""")
        if mode == "late":
            # The first legacy import was started before deletion. Finish it afterwards.
            a.add_init_script("""const send = window.fetch;
                window.fetch = (url, options) => {
                  if (url !== '/api/chats') return send(url, options);
                  document.documentElement.dataset.pending = 'yes';
                  return new Promise(ok => window.finish = () => ok(new Response(JSON.stringify([
                    {id:'old-chat', title:'Private history', updatedAt:1}
                  ]))));
                };""")
        a.goto(ORIGIN)
        if mode == "late":
            a.locator("html[data-pending=yes]").wait_for()
        else:
            a.locator(".welcome .pick-person input").first.set_input_files(fixture(a))
            a.get_by_role("button", name="Person 2", exact=True).tap()
            a.get_by_role("button", name="Style me", exact=True).tap()
            a.locator(".attached").wait_for()
            a.locator(".composer textarea").fill("Queued photo")
            if mode == "reply":
                # Finish an in-flight chat only after deletion. This fake never sends bytes.
                a.expose_function("staleReply", lambda: errors.append("old reply was shown"))
                a.evaluate("""() => {
                  window.connected = true;
                  const send = window.fetch;
                  window.fetch = (url, options) => {
                    if (url !== '/api/chat') return send(url, options);
                    document.documentElement.dataset.pending = 'yes';
                    return new Promise(ok => window.finish = () => ok(new Response(JSON.stringify({
                      step:'done', ask:'Queued photo',reply:'Stale answer',rails:[],you:true
                    }) + '\\n')));
                  };
                  new MutationObserver(() => {
                    if (document.body.textContent.includes('Stale answer')) window.staleReply();
                  }).observe(document.body, {childList:true, subtree:true});
                }""")
            a.get_by_role("button", name="Send to stylist", exact=True).tap()
            if mode == "reply":
                a.locator("html[data-pending=yes]").wait_for()
            else:
                a.locator(".turn [role=alert]").wait_for()
            if not temporary and mode != "reply":
                queued = snapshot(a)["queue"]
                assert len(queued) == 1 and queued[0]["photoReviewed"] and queued[0]["unsent"] and not posts
                check_pixels(queued[0]["request"]["photo"], "red")
        a.locator(".composer textarea").fill("Private draft")
        a.evaluate("sessionStorage.setItem('other-feature', 'untouched')")

        b = ctx.new_page()
        b.goto(ORIGIN if mode == "sleeping" else ORIGIN + "/fit")
        if not temporary and mode != "late":
            b.locator(".side-past .past-drop").wait_for(state="attached")
        if mode == "sleeping":
            # Both pages saw the same offline photo. Wake A only after B's claim has expired.
            b.evaluate("window.connected = true")
            b.get_by_role("button", name="Try now", exact=True).tap()
            b.get_by_text("Late reply", exact=True).wait_for(state="attached")
            assert posts == [("/api/chat", True)] and not snapshot(b).get("queue")
            a.evaluate("""() => {
              const now = Date.now();
              Date.now = () => now + 12 * 3600_000 + 1000;
              window.connected = true;
              dispatchEvent(new Event('online'));
            }""")
            a.locator(".turn:has-text('Late reply'), .turn:has-text('Add your photo again')").first.wait_for()
            assert posts == [("/api/chat", True)], "a sleeping page uploaded the same photo again"
            expect(a.locator(".turn")).to_contain_text("Add your photo again")
            assert not snapshot(a).get("queue") and not a.locator(".sent-photo").count() and not errors
            print(engine, mode, "PASS expired queue cannot upload again", flush=True)
            return
        if mode == "missed":
            # Roll back the last clear. The chat and the offline photo must both survive.
            b.evaluate("""async () => {
              const db = await new Promise(ok => {const r=indexedDB.open('vesta'+(document.documentElement.dataset.vestaVisitor ? '-'+document.documentElement.dataset.vestaVisitor : '')); r.onsuccess=()=>ok(r.result);});
              const tx = db.transaction('chats','readwrite');
              tx.objectStore('chats').put({id:'prior',title:'Private history',turns:[],updatedAt:1},'prior');
              await new Promise(ok => tx.oncomplete=ok);
              db.close();
              const p = IDBObjectStore.prototype, clear = p.clear;
              p.clear = function() {
                const request = clear.call(this);
                if (this.name === 'notes') {
                  p.clear = clear;
                  request.onsuccess = () => this.transaction.abort();
                }
                return request;
              };
            }""")
            b.once("dialog", lambda d: d.accept())
            b.get_by_role("button", name=FORGET, exact=True).tap()
            b.locator(".fit [role=alert]").wait_for()
            prior = snapshot(a)
            assert prior["chats"] == 1 and prior["queue"] == queued and not deletes and not posts
        if mode == "pending":
            # The deleting tab also has the offline queue. Hold the legacy acknowledgement.
            b.evaluate("""() => {
              const send = window.fetch;
              window.fetch = async (url, options) => {
                const response = await send(url, options);
                if (url !== '/api/me' || options.method !== 'DELETE') return response;
                document.documentElement.dataset.deleting = 'yes';
                return new Promise(ok => window.finishDelete = () => ok(response));
              };
            }""")
        b.once("dialog", lambda d: d.accept())
        b.get_by_role("button", name=FORGET, exact=True).tap()
        if mode == "pending":
            b.locator("html[data-deleting=yes]").wait_for()
            b.evaluate("window.connected = true")
            b.get_by_role("button", name="Try now", exact=True).tap()
            expect(b.locator(".past-drop")).to_have_count(0)
            if os.getenv("VESTA_PEOPLE_SHOTS"):
                b.screenshot(path=Path(os.environ["VESTA_PEOPLE_SHOTS"]) / (engine + "-deleting.png"))
            b.evaluate("() => window.finishDelete()")
        b.locator(".welcome").wait_for()
        assert deletes == ([] if guest else ["/api/me"]) and (temporary or not snapshot(b).get("queue"))
        if mode in ("late", "reply"):
            with a.expect_event("framenavigated"):
                a.evaluate("() => window.finish()")
        else:
            a.evaluate("() => { window.connected=true; dispatchEvent(new Event('online')); }")
        if mode == "isolated":
            # With no shared storage or messages, a tab cannot see any other tab's deletion.
            a.locator(".turn .reply:not([role=status]), .turn button").first.wait_for()
            assert not posts and not errors, (posts, errors)
            a.get_by_role("button", name="Send it again", exact=True).wait_for()
            if os.getenv("VESTA_PEOPLE_SHOTS"):
                a.screenshot(path=Path(os.environ["VESTA_PEOPLE_SHOTS"]) / (engine + "-isolated.png"))
            print(engine, mode, "PASS no automatic photo upload without any shared signal", flush=True)
            return
        a.locator(".welcome, .turn .reply:not([role=status])").first.wait_for()
        data = snapshot(b) if not temporary else {}
        print(engine, mode, "posts (path, has photo)", posts, "chats", data.get("chats", "temporary"),
              "claims", bool(data.get("claims")) if data else "temporary",
              "turns", a.locator(".turn").count(), flush=True)
        assert not posts, "a forgotten photo was sent on reconnect"
        for tab in (a, b):
            tab.locator(".welcome").wait_for()
            expect(tab.locator(".composer textarea")).to_have_value("")
            assert not tab.locator(".turn, .attached, .past-drop").count()
            assert not tab.evaluate("() => Object.keys(sessionStorage).some(key => /^vesta-(?:chat|typed)(?:-|$)/.test(key))")
        assert a.evaluate("sessionStorage.getItem('other-feature')") == "untouched"
        if mode == "live" and os.getenv("VESTA_PEOPLE_SHOTS"):
            a.screenshot(path=Path(os.environ["VESTA_PEOPLE_SHOTS"]) / (engine + "-forgot.png"))
        a.reload()
        a.locator(".welcome").wait_for()
        if not temporary:
            data = snapshot(a)
            assert data["moved"] and not any(value for key, value in data.items() if key != "moved")
        assert deletes == ([] if guest else ["/api/me"]) and not posts and not errors, (deletes, posts, errors)
        print(engine, mode, "PASS deleted data stays gone after reconnect and reload", flush=True)
    finally:
        ctx.close()


if __name__ == "__main__":
    with sync_playwright() as api:
        for engine in (api.chromium, api.webkit):
            browser = engine.launch()
            try:
                for mode in ("live", "pending", "sleeping", "missed", "late", "reply", "memory", "isolated"):
                    exercise(browser, mode)
                for mode in ("live", "missed", "reply", "memory", "isolated"):
                    exercise(browser, mode, guest=True)
            finally:
                browser.close()
