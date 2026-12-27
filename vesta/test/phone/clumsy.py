"""A clumsy user on a phone: double taps, dead connections, wrong files, closing the app mid-answer. No AI, no cost.
  npm run build && node test/phone/fake.mjs &
  python3 test/phone/clumsy.py [names of parts]        # IPHONE=1 in front: the same in Safari's engine
         # needs: pip install playwright pillow; playwright install chromium
"""
import json,os,sys,tempfile,urllib.request as U
from PIL import Image
T=tempfile.mkdtemp(); os.makedirs(T+'/bad'); os.makedirs(T+'/shots'); os.chdir(T)
for n,size in(('man_full.jpg',(900,1400)),('garment.jpg',(800,800)),('bad/dog.jpg',(700,500)),('bad/black.jpg',(1200,1600)),('bad/one_pixel.png',(1,1)),('bad/man.webp',(900,1400)),('bad/man.gif',(900,1400)),('bad/stretched.jpg',(2400,300)),('bad/huge.jpg',(12000,9000))): Image.new('RGB',size,(90,120,160)).save(n)
open('bad/text.jpg','w').write('not a photo'); open('bad/empty.jpg','w').close(); open('bad/doc.pdf','w').write('%PDF-1.4')
from playwright.sync_api import sync_playwright
B=os.environ.get('B','http://localhost:8898')
from urllib.parse import urlsplit
if urlsplit(B).hostname not in ('localhost','127.0.0.1') or urlsplit(B).scheme != 'http':
    raise SystemExit("Use the local test server.")
g=lambda p: json.load(U.urlopen(B+p))
UA='Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1' if os.environ.get('IPHONE') else 'Mozilla/5.0 (Linux; Android 16; SM-S916U) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36'
bad=[]
def t(name,c,extra=''):
    print('PASS' if c else 'FAIL',name,extra,flush=True); c or bad.append(name)
def part(name,f):
    c=b.new_context(viewport={'width':384,'height':740},device_scale_factor=2,is_mobile=True,has_touch=True,user_agent=UA); p=c.new_page(); errs=[]
    p.set_default_timeout(9000); p.on('pageerror',lambda e: errs.append(str(e)[:250]))
    p.goto(B,timeout=30000); p.wait_for_selector('.welcome',timeout=30000); p.wait_for_timeout(700)
    print('--',name)
    try: f(p,c)
    except Exception as e: t(name+': the script got stuck',False,str(e)[:400]); p.screenshot(path=f'shots/S_{name[:12].replace(" ","_")}.png')
    t(name+': no crash on the page',not errs,str(errs[:2])); c.close()
turns=lambda p:p.locator('.turn .reply').count()
def ask(p,m,wait=True):
    n=p.locator('.turn').count(); p.fill('textarea',m); p.click('button.go')
    if wait: p.wait_for_function("!document.querySelector('.turn [role=status]')")
def titles(p):
    p.click('[aria-label="Past chats"]'); r=p.locator('dialog[open] .past li').all_inner_texts(); p.click('dialog[open] .sheet-close'); return r
def sent(): return [x for x in g('/_log') if x.startswith('POST chat')]

def nothing(p,c):
    n=len(sent()); t('empty: Send is off',p.locator('button.go').is_disabled()); p.fill('textarea','    \n  '); t('only spaces: Send is off',p.locator('button.go').is_disabled()); p.press('textarea','Enter'); p.wait_for_timeout(300); t('nothing was sent',len(sent())==n)
