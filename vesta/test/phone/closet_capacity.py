"""Offline. Two tabs and a batch competing for the last hanger."""
from chat_results import *
import base64
assert os.environ['COMPUTERNAME']=='KAUFWAGON'
def check_limit(b):
    p,sends,issues=open_chat(b,384,780)
    try:
        p.locator("nav").get_by_text("Closet",exact=True).tap()
        expect(p.locator("input[multiple]").first).to_be_attached()
        pic=p.evaluate("""async()=>{
          let db=await new Promise((ok,no)=>{let req=indexedDB.open((awaitName));req.onsuccess=()=>ok(req.result);req.onerror=no});
          let tx=db.transaction('closet','readwrite'),s=tx.objectStore('closet');
          const can=document.createElement('canvas');can.width=can.height=256;
          const ctx=can.getContext('2d');ctx.fillStyle='#71132e';ctx.fillRect(0,0,256,256);
          const src=can.toDataURL().split(',')[1],bytes=Uint8Array.from(atob(src),a=>a.charCodeAt(0)).buffer;
          for(let i=0;i<199;i++){let id='own-'+i;s.put({id,name:'Top '+i,at:i,photo:{bytes,type:'image/png'}},id)}
          await new Promise((ok,no)=>{tx.oncomplete=ok;tx.onabort=no}); db.close();return src;
        }""".replace('(awaitName)',json.dumps(p.evaluate("async()=> (await indexedDB.databases()).find(d=>d.name.startsWith('vesta')).name"))))
        p.goto(ORIGIN)
        p.locator('nav').get_by_text('Closet',exact=True).tap()
        expect(p.locator('.piece-name').first).to_be_attached(timeout=2000)
        file=dict(name='piece.png',mimeType='image/png',buffer=base64.b64decode(pic))
        p.locator('input[multiple]').first.set_input_files([file,file])
        expect(p.get_by_text('Adding your photos',exact=True)).to_have_count(0)
        count=p.evaluate("""async()=>{const db=await new Promise(ok=>{let req=indexedDB.open((await indexedDB.databases())[0].name);req.onsuccess=()=>ok(req.result)});return new Promise(ok=>{let q=db.transaction('closet').objectStore('closet').count();q.onsuccess=()=>ok(q.result)})}""".replace("const db=await","const key=(await indexedDB.databases()).find(d=>d.name.startsWith('vesta')).name;const db=await").replace("(await indexedDB.databases())[0].name","key"))
        print(b.browser_type.name,count,p.locator('.problem').all_inner_texts(),flush=True)
        assert count==200 and not issues and len(sends)==1
        expect(p.locator('.problem')).to_contain_text('200 pieces')
    finally:p.context.close()
with sync_playwright() as pw:
    for e in (pw.chromium,pw.webkit):
        with cpu(e) as b: check_limit(b)
