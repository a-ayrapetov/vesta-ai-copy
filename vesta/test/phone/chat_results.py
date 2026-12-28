"""Test the built chat with offline replies. Run after npm run build."""
import json
import os
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect

DIST = Path.cwd() / "dist"
ORIGIN = "https://vesta.test"
QUESTION = "Show me boots under $100"
ANSWER = "Two options within your budget."


def boot(n, name, price, seller):
    image = f"https://cdn.shopify.com/s/files/boot-{n}.jpg"
    return dict(id=f"shop-{n}", name=name, store=seller, priceCents=price, currency="USD",
                image=image, images=[image], sizes=["8"], listedSize="8" if n == 31 else None, url=f"https://shop.invalid/boot?variant={n}")


BOOTS = [boot(31, "Black ankle boots", 6800, "Bay Shoes"), boot(32, "Brown suede boots", 8300, "Elm Studio")]


def open_chat(browser, width, height, items=BOOTS, scale=100, *, rails=None, question=QUESTION, illustration=None):
    ctx = browser.new_context(viewport=dict(width=width, height=height), is_mobile=width < 960,
                              has_touch=True, offline=True, service_workers="block", reduced_motion="reduce")
    ctx.add_init_script("Object.defineProperty(navigator,'onLine',{get:()=>true})")
    page = ctx.new_page()
    page.set_default_timeout(8000)
    sends, issues = [], []
    page.on("pageerror", lambda e: issues.append(e.name))

    def serve(route):
        req = route.request
        path = urlsplit(req.url).path
        if req.resource_type == "image":
            if illustration:
                return route.fulfill(content_type="image/svg+xml", body=illustration(req.url))
            color = "#332e2d" if "31" in path else "#975e39"
            return route.fulfill(content_type="image/svg+xml", body=f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 160">
              <ellipse cx="83" cy="129" rx="62" ry="5" fill="#e5dbd1"/>
              <path d="M30 51L77 48L80 81Q92 102 128 105Q145 108 138 120L87 122L59 114L56 127H27Z" fill="{color}"/>
              <path d="M27 116L57 109L91 118L140 115L139 122H86L58 115L56 128H27Z" fill="#281e1c"/>
              <path d="M43 54L44 100M48 55L50 99M72 55L73 82Q76 93 62 104" fill="none" stroke="#fff" stroke-opacity=".24"/>
              </svg>""")
        if not req.url.startswith(ORIGIN + "/"):
            issues.append("unexpected origin")
            return route.abort()
        if path == "/api/chat" and req.method == "POST":
            sends.append(req.post_data_json["message"])
            result = dict(step="done", ask=sends[-1], reply=ANSWER, rails=rails or [dict(label="Boots", items=items)])
            return route.fulfill(content_type="application/x-ndjson", body=json.dumps(result) + "\n")
        if req.method != "GET":
            issues.append("unexpected write")
            return route.abort()
        if path in ("/", "/saved"):
            html = (DIST / "index.html").read_text("utf8").replace("<html ", '<html data-vesta-visitor="' + "b"*32 + '" ', 1)
            return route.fulfill(content_type="text/html", body=html)
        if path.startswith("/api/"):
            return route.fulfill(json=[])
        file = (DIST / path[1:]).resolve()
        if DIST.resolve() in file.parents and file.is_file():
            return route.fulfill(path=file)
        return route.fulfill(status=404)

    ctx.route("**/*", serve)
    page.goto(ORIGIN)
    if scale != 100:
        page.add_style_tag(content=f"html {{font-size:{scale}%}}")
    box = page.locator(".composer textarea")
    box.fill(question)
    expect(page.locator(".composer .go")).to_be_enabled()
    page.locator(".composer .go").click()
    expect(page.locator(".turn .reply")).to_have_text(ANSWER)
    expect(page.locator(".rail .card")).to_have_count(sum(len(r["items"]) for r in rails) if rails else len(items))
    page.evaluate("async () => {await document.fonts.ready; await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))}")
    return page, sends, issues


def covered(page):
    # Playwright's visible check alone also passes for text behind the sticky form.
    return page.locator(".card-name,.card-store,.price,.card-sizes,.card-save,.offer-color").evaluate_all("""els => els.filter(el => {
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width/2, r.top + r.height/2);
      return !el.contains(hit) || r.bottom > document.querySelector('.composer').getBoundingClientRect().top;
    }).map(el => el.textContent || el.className)""")


def check(browser, width, height):
    page, sends, issues = open_chat(browser, width, height, [dict(BOOTS[0], listedColor="Black"), BOOTS[1]])
    try:
        expect(page.locator(".card-name")).to_have_text([item["name"] for item in BOOTS])
        expect(page.locator(".card-store")).to_have_text([item["store"] for item in BOOTS])
        expect(page.locator(".price")).to_have_text(["$68", "$83"])
        expect(page.locator(".card-sizes")).to_have_text(["Listed size 8", "Check size at store"])
        assert sends == [QUESTION] and not issues, (sends, issues)
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        expect(page.locator(".composer .pick-link")).to_be_visible()
        expect(page.locator(".composer .store-search")).to_be_disabled()
        assert page.locator(".card-save,.composer .go,.composer .pick-link,.composer .store-search").evaluate_all(
            "els => els.length === 5 && els.every(e => e.offsetHeight >= 44 && e.offsetWidth >= 44)")
        hidden = covered(page)
        print(browser.browser_type.name, width, "covered", hidden, flush=True)
        if width == 320:
            page.locator(".card-save").first.tap()
            expect(page.locator(".card-save").first).to_have_attribute("aria-pressed", "true")
            page.locator("nav").get_by_text("Saved", exact=True).tap()
            pick = page.locator(".saved-pieces .pick-piece")
            expect(pick).to_be_visible()
            above = pick.evaluate("""e => e.getBoundingClientRect().bottom <=
                document.querySelector("nav").getBoundingClientRect().top""")
            print(browser.browser_type.name, "Add to look above tabs", above, flush=True)
            if not above:
                return False
            pick.tap()
            expect(pick).to_have_attribute("aria-pressed", "true")
            expect(page.locator(".look-total")).to_have_text("$68")
        assert sends == [QUESTION] and not issues
        return not hidden
    finally:
        page.context.close()


def cpu(engine):
    env = dict(os.environ, WEBKIT_DISABLE_COMPOSITING_MODE="1", WEBKIT_DISABLE_DMABUF_RENDERER="1",
               LIBGL_ALWAYS_SOFTWARE="1", WEBKIT_DISABLE_ACCELERATED_COMPOSITING="1", WEBKIT_DISABLE_WEBGL="1")
    args = ["--disable-gpu", "--disable-webgl", "--disable-gpu-compositing", "--disable-background-networking"]
    return engine.launch(headless=True, env=env, args=args if engine.name == "chromium" else [])


if __name__ == "__main__":
    results = []
    with sync_playwright() as pw:
        for engine in (pw.chromium, pw.webkit):
            with cpu(engine) as browser:
                results.extend(check(browser, w, h) for w, h in [(320, 640), (384, 740), (430, 932), (1280, 860)])
    assert all(results)
