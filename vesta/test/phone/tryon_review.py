"""A failed fitting can be reviewed again without resending anything until confirmed."""
import json
from base64 import b64decode
from io import BytesIO
from PIL import Image
import os
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright
from people import DIST, ORIGIN, POLICY, RAILS, fixture


def check(browser, case):
    engine = browser.browser_type.name
    scope = "a" * 32 if case in ("isolated", "replacement", "offline_switch", "offline_race") else None
    ctx = browser.new_context(viewport={"width": 384, "height": 740}, is_mobile=True,
                              has_touch=True, service_workers="block", offline=True)
    ctx.add_init_script("Object.defineProperty(navigator, 'onLine', {get: () => true})")
    page = ctx.new_page()
    page.set_default_timeout(15000)
    errors, attempts = [], []
    page.on("pageerror", lambda error: errors.append(error.name))
    reply = "quality"

    def respond(route):
        req = route.request
        if req.url.startswith("blob:" + ORIGIN + "/"):
            return route.continue_()
        if not req.url.startswith(ORIGIN + "/"):
            errors.append("unexpected origin")
            return route.abort()
        path = urlsplit(req.url).path
        if path == "/":
            html = (DIST / "index.html").read_text(encoding="utf8")
            if scope:
                html = html.replace("<html ", f'<html data-vesta-visitor="{scope}" ', 1)
            return route.fulfill(body=html, content_type="text/html", headers={"Content-Security-Policy": POLICY})
        if path == "/api/chat":
            rails = RAILS
            if case in ("third", "none", "last", "mixed", "variants", "all"):
                extra = dict(RAILS[0]["items"][0], name="Midnight hosiery", id="shop-77", sizes=["One size"])
                rails = RAILS + [dict(label="Hosiery", items=[extra])]
                if case == "variants":
                    rails[1] = dict(rails[1], items=[dict(RAILS[1]["items"][0], name="Midnight", sizes=["M"], listedSize="M")])
                    # An unlabeled hosiery listing is intentionally blocked before
                    # fitting. Use an accessory rail to reach the same-title error.
                    rails[2]["label"] = "Bags"
                    rails[2]["items"][0]["name"] = "Midnight"
                    rails[2]["items"][0]["listedSize"] = "One size"
            answer = dict(step="done", ask="boots", reply="Sample outfit", rails=rails)
            return route.fulfill(content_type="application/x-ndjson", body=json.dumps(answer) + "\n")
        if path == "/api/tryon":
            if req.headers.get("x-vesta-visitor") != scope:
                errors.append("wrong workspace")
            attempts.append(req.post_data_json)
            if reply == "offline":
                return route.abort()
            if reply == "null":
                return route.fulfill(status=422, headers={"X-Vesta-Review": "selection"},
                                     content_type="application/json", body="null")
            if reply in ("third", "none", "last", "mixed", "variants", "all"):
                failed = {"third": [2], "none": [1, 2], "last": [1], "mixed": [1], "variants": [2], "all": [1, 2, 3]}[reply]
                prefix = "Piece " if len(failed) == 1 else "Pieces "
                positions = ", ".join(map(str, failed))
                return route.fulfill(status=422, headers={"X-Vesta-Review": "selection"},
                                     json={"unavailable": failed, "message": prefix + positions +
                                           " unavailable. A store photo didn't load. Choose a different piece or uncheck it and review your selection again."})
            if reply == "subset":
                return route.fulfill(status=422, headers={"X-Vesta-Review": "selection"},
                                     json={"message": "Piece 2 unavailable. Review your selection."})
            if reply == "front":
                return route.fulfill(status=422, headers={"X-Vesta-Review": "selection"},
                                     json={"recovery": "front", "message": "I can't see the front of your shirt."})
            if reply == "partial":
                return route.fulfill(path=DIST / "shop/campaign.webp",
                                     headers={"X-Vesta-Included": "1", "X-Vesta-Note": "This preview shows 1 of 2 pieces."})
            if reply == "success":
                return route.fulfill(path=DIST / "shop/campaign.webp")
            status = {"invalid": 422, "limit": 429}.get(reply, 503)
            headers = {} if reply == "unavailable" else {"X-Vesta-Review": "photo"}
            return route.fulfill(status=status, headers=headers, json={"message": "Preview unavailable"})
        if req.method != "GET":
            errors.append("unexpected write")
            return route.abort()
        if path.startswith("/api/"):
            return route.fulfill(content_type="application/json", body="null" if path == "/api/fit" else "[]")
        asset = (DIST / path[1:]).resolve()
        if DIST in asset.parents and asset.is_file():
            return route.fulfill(path=asset)
        return route.fulfill(status=404)

    ctx.route("**/*", respond)

    def button(label):
        return page.get_by_role("button", name=label, exact=True)

    def shot(label):
        if folder := os.getenv("VESTA_REVIEW_SHOTS"):
            page.screenshot(path=Path(folder) / f"{engine}-{case}-{label}.png")

    def saved_photo():
        return page.evaluate("""async name => {
          const db = await new Promise(ok => {
            const r = indexedDB.open(name); r.onsuccess = () => ok(r.result);
          });
          const tx = db.transaction("notes"), r = tx.objectStore("notes").get("me");
          await new Promise(ok => tx.oncomplete = ok);
          db.close(); return r.result ?? null;
        }""", "vesta-" + scope if scope else "vesta")

    again, offline = button("Review this photo again"), button("Try again")
    confirm, cancel = button("Use my solo photo"), button("Cancel photo")
    solo = page.locator(".tryon input[type=file]").first
    expect(page.locator(".pick-person")).to_have_count(0)
    keep = page.locator(".tryon .keep input")
    alert = page.locator(".tryon [role=alert]").first
    review = page.locator("dialog.people[open]")
    try:
        page.goto(ORIGIN)
        page.locator(".composer textarea").fill("boots")
        button("Send").tap()
        button("See this look on me").tap()
        page.locator(".tryon").wait_for()
        one = fixture(page, 1)

        def send():
            solo.set_input_files(one)
            confirm.tap()

        if case in ("third", "none", "last", "mixed", "variants", "all"):
            choices = page.locator(".tryon .fitting-items input")
            expect(choices).to_have_count(3)
            if case != "all":
                choices.nth(0).uncheck()
            if case == "last":
                choices.nth(1).uncheck()
            reply = case
            send()
            expect(alert).to_contain_text("Unavailable")
            submitted = [g["name"] for g in attempts[0]["garments"]]
            if case == "all":
                assert len(submitted) == 3
                text = alert.inner_text()
                assert "uncheck" not in text.lower() and "return" in text.lower()
                assert all(name in text for name in submitted)
                page.keyboard.press("Escape")
                expect(page.locator(".tryon")).to_have_count(0)
                page.evaluate("window.dispatchEvent(new Event('online'))")
                assert len(attempts) == 1
                print(engine, "PASS all blocked and closed", len(attempts), flush=True)
                return
            if case == "variants":
                assert submitted[0] == submitted[1]
                expect(alert).to_contain_text("Piece 3")
                expect(alert).to_contain_text("One size")
                assert "Piece 2" not in alert.inner_text()
                assert "One size" in choices.nth(2).get_attribute("aria-label")
                assert choices.nth(2).get_attribute("aria-label") != choices.nth(1).get_attribute("aria-label")
            else:
                assert submitted == (["Midnight hosiery"] if case == "last" else [RAILS[1]["items"][0]["name"], "Midnight hosiery"])
            expect(alert).to_be_focused()
            text = alert.inner_text()
            assert RAILS[0]["items"][0]["name"] not in text
            assert len(attempts) == 1
            if case in ("last", "none"):
                assert "uncheck" not in text.lower() and "return" in text.lower()
                assert all(name in text for name in submitted)
                expect(choices.nth(2)).to_be_checked()
                if case == "last":
                    expect(choices.nth(2)).to_be_disabled()
                expect(button("Review this photo again")).to_have_count(0)
                choices.nth(0).check()
                choices.nth(2).uncheck()
            else:
                index = 2 if case in ("third", "variants") else 1
                assert submitted[index - 1] in text and (case == "variants" or submitted[2 - index] not in text)
                assert "Piece " + str(index + 1) in text and "Piece " + str(index) + " " not in text
                choices.nth(index).uncheck()
            after = [name for name, included in zip(page.locator(".tryon .fitting-items strong").all_text_contents(),
                                                    choices.evaluate_all("els=>els.map(e=>e.checked)")) if included]
            button("Review last photo").tap()
            expect(confirm).to_be_visible()
            cancel.tap()
            expect(review).to_have_count(0)
            assert choices.nth(0).is_checked() == (case in ("last", "none"))
            assert len(attempts) == 1
            button("Review last photo").tap()
            expect(confirm).to_be_visible()
            assert len(attempts) == 1
            reply = "success"
            confirm.tap()
            expect(page.locator(".tryon .worn")).to_be_visible()
            assert len(attempts) == 2 and [i["name"] for i in attempts[1]["garments"]] == after
        elif case in ("permission", "solo_switch"):
            solo.set_input_files(one)
            coverage = review.locator(".coverage input")
            coverage.check()
            cancel.tap()
            if case == "permission":
                solo.set_input_files(fixture(page, 2))
                button("Back to photos").tap()
            solo.set_input_files(one)
            expect(coverage).not_to_be_checked(timeout=2000)
            assert not attempts
            confirm.tap()
            expect(alert).to_have_text("Preview unavailable")
            assert len(attempts) == 1 and attempts[0]["allowBasics"] is False
        elif case == "subset":
            reply = "subset"
            send()
            expect(alert).to_contain_text(RAILS[1]["items"][0]["name"])
            assert not button("Compare with my photo").count()
            choices = page.locator(".tryon .fitting-items input")
            expect(choices).to_have_count(2)
            choices.nth(1).uncheck()
            button("Review last photo").tap()
            expect(confirm).to_be_visible()
            assert len(attempts) == 1
            reply = "success"
            confirm.tap()
            expect(page.locator(".tryon .worn")).to_be_visible()
            assert len(attempts) == 2 and attempts[1]["garments"] == attempts[0]["garments"][:1]
        elif case == "partial":
            reply = "partial"
            send()
            image = page.locator(".tryon .worn")
            expect(image).to_have_attribute("alt", "You wearing " + RAILS[1]["items"][0]["name"])
            expect(page.locator(".tryon .fitting-items strong")).to_have_text([RAILS[1]["items"][0]["name"]])
            expect(page.locator(".tryon")).to_contain_text("1 of 2 pieces")
            assert len(attempts) == 1 and len(attempts[0]["garments"]) == 2
            shot("included")
        elif case == "front":
            reply = "front"
            send()
            expect(button("Preview on my avatar")).to_be_in_viewport()
            shot("failed")
            button("Preview on my avatar").tap()
            expect(page.locator(".sketch canvas")).to_be_visible(timeout=20000)
            assert len(attempts) == 1 and not saved_photo()
        elif case in ("solo", "isolated"):
            if case == "isolated":
                solo.set_input_files(fixture(page, 2))
                expect(button("Review person 2")).to_be_enabled(timeout=20000)
                expect(confirm).to_have_count(0)
                button("Review person 2").tap()
                confirm.wait_for()
                assert not attempts
                confirm.tap()
            else:
                send()
            expect(alert).to_have_text("Preview unavailable")
            shot("failed")
            avatar = button("Preview on my avatar")
            expect(avatar).to_be_in_viewport()
            avatar.tap()
            expect(page.locator(".sketch canvas")).to_be_visible(timeout=20000)
            shot("fallback")
            button("Back to try-on").tap()
            assert len(attempts) == 1 and not saved_photo()
            expect(again).to_be_visible()
            assert not offline.count() and len(attempts) == 1
            compare = button("Compare with my photo")
            expect(compare).to_be_visible(timeout=2500)
            compare.tap()
            panel = page.get_by_role("region", name="Photo comparison")
            expect(panel).to_be_visible()
            assert panel.locator("img").first.get_attribute("src") == attempts[0]["photo"]
            assert panel.locator("img").nth(1).get_attribute("src") == page.locator(".tryon .fitting-items img").first.get_attribute("src")
            assert not page.locator(".tryon .worn").count() and not saved_photo()
            assert len(attempts) == 1
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
            button("Next piece").tap()
            expect(panel).to_contain_text("Piece 2 of 2")
            assert panel.locator("img").nth(1).get_attribute("src") == page.locator(".tryon .fitting-items img").nth(1).get_attribute("src")
            assert len(attempts) == 1
            button("Next piece").tap()
            expect(panel).to_contain_text("Piece 1 of 2")
            shot("compare")
            button("Hide comparison").tap()
            expect(panel).to_have_count(0)
            assert len(attempts) == 1
            if case == "isolated":
                # Verify the actual outbound bytes contain the red target and no blue neighbour.
                shown = Image.open(BytesIO(b64decode(attempts[0]["photo"].split(",")[1]))).convert("RGB")
                colors = list(shown.get_flattened_data()) if hasattr(shown, "get_flattened_data") else list(shown.getdata())
                assert sum(r > 210 and g < 35 and b < 35 for r,g,b in colors) > 200
                assert not any(b > 210 and g < 35 and r < 35 for r,g,b in colors)
                assert shown.width < 390
            again.tap()
            expect(panel).to_have_count(0)
            confirm.wait_for()
            expect(cancel).to_be_visible()
            cancel.scroll_into_view_if_needed()
            shot("review")
            assert len(attempts) == 1 and not saved_photo()
            cancel.tap()
            expect(review).to_have_count(0)
            expect(again).to_be_visible()
            assert len(attempts) == 1
            again.tap()
            confirm.wait_for()
            assert len(attempts) == 1
            review.locator(".coverage input").check()
            reply = "success"
            confirm.tap()
            page.locator(".tryon .worn").wait_for()
            assert not again.count() and not offline.count()
            assert len(attempts) == 2 and attempts[1]["photo"] == attempts[0]["photo"]
            assert not attempts[0]["allowBasics"] and attempts[1]["allowBasics"]
            assert not saved_photo()
        elif case == "different":
            send()
            again.wait_for()
            keep.tap()
            expect(keep).to_be_checked()
            solo.set_input_files(DIST / "shop/campaign.webp")
            confirm.tap()
            again.wait_for()
            assert len(attempts) == 2
            assert attempts[1]["photo"] != attempts[0]["photo"]
            again.tap()
            confirm.wait_for()
            reply = "success"
            confirm.tap()
            page.locator(".tryon .worn").wait_for()
            assert len(attempts) == 3
            assert attempts[2]["photo"] == attempts[1]["photo"] != attempts[0]["photo"]
            assert saved_photo() == attempts[0]["photo"]
        elif case == "gates":
            for reply in ("invalid", "null", "limit", "unavailable", "offline"):
                send()
                if reply == "offline":
                    offline.wait_for()
                else:
                    if reply == "null":
                        expect(alert).to_contain_text("Try again.")
                    else:
                        expect(alert).to_have_text("Preview unavailable")
                    assert not offline.count()
                assert not again.count()
                assert not button("Compare with my photo").count()
            assert len(attempts) == 5
        elif case == "replacement":
            send()
            again.wait_for()
            solo.set_input_files(dict(name="broken.jpg", mimeType="image/jpeg", buffer=b"not an image"))
            expect(alert).to_contain_text("JPEG or PNG")
            assert not again.count() and not offline.count()
            send()
            again.wait_for()
            solo.set_input_files(fixture(page, 2))
            button("Back to photos").wait_for()
            button("Cancel selection").tap()
            expect(review).to_have_count(0)
            assert len(attempts) == 2 and not again.count()
            page.evaluate("""() => {
              const send=window.fetch;
              window.fetch=async (url, options) => {
                const response=await send(url,options);
                if(url!=="/api/tryon")return response;
                return new Promise(resolve=>{
                  window.release=()=>resolve(response);
                  document.documentElement.dataset.delayed="yes";
                });
              };
            }""")
            send()
            page.locator("html[data-delayed=yes]").wait_for()
            solo.set_input_files(dict(name="broken.jpg", mimeType="image/jpeg", buffer=b"not an image"))
            expect(alert).to_contain_text("JPEG or PNG")
            page.evaluate("window.release()")
            page.wait_for_timeout(200)
            expect(alert).to_contain_text("JPEG or PNG")
            assert len(attempts) == 3 and not again.count() and not offline.count()
        elif case.startswith("offline_"):
            reply = "offline"
            send()
            offline.wait_for()
            keep.tap()
            expect(keep).to_be_checked()
            assert saved_photo() == attempts[0]["photo"]
            reply = "success"
            other = ctx.new_page()
            other.goto(ORIGIN)
            page.bring_to_front()
            if case == "offline_current":
                # A failed lookup must not send, or prevent a later deliberate retry.
                page.evaluate("""() => {
                  const proto=IDBObjectStore.prototype, get=proto.get;
                  proto.get=function(key) {
                    if(this.name==="notes" && key==="me") {
                      proto.get=get;
                      throw new DOMException("Storage unavailable","UnknownError");
                    }
                    return get.call(this,key);
                  };
                }""")
                offline.tap()
                expect(page.locator(".tryon")).to_contain_text("couldn't check this photo")
                expect(offline).to_be_enabled()
                assert len(attempts) == 1
            # Pause after the workspace check, before the saved photo is read.
            if case != "offline_deleted":
                page.evaluate("""() => {
                  const proto=IDBObjectStore.prototype, get=proto.get;
                  proto.get=function(key) {
                    const req=get.call(this,key);
                    if(this.name==="notes" && String(key).startsWith("vesta-reset")) {
                      proto.get=get;
                      const tx=this.transaction, done=tx.oncomplete;
                      tx.oncomplete=event=>{
                        window.finishCheck=()=>done.call(tx,event);
                        document.documentElement.dataset.paused="yes";
                      };
                    }
                    return req;
                  };
                }""")
                offline.tap()
                page.locator("html[data-paused=yes]").wait_for()
                expect(offline).to_be_disabled()
                expect(keep).to_be_disabled()
                expect(solo).to_be_disabled()
                assert len(attempts) == 1
            if case != "offline_current":
                replacement = other.evaluate("""async ([name, replace]) => {
                  const db=await new Promise(ok=>{const r=indexedDB.open(name);r.onsuccess=()=>ok(r.result)});
                  const tx=db.transaction("notes","readwrite"), notes=tx.objectStore("notes");
                  const value=replace ? document.createElement("canvas").toDataURL() : null;
                  if(replace)notes.put(value,"me");else notes.delete("me");
                  await new Promise(ok=>tx.oncomplete=ok);db.close();return value;
                }""", ["vesta-" + scope if scope else "vesta", case == "offline_switch"])
            if case == "offline_deleted":
                offline.tap()
            else:
                page.evaluate("window.finishCheck()")
            if case == "offline_current":
                page.locator(".tryon .worn").wait_for()
                expect(alert).to_have_count(0)
                assert len(attempts) == 2 and attempts[0] == attempts[1]
            else:
                expect(offline).to_have_count(0)
                expect(page.locator(".tryon [role=alert]")).to_contain_text("another tab")
                expect(solo).to_be_enabled()
                expect(button("Use an avatar")).to_be_enabled()
                last = page.locator(".tryon .last-photo img")
                if replacement:
                    assert last.get_attribute("src") == replacement
                else:
                    expect(last).to_have_count(0)
                shot("blocked")
                assert len(attempts) == 1 and saved_photo() == replacement
        elif case in ("reopen_deleted", "reopen_session"):
            send()
            again.wait_for()
            if case == "reopen_deleted":
                keep.tap()
                expect(keep).to_be_checked()
            page.keyboard.press("Escape")
            expect(page.locator(".tryon")).to_have_count(0)
            other = ctx.new_page()
            other.goto(ORIGIN)
            other.evaluate("""async () => {
              const db=await new Promise(ok=>{const r=indexedDB.open("vesta");r.onsuccess=()=>ok(r.result)});
              const tx=db.transaction("notes","readwrite");
              tx.objectStore("notes").delete("me");
              await new Promise(ok=>tx.oncomplete=ok);db.close();
            }""")
            button("See this look on me").tap()
            page.locator(".tryon").wait_for()
            # Wait for initial device reads, even when the expected control is absent.
            page.evaluate("""async () => {
              const db=await new Promise(ok=>{const r=indexedDB.open("vesta");r.onsuccess=()=>ok(r.result)});
              const tx=db.transaction("notes","readwrite");
              await new Promise(ok=>tx.oncomplete=ok);db.close();
            }""")
            last = page.locator(".tryon .last-photo")
            if case == "reopen_deleted":
                expect(last).to_have_count(0)
            else:
                expect(last).to_be_visible()
            assert not saved_photo() and len(attempts) == 1
        elif case == "deleted":
            send()
            again.wait_for()
            keep.tap()
            expect(keep).to_be_checked()
            keep.tap()
            expect(again).to_have_count(0)
            assert not saved_photo() and len(attempts) == 1
            send()
            again.wait_for()
            keep.tap()
            expect(keep).to_be_checked()
            again.tap()
            confirm.wait_for()
            # A different tab removed the saved photo while this review was open.
            page.evaluate("""async () => {
              const db=await new Promise(ok=>{const r=indexedDB.open("vesta");r.onsuccess=()=>ok(r.result)});
              const tx=db.transaction("notes","readwrite");
              tx.objectStore("notes").delete("me");
              await new Promise(ok=>tx.oncomplete=ok);db.close();
            }""")
            confirm.tap()
            expect(review).to_have_count(0)
            expect(again).to_have_count(0)
            assert len(attempts) == 2 and not saved_photo()
        elif case == "forgotten":
            send()
            again.wait_for()
            # Simulate another tab clearing this workspace while notifications were missed.
            page.evaluate("""async () => {
              const db=await new Promise(ok=>{const r=indexedDB.open("vesta");r.onsuccess=()=>ok(r.result)});
              const tx=db.transaction([...db.objectStoreNames],"readwrite");
              for(const name of db.objectStoreNames)tx.objectStore(name).clear();
              tx.objectStore("notes").put("new-workspace","vesta-reset");
              await new Promise(ok=>tx.oncomplete=ok);db.close();
            }""")
            again.tap()
            page.locator(".welcome").wait_for()
            assert len(attempts) == 1 and not review.count() and not saved_photo()
        assert not errors, errors
        print(engine, "PASS", case, "explicit fitting requests", len(attempts), flush=True)
    finally:
        ctx.close()


if __name__ == "__main__":
    with sync_playwright() as pw:
        for engine in (pw.chromium, pw.webkit):
            browser = engine.launch(headless=True)
            try:
                for case in ("reopen_deleted", "reopen_session", "third", "none", "last", "mixed", "variants", "all", "permission", "solo_switch", "subset", "partial", "front", "solo", "isolated", "different", "gates", "replacement", "deleted", "forgotten",
                             "offline_deleted", "offline_switch", "offline_race", "offline_current"):
                    check(browser, case)
            finally:
                browser.close()
