"""Offline picker exercise. Actual bundled detector. Only shopping and AI replies are fixtures."""
from base64 import b64decode, b64encode
from io import BytesIO
import json
import os
from pathlib import Path
from urllib.parse import urlsplit
from PIL import Image
from playwright.sync_api import sync_playwright, expect

APP = Path(__file__).resolve().parents[2]
DIST = APP / "dist"
ORIGIN = "https://vesta.test"
POLICY = (APP / "worker/index.ts").read_text(encoding="utf8").split('"content-security-policy": "')[1].split('"')[0]
ITEM = dict(store="Sample", priceCents=8900, currency="USD", sizes=["8"], image="/shop/campaign.webp",
            images=["/shop/campaign.webp"], url="https://example.invalid", about="Example")
RAILS = [dict(label=name, items=[dict(ITEM, id="shop-"+str(i), name=name)]) for i, name in enumerate(["Leather jacket", "Black boots"])]


def fixture(page, count=2):
    # One bundled campaign portrait, repeated with distinct colored markers to detect a wrong tap or leakage.
    src = page.evaluate("""async n => {
      const img = new Image();
      img.src = "/shop/campaign.webp";
      await img.decode();
      const canvas = document.createElement("canvas");
      canvas.width = 400 * Math.max(n, 1);
      canvas.height = 400;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#ddd";
      ctx.fillRect(0,0,canvas.width,400);
      for (let i = 0; i < n; i++) {
        ctx.drawImage(img, i * 400, 0, 400, 400);
        ctx.fillStyle = ["#0000ff", "#ff0000", "#00ff00"][i];
        ctx.fillRect(i * 400 + 175, 163, 28, 25);
      }
      return canvas.toDataURL();
    }""", count)
    return dict(name="fixture.png", mimeType="image/png", buffer=b64decode(src.split(",")[1]))


def check_pixels(src, color):
    img = Image.open(BytesIO(b64decode(src.split(",")[1]))).convert("RGB")
    assert img.width < 390 and img.height <= 440, img.size
    assert min(img.getpixel((0, 0))) > 238
    colors = [rgb for rgb in img.get_flattened_data()] if hasattr(img, "get_flattened_data") else list(img.getdata())
    red = sum(r > 210 and g < 35 and b < 35 for r, g, b in colors)
    blue = sum(b > 210 and r < 35 and g < 35 for r, g, b in colors)
    green = sum(g > 210 and r < 35 and b < 35 for r, g, b in colors)
    assert (red > 200 and not blue and not green) if color == "red" else (blue > 200 and not red and not green), (red, blue, green)
    return img.size