def search(p,c):
    direct=p.get_by_role('button',name='Search stores directly without AI')
    if not direct.count(): return t('store search is available in the composer',False)
    t('no empty store search',direct.is_disabled())
    p.set_input_files('.composer input >> nth=0','man_full.jpg'); p.wait_for_selector('.attached')
    t('photos are never offered to stores',not direct.is_visible())
    p.click('[aria-label="Remove photo"]'); ask(p,'earlier question')
    n=len(g('/_log')); p.fill('textarea','  blue boots  '); p.screenshot(path='shots/S_search.png'); direct.click()
    p.wait_for_selector('.turn:last-of-type .card-open')
    calls=lambda:[x for x in g('/_log')[n:] if x.startswith('POST ')]
    t('store gets only the typed words, no chat or profile',calls()==['POST search {"message":"blue boots"}'],calls())
    t('results appear in this chat',turns(p)==2 and 'Store results.' in p.inner_text('.ask'))
    c.set_offline(True); p.fill('textarea','linen shirt'); direct.click(); p.wait_for_selector('.turn .problem')
    t('offline search offers a manual retry',p.get_by_role('button',name='Search again').is_visible())
    c.set_offline(False); p.get_by_role('button',name='Search again').click(); p.wait_for_selector('.turn:last-of-type .card-open')
    t('retry still goes straight to stores',calls()==['POST search {"message":"blue boots"}','POST search {"message":"linen shirt"}'],calls())
    c.set_offline(True); p.fill('textarea','do not replay'); direct.click(); p.wait_for_selector('.turn .problem')
    c.set_offline(False); p.reload(); p.wait_for_selector('.turn .card-open'); p.wait_for_timeout(500)
    t('reconnecting and reopening never turn a search into a paid question',len(calls())==2,calls())
    ask(p,'what goes with these?')
    t('Send still asks the stylist',len(calls())==3 and calls()[-1].startswith('POST chat '))
def double(p,c):
    n=len(sent()); p.fill('textarea','slow double tap'); p.locator('button.go').dblclick(); p.wait_for_timeout(300); p.press('textarea','Enter'); p.wait_for_function("!document.querySelector('.turn [role=status]')"); t('double tap sends once',len(sent())==n+1); t('one turn',turns(p)==1); t('one chat',len(titles(p))==1)
def triple(p,c):
    n=len(sent()); p.fill('textarea','slow triple'); p.evaluate("()=>{const b=document.querySelector('button.go');b.click();b.click();b.click()}"); p.wait_for_function("!document.querySelector('.turn [role=status]')"); p.wait_for_timeout(300); t('three taps in the same instant are one question',len(sent())==n+1,len(sent())-n); t('and one chat',len(titles(p))==1)
def back(p,c):
    n=p.evaluate('history.length'); ask(p,'one'); ask(p,'two'); ask(p,'three'); t('questions are no steps for the Back button',p.evaluate('history.length')==n,(n,p.evaluate('history.length')))
def top(p,c):
    for i in range(4): ask(p,f'boots {i}')
    p.evaluate('scrollTo(0,99999)'); 
    for l in('My fit','Closet','Saved'):
        p.click(f'nav >> text={l}'); p.wait_for_timeout(200); t(f'{l} opens at its top',p.evaluate('scrollY')==0,p.evaluate('scrollY')); p.evaluate('scrollTo(0,99999)')
    p.click('nav >> text=Ask'); p.wait_for_timeout(900); p.click('text=New chat >> visible=true'); p.wait_for_timeout(700); t('New chat opens at its top',p.evaluate('scrollY')==0,p.evaluate('scrollY'))
def looks(p,c):
    ask(p,'four shoes'); t('four rows of shoes are no look',p.locator('text=See this look').count()==0); ask(p,'boots'); t('boots and a hat are, with what they cost together','$39.98 together' in p.inner_text('.wear-look'),p.locator('.wear-look').all_inner_texts()); p.screenshot(path='shots/looks.png'); print('   shot',os.path.abspath('shots/looks.png'))
def fitsave(p,c):
    p.click('nav >> text=My fit'); p.wait_for_timeout(300); p.click('text=Save my fit'); p.wait_for_timeout(300); t('saving nothing says something',p.locator('form .note').count()==1,p.locator('form .note').all_inner_texts()); p.fill('#height',"5'10"); p.fill('#waist','500'); p.click('text=Save my fit'); p.wait_for_timeout(300); a=p.locator('form .problem'); y=a.bounding_box()['y'] if a.count() else -1; t('a wrong number: said where the button is, in view',a.count()==1 and 0<y<740,(a.all_inner_texts(),y))
