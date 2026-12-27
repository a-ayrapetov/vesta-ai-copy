"""Apple installation guidance in offline WebKit. Run after npm run build.

Set VESTA_APPLE_SHOTS to an output directory for the 384x740 screenshots.
Installed states simulate Safari's browser signals, not an OS installation.
"""
import os
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright
from shop_to_saved import DIST, ORIGIN

GUEST = "a" * 32
MARKER = '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="100" height="100" fill="#afc7ce"/></svg>'


def intercept(route, errors):
    req = route.request
    path = urlsplit(req.url).path
    if req.method == "GET" and req.url.startswith(ORIGIN + "/"):
        if path in ("/shop", "/"):
            shop = path == "/shop"
            html = (DIST / ("shop/index.html" if shop else "index.html")).read_text(encoding="utf8")
            marker = "data-visitor-mode" if shop else f'data-vesta-visitor="{GUEST}"'
            return route.fulfill(content_type="text/html", body=html.replace("<html ", f"<html {marker} ", 1))
        if path == "/shop/campaign.webp":
            return route.fulfill(content_type="image/svg+xml", body=MARKER)
        if path == "/api/ideas" and req.headers.get("x-vesta-visitor") == GUEST:
            return route.fulfill(json=[])
        asset = (DIST / path.lstrip("/")).resolve()
        if asset.is_relative_to(DIST) and asset.is_file() and asset.suffix in (
            ".js", ".css", ".svg", ".png", ".woff2", ".webmanifest"
        ):
            return route.fulfill(path=asset)
    errors.append(f"Unexpected {req.method} {path}")
    route.abort()


def check_width(page):
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1"), page.url


def instructions(page, panel, phone, filename):
    steps = ["Share", "Add to Home Screen", "Open as Web App", "Add"] if phone else ["File", "Add to Dock", "Add"]
    expect(panel).to_contain_text("Safari", use_inner_text=True)
    expect(panel.locator("strong:visible")).to_contain_text(steps)
    expect(panel).not_to_contain_text("Add to Dock" if phone else "Add to Home Screen", use_inner_text=True)
    expect(panel).to_contain_text("Move to another phone")
    check_width(page)
    assert panel.evaluate("el => el.scrollWidth <= el.clientWidth + 1"), "guide overflows"
    if page.viewport_size["width"] == 384 and (folder := os.getenv("VESTA_APPLE_SHOTS")):
        page.screenshot(path=Path(folder) / filename, animations="disabled")


