"""Exercise the shipped pose engine with an offline, simulated camera. Never opens a camera."""
from pathlib import Path
from urllib.parse import urlsplit
import json
import os

from playwright.sync_api import expect, sync_playwright
from people import DIST, ORIGIN, POLICY, RAILS, fixture


def run(browser):
    engine = browser.browser_type.name
    ctx = browser.new_context(viewport={"width":384, "height":740}, is_mobile=True,
                              has_touch=True, offline=True, service_workers="block")
    ctx.add_init_script("Object.defineProperty(navigator, 'onLine', {get: () => true})")
    page = ctx.new_page()
    page.set_default_timeout(20000)
    posts, errors = [], []
    page.on("pageerror", lambda err: errors.append(err.name))

    def serve(route):
        req = route.request
        path = urlsplit(req.url).path
        if req.url.startswith("blob:" + ORIGIN + "/"):
            return route.continue_()
        if not req.url.startswith(ORIGIN + "/"):
            errors.append("external request")
            return route.abort()
        if path == "/":
            return route.fulfill(path=DIST/"index.html", headers={"Content-Security-Policy": POLICY})
        if req.method != "GET" and (req.method, path) != ("DELETE", "/api/me"):
            posts.append(path)
        if path == "/api/chat":
            answer = dict(step="done", ask="jacket", reply="Outfit", rails=RAILS)
            return route.fulfill(content_type="application/x-ndjson", body=json.dumps(answer)+"\n")
        if path == "/api/fit":
            return route.fulfill(json={"heightCm":181, "measurements":{"bust":97,"waist":82,"hips":101}})
        if path.startswith("/api/"):
            return route.fulfill(json=[])
        asset = DIST / path.lstrip("/")
        if asset.is_file():
            return route.fulfill(path=asset)
        return route.fulfill(status=404)

    ctx.route("**/*", serve)
    def button(name):
        return page.get_by_role("button", name=name, exact=True)
    def shot(name):
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        if os.getenv("VESTA_PEOPLE_SHOTS"):
            page.screenshot(path=Path(os.environ["VESTA_PEOPLE_SHOTS"])/(engine+"-"+name+".jpg"))
    try:
        page.goto(ORIGIN)
        page.locator(".composer textarea").fill("jacket")
        button("Send").tap()
        button("See this look on me").tap()
        button("Use an avatar").wait_for()
        page.wait_for_timeout(400)
        shot("modes")
        button("Use an avatar").tap()
        waist = page.get_by_label("Waist in centimetres")
        expect(waist).to_have_value("82", timeout=20000)
        canvas = page.locator(".sketch canvas")
        canvas.wait_for()
        page.wait_for_timeout(200)
        original = canvas.evaluate("c => c.toDataURL()")
        shot("avatar")
        waist.fill("100")
        expect(waist).to_have_value("100")
        page.wait_for_timeout(150)
        assert canvas.evaluate("c => c.toDataURL()") != original
        button("Back to try-on").tap()
        room = page.locator(".tryon")
        room.locator("input[type=file]").first.set_input_files(fixture(page))
        for index in (1, 2):
            if index == 2:
                room.locator("input[type=file]").first.set_input_files(fixture(page))
            expect(button("Review person 1")).to_be_enabled(timeout=20000)
            expect(button("Review person 2")).to_be_enabled(timeout=20000)
            assert not button("Use my solo photo").count()
            shot("choices")
            button("Review person "+str(index)).tap()
            button("Use my solo photo").wait_for()
            solo = page.locator(".person-frame canvas")
            markers = solo.evaluate("""c => {
              const data = c.getContext('2d').getImageData(0,0,c.width,c.height).data;
              let red=0,blue=0;
              for(let i=0;i<data.length;i+=4){
                if(data[i]>210 && data[i+1]<35 && data[i+2]<35) red++;
                if(data[i+2]>210 && data[i+1]<35 && data[i]<35) blue++;
              }
              return [blue,red];
            }""")
            assert markers[index-1] > 200 and markers[2-index] == 0, markers
            shot("review-"+str(index))
            assert posts == ["/api/chat"]
            button("Cancel photo").tap()
        assert posts == ["/api/chat"]
        button("Use my camera").tap()
        page.evaluate("""() => {
          const media = { getUserMedia: async options => {
            if (options.audio !== false || window.denied) throw new Error('Denied');
            const image = new Image();
            image.src = '/shop/campaign.webp';
            await image.decode();
            const feed = document.createElement('canvas');
            feed.width = feed.height = 480;
            const draw = () => feed.getContext('2d').drawImage(image,0,0,480,480);
            draw();
            window.testStream = feed.captureStream(10);
            const tick = setInterval(() => window.testStream.active ? draw() : clearInterval(tick),100);
            return window.testStream;
          }};
          Object.defineProperty(navigator, 'mediaDevices', {value:media});
        }""")
        # The Windows WebKit test shell may lack canvas captureStream. In that case
        # exercise camera denial and the system picker instead of faking video success.
        can_stream = page.evaluate("typeof HTMLCanvasElement.prototype.captureStream === 'function' && typeof MediaStream === 'function'")
        if not can_stream:
            page.evaluate("window.denied = true")
            button("Start live preview").tap()
            expect(room.get_by_role("alert")).to_contain_text("camera access")
            expect(room.locator('input[capture="user"]')).to_have_count(1)
            assert posts == ["/api/chat"] and not errors
            print(engine, "PASS avatar, isolated previews for both people, camera fallback. No captureStream in test browser.", flush=True)
            return
        button("Start live preview").tap()
        expect(button("Review a snapshot for AI")).to_be_enabled()
        expect(page.locator(".mirror canvas")).to_be_hidden()
        button("Show color sketch").tap()
        expect(room.get_by_role("status")).to_contain_text("Live sketch")
        assert page.locator(".mirror canvas").evaluate("c => c.getContext('2d').getImageData(0,0,c.width,c.height).data.some(v=>v>0)")
        shot("live")
        assert posts == ["/api/chat"]
        button("Review a snapshot for AI").tap()
        button("Use my solo photo").wait_for()
        assert not page.evaluate("window.testStream.active")
        shot("snapshot")
        button("Cancel photo").tap()
        button("Use my camera").tap()
        button("Start live preview").tap()
        expect(button("Review a snapshot for AI")).to_be_enabled()
        page.evaluate("window.dispatchEvent(new Event('pagehide'))")
        assert not page.evaluate("window.testStream.active")
        page.evaluate("window.denied = true")
        button("Start live preview").tap()
        expect(room.get_by_role("alert")).to_contain_text("camera access")
        assert posts == ["/api/chat"] and not errors, (posts, errors)
        print(engine, "PASS measurements, isolated previews for both people, private camera, snapshot, cancellation, page hide, denial", flush=True)
    except Exception:
        shot("local-failure")
        print(engine, errors, posts, page.locator(".tryon").inner_text()[-400:] if page.locator(".tryon").count() else "", flush=True)
        raise
    finally:
        ctx.close()


if __name__ == "__main__":
    with sync_playwright() as pw:
        for kind in (pw.chromium, pw.webkit):
            browser = kind.launch()
            try:
                run(browser)
            finally:
                browser.close()