def names(p,c):
    p.wait_for_timeout(1200); p.click('nav >> text=Closet'); c.set_offline(True); p.set_input_files('main input >> nth=0','garment.jpg'); p.wait_for_timeout(700); t('added without a connection',p.locator('.wall .card').count()==1); c.set_offline(False); p.wait_for_timeout(2500); t('gets its name afterwards',p.locator('.piece-name').input_value()=='Grey jacket',p.locator('.piece-name').input_value())
def long(p,c):
    p.fill('textarea','boots '*900); t('cut at 2000 letters',len(p.input_value('textarea'))<=2000,len(p.input_value('textarea'))); t('typing box does not swallow the screen',p.locator('textarea').bounding_box()['height']<200); p.click('button.go'); p.wait_for_function("!document.querySelector('.turn [role=status]')"); w=p.evaluate('[document.documentElement.scrollWidth,innerWidth]'); t('no sideways scroll',w[0]<=w[1],w)
    ask(p,'W'*1500); w=p.evaluate('[document.documentElement.scrollWidth,innerWidth]'); t('one word of 1500 letters: no sideways scroll',w[0]<=w[1],w); p.screenshot(path='shots/S_long.png')
def code(p,c):
    p.on('dialog',lambda d:(bad.append('script ran'),d.dismiss())); ask(p,'<img src=x onerror=alert(1)><script>alert(2)</script>'); p.wait_for_timeout(400); t('code is shown as text','<img src=x' in p.inner_text('.turn h2')); t('also as a chat title','<img' in titles(p)[0])
def typed(p,c):
    p.fill('textarea','half a sentence'); p.set_input_files('.composer input >> nth=0','man_full.jpg'); p.wait_for_selector('.attached'); p.click('nav >> text=Closet'); p.wait_for_timeout(300); p.click('nav >> text=Ask'); p.wait_for_timeout(300)
    t('typed words survive a look at another page',p.input_value('textarea')=='half a sentence',repr(p.input_value('textarea'))); t('so does the photo',p.locator('.attached').count()==1)
    p.reload(); p.wait_for_selector('.welcome'); p.wait_for_timeout(500); t('typed words survive a reload (the phone throws pages away)',p.input_value('textarea')=='half a sentence',repr(p.input_value('textarea')))
def switch(p,c):
    ask(p,'first'); p.click('text=New chat >> visible=true'); ask(p,'slow second',False); p.wait_for_timeout(300)
    p.click('[aria-label="Past chats"]'); p.click('dialog[open] [aria-label="Delete chat: first"]'); p.click('dialog[open] .sheet-close'); p.click('nav >> text=Saved'); p.wait_for_timeout(4200)
    a=titles(p); t('a chat deleted while waiting stays deleted',a==['slow second'],a); p.reload(); p.wait_for_timeout(1200); a=titles(p); t('also after a reload',a==['slow second'],a)
def overtaken(p,c):
    ask(p,'slow one',False); p.wait_for_timeout(200); p.click('[aria-label="Past chats"]'); p.click('dialog[open] .sheet-close'); p.get_by_role('button',name='New chat',exact=True).click(); p.wait_for_timeout(300); ask(p,'quick two'); p.wait_for_timeout(4200)
    a=titles(p); t('two questions, the first slower: both chats are there',sorted(a)==['quick two','slow one'],a); t('the open one is the one asked last',p.inner_text('.turn h2')=='quick two')
def errors(p,c):
    ask(p,'err500'); t('server error: said, with a way on','again' in p.inner_text('.turn .problem').lower() and p.locator('text=Send it again').count()==1,p.inner_text('.turn .problem'))
    ask(p,'garbage'); t('nonsense from the server: plain words, no code',not any(x in p.inner_text('.turn .problem') for x in('JSON','token','<')),p.inner_text('.turn .problem'))
    ask(p,'cutoff'); p.wait_for_timeout(300); print('   cut off:',p.locator('.turn .problem').all_inner_texts()); p.wait_for_timeout(600); ask(p,'nothing'); t('nothing found: no empty rails, no look button',p.locator('text=See this look').count()==0)