def exercise(browser, device, width, height, mode="browser"):
    phone = device["is_mobile"]
    context = browser.new_context(viewport={"width": width, "height": height}, is_mobile=phone,
                                  user_agent=device["user_agent"], has_touch=phone, offline=True,
                                  service_workers="block")
    errors = []
    context.route("**/*", lambda route: intercept(route, errors))
    if mode == "legacy":
        context.add_init_script("Object.defineProperty(navigator, 'standalone', {value:true})")
    if mode == "standalone":
        context.add_init_script(r"""
            const original = window.matchMedia.bind(window);
            window.matchMedia = query => {
                const result = original(query);
                if (/^\(display-mode:\s*standalone\)$/.test(query))
                    Object.defineProperty(result, 'matches', {value:true});
                return result;
            };
        """)
    page = context.new_page()
    page.set_default_timeout(6000)
    page.on("pageerror", lambda error: errors.append(error.message))
    title = "Save a web shortcut to Home Screen" if phone else "Save a web shortcut to Dock"

    def landing(path):
        page.goto(ORIGIN + path)
        for rel, href in (("manifest", "/manifest.webmanifest"), ("apple-touch-icon", "/apple-touch-icon.png")):
            expect(page.locator(f'head link[rel="{rel}"]')).to_have_attribute("href", href)
            assert (DIST / href[1:]).is_file(), href
        check_width(page)

    def activate(control):
        if phone:
            control.tap()
        else:
            control.click()

    landing("/shop")
    expect(page.locator("#member")).to_be_visible()
    opener = page.locator("#apple-guide")
    guide = page.locator("#apple-help")
    expect(guide).to_be_hidden()
    if mode == "browser":
        expect(opener).to_have_text(title)
        activate(opener)
        expect(guide).to_have_accessible_name(title)
        close = guide.get_by_role("button", name="Close")
        expect(close).to_be_focused()
        expect(close).to_be_in_viewport()
        instructions(page, guide, phone, "apple-shop.png")
        assert guide.evaluate("""el => {
            el.scrollTop = el.scrollHeight;
            return el.lastElementChild.getBoundingClientRect().bottom <= el.getBoundingClientRect().bottom + 1;
        }"""), "shop instructions clipped"
        activate(close)
        expect(guide).to_be_hidden()
        expect(opener).to_be_focused()
        page.keyboard.press("Enter")
        expect(guide).to_be_visible()
        page.keyboard.press("Escape")
        expect(guide).to_be_hidden()
        expect(opener).to_be_focused()
    else:
        expect(opener).to_be_hidden()
    expect(page).to_have_url(ORIGIN + "/shop")
    expect(page.locator("dialog[open]")).to_have_count(0)
    assert not errors, errors

    landing("/")
    expect(page.locator(".welcome h1")).to_be_visible()
    expect(page.locator("html")).to_have_attribute("data-vesta-visitor", GUEST)
    details = page.locator(".welcome details.apple-guide")
    if mode == "browser":
        summary = details.locator("summary")
        expect(summary).to_have_text(title)
        expect(details).to_have_js_property("open", False)
        activate(summary)
        expect(details).to_have_js_property("open", True)
        # Check the initial position before scrolling. Both bars can cover text WebKit
        # considers visible in the viewport. Allow the native toggle handler to run.
        expect(page.locator(".offline")).to_be_visible()
        page.wait_for_function("""() => {
            const guide = document.querySelector('.welcome details.apple-guide');
            const top = document.querySelector('.offline').getBoundingClientRect().bottom;
            const bottom = document.querySelector('.composer').getBoundingClientRect().top;
            const box = guide.getBoundingClientRect();
            const steps = guide.querySelector('p').getBoundingClientRect();
            // See everything that fits, at least through the first Safari action.
            const target = box.height <= bottom - top ? box :
                steps.bottom - box.top <= bottom - top ? steps : guide.querySelector('strong').getBoundingClientRect();
            return box.top >= top - 1 && target.bottom <= bottom + 1;
        }""", timeout=2500)
        instructions(page, details, phone, "apple-welcome.png")
        # On a short screen the last line may require a scroll.
        details.evaluate("""el => {
            const bottom = document.querySelector('.composer').getBoundingClientRect().top;
            window.scrollBy(0, Math.max(0, Math.ceil(el.getBoundingClientRect().bottom - bottom)));
        }""")
        assert details.evaluate("""el => el.getBoundingClientRect().bottom <=
            document.querySelector('.composer').getBoundingClientRect().top + 1"""), "last line obscured"
        activate(summary)
        expect(details).to_have_js_property("open", False)
    else:
        expect(details).to_be_hidden()
    expect(page).to_have_url(ORIGIN + "/")
    expect(page.locator('input[type="password"]:visible, a[download]:visible')).to_have_count(0)
    assert not errors, errors
    assert len(context.pages) == 1 and not context.cookies(), "unexpected popup or cookie"
    context.close()
    print(f"webkit-{width}x{height} PASS {mode} shop + welcome")


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = pw.webkit.launch(headless=True)
        iphone = pw.devices["iPhone 13"]
        mac = pw.devices["Desktop Safari"]
        exercise(browser, iphone, 320, 480)
        exercise(browser, iphone, 384, 740)
        exercise(browser, mac, 1280, 800)
        exercise(browser, iphone, 384, 740, "legacy")
        exercise(browser, iphone, 384, 740, "standalone")
        exercise(browser, mac, 1280, 800, "standalone")
        exercise(browser, pw.devices["Desktop Chrome"], 1280, 800, "non-Apple")
        browser.close()
