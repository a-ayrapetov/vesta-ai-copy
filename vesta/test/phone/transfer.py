"""Two disposable phones. No external requests, live accounts or personal data."""
import json
import os
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import expect, sync_playwright

ORIGIN = "https://vesta.test"
DIST = Path(__file__).resolve().parents[2] / "dist"
PHOTO = "https://cdn.shopify.com/example.webp"
ITEM = dict(id="shop-88", name="Black ankle boots", store="Example", image=PHOTO, images=[PHOTO],
            priceCents=8900, currency="USD", sizes=["8"], about="", url="https://store.example/boots?variant=88")
LOOK = dict(id="look-1", name="Friday", pieces=[json.dumps([ITEM["id"], ITEM["url"]], separators=(",", ":"))])
FIT = {"heightCm": 172, "measurements": {"waist": 70}}


def exercise(browser):
    errors, contexts = [], []

    def respond(route):
        r = route.request
        if r.url.startswith("blob:" + ORIGIN + "/"):
            return route.continue_()
        if r.url.startswith("https://cdn.shopify.com/") and r.method == "GET":
            return route.fulfill(path=DIST / "shop/campaign.webp")
        path = urlsplit(r.url).path
        if not r.url.startswith(ORIGIN + "/") or (r.method != "GET" and
                not (r.method == "POST" and path == "/api/picks" and r.post_data_json == {"fit": FIT})):
            errors.append((r.method, path))
            return route.abort()
        if path.startswith("/api/"):
            return route.fulfill(content_type="application/json", body="null" if path == "/api/fit" else "[]")
        if path in ("/", "/fit", "/saved"):
            return route.fulfill(path=DIST / "index.html")
        asset = DIST / path.lstrip("/")
        return route.fulfill(path=asset) if asset.is_file() else route.fulfill(status=404)

    def enter(page):
        page.goto(ORIGIN + "/fit")
        page.locator(".transfer summary").tap()
        expect(page.get_by_role("button", name="Choose a backup")).to_be_enabled(timeout=20000)

    def phone():
        context = browser.new_context(viewport={"width": 384, "height": 740}, is_mobile=True,
                                      has_touch=True, service_workers="block")
        contexts.append(context)
        context.route("**/*", respond)
        page = context.new_page()
        page.on("pageerror", lambda e: errors.append(e.name))
        page.set_default_timeout(20000)
        enter(page)
        return page

    # Fixtures are inserted only in these isolated test contexts.
    def database(page, edits=()):
        return page.evaluate("""edits => new Promise((resolve, reject) => {
          const open = indexedDB.open("vesta");
          open.onerror = () => reject(open.error);
          open.onsuccess = () => {
            const db = open.result;
            const tx = db.transaction(["notes","saved"], edits.length ? "readwrite" : "readonly");
            for (const [shelf, key, value] of edits) tx.objectStore(shelf).put(value, key);
            const records = tx.objectStore("saved").getAll(), notes = tx.objectStore("notes");
            const fit = notes.get("fit"), looks = notes.get("saved-looks"), photo = notes.get("me");
            tx.onabort = () => reject(tx.error);
            tx.oncomplete = () => {
              db.close();
              resolve([records.result.map(row => row.item), looks.result ?? [], fit.result ?? null, photo.result ?? null]);
            };
          };
        })""", list(edits))

    def prepare(page):
        page.get_by_role("button", name="Prepare a copy").tap()
        confirm = page.get_by_role("button", name="Download copy")
        expect(confirm).to_be_visible(timeout=20000)
        assert not page.locator("a[download]").count(), "preview already exposes an unchecked file"
        with page.expect_download() as clicked:
            confirm.tap()
        download = clicked.value
        assert download.suggested_filename.endswith(".json")
        result = json.loads(download.path().read_text(encoding="utf8"))
        download.delete()
        return result

    try:
        old = phone()
        database(old, [["saved", ITEM["id"], {"item": dict(ITEM, fitNote="omit"), "at": 10}],
                       ["notes", "saved-looks", [LOOK]], ["notes", "fit", FIT], ["notes", "me", "local-only"]])
        enter(old)
        checkbox = old.get_by_role("checkbox", name="Include my measurements and fit preferences")
        expect(checkbox).not_to_be_checked()
        assert prepare(old)["fit"] is None
        old.get_by_role("button", name="Done", exact=True).tap()
        checkbox.check()
        data = prepare(old)
        assert data == dict(format="Vesta", version=1, saved=[ITEM], looks=[LOOK], fit=FIT)
        assert database(old)[3] == "local-only"
        old.get_by_role("button", name="Done", exact=True).tap()
        expect(checkbox).not_to_be_checked()
        assert prepare(old)["fit"] is None
        assert database(old)[2] == FIT
        old.get_by_role("button", name="Done", exact=True).tap()

        # A stale preview must not retain a usable download after erasure.
        checkbox.check()
        old.get_by_role("button", name="Prepare a copy").tap()
        confirm = old.get_by_role("button", name="Download copy")
        expect(confirm).to_be_enabled()
        downloads = []
        old.on("download", lambda d: downloads.append(d))
        database(old, [["notes", "vesta-reset", "erased-elsewhere"]])
        confirm.tap()
        expect(old.locator(".transfer [role=status]")).to_contain_text("changed")
        assert not downloads
        expect(confirm).to_have_count(0)

        new = phone()
        def choose(obj):
            new.locator(".transfer input[type=file]").set_input_files(
                {"name": "Vesta.json", "mimeType": "application/json", "buffer": json.dumps(obj).encode()})

        status = new.locator(".transfer [role=status]")
        add = new.get_by_role("button", name="Add and open Saved")
        # Hold just one read so a close is deterministic even on a fast phone.
        new.evaluate("""() => {
          const read = File.prototype.text;
          File.prototype.text = function () {
            File.prototype.text = read;
            return new Promise(done => { window.finishRead = () => done("{"); });
          };
        }""")
        choose(data)
        new.wait_for_function("() => typeof window.finishRead === 'function'")
        summary = new.locator(".transfer summary")
        picker = new.locator(".transfer").get_by_text("Choose a backup", exact=True)
        expect(picker).to_be_disabled()
        summary.tap()
        expect(picker).to_be_hidden()
        expect(picker).to_be_enabled()
        summary.tap()
        expect(picker).to_be_visible()
        new.evaluate("""async () => {
          window.finishRead();
          await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
        }""")
        expect(status).to_have_count(0)
        expect(add).to_have_count(0)
        assert database(new) == [[], [], None, None]
        choose(dict(data, saved=[dict(ITEM, image="data:image/png,unexpected")]))
        expect(status).to_contain_text("couldn’t be read")
        expect(add).to_have_count(0)
        choose(data)
        expect(add).to_be_visible()
        assert database(new) == [[], [], None, None]
        new.locator(".transfer").get_by_role("button", name="Cancel", exact=True).tap()
        assert database(new) == [[], [], None, None]
        choose(data)
        expect(add).to_be_visible()
        # Another tab saves a different profile between preview and commit.
        database(new, [["notes", "fit", {"heightCm": 180}]])
        add.tap()
        expect(status).to_contain_text("changed")
        assert database(new) == [[], [], {"heightCm": 180}, None]

        # A suspended tab misses the reset broadcast. The erased shelves can look
        # identical to an empty preview, so comparing the records alone is insufficient.
        new = phone()
        choose(data)
        add = new.get_by_role("button", name="Add and open Saved")
        expect(add).to_be_visible()
        database(new, [["notes", "vesta-reset", "other-tab-forgot"]])
        add.tap()
        expect(new.locator(".transfer [role=status]")).to_contain_text("changed")
        assert database(new) == [[], [], None, None], "import resurrected deleted records"

        clean = phone()
        new = clean
        choose(data)
        add = new.get_by_role("button", name="Add and open Saved")
        expect(add).to_be_visible()
        add.scroll_into_view_if_needed()
        if output := os.getenv("VESTA_FITTING_SHOTS"):
            new.screenshot(path=Path(output) / f"{browser.browser_type.name}-transfer.png")
        add.tap()
        expect(new).to_have_url(ORIGIN + "/saved", timeout=20000)
        expect(new.locator(".wall .card")).to_have_count(1)
        expect(new.get_by_role("button", name="Friday", exact=True)).to_be_visible()
        assert database(new) == [[ITEM], [LOOK], FIT, None]
        enter(new)
        choose(data)
        expect(new.locator(".transfer [role=status]")).to_contain_text("Nothing to add")
        expect(add).to_have_count(0)
        assert database(new) == [[ITEM], [LOOK], FIT, None]
        assert not errors, errors
        print(browser.browser_type.name, "PASS copy, fit opt-in, no photos, invalid file, cancel, stale preview, import and repeat", flush=True)
    finally:
        for context in contexts:
            context.close()


with sync_playwright() as api:
    for engine in (api.chromium, api.webkit):
        with engine.launch() as browser:
            exercise(browser)