def tunnel(p,c):
    ask(p,'before the tunnel'); c.set_offline(True); p.wait_for_timeout(200); n=len(sent()); ask(p,'blue hat'); p.wait_for_selector('.turn .problem'); ask(p,'green hat'); p.wait_for_selector('.turn .problem'); p.wait_for_timeout(300); p.screenshot(path='shots/S_tunnel.png')
    shown=p.inner_text('.ask'); t('two questions in the tunnel: both still on the screen','blue hat' in shown and 'green hat' in shown); c.set_offline(False); p.wait_for_timeout(4500); s=[x for x in sent()[n:]]; t('both go out afterwards',any('blue hat' in x for x in s) and any('green hat' in x for x in s),len(s)); t('all three answered',turns(p)==3,turns(p))
def tunnel_closed(p,c):
    # Only Chromium installs the service worker in these automated browsers.
    webkit = os.environ.get("IPHONE")
    if not webkit:
        p.wait_for_function("navigator.serviceWorker.controller !== null")
    else:
        p.wait_for_timeout(1500)
    before = len(sent())
    try:
        if webkit:
            g('/_down?1')
        else:
            c.set_offline(True)
        ask(p,'yellow hat')
        p.wait_for_selector('.turn .problem')
        p.wait_for_timeout(300)
        if webkit:
            # Keep this context's storage but close the old document.
            p.close()
            p=c.new_page()
            p.set_default_timeout(9000)
        else:
            p.reload()
            p.get_by_role("link",name="Try again").wait_for()
            t("offline restart hides the previous workspace",
              'yellow hat' not in p.inner_text("body") and not p.locator(".app").count())
    finally:
        if webkit:
            g('/_down?0')
        else:
            c.set_offline(False)
    if webkit:
        p.goto(B)
    else:
        p.get_by_role("link",name="Try again").click()
    p.wait_for_selector('.turn .reply:not([role=status])',timeout=15000)
    t("verified reconnect restores the queued question",'yellow hat' in p.inner_text('.app'))
    t("only one reply after reconnect",turns(p)==1 and sum("yellow hat" in x for x in sent()[before:])==1)
def files(p,c):
    inp='.composer input >> nth=0'
    for f in('text.jpg','empty.jpg','doc.pdf'):
        p.set_input_files(inp,'bad/'+f); p.wait_for_timeout(400); t(f+': refused in plain words',p.locator('.composer .problem').count()==1 and p.locator('.attached').count()==0,p.locator('.composer .problem').all_inner_texts())
    for f in('one_pixel.png','black.jpg','man.webp','man.gif','stretched.jpg','huge.jpg'):
        p.set_input_files(inp,'bad/'+f); p.wait_for_timeout(2500 if f in('huge.jpg','man.gif') else 900); print('  ',f,'attached' if p.locator('.attached').count() else p.locator('.composer .problem').all_inner_texts()); 
        if p.locator('.attached').count(): p.click('[aria-label="Remove photo"]')
    p.set_input_files(inp,'man_full.jpg'); p.wait_for_selector('.attached'); p.click('button.go'); p.get_by_role('button',name='Send my photo',exact=True).click(); p.wait_for_function("!document.querySelector('.turn [role=status]')"); t('photo without words is a question too','suit' in p.inner_text('.turn h2'))
def sheet(p,c):
    ask(p,'boots'); p.locator('.card-open').first.click(); p.wait_for_selector('dialog[open]'); p.keyboard.press('Escape'); p.wait_for_timeout(200); t('Escape/Back closes the item',p.locator('dialog[open]').count()==0)
    p.locator('.card-open').first.dblclick(); p.wait_for_timeout(300); t('double tap opens one',p.locator('dialog[open]').count()==1); p.keyboard.press('Escape'); p.wait_for_timeout(200)
    s=p.locator('.card-save').first; s.click(); s.click(); s.click(); p.wait_for_timeout(300); t('tap tap tap on Save ends saved',s.get_attribute('aria-pressed')=='true'); p.click('nav >> text=Saved'); p.wait_for_timeout(200); t('and is there once',p.locator('.wall .card').count()==1)
    p.locator('.wall .card-open').first.click(); a=p.locator('dialog[open] a.main'); t('Buy opens the store apart from the app',a.get_attribute('target')=='_blank' and 'noopener' in a.get_attribute('rel')); p.click('dialog[open] >> text=Saved'); p.wait_for_timeout(300); t('removed while looking at it: still open, no crash',p.locator('dialog[open]').count()==1)