def exercise(browser, case="group"):
    name = browser.browser_type.name
    ctx = browser.new_context(viewport={"width": 384, "height": 740}, is_mobile=True, has_touch=True,
                              service_workers="block", locale="en-GB", offline=True)
    # The network stays offline. Simulate connectivity only for Vesta's local queue.
    ctx.add_init_script("Object.defineProperty(navigator, 'onLine', {get: () => true, configurable: true})")
    page = ctx.new_page()
    page.set_default_timeout(15000)
    external, problems, writes, models = [], [], [], []
    page.on("pageerror", lambda error: problems.append(error.name))
    def route_request(route):
        request = route.request
        # WebKit routes even object URLs. These resolve inside the offline page.
        if request.url.startswith("blob:" + ORIGIN + "/"):
            return route.continue_()
        if not request.url.startswith(ORIGIN + "/"):
            external.append((urlsplit(request.url).scheme, urlsplit(request.url).hostname))
            return route.abort()
        path = urlsplit(request.url).path
        if path in ("/", "/fit"):
            return route.fulfill(path=DIST / "index.html", headers={"Content-Security-Policy": POLICY})
        if request.method == "POST":
            writes.append((path, request.post_data_json))
        if path == "/api/chat":
            if case == "interrupted":
                return route.abort()
            # Deliberately wrong 'you' proves the browser also protects a reference.
            reply = dict(step="done", ask=writes[-1][1]["message"], reply="Two pieces", rails=RAILS, you=True)
            return route.fulfill(content_type="application/x-ndjson", body=json.dumps(reply)+"\n")
        if path == "/api/tryon":
            if case == "replacement":
                return route.abort()
            return route.fulfill(path=DIST / "shop/campaign.webp")
        if path.startswith("/api/"):
            return route.fulfill(content_type="application/json", body="null" if path == "/api/fit" else "[]")
        if "/models/" in path:
            models.append(path)
        asset = DIST / path.lstrip("/")
        if asset.is_file():
            return route.fulfill(path=asset)
        return route.fulfill(status=404)
    ctx.route("**/*", route_request)
    def shot(label):
        if label in ("preview", "tryon"):
            page.locator(".people .person-preview").evaluate("el => el.decode()")
        if os.getenv("VESTA_PEOPLE_SHOTS"):
            page.screenshot(path=str(Path(os.environ["VESTA_PEOPLE_SHOTS"]) / (name+"-"+label+".png")))
    def button(label):
        return page.get_by_role("button", name=label, exact=True)
    def select(scope, payload):
        page.locator(scope + " .pick-person input").first.set_input_files(payload)
        page.locator(".person-frame canvas").wait_for()
        assert page.locator(".people").evaluate("el => el.scrollWidth <= el.clientWidth")
    def note(key):
        return page.evaluate("""async key => {
          const db=await new Promise((ok,no)=>{const r=indexedDB.open('vesta'); r.onsuccess=()=>ok(r.result); r.onerror=no});
          const tx=db.transaction('notes'), request=tx.objectStore('notes').get(key);
          await new Promise((ok,no)=>{tx.oncomplete=ok;tx.onabort=no});
          db.close(); return request.result ?? null;
        }""", key)
    def saved_photo():
        return note("me")
    try:
        page.goto(ORIGIN)
        page.locator(".welcome").wait_for()
        duo = fixture(page)
        assert not models
        if case == "crowded":
            # Keep the same two cutouts. Change display size and text zoom, then restore both.
            select(".welcome", duo)
            frame = page.locator(".person-frame")
            row = page.locator(".person-row")
            def resize(width, parent):
                frame.evaluate("(el, width) => el.style.width = width", width)
                expect(page.locator(parent + " button")).to_have_count(2)
            first, second = button("Person 1"), button("Person 2")
            first.focus()
            page.keyboard.press("Tab")
            expect(second).to_be_focused()
            resize("84px", ".person-row")
            expect(second).to_be_focused()
            resize("", ".person-frame")
            expect(second).to_be_focused()
            button("Cancel selection").focus()
            resize("84px", ".person-row")
            expect(button("Cancel selection")).to_be_focused()
            row.scroll_into_view_if_needed()
            gap = row.evaluate("""el => {
                const [a,b] = [...el.children].map(e => e.getBoundingClientRect());
                const x = Math.round((a.right+b.left)/2), y = Math.round(a.top + a.height/2);
                return document.elementFromPoint(x,y) === el ? [x,y] : null;
            }""")
            assert gap
            page.touchscreen.tap(*gap)
            page.wait_for_timeout(500)
            assert not page.locator(".person-preview").count(), "a gap tap chose a person"
            assert not writes and not external and not problems
            def shrink():
                page.locator(".person-frame").evaluate("""el => {
                  el.style.width = '64px';
                  document.documentElement.style.fontSize = '150%';
                }""")
                assert frame.bounding_box()["width"] == 64
                expect(row.locator("button")).to_have_count(2)
            shrink()
            def centered():
                return page.evaluate("""() => [1,2].map(i => {
                  const b = document.querySelector('.people [aria-label="Person '+i+'"]');
                  const r = b.getBoundingClientRect();
                  return document.elementFromPoint(r.x+r.width/2, r.y+r.height/2) === b;
                })""")
            assert centered() == [True, True], "one person covers another"
            shot("crowded")
            for who, color, key in [(2, "red", "Enter"), (1, "blue", ""), (2, "red", "")]:
                if key:
                    first.focus()
                    page.keyboard.press("Tab")
                    expect(second).to_be_focused()
                    page.keyboard.press(key)
                else:
                    button(f"Person {who}").tap()
                preview = page.locator(".person-preview")
                preview.evaluate("img => img.decode()")
                data = preview.evaluate("""async img => {
                    const reader = new FileReader();
                    const blob = await (await fetch(img.src)).blob();
                    return new Promise(resolve => { reader.onload = () => resolve(reader.result); reader.readAsDataURL(blob) });
                }""")
                check_pixels(data, color)
                assert not writes and not external and not problems
                button("Choose someone else").tap()
                if key or who == 1:
                    shrink()
            page.locator(".person-frame").evaluate("""el => {
              el.style.removeProperty('width');
              document.documentElement.style.removeProperty('font-size');
            }""")
            expect(page.locator(".person-frame button")).to_have_count(2)
            assert centered() == [True, True]
            shot("spread")
            button("Cancel selection").tap()
            expect(page.locator(".people")).to_have_count(0)
            assert not writes and not external and not problems
            print(name, "PASS row gap, focus, keyboard, both touch choices, resize and cancellation", flush=True)
            return
        if case == "phone_decode":
            # A phone's Files picker can supply a valid image without image metadata.
            page.locator(".composer textarea").fill("boots")
            button("Send").tap()
            button("See this look on me").tap()
            page.evaluate("""() => {
              const open = window.createImageBitmap;
              window.rejectedFiles=0;
              window.createImageBitmap=function(file,...opts) {
                if (file instanceof File) {
                  window.rejectedFiles++;
                  return Promise.reject(new Error('Phone bitmap decode failed'));
                }
                return open.call(window,file,...opts);
              };
            }""")
            solo = page.locator(".tryon input[type=file]").first
            solo.set_input_files({**fixture(page,1), "name":"picked.bin", "mimeType":"application/octet-stream"})
            button("Use my solo photo").wait_for()
            assert page.evaluate("window.rejectedFiles") >= 1
            assert len(writes)==1
            button("Cancel photo").tap()
            solo.set_input_files(dict(name="picked.bin",mimeType="application/octet-stream",buffer=b"<svg/>"))
            page.locator(".tryon [role=alert]").wait_for()
            assert not page.locator(".people").count()
            assert not external and not problems and len(writes)==1
            img_bytes = BytesIO()
            Image.new("RGB", (36, 36), "grey").save(img_bytes, "PNG")
            page.locator(".tryon .pick-person input").first.set_input_files(
                dict(name="picked.bin", mimeType="application/octet-stream", buffer=img_bytes.getvalue()))
            expect(page.locator(".people [role=alert]")).to_contain_text("larger copy")
            assert not page.locator(".people .person-preview,.people .main").count()
            shot("small-photo")
            button("Back to photos").tap()
            assert not problems and not external and len(writes)==1
            print(name, "PASS bitmap rejection, file picker, cancel and fake photo without uploads", flush=True)
            return
        if case == "late_picture":
            # A sleeping tab can miss every live notification. Hold the fixture response
            # until deletion is committed, and verify even a temporary download is absent.
            page.locator(".composer textarea").fill("boots")
            button("Send").tap()
            button("See this look on me").tap()
            page.evaluate("""() => {
              const send = window.fetch;
              window.fetch = async (url, options) => {
                const res = await send(url, options);
                if (url !== "/api/tryon") return res;
                return new Promise(resolve => {
                  window.complete = () => resolve(res);
                  document.documentElement.dataset.fittingReady = "yes";
                });
              };
              const make = URL.createObjectURL;
              URL.createObjectURL = value => {
                if (window.cleared) window.staleURL = true;
                return make.call(URL, value);
              };
            }""")
            page.locator(".tryon input[type=file]").first.set_input_files(fixture(page, 1))
            button("Use my solo photo").tap()
            page.locator("html[data-fitting-ready=yes]").wait_for()
            page.evaluate("""async () => {
              const db = await new Promise(ok => {
                const open = indexedDB.open("vesta");
                open.onsuccess = () => ok(open.result);
              });
              const tx = db.transaction([...db.objectStoreNames], "readwrite");
              for (const name of db.objectStoreNames) tx.objectStore(name).clear();
              tx.objectStore("notes").put(true, "moved");
              tx.objectStore("notes").put("cleared", "vesta-reset");
              await new Promise((ok, no) => { tx.oncomplete = ok; tx.onabort = no; });
              db.close();
              window.cleared = true;
              window.complete();
            }""")
            page.locator(".welcome").wait_for()
            expect(page.locator(".tryon img.worn, .tryon a[download]")).to_have_count(0)
            assert [path for path, _ in writes] == ["/api/chat", "/api/tryon"] and not problems and not external
            print(name, "PASS completed photo discarded after workspace deletion", flush=True)
            return
        if case == "replacement":
            page.locator(".composer textarea").fill("boots")
            button("Send").tap()
            button("See this look on me").tap()
            solo = page.locator(".tryon input[type=file]").first
            broken = dict(name="broken.jpg", mimeType="image/jpeg", buffer=b"not an image")
            for n, group in enumerate((False, True), 1):
                solo.set_input_files(fixture(page, 1))
                button("Use my solo photo").tap()
                retry = button("Try again")
                retry.wait_for()
                assert [path for path, _ in writes] == ["/api/chat"] + ["/api/tryon"] * n
                if group:
                    page.locator(".tryon .pick-person input").first.set_input_files(broken)
                    page.locator(".people [role=alert]").wait_for()
                    button("Back to photos").tap()
                else:
                    solo.set_input_files(broken)
                    expect(page.locator(".tryon [role=alert]")).to_contain_text("JPEG or PNG")
                    shot("replacement")
                assert not retry.count(), "retry still points to the previous photo"
                assert not page.locator(".tryon .keep").count(), "save still points to the previous photo"
                assert len(writes) == 1 + n and not saved_photo() and not problems and not external
            # Let the old request fail after the replacement has already failed to open.
            page.evaluate("""() => {
              const send = window.fetch;
              window.fetch = (path, options) => {
                if (path !== "/api/tryon") return send(path, options);
                window.fetch = send;
                return new Promise((_, reject) => {
                  window.failLater = () => { reject(new TypeError("Offline")); return options.signal.aborted; };
                  document.documentElement.dataset.pending = "yes";
                });
              };
            }""")
            button("Review last photo").tap()
            button("Use my solo photo").tap()
            page.locator("html[data-pending=yes]").wait_for()
            solo.set_input_files(broken)
            expect(page.locator(".tryon [role=alert]")).to_contain_text("JPEG or PNG")
            assert page.evaluate("() => window.failLater()"), "the old request was not cancelled"
            button("Review last photo").tap()
            button("Cancel photo").tap()
            expect(page.locator(".tryon [role=alert]")).to_contain_text("JPEG or PNG")
            assert not retry.count() and not page.locator(".tryon .keep").count()
            assert len(writes) == 3 and not saved_photo() and not problems and not external
            print(name, "PASS failed replacements and late replies cannot retry or save the old photo", flush=True)
            return
        if case == "legacy":
            # The previous app marked offline photos unsent without reviewing any of them.
            original = "data:image/png;base64," + b64encode(duo["buffer"]).decode()
            page.evaluate("""async photo => {
              const db=await new Promise((ok,no)=>{const r=indexedDB.open('vesta'); r.onsuccess=()=>ok(r.result);r.onerror=no});
              const tx=db.transaction('notes','readwrite');
              tx.objectStore('notes').put([true,false].map(unsent=>({id:'before-'+unsent,chatId:'before',
                tries:0,state:'waiting',at:Date.now(),unsent,request:{message:'old group '+unsent,photo}})), 'outbox');
              await new Promise((ok,no)=>{tx.oncomplete=ok;tx.onabort=no}); db.close();
            }""", original)
            page.reload()
            expect(page.locator(".turn h2")).to_have_count(2)
            assert not writes and not button("Send it again").count(), "unreviewed legacy group can be replayed"
            expect(page.locator(".turn [role=alert]")).to_have_count(2)
            assert not note("outbox") and not problems and not external and not writes
            print(name, "PASS both unreviewed legacy photos require reattachment", flush=True)
            return
        if case == "approved":
            page.evaluate("Object.defineProperty(navigator,'onLine',{get:()=>false,configurable:true})")
            select(".welcome", duo)
            button("Person 2").tap()
            button("I like this outfit").tap()
            page.locator(".attached").wait_for()
            button("Send to stylist").tap()
            page.locator(".turn [role=alert]").wait_for()
            queued = note("outbox")
            assert queued[0].get("photoReviewed") is True and not writes
            check_pixels(queued[0]["request"]["photo"], "red")
            page.reload()
            button("See this look on me").wait_for()
            assert len(writes) == 1 and writes[0][1]["photoIntent"] == "look"
            check_pixels(writes[0][1]["photo"], "red")
            assert not problems and not external
            print(name, "PASS confirmed offline selection sends only one cutout once", flush=True)
            return
        if case == "interrupted":
            # WebKit may abort the in-flight fetch just before it tears down a page.
            page.locator(".composer-row input").first.set_input_files(duo)
            page.locator(".attached").wait_for()
            button("Review photo").tap()
            button("Person 2").tap()
            button("Style me").tap()
            page.locator(".attached").wait_for()
            expect(page.locator(".composer h1")).to_have_text("Style me")
            page.locator(".composer textarea").fill("find boots from my photo")
            button("Send to stylist").tap()
            page.locator(".turn [role=alert]").wait_for()
            queued = note("outbox")
            assert queued and queued[0].get("lostPhoto") and "data:image" not in json.dumps(queued), "missing safe interruption notice"
            page.reload()
            expect(page.locator(".turn [role=alert]")).to_contain_text("Add your photo again")
            assert len(writes) == 1 and not note("outbox") and not external and not problems
            print(name, "PASS interrupted photo leaves one notice, no stored photo or replay", flush=True)
            return
        if case == "ordinary":
            # Enter and the primary action both used to send the entire group without a choice.
            for enter in (True, False):
                page.locator(".composer-row input").first.set_input_files(duo)
                page.locator(".attached").wait_for()
                # The draft can appear while the outbox is still loading. Enter bypasses button actionability.
                expect(button("Review photo")).to_be_enabled()
                assert not writes and not page.locator(".turn").count(), "group submitted before review was ready"
                if enter:
                    page.locator(".composer textarea").press("Enter")
                else:
                    button("Review photo").tap()
                page.locator(".people, .turn").first.wait_for()
                assert not writes and not page.locator(".turn").count(), "unreviewed group submitted"
                page.locator(".person-frame canvas").wait_for()
                expect(page.locator(".person-frame button")).to_have_count(2)
                assert not button("Send my photo").count()
                assert not button("Style me").count() and not button("I like this outfit").count()
                button("Cancel selection").tap()
                expect(page.locator(".attached")).to_have_count(0)
            page.locator(".composer-row input").first.set_input_files(duo)
            page.locator(".attached").wait_for()
            select(".welcome", duo)
            button("Cancel selection").tap()
            expect(page.locator(".attached")).to_have_count(0)
            assert not writes and not problems and not external
            print(name, "PASS ordinary input, Enter, Send, cancellation, zero uploads", flush=True)
            return
        if case in ("saved", "drop", "garment", "stale"):
            # Mimic a previously saved selfie and a shopper who wants to change it.
            page.evaluate("""async () => {
              const img = new Image(); img.src='/shop/campaign.webp'; await img.decode();
              const c=document.createElement('canvas'); c.width=400; c.height=400;
              c.getContext('2d').drawImage(img,0,0,400,400);
              const db=await new Promise((ok,no)=>{const r=indexedDB.open('vesta'); r.onsuccess=()=>ok(r.result);r.onerror=no});
              const tx=db.transaction('notes','readwrite');
              tx.objectStore('notes').put(c.toDataURL('image/jpeg'),'me');
              await new Promise((ok,no)=>{tx.oncomplete=ok;tx.onabort=no}); db.close();
            }""")
        if case in ("garment", "garment_empty"):
            # The fixture's incorrect you=True must never override a deliberate clothing-only choice.
            before = saved_photo()
            assert bool(before) == (case == "garment")
            page.locator(".composer-row input").first.set_input_files(fixture(page, 0))
            page.locator(".attached").wait_for()
            page.locator(".composer textarea").fill("black leather jacket")
            button("Review photo").tap()
            button("Send clothing only").tap()
            button("See this look on me").tap()
            page.locator(".tryon").wait_for()
            assert [path for path, _ in writes] == ["/api/chat"]
            request = writes[0][1]
            assert request.get("photo") and request["photo"] != before and not request.get("photoIntent")
            if before:
                button("Review last photo").wait_for()
            previous = page.locator(".tryon .last-photo img")
            stored = saved_photo() == before
            session = (previous.get_attribute("src") if previous.count() else None) == before
            assert stored and session, ("clothing changed my photo", "stored intact", stored, "session intact", session)
            assert not problems and not external
            print(name, "PASS", case, "clothing search preserved the stored and current photo", flush=True)
            return
        if case in ("saved", "drop", "stale"):
            page.locator(".composer textarea").fill("boots")
            button("Send").tap()
            button("See this look on me").tap()
            page.locator(".last-photo, .dressing, .worn").first.wait_for()
            assert len(writes) == 1 and not page.locator(".dressing,.worn").count(), "remembered photo silently sent"
            shot("reuse")
            if case == "stale":
                # An older tab must never remove a different photo that someone just chose to keep.
                other = ctx.new_page()
                other.goto(ORIGIN)
                other.locator(".welcome").wait_for()
                replacement = other.evaluate("""async () => {
                  const img = new Image(); img.src='/shop/campaign.webp'; await img.decode();
                  const c=document.createElement('canvas'); c.width=320; c.height=320;
                  c.getContext('2d').drawImage(img,0,0,320,320);
                  const next=c.toDataURL('image/jpeg');
                  const db=await new Promise((ok,no)=>{const r=indexedDB.open('vesta'); r.onsuccess=()=>ok(r.result);r.onerror=no});
                  const tx=db.transaction('notes','readwrite');
                  tx.objectStore('notes').put(next,'me');
                  await new Promise((ok,no)=>{tx.oncomplete=ok;tx.onabort=no}); db.close();
                  return next;
                }""")
                other.close()
                previous = page.locator(".tryon .last-photo img")
                assert replacement != previous.get_attribute("src") and saved_photo() == replacement
                button("Remove saved photo").tap()
                assert saved_photo() == replacement, "older tab deleted the replacement photo"
                expect(page.locator(".tryon [role=alert]")).to_contain_text("another tab")
                expect(previous).to_have_attribute("src", replacement)
                assert saved_photo() == replacement and len(writes) == 1 and not problems and not external
                print(name, "PASS stale removal protects another tab's photo", flush=True)
                return
            button("Review last photo").tap()
            button("Use my solo photo").wait_for()
            assert not page.locator(".people .coverage input").is_checked()
            shot("solo")
            assert len(writes) == 1
            if case == "drop":
                button("Use my solo photo").tap()
                page.locator(".worn").wait_for()
                assert writes[-1][1]["allowBasics"] is False
                keep = page.locator(".tryon .keep input")
                expect(keep).to_be_checked()
                before = saved_photo()
                assert before and before == writes[-1][1]["photo"]
                # Abort the real deletion transaction once, after it has issued its request.
                page.evaluate("""() => {
                  const proto=IDBObjectStore.prototype, remove=proto.delete;
                  proto.delete=function(key) {
                    const request=remove.call(this,key);
                    if (this.name==='notes' && key==='me') {
                      proto.delete=remove;
                      this.transaction.addEventListener('abort',()=>{document.documentElement.dataset.deleteAborted='yes'});
                      this.transaction.abort();
                    }
                    return request;
                  };
                }""")
                keep.tap()
                expect(page.locator("html")).to_have_attribute("data-delete-aborted", "yes")
                assert saved_photo() == before
                alert = page.locator(".tryon [role=alert]")
                expect(keep).to_be_checked()
                expect(alert).to_be_visible()
                assert any(word in alert.inner_text().lower() for word in ("remove", "still saved"))
                keep.tap()
                expect(keep).not_to_be_checked()
                expect(alert).to_be_hidden()
                assert saved_photo() is None
                page.locator("dialog[open] .sheet-close").first.tap()
                button("See this look on me").tap()
                page.locator(".tryon").wait_for()
                assert not page.locator(".tryon .last-photo").count(), "deleted photo remained in session"
                page.reload()
                page.locator(".composer textarea").wait_for()
                assert saved_photo() is None
                assert [path for path, _ in writes] == ["/api/chat", "/api/tryon"]
                assert not problems and not external
                print(name, "PASS interrupted photo removal, warning, explicit retry and reload", flush=True)
                return
            button("Cancel photo").tap()
            select(".tryon", duo)
            button("Person 1").tap()
            button("Try it on me").tap()
            page.locator(".worn").wait_for()
            assert [w[0] for w in writes] == ["/api/chat", "/api/tryon"]
            check_pixels(writes[-1][1]["photo"], "blue")
            assert not problems and not external
            print(name, "PASS prior photo waits, only the newly confirmed person sent", flush=True)
            return
        shot("ask")
        # Hold the first decode until after Cancel, then reopen with the same file.
        page.evaluate("""() => {
          const decode=window.createImageBitmap, draw=CanvasRenderingContext2D.prototype.drawImage;
          const close=ImageBitmap.prototype.close, read=CanvasRenderingContext2D.prototype.getImageData;
          let cancelled;
          window.createImageBitmap=async (...args) => {
            window.createImageBitmap=decode;
            cancelled=await decode(...args);
            return new Promise(ok=>{
              window.finishDecode=()=>ok(cancelled);
              document.documentElement.dataset.decoded="yes";
            });
          };
          ImageBitmap.prototype.close=function() {
            if(this===cancelled) document.documentElement.dataset.released="yes";
            return close.call(this);
          };
          CanvasRenderingContext2D.prototype.drawImage=function(img,...args) {
            if(img===cancelled) window.drewCancelled=true;
            else if(img instanceof ImageBitmap) window.sourceForTest=this.canvas;
            return draw.call(this,img,...args);
          };
          window.readAreas=[];
          CanvasRenderingContext2D.prototype.getImageData=function(...args) {
            if(this.canvas===window.sourceForTest) window.readAreas.push(args[2]*args[3]);
            return read.apply(this,args);
          };
        }""")
        page.locator(".welcome .pick-person input").first.set_input_files(duo)
        page.locator("html[data-decoded=yes]").wait_for()
        button("Cancel selection").tap()
        page.locator(".people").wait_for(state="detached")
        page.evaluate("() => window.finishDecode()")
        page.locator("html[data-released=yes]").wait_for()
        assert not page.evaluate("() => !!window.drewCancelled") and not models and not writes, "cancelled image was drawn"
        select(".welcome", duo)
        assert page.locator(".person-frame canvas").evaluate("el => el === window.sourceForTest")
        shot("choose")
        expect(page.locator(".person-frame button")).to_have_count(2)
        button("Person 1").tap()
        page.locator(".person-preview").wait_for()
        button("Choose someone else").tap()
        button("Person 2").tap()
        page.locator(".person-preview").wait_for()
        privacy = page.locator(".people .photo-notice a")
        assert privacy.get_attribute("href") == "/privacy"
        assert privacy.get_attribute("target") == "_blank"
        assert "noreferrer" in privacy.get_attribute("rel")
        assert not writes
        shot("preview")
        areas = page.evaluate("() => window.readAreas")
        assert len(areas) == 2 and all(0 < size < 800*400 for size in areas), areas
        print(name, "cancel skipped drawing and scanning, selected pixel reads", areas, "instead of 320000 each", flush=True)
        button("I like this outfit").tap()
        photo = page.locator(".attached img")
        photo.wait_for()
        right = check_pixels(photo.get_attribute("src"), "red")
        assert not writes
        button("Send to stylist").tap()
        button("See this look on me").wait_for()
        assert [w[0] for w in writes] == ["/api/chat"]
        assert writes[0][1]["message"] == "Find this look" and writes[0][1]["photoIntent"] == "look"
        check_pixels(writes[0][1]["photo"], "red")
        button("See this look on me").tap()
        expect(page.locator(".tryon")).to_be_visible()
        expect(page.locator(".tryon .last-photo")).to_have_count(0)
        page.locator(".tryon input[type=file]").first.set_input_files(duo)
        expect(page.locator(".person-frame button")).to_have_count(2)
        assert not button("Use my solo photo").count()
        assert len(writes) == 1, "The solo picker must wait for confirmation"
        button("Cancel selection").tap()
        select(".tryon", duo)
        button("Person 1").tap()
        page.locator(".person-preview").wait_for()
        basics = page.locator(".people .coverage input")
        assert not basics.is_checked()
        basics.tap()
        assert basics.is_checked()
        shot("tryon")
        assert len(writes) == 1
        button("Try it on me").tap()
        page.locator(".worn").wait_for()
        assert [w[0] for w in writes] == ["/api/chat", "/api/tryon"]
        assert writes[1][1]["allowBasics"] is True
        left = check_pixels(writes[1][1]["photo"], "blue")
        page.locator(".tryon input[type=file]").first.set_input_files(fixture(page, 1))
        button("Use my solo photo").wait_for()
        assert not page.locator(".people .coverage input").is_checked()
        assert len(writes) == 2
        button("Cancel selection").tap()
        print(name, "reference and fitting OK, selected dimensions", right, left, flush=True)

        page.goto(ORIGIN + "/fit")
        page.locator("#height").fill("175")
        select(".from-photo", duo)
        button("Person 2").tap()
        button("Measure me").tap()
        # The campaign portrait ends above the knees. Measurement must still require a full body.
        expect(page.locator(".problem").first).to_contain_text("head to feet")
        print(name, "measurement held:", page.locator(".problem").first.inner_text()[:105], flush=True)
        assert len(writes) == 2
        page.goto(ORIGIN)
        page.locator(".composer textarea").wait_for()
        page.locator(".composer-row input").first.set_input_files(duo)
        button("Group photo? Pick a person").tap()
        button("Person 2").tap()
        button("Cancel selection").tap()
        expect(page.locator(".people")).to_have_count(0)
        assert not page.locator(".attached").count(), "Original group could be sent after cancel"
        assert len(writes) == 2
        page.goto(ORIGIN)
        page.locator(".composer-row input").first.set_input_files(fixture(page, 3))
        button("Group photo? Pick a person").tap()
        canvas = page.locator(".person-frame canvas")
        canvas.wait_for()
        shot("wide")
        rect = canvas.bounding_box()
        canvas.tap(position={"x": rect["width"]*.5, "y": rect["height"]*.53})
        button("Style me").tap()
        photo.wait_for()
        check_pixels(photo.get_attribute("src"), "red")
        button("Remove photo").tap()
        page.locator(".composer-row input").first.set_input_files(fixture(page, 0))
        button("Group photo? Pick a person").tap()
        canvas.tap()
        page.locator(".people [role=alert]").wait_for()
        assert not page.locator(".person-preview").count()
        button("Cancel selection").tap()
        assert not problems and not external and len(writes) == 2 and models, (problems, external, len(writes))
        print(name, "PASS, group tap, reselect, reference, try-on, fit, cancel, wide tap, blank. Two mocked posts. No external requests.", flush=True)
    except Exception:
        shot("failure")
        print(name, "failure", problems, external, "writes", len(writes), page.locator("body").inner_text()[-400:])
        raise
    finally:
        ctx.close()


if __name__ == "__main__":
    with sync_playwright() as api:
        for engine in (api.chromium, api.webkit):
            browser = engine.launch()
            try:
                for case in ("group", "crowded", "phone_decode", "ordinary", "saved", "drop", "stale", "replacement", "late_picture", "garment", "garment_empty", "interrupted", "legacy", "approved"):
                    exercise(browser, case)
            finally:
                browser.close()
