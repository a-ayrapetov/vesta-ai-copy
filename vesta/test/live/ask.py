"""Ask the LIVE site like a shopper and look at what came back. Costs real AI money: about 0.3 to 0.5 cents a question, 0.2 to 2 cents a picture.

  pip install requests pillow
  export VESTA_LINK='https://<site>/?key=<password>'      # the one-tap link; never commit it
  python3 test/live/ask.py "brown combat boots 20 hoops" "red dress"            # prints replies, rails, prices
  python3 test/live/ask.py --photo me.jpg "what would suit me?"                 # with a photo
  python3 test/live/ask.py --sheet out.jpg "1940s detective, for a man"         # also saves a contact sheet of the product photos
  python3 test/live/ask.py --talk "black leather jacket men" "in brown" "cheaper"   # one conversation, the way the phone sends it
  python3 test/live/ask.py --wear me.jpg "green hoodie men"                     # first item of each rail on the photo -> wear.png

Look at the contact sheet with your own eyes. Titles lie; a test that reads titles passed answers that were wrong.
The site answers 429 above 20 questions a minute; this waits and tries again.
"""
import base64, io, os, sys, time
import requests
from PIL import Image, ImageOps

LINK = os.environ.get("VESTA_LINK") or sys.exit("Set VESTA_LINK to the one-tap link")
BASE = LINK.split("/?")[0]
S = requests.Session()
S.get(LINK, timeout=30)  # the key becomes a cookie
if S.get(BASE + "/api/health", timeout=30).status_code != 200 or not S.cookies: sys.exit("The link did not sign in")

def pic(path, most=1200):
    im = ImageOps.exif_transpose(Image.open(path)).convert("RGB"); im.thumbnail((most, most))
    b = io.BytesIO(); im.save(b, "JPEG", quality=85)
    return "data:image/jpeg;base64," + base64.b64encode(b.getvalue()).decode()

price = lambda i: f"{i['name']} ${i['priceCents'] / 100}" if i.get("priceCents") else i["name"]

class Chat:
    """One conversation. The server keeps nothing: the phone sends the last answers along, and so does this."""
    def __init__(self, fit=None, closet=()): self.past, self.used, self.fit, self.closet = [], [], fit, list(closet)
    def say(self, message, photo=None):
        body = {"message": message, "mine": {"past": self.past[-6:], "used": self.used[-1000:], "fit": self.fit, "closet": self.closet}}
        if photo: body["photo"] = pic(photo)
        started = time.time()
        for _ in range(4):
            r = S.post(BASE + "/api/chat", json=body, timeout=120)
            if r.status_code != 429: break
            time.sleep(21)
        if not r.ok: print(f"\n> {message!r}\n  HTTP {r.status_code}: {r.text[:200]}"); return {"rails": []}
        d = r.json(); items = [i for rail in d["rails"] for i in rail["items"]]
        turn = {"ask": message[:2000], "reply": d["reply"][:1500], "shown": [price(i)[:250] for i in items][:60]}
        if d.get("seen"): turn["seen"] = d["seen"][:800]
        self.past.append(turn); self.used += [i["id"] for i in items if not i.get("owned")]
        print(f"\n> {message!r}{' +photo' if photo else ''}   [{time.time() - started:.1f}s, by {d.get('by')}]\n  {d['reply']}")
        for rail in d["rails"]: print(f"   - {rail['label']}: " + " | ".join(price(i)[:52] for i in rail["items"][:4]) + f" ({len(rail['items'])})")
        if d.get("seen"): print("   seen:", d["seen"][:230])
        return d

def sheet(answers, out):
    """Every product photo of every answer, one row per rail, so wrong items can be seen at a glance."""
    rows = [(q, rail["label"], rail["items"][:8]) for q, d in answers for rail in d["rails"]]
    if not rows: return print("nothing to draw")
    cell, pad = 150, 22
    im = Image.new("RGB", (8 * cell, len(rows) * (cell + pad)), "white")
    from PIL import ImageDraw
    draw = ImageDraw.Draw(im)
    for y, (q, label, items) in enumerate(rows):
        draw.text((4, y * (cell + pad) + 4), f"{q[:60]} / {label}", fill="black")
        for x, item in enumerate(items):
            try:
                t = Image.open(io.BytesIO(requests.get(item["image"], timeout=30).content)).convert("RGB"); t.thumbnail((cell - 4, cell - 4))
                im.paste(t, (x * cell + 2, y * (cell + pad) + pad))
            except Exception as e: draw.text((x * cell + 4, y * (cell + pad) + pad), "no photo", fill="red")
    im.save(out, quality=88); print("contact sheet:", out)

def wear(photo, items, out="wear.png"):
    r = S.post(BASE + "/api/tryon", json={"photo": pic(photo), "garments": [{"name": i["name"], "image": i["image"]} for i in items]}, timeout=180)
    if r.ok: open(out, "wb").write(r.content); print(f"picture: {out} ({len(r.content) // 1000} KB) note={r.headers.get('x-vesta-note')}")
    else: print("no picture:", r.status_code, r.json().get("message"))

if __name__ == "__main__":
    args, opt = sys.argv[1:], {}
    while args and args[0].startswith("--"):
        flag = args.pop(0)[2:]; opt[flag] = True if flag == "talk" else args.pop(0)
    if not args: sys.exit(__doc__)
    chat, answers = Chat(), []
    for message in args:
        if not opt.get("talk"): chat = Chat()
        answers.append((message, chat.say(message, opt.get("photo"))))
        time.sleep(3.2)
    if opt.get("sheet"): sheet(answers, opt["sheet"])
    if opt.get("wear"): wear(opt["wear"], [rail["items"][0] for rail in answers[-1][1]["rails"] if rail["items"]][:4])