def tryon(p,c):
    ask(p,'boots'); p.click('text=See this look on me'); p.wait_for_selector('dialog[open]'); t('no photo yet: it asks for one','Choose a photo' in p.inner_text('dialog[open]')); p.set_input_files('dialog[open] input >> nth=0','bad/text.jpg'); p.wait_for_timeout(500); t('bad file: plain words',"can't open" in p.inner_text('dialog[open]')); p.screenshot(path='shots/S_tryon_bad.png')
    n=len([x for x in g('/_log') if x.startswith('POST tryon')]); p.set_input_files('dialog[open] input >> nth=0','man_full.jpg')
    p.get_by_role('button',name='Use my solo photo').wait_for()
    t('solo preview stays local until confirmed',len([x for x in g('/_log') if x.startswith('POST tryon')])==n)
    p.get_by_role('button',name='Use my solo photo').click()
    p.wait_for_selector('.worn'); t('then a good one works, asked once',len([x for x in g('/_log') if x.startswith('POST tryon')])==n+1); p.set_input_files('dialog[open] input >> nth=0','bad/text.jpg'); p.wait_for_timeout(500); print('   after a bad second photo:',p.inner_text('dialog[open]')[:200].replace(chr(10),' / '))
def closet(p,c):
    p.click('nav >> text=Closet'); p.set_input_files('main input >> nth=0',['garment.jpg','bad/text.jpg','bad/dog.jpg']); p.wait_for_timeout(3500); t('three at once, one broken: two hang, one is explained',p.locator('.wall .card').count()==2 and p.locator('.problem').count()==1,(p.locator('.wall .card').count(),p.locator('.problem').all_inner_texts()))
    i=p.locator('.piece-name').first; i.fill('   '); i.blur(); p.wait_for_timeout(200); print('   empty name shows as',repr(p.locator('.piece-name').first.input_value())); i=p.locator('.piece-name').first; i.fill('x'*200); i.press('Enter'); p.wait_for_timeout(200); w=p.evaluate('[document.documentElement.scrollWidth,innerWidth]'); t('very long name: no sideways scroll',w[0]<=w[1],w)
    p.locator('text=What goes with it?').first.click(); p.wait_for_function("document.querySelector('.turn .reply')&&!document.querySelector('.turn [role=status]')"); t('What goes with it: asks in the chat',True); p.click('nav >> text=Closet'); 
    while p.locator('.wall .link').count(): p.locator('.wall .link').first.click(); p.wait_for_timeout(150)
    p.reload(); p.wait_for_timeout(800); t('removed pieces stay removed',p.locator('.wall .card').count()==0)
def fit(p,c):
    p.click('nav >> text=My fit'); 
    for v in('abc','-5','0','99999','1e9','5\'7','５'):
        p.fill('#height',v); p.click('text=Save my fit'); p.wait_for_timeout(250); print('   height',repr(v),'->',p.locator('form .problem').all_inner_texts(),'|',p.locator('.result h2').all_inner_texts(),'|',p.locator('.tape-number').first.inner_text())
    p.fill('#height','5\'10'); p.fill('#bust','40'); p.fill('#waist','34'); p.fill('#hips','40'); p.click('text=Save my fit'); p.wait_for_function("/Rect|Hour|Pear|Tri|App|Oval/i.test(document.querySelector('.result h2')?.innerText)"); t('a shape comes out',p.inner_text('.result h2')!='',p.inner_text('.result h2')); p.click('text=Centimetres'); p.wait_for_timeout(200); t('switch to cm converts',p.input_value('#bust') in('101.5','102','101.6'),p.input_value('#bust'))
