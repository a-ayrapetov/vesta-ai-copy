"""Offline Ask regressions. Run after building Vesta, with both Playwright engines installed."""
import asyncio
import json
import os
from pathlib import Path
from urllib.parse import urlsplit

from playwright.async_api import async_playwright, expect

DIST = Path(os.getenv("VESTA_DIST", Path(__file__).resolve().parents[2] / "dist")).resolve()
ORIGIN = "https://vesta.test"
SCOPE = "b" * 32
QUESTIONS = ["First question", "Second question"]


async def exercise(browser, case, *, burst=False):
    questions = [f"Outfit {i}" for i in range(10)] if burst else QUESTIONS
    ctx = await browser.new_context(viewport={"width": 384, "height": 740}, is_mobile=True, has_touch=True,
                                    service_workers="block", offline=True)
    ctx.set_default_timeout(8000)
    await ctx.add_init_script("Object.defineProperty(navigator, 'onLine', {get: () => !!window.connected})")
    errors, posts = [], []
    first, release = asyncio.Event(), asyncio.Event()

    async def serve(route):
        req = route.request
        path = urlsplit(req.url).path
        if not req.url.startswith(ORIGIN + "/"):
            errors.append("external request")
            return await route.abort()
        if path.startswith("/api/") and path != "/api/health" and req.headers.get("x-vesta-visitor") != SCOPE:
            errors.append("wrong workspace")
        if path == "/api/chat" and req.method == "POST":
            body = req.post_data_json
            text = body["message"]
            if burst:
                index = questions.index(text)
                recent = [q["ask"] for q in body["mine"]["past"]]
                assert recent == questions[max(0, index - 6):index], recent
            posts.append((text, len(body["mine"]["past"]), body.get("retryWithoutAI")))
            if case == "interrupted" and len(posts) <= 2:
                return await route.abort("connectionreset")
            if case == "failed" and len(posts) == 1:
                return await route.fulfill(status=500, json={"message": "Test error"})
            if case in ("manual", "reconnect") and len(posts) == 1:
                first.set()
                await release.wait()
            answer = dict(step="done", ask=text, reply="Reply to " + text, rails=[])
            return await route.fulfill(content_type="application/x-ndjson", body=json.dumps(answer) + "\n")
        if path == "/api/picks" and req.method == "POST":
            return await route.fulfill(json=[])
        if req.method != "GET":
            errors.append("unexpected write")
            return await route.abort()
        if path in ("/", "/fit"):
            html = (DIST / "index.html").read_text(encoding="utf8")
            html = html.replace("<html ", f'<html data-vesta-visitor="{SCOPE}" ', 1)
            return await route.fulfill(content_type="text/html", body=html)
        if path == "/api/ideas":
            return await route.fulfill(json=[])
        if path == "/api/health":
            return await route.fulfill(json={"status": "ok"})
        if req.resource_type == "image":
            return await route.fulfill(content_type="image/svg+xml", body='<svg xmlns="http://www.w3.org/2000/svg"/>')
        asset = (DIST / path.lstrip("/")).resolve()
        if DIST in asset.parents and asset.is_file() and asset.suffix in (".js", ".css", ".woff2"):
            return await route.fulfill(path=asset)
        return await route.fulfill(status=404)

    await ctx.route("**/*", serve)
    page = await ctx.new_page()
    ctx.on("weberror", lambda error: errors.append(error.error.name))

    async def ask(words):
        await page.locator(".composer textarea").fill(words)
        button = page.locator(".composer .go")
        if burst:
            await expect(button).to_be_enabled()
            await button.evaluate("b=>{for(let i=0;i<30;i++) b.click()}")
        else:
            await button.click()

    try:
        await page.goto(ORIGIN + "/")
        if case == "fit":
            # Leave Ask open with an empty profile while another tab saves measurements.
            await page.locator(".composer textarea").fill("Test")
            await expect(page.locator(".composer .go")).to_be_enabled()
            other = await ctx.new_page()
            await other.goto(ORIGIN + "/fit")
            await other.get_by_text("Centimetres", exact=True).click()
            await other.locator("#height").fill("172")
            await other.locator("#bust").fill("96")
            await other.get_by_role("button", name="Save my fit", exact=True).click()
            await expect(other.get_by_text("Saved.", exact=True)).to_be_visible()
            await page.bring_to_front()
            await page.get_by_text("Men's", exact=True).click()
            await expect(page.get_by_role("radio", name="Men's", exact=True)).to_be_checked()
            await page.goto(ORIGIN + "/fit")
            await expect(page.get_by_role("radio", name="Men's", exact=True)).to_be_checked()
            await page.get_by_text("Centimetres", exact=True).click()
            await expect(page.locator("#height")).to_have_value("172")
            await expect(page.locator("#bust")).to_have_value("96")
            assert not posts
        elif case == "interrupted":
            # The first tap sends an offline draft for the first time. Later taps
            # may have lost a paid answer and must respect the no-AI notice.
            await ask(questions[0])
            retry = page.get_by_role("button", name="Try now", exact=True)
            await expect(retry).to_be_visible()
            assert not posts
            await page.evaluate("window.connected = true")
            await retry.click()
            notice = page.locator(".turn [role=alert]")
            await expect(notice).to_contain_text("retry without AI")
            assert posts == [(questions[0], 0, False)], posts
            await retry.click()
            await expect(notice).to_contain_text("retry without AI")
            await retry.click()
            await expect(page.locator(".turn .reply")).to_have_text("Reply to " + questions[0])
            assert posts == [(questions[0], 0, flag) for flag in (False, True, True)], posts
        elif case == "failed":
            await page.evaluate("window.connected = true")
            await ask(questions[0])
            await page.get_by_role("button", name="Send it again", exact=True).click()
            await expect(page.locator(".turn .reply")).to_have_text("Reply to " + questions[0])
            assert posts == [(questions[0], 0, False)] * 2, posts
        else:
            for count, words in enumerate(questions, 1):
                await ask(words)
                await expect(page.get_by_role("button", name="Try now", exact=True)).to_have_count(count)
            assert not posts
            second = page.locator(".turn").filter(has_text=questions[1]).get_by_role("button", name="Try now")
            await page.evaluate("window.connected = true")
            if case == "manual":
                if burst:
                    await second.evaluate("b=>{for(let i=0;i<30;i++) b.click()}")
                else:
                    await second.click()  # Connection restored before the browser's online event.
            else:
                await page.evaluate("n=>{for(let i=0;i<n;i++)dispatchEvent(new Event('online'))}", 40 if burst else 1)
            await asyncio.wait_for(first.wait(), 5)
            assert posts == [(questions[0], 0, False)], posts
            await expect(second).to_be_disabled(timeout=1000)
            release.set()
            replies = ["Reply to " + q for q in questions]
            await expect(page.locator(".turn .reply")).to_have_text(replies)
            await page.reload()
            await expect(page.locator(".turn .reply")).to_have_text(replies)
            assert posts == [(q, min(i, 6), False) for i, q in enumerate(questions)], posts
        assert not errors, errors
        print(browser.browser_type.name, "PASS Ask", case)
    finally:
        release.set()
        await ctx.close()


async def main():
    async with async_playwright() as api:
        for engine in (api.chromium, api.webkit):
            async with await engine.launch(headless=True) as browser:
                for case in ("interrupted", "failed", "fit", "manual", "reconnect"):
                    await exercise(browser, case)
                for case in ("manual", "reconnect"):
                    await exercise(browser, case, burst=True)


if __name__ == "__main__":
    asyncio.run(main())
