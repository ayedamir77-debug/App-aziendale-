// Una tantum: sostituisce bolle, scontrini e preventivi fotografati con la versione scansionata (stesso scanner dell'app).
// Carica solo i file (nome-s.jpg); le righe dei documenti si aggiornano a parte. Al secondo giro toglie dall'archivio dell'app i vecchi gia' sostituiti. L'originale viene prima copiato e verificato nell'archivio privato "originali". Nei log solo id abbreviati: il repo è pubblico.
import { createServer } from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { extname } from "node:path";
import { chromium } from "playwright-core";
const URL_ = process.env.SUPABASE_URL.replace(/\/$/, ""), KEY = process.env.SUPABASE_SERVICE_KEY, H = { apikey: KEY, Authorization: "Bearer " + KEY };
const enc = (p) => p.split("/").map(encodeURIComponent).join("/");
const need = async (r, what) => { if (!r.ok) throw new Error(what + " " + r.status); return r; };
const get = async (b, p) => Buffer.from(await (await need(await fetch(`${URL_}/storage/v1/object/${b}/${enc(p)}`, { headers: H }), "lettura " + b)).arrayBuffer());
const put = async (b, p, buf, type, up) => need(await fetch(`${URL_}/storage/v1/object/${b}/${enc(p)}`, { method: "POST", headers: { ...H, "Content-Type": type, ...(up ? { "x-upsert": "true" } : {}) }, body: buf }), "scrittura " + b);

const html = readFileSync("index.html", "utf8"), cut = (a, b) => { const i = html.indexOf(a), j = html.indexOf(b, i); if (i < 0 || j < 0) throw new Error("pezzo non trovato"); return html.slice(i, j); };
const code = cut("const PDFJS_SRC", "let ocrP = null;") + cut("async function pdfLib()", "async function pdfRead") + cut("function buildPdf(pages)", "/* scelta del lavoro: pagina interna")
  + "\nconst __ask = scnAsk; let __forms = []; scnAsk = async (i) => { const r = await __ask(i); __forms.push(r ? r.form : null); return r; };\nwindow.__scan = async (b64, type) => { __forms = []; const u = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)); const f = await scanFile(new File([u], type === 'application/pdf' ? 'x.pdf' : 'x.jpg', { type })); if (!f) return { forms: __forms }; const v = new Uint8Array(await f.arrayBuffer()); let s = ''; for (let k = 0; k < v.length; k += 8192) s += String.fromCharCode(...v.subarray(k, k + 8192)); return { b64: btoa(s), type: f.type, forms: __forms }; };";
const srv = createServer((q, s) => { const u = q.url.split("?")[0].slice(1); if (!u) { s.setHeader("content-type", "text/html"); return s.end("<!doctype html><script>" + code + "</script>"); } if (!/^scanner(-moduli)?\.js(on)?$/.test(u) || !existsSync(u)) { s.statusCode = 404; return s.end(); } s.setHeader("content-type", extname(u) === ".js" ? "text/javascript" : "application/json"); s.end(readFileSync(u)); }).listen(8124);
const br = await chromium.launch({ channel: "chrome" }), pg = await br.newPage();
if (process.env.PDFJS_DIR) await pg.route(/pdfjs-dist/, (r) => r.fulfill({ path: process.env.PDFJS_DIR + "/" + r.request().url().split("/").pop(), contentType: "text/javascript" }));
pg.on("pageerror", () => console.log("errore nella pagina")); await pg.goto("http://localhost:8124/"); await pg.waitForFunction(() => window.__scan);

const mk = await fetch(`${URL_}/storage/v1/bucket/originali`, { headers: H });
if (!mk.ok) await need(await fetch(`${URL_}/storage/v1/bucket`, { method: "POST", headers: { ...H, "Content-Type": "application/json" }, body: JSON.stringify({ id: "originali", name: "originali", public: false }) }), "archivio originali");
const rows = await (await need(await fetch(`${URL_}/rest/v1/documents?select=id,kind,mime,file_path&or=(kind.in.(bolla,scontrino),and(kind.eq.preventivo,mime.eq.image/jpeg))&order=id`, { headers: H }), "elenco")).json();
let ok = 0, skip = 0, bad = 0;
for (const d of rows) {
  const tag = d.id.slice(0, 6) + " " + d.kind, cur = d.file_path || "";
  try {
    if (/-s\.(jpg|pdf)$/.test(cur)) {                       // gia' sostituito: tolgo il vecchio, solo se l'originale e' al sicuro
      const old = cur.replace(/-s\.(jpg|pdf)$/, ".$1"), r = await fetch(`${URL_}/storage/v1/object/docs/${enc(old)}`, { headers: H });
      if (!r.ok) { skip++; continue; }
      if (!(await get("originali", old)).equals(Buffer.from(await r.arrayBuffer()))) throw new Error("originale non verificato");
      if (!(await get("docs", cur)).length) throw new Error("file nuovo vuoto");
      await need(await fetch(`${URL_}/storage/v1/object/docs/${enc(old)}`, { method: "DELETE", headers: H }), "tolgo il vecchio");
      ok++; console.log("vecchio tolto", tag); continue;
    }
    if (!/\.(jpg|pdf)$/.test(cur)) { skip++; continue; }
    const pdf = /\.pdf$/.test(cur), type = pdf ? "application/pdf" : "image/jpeg", src = await get("docs", cur);
    const r = await pg.evaluate(([b, t]) => window.__scan(b, t), [src.toString("base64"), type]);
    if (!r.b64 || r.forms.some((f) => d.kind === "bolla" && !f)) { console.log("lasciato com'è", tag); skip++; continue; }
    const out = Buffer.from(r.b64, "base64"), neu = cur.replace(/\.(jpg|pdf)$/, "-s.$1");
    await put("originali", cur, src, type, true);
    if (!(await get("originali", cur)).equals(src)) throw new Error("copia originale non verificata");
    await put("docs", neu, out, type, true);
    if (!(await get("docs", neu)).equals(out)) throw new Error("copia nuova non verificata");
    ok++; console.log("caricato", tag, r.forms.length + " pag.");
  } catch (e) { bad++; console.log("NON riuscito", tag, e.message); }
}
console.log(`Totale ${rows.length}: ${ok} fatti, ${skip} lasciati, ${bad} errori`);
await br.close(); srv.close(); if (bad) process.exitCode = 1;