def small(p,c):
    p.set_viewport_size({'width':320,'height':480}); ask(p,'boots'); w=p.evaluate('[document.documentElement.scrollWidth,innerWidth]'); t('320 wide: no sideways scroll',w[0]<=w[1],w); p.screenshot(path='shots/S_320.png'); p.set_viewport_size({'width':740,'height':360}); p.wait_for_timeout(300); p.screenshot(path='shots/S_land.png'); t('on its side: typing box in view',p.locator('textarea').bounding_box()['y']<360)
    for selector in ('.composer textarea', '.composer .pick-link', '.store-search', '.wear-look p'):
        t('landscape can reach '+selector, p.locator(selector).first.evaluate("""el => {
            const r = el.getBoundingClientRect()
            return r.y >= 0 && r.bottom <= innerHeight &&
                el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
        }"""))
    if os.environ.get('IPHONE'): return # an iPhone does not enlarge the letters of a page this way
    p.set_viewport_size({'width':384,'height':740}); p.add_style_tag(content='html{font-size:200%!important}'); p.wait_for_timeout(300); p.screenshot(path='shots/S_big.png'); w=p.evaluate('[document.documentElement.scrollWidth,innerWidth]'); t('letters twice as big: no sideways scroll',w[0]<=w[1],w); vw=384
    for l in('My fit','Closet','Saved'):
        p.locator(f'nav >> text={l}').evaluate('e=>e.click()'); p.wait_for_timeout(300); w=p.evaluate("[document.documentElement.scrollWidth,[...document.querySelectorAll('main *')].filter(e=>e.getBoundingClientRect().right>386&&!e.closest('.track')).map(e=>e.tagName+'.'+e.className).slice(0,6).join(' ')]"); t(f'big letters on {l}',w[0]<=386,w)
def endless(p,c):
    attempts=[]
    p.on('request',lambda r:'/api/chat' in r.url and r.method=='POST' and attempts.append(r.post_data_json.get('retryWithoutAI',False)))
    n=len(sent()); R=[]; p.on('request',lambda r:'/api/chat' in r.url and r.method=='POST' and R.append(1)); ask(p,'cutoff'); p.wait_for_function("/get through/.test(document.querySelector('.turn .problem')?.innerText||'')",timeout=70000); k=len(R); t('a question that always breaks is given up after five tries, not paid for ever',k==5,(k,'server saw',len(sent())-n)); p.wait_for_timeout(9000); t('and stays quiet',len(R)==k)
    t('only the first attempt may ask the paid stylist',attempts==[False,True,True,True,True],attempts)
def left(p,c):
    ask(p,'slow left alone',False); p.wait_for_timeout(300); p.click('text=New chat >> visible=true'); p.wait_for_timeout(200); t('new chat while waiting: a clean page',p.locator('.welcome').count()==1); a=titles(p); t('the question being answered is in the list',a==['slow left alone'],a)
    p.click('[aria-label="Past chats"]'); p.click('dialog[open] >> text=slow left alone'); p.wait_for_timeout(200); t('going back shows it is still thinking',p.locator('.turn [role=status]').count()==1); p.wait_for_function("document.querySelector('.turn .reply:not([role=status])')"); t('and then the answer',turns(p)==1)
    ask(p,'slow deleted',False); p.wait_for_timeout(200); p.click('[aria-label="Past chats"]'); p.click('dialog[open] [aria-label^="Delete chat"]'); p.wait_for_timeout(4500); a=titles(p); t('a chat deleted while it is being answered does not come back',a==['Your chats will be here.'],a)
