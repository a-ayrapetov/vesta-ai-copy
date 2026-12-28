"""Local buyer controls, synthetic offers only. Run inside vesta after building."""
from chat_results import BOOTS, QUESTION, cpu, open_chat, expect, sync_playwright
import os
from pathlib import Path

assert os.environ['COMPUTERNAME']=='KAUFWAGON'
def probe(browser,w,h,scale):
    engine=browser.browser_type.name
    key=f'{engine}-{w}-{h}-{scale}'
    cheap=dict(BOOTS[0],priceCents=6450)
    high=dict(BOOTS[1],priceCents=8325)
    # A missing size is serialized as null by this catalog fixture.
    rows=[high,cheap]
    page, sends, issues=open_chat(browser,w,h,rows,scale=scale)
    page.set_default_timeout(4800)
    try:
        turn=page.locator('.turn').last
        prices=turn.get_by_role('button',name='Compare prices',exact=True)
        change=turn.get_by_role('button',name='Edit my search',exact=True)
        box=page.locator('#stylist-note')
        expect(prices).to_be_visible(timeout=2600)
        for b in (prices,change):
            assert b.bounding_box()['height']>=44
        prices.tap()
        opened=turn.locator('.price-notes')
        expect(opened).to_contain_text('$18.75')
        expect(opened).to_contain_text('Black ankle boots')
        expect(opened).to_contain_text('Bay Shoes')
        expect(opened.locator('button')).to_have_count(2)
        expect(opened.locator('button').first).to_contain_text('$64.50')
        assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
        if os.environ.get("VESTA_SHOTS"):
            opened.evaluate('n=>n.scrollIntoView({block:"center",behavior:"instant"})')
            page.screenshot(path=Path(os.environ['VESTA_SHOTS'])/('compare-'+key+'.png'))
        opened.locator('button').first.tap()
        dialog=page.locator('dialog[open]')
        expect(dialog.locator('#sheet-name')).to_contain_text('Black ankle boots')
        expect(dialog.locator('a[href*="variant="]').first).to_have_attribute('href',cheap['url'])
        dialog.locator('.sheet-close').tap()
        expect(dialog).to_have_count(0)
        for _ in range(16):
            prices.evaluate('e=>e.click()')
        expect(prices).to_have_attribute('aria-expanded','true')
        prices.tap()
        expect(opened).to_have_count(0)
        change.focus()
        change.press('Enter')
        expect(box).to_be_focused()
        expect(box).to_have_value(QUESTION)
        box.fill('My own draft · $84 size 9')
        expect(change).to_have_count(0)
        page.reload()
        expect(box).to_have_value('My own draft · $84 size 9')
        expect(page.locator('.turn')).to_have_count(1)
        assert sends==[QUESTION] and not issues
        print(key,'PASS',flush=True)
    finally:page.context.close()


def uncertain(browser):
    for case,changes,shown in [('foreign',dict(currency='CAD'),False),('missing',dict(priceCents=None),False),
                               ('equal',dict(priceCents=6800),True),('unpriced',dict(priceCents=0),False)]:
        page,sends,issues=open_chat(browser,384,740,[BOOTS[0],dict(BOOTS[1],**changes)])
        try:
            btn=page.get_by_role('button',name='Compare prices',exact=True)
            expect(btn).to_have_count(int(shown))
            if shown:
                btn.tap()
                expect(page.locator('.price-notes')).to_contain_text('same price')
            assert not issues and sends==[QUESTION]
            print(browser.browser_type.name,case,'PASS',flush=True)
        finally:page.context.close()


def repeated(browser):
    for same in (True, False):
        first = dict(BOOTS[0],name="Oxford shirt",listedColor="Navy",variantId="11")
        second = dict(first) if same else dict(first, listedColor="Sky", variantId="12")
        page, sends, issues = open_chat(browser, 384, 740, rails=[
            dict(label="Office", items=[first]), dict(label="Brunch", items=[second])])
        try:
            button=page.get_by_role("button",name="Compare prices",exact=True)
            expect(button).to_have_count(0 if same else 1)
            if not same:
                button.tap()
                expect(page.locator(".price-notes button")).to_have_count(2)
                expect(page.locator(".price-notes button").last).to_contain_text("Sky")
            assert sends==[QUESTION] and not issues
            print(browser.browser_type.name, 'duplicate' if same else 'colorways', 'PASS',flush=True)
        finally:
            page.context.close()


with sync_playwright() as pw:
    for engine in [pw.chromium,pw.webkit]:
        with cpu(engine) as browser:
            for dims in [(320,640,100),(384,740,200),(430,900,100),(740,360,100),(1280,850,100)]:
                probe(browser,*dims)
            uncertain(browser)
            repeated(browser)
