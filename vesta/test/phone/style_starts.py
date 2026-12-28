from chat_results import *
from urllib.parse import urlsplit
from pathlib import Path
import sys
assert os.environ["COMPUTERNAME"]=="KAUFWAGON"
def run(browser,w,h,scale):
    ctx=browser.new_context(viewport=dict(width=w,height=h),is_mobile=w<900,has_touch=True,offline=True,service_workers="block",reduced_motion="reduce")
    p=ctx.new_page()
    p.set_default_timeout(3500)
    sent=[]
    errors=[]
    p.on("pageerror",lambda e:errors.append(e.name))
    def intercept(route):
        request=route.request
        path=urlsplit(request.url).path
        if not request.url.startswith(ORIGIN+"/"):return route.abort()
        if path=="/":
            html=(DIST/'index.html').read_text('utf8').replace('<html ','<html data-vesta-visitor="'+'b'*32+'" ',1)
            return route.fulfill(content_type="text/html",body=html)
        if request.method!="GET":
            sent.append((path,request.post_data_json))
            result=dict(step="done",ask=sent[-1][1]['message'],reply="Fixture reply.",rails=[])
            return route.fulfill(content_type="application/x-ndjson",body=json.dumps(result)+"\n")
        if path.startswith('/api/'):return route.fulfill(json=[])
        f=(DIST/path[1:]).resolve()
        if DIST.resolve() in f.parents and f.is_file():return route.fulfill(path=f)
        return route.fulfill(status=404)
    ctx.add_init_script("Object.defineProperty(navigator,'onLine',{get:()=>true})")
    ctx.route('**/*',intercept)
    try:
        p.goto(ORIGIN)
        expect(p.locator(".stylist-intro img")).to_be_visible()
        p.evaluate('async()=>{await document.fonts.ready;await document.querySelector(".stylist-intro img").decode()}')
        if scale!=100:p.add_style_tag(content=f"html{{font-size:{scale}%}}")
        key=f"{(sys.argv[1] if len(sys.argv)>1 else 'stylist')}-{browser.browser_type.name}-{w}-{scale}"
        if os.environ.get("VESTA_SHOTS"):
            p.screenshot(path=Path(os.environ["VESTA_SHOTS"])/(key+'.png'))
        choices=p.locator('.style-start button')
        expect(choices).to_have_count(3)
        box=p.locator('#stylist-note')
        assert p.evaluate('document.documentElement.scrollWidth<=innerWidth')
        for i in range(3):
            btn=choices.nth(i)
            assert btn.bounding_box()['height']>=44
            if i==1:
                btn.focus()
                btn.press("Enter")
            else:btn.tap()
            expect(box).to_be_focused()
            text=box.input_value()
            assert ['boots','jacket','jeans'][i] in text and not sent
            expect(choices).to_have_count(0)
            box.fill(text+' size M')
            if i<2:box.fill('')
        p.reload()
        expect(box).to_have_value(text+' size M')
        expect(choices).to_have_count(0)
        search=w==320
        p.locator('.store-search' if search else '.composer .go').tap()
        expect(p.locator('.turn .reply')).to_have_text('Fixture reply.')
        assert len(sent)==1 and sent[0][0]==('/api/search' if search else '/api/chat') and sent[0][1]['message']==text+' size M' and not errors
        print(key,'PASS',flush=True)
    finally:ctx.close()
with sync_playwright() as pw:
    for engine in [pw.chromium,pw.webkit]:
        with cpu(engine) as b:
            for s in [(320,640,100),(384,740,100),(430,900,100),(384,740,200),(1280,850,100)]:
                run(b,*s)