def closed(p,c):
    attempts=[]
    p.on('request',lambda r:'/api/chat' in r.url and r.method=='POST' and attempts.append(r.post_data_json.get('retryWithoutAI',False)))
    ask(p,'slow text',False); p.wait_for_selector('.turn [role=status]'); p.wait_for_timeout(400); p.reload()
    p.wait_for_selector('.turn .reply:not([role=status])',timeout=14000)
    t('mid-answer reopen cannot ask a second paid question',attempts==[False,True],attempts)
    p.click('text=New chat >> visible=true'); p.wait_for_selector('.welcome')
    p.set_input_files('.composer input >> nth=0','man_full.jpg'); p.wait_for_selector('.attached'); ask(p,'slow with photo',False); p.get_by_role('button',name='Send my photo',exact=True).click(); p.wait_for_selector('.turn [role=status]'); p.wait_for_timeout(500); d=p.evaluate("(async()=>{const d=await new Promise(r=>{const q=indexedDB.open('vesta');q.onsuccess=()=>r(q.result)});return new Promise(r=>{const q=d.transaction('notes').objectStore('notes').get('outbox');q.onsuccess=()=>r(JSON.stringify(q.result||''))})})()"); t('while it is answered the photo is not written to the phone','data:image' not in d and 'slow with photo' in d)
    p.reload(); p.wait_for_selector('.turn h2',timeout=14000); x=p.inner_text('.ask')
    t('interrupted photo needs a fresh choice, no automatic upload', 'Add your photo again' in x and 'slow with photo' in x and attempts==[False,True,False], (attempts,x[:120]))
    ask(p,'slow no photo',False); p.wait_for_timeout(400); p.reload(); p.wait_for_function("document.querySelector('.turn .reply:not([role=status])')&&!document.querySelector('.turn [role=status]')&&/slow no photo/.test(document.querySelector('.ask').innerText)",timeout=20000); p.wait_for_timeout(400); t('page closed in the middle of a plain question: answered after opening again',True); o=p.evaluate("(async()=>{const d=await new Promise(r=>{const q=indexedDB.open('vesta');q.onsuccess=()=>r(q.result)});return new Promise(r=>{const q=d.transaction('notes').objectStore('notes').get('outbox');q.onsuccess=()=>r(q.result===undefined)})})()"); t('nothing left waiting on the phone',o)
def upgrade(p,c):
    attempts=[]
    c.on('request',lambda r:'/api/chat' in r.url and r.method=='POST' and attempts.append(r.post_data_json))
    # Older versions could keep a disconnected request marked waiting even after sending it.
    p.evaluate("""async()=> {
        const db=await new Promise(resolve=>{const r=indexedDB.open('vesta');r.onsuccess=()=>resolve(r.result)});
        const tx=db.transaction('notes','readwrite');
        const entry=(id,extra={})=>({id,chatId:'old',at:Date.now(),tries:0,state:'waiting',request:{message:id,...extra}});
        tx.objectStore('notes').put([entry('old text'),entry('old photo',{photo:'data:image/jpeg;base64,AQ=='}),entry('old closet',{wardrobeId:'own-abc'})],'outbox');
        await new Promise(resolve=>tx.oncomplete=resolve);
    }""")
    p.reload(); p.wait_for_selector('.turn .reply:not([role=status])'); p.wait_for_timeout(1200)
    t('upgrade retries ambiguous text without AI',len(attempts)>=1 and attempts[0].get('retryWithoutAI')==True)
    t('upgrade requires reattaching photos and a tap for closet requests',len(attempts)==1 and p.get_by_role('button',name='Send it again').count()==1 and 'Add your photo again' in p.inner_text('.turn:has-text("old photo")') and not p.locator('.sent-photo').count(),len(attempts))
    p.get_by_role('button',name='Send it again').last.click()
    p.wait_for_function("!document.querySelector('.turn [role=status]')")
    t('a deliberate retry can use the closet',len(attempts)==2 and attempts[-1].get('wardrobeId')=='own-abc' and not attempts[-1].get('retryWithoutAI'))
def shared_queue(p,c):
    attempts=[]
    c.on('request',lambda r:'/api/chat' in r.url and r.method=='POST' and attempts.append(r.post_data_json.get('retryWithoutAI',False)))
    # Both tabs have the same offline queue before connectivity resumes.
    c.add_init_script("Object.defineProperty(navigator,'onLine',{get:()=>!!window.reconnected})")
    p.reload(); p.wait_for_selector('.welcome'); ask(p,'slow shared boots'); p.wait_for_selector('.turn .problem'); p.wait_for_timeout(300)
    q=c.new_page(); q.goto(B); q.wait_for_selector('.turn .problem')
    for tab in [p,q]: tab.evaluate("()=>{window.reconnected=true;window.dispatchEvent(new Event('online'))}")
    p.wait_for_timeout(4700)
    t('only one tab sends the queued question to AI',attempts==[False],attempts)
    t('the queued question gets an answer',any(tab.locator('.turn .reply:not([role=status])').count() for tab in [p,q]))
