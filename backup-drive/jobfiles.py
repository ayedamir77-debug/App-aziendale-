#!/usr/bin/env python3
"""Fa l'Excel e il PDF di ogni lavoro con il codice VERO dell'app (Chrome senza schermo), così sono identici a quelli che scarichi dall'app.
uso: jobfiles.py dump.json cartella_uscita   ->  scrive <idlavoro>.xlsx e <idlavoro>.pdf"""
import sys, json, base64, os, re
from playwright.sync_api import sync_playwright
dump, outdir = sys.argv[1], sys.argv[2]
here = os.path.dirname(os.path.abspath(__file__)); root = os.path.dirname(here)
os.makedirs(outdir, exist_ok=True)
T = json.load(open(dump, encoding="utf-8"))["tabelle"]
html = open(os.path.join(root, "index.html"), encoding="utf-8").read()
a = "async function saveOut(blob, name, jobId, note) {"
assert a in html, "saveOut non trovato"
html = html.replace(a, a + "\n  if (window.__cap) { await window.__cap(blob, name); return true; }", 1)
b = "async function boot() {"
assert b in html
html = html.replace(b, "window.__go = (s) => go(s);\n" + b, 1)
fake = open(os.path.join(here, "fakeLive.js"), encoding="utf-8").read()
owner = next((p for p in T.get("profiles", []) if p.get("role") == "owner"), None)
assert owner, "titolare non trovato"
jobs = [j for j in T.get("jobs", []) if not re.match(r"^\s*(?:📦\s*)?Magazzino", j.get("title") or "", re.I) and j.get("status") != "void"]
only = os.environ.get("ONLY_JOBS"); 
if only: jobs = [j for j in jobs if j["id"] in only.split(",")]
errors = []
with sync_playwright() as p:
    exe = next((x for x in ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser"] if os.path.exists(x)), None)
    b = p.chromium.launch(executable_path=exe, args=["--no-sandbox"]) if exe else p.chromium.launch(args=["--no-sandbox"])
    ctx = b.new_context(viewport={"width": 900, "height": 1200}); pg = ctx.new_page()
    pg.on("pageerror", lambda e: errors.append(str(e)))
    ctx.add_init_script("window.__DUMP=" + json.dumps(T) + ";window.__ME=" + json.dumps(owner["id"]) + ";")
    pg.route(re.compile(r"^(?!https://app\.test).*"), lambda r: r.abort())
    pg.route("https://esm.sh/**", lambda r: r.fulfill(body=fake, content_type="application/javascript"))
    def local(r):
        u = r.request.url.split("?")[0]
        name = u.split("app.test/")[-1]
        if name in ("", "index.html"): return r.fulfill(body=html, content_type="text/html")
        fp = os.path.join(root, name)
        if os.path.isfile(fp): return r.fulfill(path=fp)
        r.abort()
    pg.route("https://app.test/**", local)
    pg.goto("https://app.test/"); pg.wait_for_timeout(4000)
    if os.environ.get("DBG"): print(pg.evaluate("document.body.innerText.slice(0,300)"), errors)
    pg.wait_for_selector(".hero, h1", timeout=20000)
    pg.evaluate("""(()=>{window.__out=[];window.__cap=async(blob,name)=>{const u=new Uint8Array(await blob.arrayBuffer());let s='';for(let i=0;i<u.length;i+=8192)s+=String.fromCharCode.apply(null,u.subarray(i,i+8192));window.__out.push([name,btoa(s)]);};return 1})()""")
    ok = 0
    for j in jobs:
        pg.evaluate("(()=>{window.__out=[];window.__go({t:'job',id:%s});return 1})()" % json.dumps(j["id"]))
        try:
            pg.wait_for_selector("#js_xlsx", timeout=15000)
            for bid, ext in (("#js_xlsx", "xlsx"), ("#js_pdf", "pdf")):
                pg.evaluate("(()=>{window.__out=[];return 1})()")
                pg.click(bid)
                pg.wait_for_function("window.__out && window.__out.length>0", timeout=60000)
                name, data = pg.evaluate("window.__out[0]")
                open(os.path.join(outdir, j["id"] + "." + ext), "wb").write(base64.b64decode(data))
            ok += 1
        except Exception as e:
            print("Lavoro non fatto:", j.get("title"), str(e)[:120])
    print(f"Excel e PDF dell'app: {ok} lavori su {len(jobs)}")
    if errors: print("Errori pagina:", [e for e in errors if "ServiceWorker" not in e][:3])
    b.close()