def history(p,c):
    ask(p,'boots'); p.click('nav >> text=Saved'); p.click('nav >> text=Closet'); p.go_back(); p.wait_for_timeout(200); t('Back goes to the page before','Saved' in p.inner_text('h1')); p.go_back(); p.wait_for_timeout(300); t('Back to the chat, answer still there',turns(p)==1); p.go_forward(); p.goto(B+'/nonsense/page'); p.wait_for_timeout(600); t('an address that does not exist still shows the app',p.locator('nav').count()==1 and p.locator('textarea').count()==1)
def swipe(p,c):
    ask(p,'boots'); p.click('nav >> text=Saved'); p.click('nav >> text=Ask'); p.locator('.card-open').first.click(); p.wait_for_selector('dialog[open]'); p.go_back(); p.wait_for_timeout(300); t('swiping back with an item open closes it',p.locator('dialog[open]').count()==0); p.click('nav >> text=Ask'); p.locator('.card-open').first.click(); p.wait_for_timeout(200); t('and it opens again afterwards',p.locator('dialog[open]').count()==1)
def many(p,c):
    p.evaluate("(async()=>{const d=await new Promise(r=>{const q=indexedDB.open('vesta');q.onsuccess=()=>r(q.result)});const x=d.transaction('chats','readwrite');for(let i=0;i<100;i++)x.objectStore('chats').put({id:'c'+i,title:'chat '+i+' '+'long '.repeat(12),turns:[],updatedAt:i},'c'+i);return new Promise(r=>x.oncomplete=()=>r(1))})()"); p.reload(); p.wait_for_timeout(1200); a=titles(p); t('100 chats listed',len(a)==100,len(a)); ask(p,'one more'); a=titles(p); t('the 101st pushes out the oldest',len(a)==100 and a[0]=='one more',(len(a),a[0]))
def twotabs(p,c):
    q=c.new_page(); q.goto(B); q.wait_for_selector('.welcome'); q.wait_for_timeout(500); ask(p,'from tab one'); ask(q,'from tab two'); q.reload(); q.wait_for_timeout(1000); a=titles(q); t('two windows: both chats kept',sorted(a)==['from tab one','from tab two'],a)
def nostore(p,c):
    c2=b.new_context(viewport={'width':384,'height':740},is_mobile=True,has_touch=True,user_agent=UA); q=c2.new_page(); e=[]; q.on('pageerror',lambda x:e.append(str(x)[:200])); q.add_init_script("Object.defineProperty(window,'indexedDB',{get(){throw new Error('no')}});Object.defineProperty(window,'sessionStorage',{get(){throw new Error('no')}})"); q.goto(B); q.wait_for_selector('.welcome'); ask(q,'boots'); t('a browser that stores nothing still answers',turns(q)==1 and not e,e); c2.close()
with sync_playwright() as pw:
    IP=os.environ.get('IPHONE'); b=(pw.webkit if IP else pw.chromium).launch(**({'proxy':{'server':os.environ['HTTPS_PROXY'],'bypass':'localhost,127.0.0.1'}} if os.environ.get('HTTPS_PROXY') else {}))
    only=sys.argv[1:]
    for f in(upgrade,shared_queue,endless,left,closed,nothing,search,double,triple,back,top,looks,fitsave,names,long,code,typed,switch,overtaken,errors,tunnel,tunnel_closed,files,sheet,tryon,closet,fit,small,history,swipe,many,twotabs,nostore):
        if not only or f.__name__ in only: part(f.__name__,f)
print('\nFAILED:',bad or 'nothing')
raise SystemExit(int(bool(bad)))
