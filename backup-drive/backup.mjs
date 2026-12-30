// Backup notturno COMPLETO: dati, struttura database (sistema), utenti, foto e documenti -> Google Drive.
import { gzipSync } from "node:zlib";
import { readFileSync, existsSync, writeFileSync, mkdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { buildXlsx } from "./xlsx.mjs";
import { buildPdf } from "./pdf.mjs";
const env = (k) => { const v = process.env[k]; if (!v) throw new Error("Manca il segreto " + k); return v; };
const URL_ = env("SUPABASE_URL").replace(/\/$/, ""), KEY = env("SUPABASE_SERVICE_KEY");
const SB = { apikey: KEY, Authorization: "Bearer " + KEY };
const TABLES = ["companies", "profiles", "clients", "jobs", "job_assignments", "job_checklists", "job_materials", "reports", "time_entries", "leave_requests", "assets", "warranties", "documents", "invoices", "quotes", "expenses", "vehicles", "vehicle_deadlines", "km_log", "stock", "library", "checklists", "posts", "comments", "chat_messages", "push_subs", "push_config", "sigle"];
const KEEP = 30, BUCKET = "docs", day = new Date().toISOString().slice(0, 10);

/* ---- Google Drive (uno o più account: principale, _2, _3) ---- */
const DESTS = [""]; for (const n of ["_2", "_3"]) if (process.env["GOOGLE_REFRESH_TOKEN" + n] && process.env["DRIVE_FOLDER_ID" + n]) DESTS.push(n);
let G, ROOT; const fcache = new Map();
async function login(n) {
  const e = (k) => process.env[k + n] || (n ? env(k) : env(k)); // il secondo/terzo account può riusare client id/secret del primo
  const tk = await (await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: e("GOOGLE_CLIENT_ID"), client_secret: e("GOOGLE_CLIENT_SECRET"), refresh_token: env("GOOGLE_REFRESH_TOKEN" + n), grant_type: "refresh_token" }) })).json();
  if (!tk.access_token) throw new Error("Accesso a Google non riuscito (account " + (n || "principale") + "): " + JSON.stringify(tk));
  G = { Authorization: "Bearer " + tk.access_token }; ROOT = env("DRIVE_FOLDER_ID" + n); fcache.clear();
}
const esc = (s) => s.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
async function gList(q, extra = "") {
  const out = []; let page = "";
  do {
    const r = await (await fetch(`https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&pageSize=1000&fields=nextPageToken,files(id,name)${extra}${page ? "&pageToken=" + page : ""}`, { headers: G })).json();
    if (r.error) throw new Error("Drive: " + JSON.stringify(r.error)); out.push(...(r.files || [])); page = r.nextPageToken || "";
  } while (page);
  return out;
}
async function gFolder(name, parent) {
  const f = await gList(`'${parent}' in parents and name='${esc(name)}' and mimeType='application/vnd.google-apps.folder' and trashed=false`);
  if (f.length) return f[0].id;
  const r = await (await fetch("https://www.googleapis.com/drive/v3/files?fields=id", { method: "POST", headers: { ...G, "Content-Type": "application/json" }, body: JSON.stringify({ name, mimeType: "application/vnd.google-apps.folder", parents: [parent] }) })).json();
  if (!r.id) throw new Error("Cartella Drive non creata: " + JSON.stringify(r)); return r.id;
}
async function gUpload(name, buf, parent, mime = "application/octet-stream") {
  const s = await fetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable", { method: "POST", headers: { ...G, "Content-Type": "application/json; charset=UTF-8", "X-Upload-Content-Type": mime }, body: JSON.stringify({ name, parents: [parent] }) });
  if (!s.ok) throw new Error("Drive (avvio) " + (await s.text()));
  const up = await fetch(s.headers.get("location"), { method: "PUT", headers: { "Content-Type": mime }, body: buf });
  if (!up.ok) throw new Error("Drive (invio) " + (await up.text()));
}
async function prune(prefix, parent) {
  const all = (await gList(`'${parent}' in parents and name contains '${prefix}' and trashed=false`)).sort((a, b) => b.name.localeCompare(a.name));
  for (const f of all.slice(KEEP)) { await fetch(`https://www.googleapis.com/drive/v3/files/${f.id}`, { method: "DELETE", headers: G }); console.log("Cancellato vecchio:", f.name); }
}

/* ---- 1. dati (JSON) ---- */
async function dump(t) {
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const r = await fetch(`${URL_}/rest/v1/${t}?select=*`, { headers: { ...SB, Range: `${from}-${from + 999}`, "Range-Unit": "items" } });
    if (!r.ok) { console.log("salto tabella", t, r.status); return null; }
    const part = await r.json(); rows.push(...part); if (part.length < 1000) break;
  }
  return rows;
}
const out = { app: "Light Project", creato: new Date().toISOString(), tabelle: {} };
for (const t of TABLES) { const d = await dump(t); if (d) out.tabelle[t] = d; }
const righe = Object.values(out.tabelle).reduce((a, x) => a + x.length, 0);
if (!righe) throw new Error("Backup vuoto: controlla SUPABASE_URL e SUPABASE_SERVICE_KEY");
const jsonGz = gzipSync(Buffer.from(JSON.stringify(out)));
console.log("Dati: tabelle", Object.keys(out.tabelle).length, "righe", righe);

/* ---- 1b. copia completa di sistema (un file SQL solo: struttura, regole, funzioni, accessi, tutte le tabelle) + programma dell'app ---- */
let sysGz = null, appZip = null;
try {
  const r = await fetch(`${URL_}/rest/v1/rpc/backup_sistema`, { method: "POST", headers: { ...SB, "Content-Type": "application/json" }, body: "{}" });
  if (!r.ok) throw new Error("Supabase risponde " + r.status + (r.status === 404 ? " (manca la funzione: eseguire schema25_backup_sistema.sql)" : ""));
  const t = await r.json();
  if (typeof t !== "string" || !t.startsWith("-- BACKUP COMPLETO") || !t.trimEnd().endsWith("-- FINE BACKUP")) throw new Error("file incompleto");
  sysGz = gzipSync(Buffer.from(t)); console.log("Copia completa di sistema:", sysGz.length, "byte");
} catch (e) { console.log("ERRORE copia di sistema:", e.message); process.exitCode = 1; }
try { appZip = execFileSync("git", ["archive", "--format=zip", "HEAD"], { maxBuffer: 500 * 1024 * 1024 }); }
catch (e) { console.log("ERRORE programma dell'app:", String(e.message).slice(0, 200)); process.exitCode = 1; }

async function toDrive() {
const SEC = await gFolder("_Sicurezza", ROOT);
await gUpload(`backup-light-project-${day}.json.gz`, jsonGz, SEC, "application/gzip"); await prune("backup-light-project-", SEC);
if (sysGz) { await gUpload(`sistema-completo-${day}.sql.gz`, sysGz, SEC, "application/gzip"); await prune("sistema-completo-", SEC); }
if (appZip) { await gUpload(`programma-app-${day}.zip`, appZip, SEC, "application/zip"); await prune("programma-app-", SEC); }
/* ---- 2. database completo (struttura, regole, funzioni, utenti) ---- */
for (const [file, nome] of [["/tmp/db-public.sql.gz", "db-public"], ["/tmp/db-sistema.sql.gz", "db-sistema-utenti"]]) {
  if (existsSync(file)) { await gUpload(`${nome}-${day}.sql.gz`, readFileSync(file), SEC, "application/gzip"); console.log("Caricato", nome); await prune(nome + "-", SEC); }
  else console.log("File non presente (salto):", file);
}

/* ---- 3. archivio ordinato come nell'app: Lavori / Tipo / Cliente / Lavoro / (Rapportini, Bolle, Fatture, Preventivi, Foto, Schemi, Altro) ---- */
const T = out.tabelle, byId = (a) => Object.fromEntries((a || []).map((x) => [x.id, x]));
const clientsM = byId(T.clients), jobsM = byId(T.jobs), profM = byId(T.profiles), docsAll = T.documents || [], libAll = T.library || [];
const safe = (x, fb = "Senza nome") => (String(x || "").replace(/[\\/:*?"<>|\r\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80)) || fb;
async function path(parent, ...names) {
  let cur = parent;
  for (const n of names) { const k = cur + "/" + n; if (!fcache.has(k)) fcache.set(k, await gFolder(n, cur)); cur = fcache.get(k); }
  return cur;
}
const fmtDay = (d) => (d || "").slice(0, 10);
const hrs = (m) => (m == null ? "—" : Math.floor(m / 60) + "h " + String(m % 60).padStart(2, "0") + "m");
const hash = (t) => String(t.length) + ":" + [...t].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) | 0, 7);
const TYPE = { privato: "Privati", azienda: "Aziende", comune: "Comuni", condominio: "Condomini" };
const isMag = (j) => !!j && /^\s*(?:📦\s*)?Magazzino/iu.test(j.title || "");
const csvCell = (v) => { if (v == null) return ""; const t = typeof v === "object" ? JSON.stringify(v) : String(v); return /[;"\n\r]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };
const toCsv = (rows, cols) => "﻿" + [cols.join(";"), ...rows.map((r) => cols.map((c) => csvCell(r[c])).join(";"))].join("\r\n");
const allCols = (rows) => [...new Set(rows.flatMap((r) => Object.keys(r)))];

// nomi cartella: se due lavori dello stesso cliente hanno lo stesso titolo, si aggiunge un codice breve
const jobDir = {}; { const seen = {};
  for (const j of Object.values(jobsM)) { const c = clientsM[j.client_id], k = (c ? c.id : "-") + "|" + safe(j.title).toLowerCase(); (seen[k] = seen[k] || []).push(j); }
  for (const arr of Object.values(seen)) for (const j of arr) jobDir[j.id] = safe(j.title) + (arr.length > 1 ? " (" + j.id.slice(0, 4) + ")" : ""); }
const clientDir = (c) => ["Lavori", TYPE[c.category] || "Altri", safe(c.name, "Cliente")];
const jobPath = (jobId) => {
  const j = jobsM[jobId]; if (!j) return ["Documenti senza lavoro"];
  if (isMag(j)) return ["Magazzino", "Ore di lavoro"];
  const c = clientsM[j.client_id];
  const st = j.status === "done" || j.status === "void" ? "Completati" : j.status === "todo" ? "Da fare" : "In corso";
  return c ? [...clientDir(c), st, jobDir[j.id]] : ["Lavori", "Altri", "Senza cliente", st, jobDir[j.id]];
};

/* strumenti Drive */
async function listTagged(kind) {
  const q = `appProperties has { key='kind' and value='${kind}' } and trashed=false`, res = new Map(); let page = "";
  do {
    const r = await (await fetch(`https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&pageSize=1000&fields=nextPageToken,files(id,appProperties)${page ? "&pageToken=" + page : ""}`, { headers: G })).json();
    for (const f of r.files || []) res.set(f.appProperties.id, { id: f.id, v: f.appProperties.v || "" }); page = r.nextPageToken || "";
  } while (page);
  return res;
}
async function gUploadTagged(name, buf, parent, mime, props) {
  const s2 = await fetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable", { method: "POST", headers: { ...G, "Content-Type": "application/json; charset=UTF-8", "X-Upload-Content-Type": mime }, body: JSON.stringify({ name, parents: [parent], appProperties: props }) });
  if (!s2.ok) throw new Error("Drive (avvio) " + (await s2.text()));
  const up = await fetch(s2.headers.get("location"), { method: "PUT", headers: { "Content-Type": mime }, body: buf });
  if (!up.ok) throw new Error("Drive (invio) " + (await up.text()));
}

/* file di testo/CSV: si rifanno solo se cambiano (un file per ogni "id") */
const haveTxt = await listTagged("txt"), haveRep = await listTagged("rep");
let txtNew = 0, txtUp = 0;
async function putText(id, name, names, text, mime = "text/plain") {
  const v = hash(names.join("/") + "|" + name + "|" + text), old = haveTxt.get(id);
  if (old && old.v === v) return;
  const folder = await path(ROOT, ...names);
  if (old) { await fetch(`https://www.googleapis.com/drive/v3/files/${old.id}`, { method: "DELETE", headers: G }); txtUp++; } else txtNew++;
  await gUploadTagged(name, Buffer.from(text, "utf8"), folder, mime, { kind: "txt", id, v });
}

// 3a. rapportini leggibili (si aggiornano se cambiano o se il lavoro cambia cartella)
const comm = T.comments || []; let repNew = 0, repUp = 0;
for (const r of T.reports || []) {
  const j = jobsM[r.job_id], c = j && clientsM[j.client_id], names = [...jobPath(r.job_id), ...(isMag(j) ? [] : ["Rapportini"])];
  const who = [...new Set([r.user_id, ...(r.with_ids || [])])].map((u) => (profM[u] || {}).full_name || "?").join(", ");
  const cm = comm.filter((x) => x.ref_type === "report" && x.ref_id === r.id).sort((a, b) => a.created_at.localeCompare(b.created_at));
  const txt = [`RAPPORTINO del ${fmtDay(r.day)}`, `Cliente: ${c ? c.name : "—"}`, `Lavoro: ${j ? j.title : "—"}`, `Fatto da: ${who}`, `Ore: ${hrs(r.minutes)}`, "", "Lavoro svolto:", r.summary || "—", "",
    "Materiale usato:", ...((r.materials || []).length ? r.materials.map((m) => `- ${m.desc}${m.qty != null ? ": " + m.qty + (m.unit ? " " + m.unit : "") : ""}`) : ["—"]),
    ...(cm.length ? ["", "Commenti:", ...cm.map((x) => `- ${(profM[x.user_id] || {}).full_name || "?"} (${fmtDay(x.created_at)}): ${x.body}`)] : [])].join("\n");
  const v = hash(names.join("/") + "|" + txt), old = haveRep.get(r.id);
  if (old && old.v === v) continue;
  const folder = await path(ROOT, ...names);
  if (old) { await fetch(`https://www.googleapis.com/drive/v3/files/${old.id}`, { method: "DELETE", headers: G }); repUp++; } else repNew++;
  await gUploadTagged(`${fmtDay(r.day)}_${safe((profM[r.user_id] || {}).full_name, "rapportino")}_${r.id.slice(0, 6)}.txt`, Buffer.from(txt, "utf8"), folder, "text/plain", { kind: "rep", id: r.id, v });
}
console.log(`Rapportini: ${(T.reports || []).length} totali, ${repNew} nuovi, ${repUp} aggiornati`);

// 3b. clienti, impianti, schede lavoro, materiali, preventivi
const people = (ids) => (ids || []).map((u) => (profM[u] || {}).full_name || "?").join(", ") || "—";
for (const c of Object.values(clientsM)) {
  if (/^\s*(?:📦\s*)?Magazzino\s*$/iu.test(c.name || "")) continue;
  const lines = [`CLIENTE: ${c.name}`, `Tipo: ${TYPE[c.category] || "Altro / da classificare"}`, c.phone && `Telefono: ${c.phone}`, c.email && `Email: ${c.email}`, c.address && `Indirizzo: ${c.address}`, c.notes && `Note: ${c.notes}`,
    "", "DATI PER LA FATTURA", `Ragione sociale: ${c.billing_name || "—"}`, `P. IVA: ${c.vat_number || "—"}`, `Cod. fiscale: ${c.tax_code || "—"}`, `SDI / PEC: ${c.sdi_pec || "—"}`, `Sede fatturazione: ${c.billing_address || "—"}`].filter((x) => x !== null && x !== undefined && x !== false);
  await putText("cli:" + c.id, "Dati cliente e fatturazione.txt", clientDir(c), lines.join("\n"));
  for (const a of (T.assets || []).filter((x) => x.client_id === c.id)) {
    await putText("ast:" + a.id, safe(a.title, "Impianto") + ".txt", [...clientDir(c), "Impianti"], [`IMPIANTO: ${a.title}`, `Cliente: ${c.name}`, a.address_url && `Indirizzo / IP / link: ${a.address_url}`, a.username && `Utente: ${a.username}`, "(la password non è nel file di testo: è nel backup completo in _Sicurezza)", "", "Note:", a.notes || "—"].filter(Boolean).join("\n"));
  }
}
for (const a of (T.assets || []).filter((x) => !clientsM[x.client_id])) await putText("ast:" + a.id, safe(a.title, "Impianto") + ".txt", ["Lavori", "Altri", "Senza cliente", "Impianti"], [`IMPIANTO: ${a.title}`, a.address_url && `Indirizzo / IP / link: ${a.address_url}`, a.username && `Utente: ${a.username}`, "", a.notes || ""].filter((x) => x !== null && x !== undefined && x !== false).join("\n"));

const KIND = { foto: "Foto", bolla: "Bolle", fattura: "Fatture", preventivo: "Preventivi", schema: "Schemi", scontrino: "Scontrini", altro: "Altro", conformita: "Conformità", contratto: "Contratti", firma: "Firme", rapporto: "Rapporti" };
const STATO = { todo: "Da fare", doing: "In corso", done: "Completato", void: "Annullato" };
for (const j of Object.values(jobsM)) {
  if (isMag(j)) continue;
  const names = jobPath(j.id), c = clientsM[j.client_id], reps = (T.reports || []).filter((r) => r.job_id === j.id), tot = reps.reduce((s, r) => s + (r.minutes || 0), 0);
  const team = (T.job_assignments || []).filter((x) => x.job_id === j.id).map((x) => x.user_id);
  await putText("job:" + j.id, "Scheda lavoro.txt", names, [`LAVORO: ${j.title}`, `Cliente: ${c ? c.name : "—"}`, `Stato: ${STATO[j.status] || j.status || "—"}`, j.address && `Indirizzo: ${j.address}`, `Inizio: ${j.start_at ? j.start_at.slice(0, 16).replace("T", " ") : "—"}`, `Fine: ${j.end_at ? j.end_at.slice(0, 16).replace("T", " ") : "—"}`, `Squadra: ${people(team)}`,
    `Ore totali (dai rapportini): ${hrs(tot)} in ${reps.length} rapportini`, "", "Descrizione:", j.description || "—", "", "Note di cantiere:", j.field_notes || "—"].filter((x) => x !== null && x !== undefined && x !== false).join("\n"));
  const mats = (T.job_materials || []).filter((m) => m.job_id === j.id).sort((a, b) => (a.created_at || "").localeCompare(b.created_at || ""));
  if (mats.length) await putText("mat:" + j.id, "Materiali.csv", names, toCsv(mats.map((m) => ({ Descrizione: m.description, Quantità: m.quantity, Unità: m.unit, Aggiunto: fmtDay(m.created_at), Da: (profM[m.added_by] || {}).full_name || "" })), ["Descrizione", "Quantità", "Unità", "Aggiunto", "Da"]), "text/csv");
}

/* 3b-bis. Riepilogo del lavoro (Excel + PDF) fatto dal backup.
   In corso: si rifà a ogni backup se qualcosa è cambiato. Completato: si fa una volta sola, versione finale, poi non lo tocca più (puoi modificarlo a PC). */
const haveGen = await listTagged("gen"), mimeX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
let genNew = 0, genUp = 0, genKeep = 0;
async function putGen(id, name, names, bytes, mime, final, sig) {
  const old = haveGen.get(id), v = (final ? "final4:" : "prog4:") + hash(names.join("/") + "|" + sig);
  if (old && final && old.v.startsWith("final4:")) { genKeep++; return; }          // versione finale già fatta: non si tocca
  if (old && !final && old.v === v) return;                                       // in corso e uguale: niente
  const folder = await path(ROOT, ...names);
  if (old) { await fetch(`https://www.googleapis.com/drive/v3/files/${old.id}`, { method: "DELETE", headers: G }); genUp++; } else genNew++;
  await gUploadTagged(name, bytes, folder, mime, { kind: "gen", id, v });
}
const hh = (m) => Math.round((m || 0) / 60 * 100) / 100, nmP = (u) => (profM[u] || {}).full_name || "?", n2 = (x) => Math.round(Number(x) * 100) / 100;
const co0 = (T.companies || [])[0] || {};
let APPDIR = null;
try {
  mkdirSync("/tmp/jobfiles", { recursive: true }); writeFileSync("/tmp/dump.json", JSON.stringify(out));
  console.log(execFileSync("python3", [new URL("./jobfiles.py", import.meta.url).pathname, "/tmp/dump.json", "/tmp/jobfiles"], { encoding: "utf8", timeout: 900000 }).trim()); APPDIR = "/tmp/jobfiles";
} catch (e) { console.log("Excel e PDF dell'app non riusciti, uso quelli semplici:", String(e.message || e).slice(0, 300)); }
const fromApp = (id, ext) => { const p = `${APPDIR}/${id}.${ext}`; return APPDIR && existsSync(p) ? readFileSync(p) : null; };
for (const j of Object.values(jobsM)) {
  if (isMag(j) || j.status === "void") continue;
  const names = jobPath(j.id), c = clientsM[j.client_id] || {}, final = j.status === "done";
  const reps = (T.reports || []).filter((r) => r.job_id === j.id).sort((a, b) => String(a.day).localeCompare(String(b.day)));
  const mats = (T.job_materials || []).filter((m) => m.job_id === j.id), docsJ = docsAll.filter((d) => d.job_id === j.id).sort((a, b) => String(a.doc_date || a.created_at).localeCompare(String(b.doc_date || b.created_at)));
  const team = (T.job_assignments || []).filter((x) => x.job_id === j.id).map((x) => nmP(x.user_id)).join(", ");
  const tot = reps.reduce((s, r) => s + (r.minutes || 0), 0), per = {};
  for (const r of reps) if (r.minutes != null) for (const u of (r.with_ids && r.with_ids.length ? r.with_ids : [r.user_id])) per[u] = (per[u] || 0) + r.minutes;
  const matMap = {}; const addM = (d, q, u) => { const k = String(d || "").trim().toLowerCase(); if (!k) return; const e = matMap[k] = matMap[k] || { d: String(d).trim(), q: 0, has: false, u: u || "" }; if (q != null && q !== "" && !isNaN(Number(q))) { e.q += Number(q); e.has = true; } if (!e.u && u) e.u = u; };
  for (const m of mats) addM(m.description, m.quantity, m.unit);
  for (const r of reps) for (const m of (Array.isArray(r.materials) ? r.materials : [])) addM(m.desc, m.qty, m.unit);
  const matList = Object.values(matMap).sort((a, b) => a.d.localeCompare(b.d));
  const inv = (T.invoices || []).filter((i) => i.job_id === j.id), qts = (T.quotes || []).filter((q) => q.job_id === j.id);
  const spese = docsJ.filter((d) => ["fattura", "scontrino"].includes(d.kind) && d.amount != null).reduce((x, d) => x + Number(d.amount), 0);
  const ric = inv.filter((i) => i.direction === "emessa").reduce((x, i) => x + Number(i.total || 0), 0);
  const kvs = [["Lavoro", j.title || ""], ["Stato", STATO[j.status] || j.status || ""], ["Cliente", c.name || ""], ["Telefono cliente", c.phone || ""], ["Email cliente", c.email || ""], ["Indirizzo cliente", c.address || ""], ["Indirizzo del lavoro", j.address || ""],
    ["Inizio", fmtDay(j.start_at)], ["Fine", fmtDay(j.end_at)], ["Assegnato a", team], ["Ore totali", hrs(tot)], ["Rapportini", String(reps.length)], ["Descrizione", String(j.description || "").split("\n").filter((l) => !/DA TORNARE|MANCA:/.test(l)).join("\n").trim()], ["Note dal cantiere", j.field_notes || ""],
    ["Spese documentate (fatture e scontrini) €", n2(spese)], ["Fatturato al cliente €", n2(ric)]];
  const KN = (k) => KIND[k] || k || "";
  const sh = [{ name: "Riepilogo", rows: [["Riepilogo lavoro", ""], ...kvs] },
    { name: "Ore per persona", rows: [["Chi", "Ore"], ...Object.entries(per).sort((a, b) => b[1] - a[1]).map(([u, m]) => [nmP(u), hh(m)]), ["Totale", hh(tot)]], boldRows: [Object.keys(per).length + 1] },
    { name: "Rapportini", rows: [["Data", "Chi", "Con", "Ore", "Lavori eseguiti", "Materiale usato"], ...reps.map((r) => [fmtDay(r.day), nmP(r.user_id), (r.with_ids || []).map(nmP).join(", "), r.minutes != null ? hh(r.minutes) : "non inserite", r.summary || "", (Array.isArray(r.materials) ? r.materials : []).map((m) => m.desc + (m.qty != null ? " – " + m.qty + (m.unit ? " " + m.unit : "") : "")).join("; ")])] },
    { name: "Materiale totale", rows: [["Materiale", "Quantità", "Unità"], ...matList.map((m) => [m.d, m.has ? n2(m.q) : "", m.u])] },
    { name: "Documenti e foto", rows: [["Data", "Tipo", "Nome", "Cliente / fornitore", "Numero", "Importo €", "Caricato il"], ...docsJ.map((d) => [fmtDay(d.doc_date || d.created_at), KN(d.kind), d.title || d.file_name || "", d.counterparty || "", d.doc_number || "", d.amount != null ? Number(d.amount) : "", fmtDay(d.created_at)])] }];
  if (inv.length) sh.push({ name: "Fatture", rows: [["Numero", "Data", "Scadenza", "Tipo", "Cliente / fornitore", "Totale €", "Pagata"], ...inv.map((i) => [i.number || "", fmtDay(i.doc_date), fmtDay(i.due_date), i.direction === "emessa" ? "Emessa" : "Ricevuta", i.counterparty || "", n2(i.total || 0), i.paid ? "Sì" : "No"])] });
  if (qts.length) sh.push({ name: "Preventivi", rows: [["Numero", "Data", "Stato", "Titolo", "Note"], ...qts.map((q) => [q.number || "", fmtDay(q.quote_date), q.status || "", q.title || "", q.notes || ""])] });
  const blocks = [{ title: String(j.title || "Lavoro").replace(/^🚨\s*/u, "") }, { kv: kvs.filter((k) => k[1] !== "" && !/€$/.test(k[0])) },
    { h: "Ore per persona" }, { li: Object.entries(per).sort((a, b) => b[1] - a[1]).map(([u, m]) => "• " + nmP(u) + ": " + hrs(m)).join("\n") || "Nessuna ora inserita." },
    { h: "Rapportini" }, { li: reps.map((r) => fmtDay(r.day) + " — " + nmP(r.user_id) + (r.minutes != null ? " — " + hrs(r.minutes) : " — ore non inserite") + ":\n" + String(r.summary || "—").split("\n").map((x) => x.trim()).filter(Boolean).map((x) => (/^•/.test(x) ? x : "• " + x)).join("\n")).join("\n") || "Nessun rapportino." },
    { h: "Materiale totale" }, { li: matList.map((m) => "• " + m.d + (m.has ? ": " + n2(m.q) + (m.u ? " " + m.u : "") : "")).join("\n") || "Nessun materiale." }];
  if (docsJ.length) blocks.push({ h: "Documenti e foto" }, { li: docsJ.map((d) => "• " + fmtDay(d.doc_date || d.created_at) + " · " + KN(d.kind) + (d.counterparty ? " · " + d.counterparty : "") + (d.amount != null ? " · € " + n2(d.amount) : "")).join("\n") });
  const sig = JSON.stringify(["app-excel-2fogli", sh, blocks]);
  const head = [co0.name || "", [co0.vat_number ? "P.IVA " + co0.vat_number : "", co0.address || ""].filter(Boolean).join(" · "), final ? "Versione finale, lavoro completato" : "Aggiornato il " + day + " (si aggiorna a ogni backup finché il lavoro è in corso)"];
  const xb = fromApp(j.id, "xlsx") || Buffer.from(await (await buildXlsx(sh)).arrayBuffer()), pb = fromApp(j.id, "pdf") || buildPdf(blocks, head);
  await putGen("gx:" + j.id, "Riepilogo lavoro.xlsx", names, xb, mimeX, final, sig);
  await putGen("gp:" + j.id, "Riepilogo lavoro.pdf", names, pb, "application/pdf", final, sig);
}
console.log(`Riepilogo lavori (Excel e PDF): ${genNew} nuovi, ${genUp} aggiornati, ${genKeep} completati lasciati com'erano`);

for (const q of T.quotes || []) {
  const j = jobsM[q.job_id], c = clientsM[q.client_id] || (j && clientsM[j.client_id]);
  const names = j && !isMag(j) ? [...jobPath(j.id), "Preventivi"] : c ? [...clientDir(c), "Preventivi"] : ["Documenti senza lavoro", "Preventivi"];
  const items = Array.isArray(q.items) ? q.items : [];
  await putText("qt:" + q.id, `Preventivo ${safe(q.number || q.id.slice(0, 6))} ${safe(q.title, "")}`.trim() + ".txt", names, [`PREVENTIVO ${q.number || ""} ${q.title || ""}`.trim(), `Cliente: ${c ? c.name : "—"}`, `Data: ${q.quote_date || "—"}   Valido fino: ${q.valid_until || "—"}   Stato: ${q.status || "—"}`, `IVA: ${q.vat_rate ?? "—"}%   Sconto: ${q.discount ?? 0}   Pagamento: ${q.payment || "—"}`, "", "Voci:", ...(items.length ? items.map((x) => "- " + Object.values(x).filter((v) => v !== null && v !== "" && typeof v !== "object").join(" | ")) : ["—"]), "", "Note:", q.notes || "—", "", "(dati completi in JSON)", JSON.stringify(q)].join("\n"));
}

// 3c. Magazzino per categoria + ore
const STK = [["Cavi e fili", /cav[oi]|fg1|fg16|fs17|h07|n07|friarel|cordina|filo|treccia|ftp|utp|coax|rg\d/i], ["Quadri e protezioni", /interr|inerr|diff|magnet|salvavita|sezionat|spd|scaricat|contattor|rel[eè]|quadro|centralino|portella|telaio|modulo din|fusibil|barra/i], ["Prese e interruttori", /pres[ae]|spin[ae]|deviator|pulsant|placca|supporto|frutto|comando|dimmer|serie civile|vimar|bticino/i], ["Scatole e cassette", /cassett|scatol|contenit|derivaz|pozzett|custodia|armadio|box/i], ["Fissaggi, tubi e nastri", /graffett|fascett|nastro|tass|vite|viti|tub[oi]|guaina|canal|cana[lp]|morsett|capicorda|dispersor|collar|staffa|tassell|isol/i], ["Illuminazione", /lamp|led|faretto|plafon|proiettor|luce|illumin|emergenza/i], ["Domotica e termostati", /termostat|sonda|sensore|came|bticino my|shelly|ripetitor|router|domot|attuator|centralina|telecom|citofon|video/i]];
const stkCat = (r) => { const t = [r.description, r.code].join(" "); for (const [n, re] of STK) if (re.test(t)) return n; return "Altro"; };
const byCat = {}; for (const r of T.stock || []) (byCat[stkCat(r)] = byCat[stkCat(r)] || []).push(r);
for (const [cat, rows] of Object.entries(byCat)) await putText("stk:" + cat, `Articoli ${cat}.csv`, ["Magazzino", cat], toCsv(rows.map((r) => ({ Codice: r.code, Descrizione: r.description, Quantità: r.quantity, Unità: r.unit, Dove: r.location, Note: r.note, Aggiornato: fmtDay(r.updated_at) })), ["Codice", "Descrizione", "Quantità", "Unità", "Dove", "Note", "Aggiornato"]), "text/csv");
const magRep = (T.reports || []).filter((r) => isMag(jobsM[r.job_id]));
if (magRep.length) await putText("mag:ore", "Ore magazzino.csv", ["Magazzino", "Ore di lavoro"], toCsv(magRep.sort((a, b) => (a.day || "").localeCompare(b.day || "")).map((r) => ({ Giorno: r.day, Ore: hrs(r.minutes), Minuti: r.minutes, Chi: people([r.user_id, ...(r.with_ids || [])]), Lavoro: r.summary })), ["Giorno", "Ore", "Minuti", "Chi", "Lavoro"]), "text/csv");

// 3d. elenco biblioteca + dati delle altre sezioni (un file ciascuna)
if (libAll.length) await putText("lib:elenco", "Elenco schede.csv", ["Biblioteca"], toCsv(libAll.map((l) => ({ Categoria: l.category, Marca: l.brand, Modello: l.model, Titolo: l.title, Link: l.url, File: l.file_name, Note: l.note })), ["Categoria", "Marca", "Modello", "Titolo", "Link", "File", "Note"]), "text/csv");
const SEZ = { vehicles: "Mezzi", vehicle_deadlines: "Mezzi - scadenze", km_log: "Mezzi - chilometri", expenses: "Spese", leave_requests: "Ferie e permessi", warranties: "Garanzie e manutenzioni", chat_messages: "Chat", time_entries: "Ore e presenze", posts: "Bacheca", comments: "Commenti", invoices: "Fatture emesse", checklists: "Modelli checklist", sigle: "Sigle schemi" };
for (const [t, nome] of Object.entries(SEZ)) { const rows = T[t] || []; if (rows.length) await putText("tab:" + t, nome + ".csv", ["Altri dati"], toCsv(rows, allCols(rows)), "text/csv"); }
console.log(`Testi e tabelle: ${txtNew} nuovi, ${txtUp} aggiornati`);

// 3e. foto e documenti: ogni file va nella cartella giusta; se è già su Drive ma in un altro posto viene spostato (mai duplicato)
const haveDoc = await listTagged("doc"), haveOther = await listTagged("other"), used = new Set();
let nuovi = 0, spostati = 0, errori = 0;
async function copyFile(storagePath, name, folderId, props, bucket = BUCKET) {
  const r = await fetch(`${URL_}/storage/v1/object/${bucket}/${storagePath.split("/").map(encodeURIComponent).join("/")}`, { headers: SB });
  if (!r.ok) throw new Error("download " + r.status);
  await gUploadTagged(name, Buffer.from(await r.arrayBuffer()), folderId, r.headers.get("content-type") || "application/octet-stream", props);
}
async function moveFile(have, name, folderId, props) {
  const cur = await (await fetch(`https://www.googleapis.com/drive/v3/files/${have.id}?fields=parents`, { headers: G })).json();
  const rm = (cur.parents || []).filter((p) => p !== folderId).join(",");
  const r = await fetch(`https://www.googleapis.com/drive/v3/files/${have.id}?addParents=${folderId}${rm ? "&removeParents=" + rm : ""}&fields=id`, { method: "PATCH", headers: { ...G, "Content-Type": "application/json" }, body: JSON.stringify({ name, appProperties: props }) });
  if (!r.ok) throw new Error("spostamento " + (await r.text()));
}
async function place(map, kind, id, storagePath, name, names, bucket = BUCKET) {
  const key = names.join("/"), have = map.get(id), props = { kind, id, v: key };
  if (have && have.v === key) return;
  const folder = await path(ROOT, ...names);
  if (have) { await moveFile(have, name, folder, props); spostati++; } else { await copyFile(storagePath, name, folder, props, bucket); nuovi++; }
}
const docSplit = (d) => Array.isArray(d.items) && d.items.filter((x) => x && x.desc).length > 0 && d.items.filter((x) => x && x.desc).every((x) => x.moved);
for (const d of docsAll) {
  if (!d.file_path) continue; used.add(d.file_path);
  try {
    const kn = KIND[d.kind] || "Altro", j = jobsM[d.job_id];
    let names;
    if (j && !isMag(j)) names = [...jobPath(j.id), kn];
    else if (d.kind === "bolla" || d.kind === "scontrino") names = docSplit(d) ? ["Documenti senza lavoro", "Bolle divise tra più lavori", safe(d.counterparty, "Senza negozio")] : ["Magazzino", kn, safe(d.counterparty, "Senza negozio")];
    else if (d.kind === "fattura") names = ["Documenti senza lavoro", kn, safe(d.counterparty, "Senza negozio")];
    else names = ["Documenti senza lavoro", kn];
    const ext = ((d.file_name || d.file_path).match(/\.[A-Za-z0-9]{2,5}$/) || [""])[0];
    const nm = `${fmtDay(d.doc_date || d.created_at)}_${kn}_${safe([d.counterparty, d.doc_number].filter(Boolean).join(" ") || d.title || (d.file_name || "").replace(/\.[A-Za-z0-9]{2,5}$/, ""), "file")}_${d.id.slice(0, 6)}${ext}`;
    await place(haveDoc, "doc", d.id, d.file_path, nm, names);
  } catch (e) { errori++; console.log("File non copiato:", d.file_path, e.message); }
}
// file dell'archivio che non sono documenti: biblioteca (categoria / marca) e altri file
async function listObjects(prefix = "", bucket = BUCKET) {
  const res = [];
  for (let off = 0; ; off += 1000) {
    const r = await fetch(`${URL_}/storage/v1/object/list/${bucket}`, { method: "POST", headers: { ...SB, "Content-Type": "application/json" }, body: JSON.stringify({ prefix, limit: 1000, offset: off }) });
    if (!r.ok) { console.log("Archivio non leggibile:", r.status); return res; }
    const items = await r.json();
    for (const it of items) { if (it.id) res.push(prefix + it.name); else res.push(...(await listObjects(prefix + it.name + "/", bucket))); }
    if (items.length < 1000) break;
  }
  return res;
}
const objs = await listObjects();
for (const p of objs) {
  if (used.has(p) || /(^|\/)logo_|sites\.json$/.test(p)) continue;
  const lib = libAll.find((l) => l.file_path === p);
  try {
    if (lib) await place(haveOther, "other", p, p, "Libreria_" + safe(lib.title) + "_" + p.slice(-12).replaceAll("/", "_"), ["Biblioteca", safe(lib.category, "Altro"), safe(lib.brand, "Senza marca")]);
    else await place(haveOther, "other", p, p, p.replaceAll("/", "__"), ["Altri file"]);
  } catch (e) { errori++; console.log("File non copiato:", p, e.message); }
}
// foto originali, prima della scansione
for (const p of await listObjects("", "originali")) {
  try { await place(haveOther, "other", "originali:" + p, p, p.replaceAll("/", "__"), ["Altri file", "Originali"], "originali"); }
  catch (e) { errori++; console.log("Originale non copiato:", p, e.message); }
}
console.log(`File: ${docsAll.length} documenti, ${nuovi} nuovi, ${spostati} spostati nella cartella giusta, ${errori} errori`);
if (errori) process.exitCode = 1;

/* pulizia: cartelle vuote dentro "Lavori" (restano quando un lavoro cambia stato o nome) -> cestino di Drive, recuperabili per 30 giorni */
{
  const lavId = await path(ROOT, "Lavori"), FOLD = "application/vnd.google-apps.folder"; let trashed = 0;
  for (let pass = 0; pass < 5; pass++) {
    const all = []; const walk = async (id, depth) => { for (const f of await gList(`'${id}' in parents and mimeType='${FOLD}' and trashed=false`)) { all.push({ ...f, parent: id, depth }); await walk(f.id, depth + 1); } };
    await walk(lavId, 0);
    let n = 0;
    for (const f of all.filter((x) => x.depth >= 1).sort((a, b) => b.depth - a.depth)) {
      if ((await gList(`'${f.id}' in parents and trashed=false`)).length) continue;
      const r = await fetch(`https://www.googleapis.com/drive/v3/files/${f.id}`, { method: "PATCH", headers: { ...G, "Content-Type": "application/json" }, body: JSON.stringify({ trashed: true }) });
      if (r.ok) { n++; trashed++; console.log("Cartella vuota nel cestino:", f.name); }
    }
    if (!n) break;
  }
  fcache.clear(); if (trashed) console.log(`Pulizia: ${trashed} cartelle vuote messe nel cestino`);
}

}
for (const n of DESTS) { console.log("=== Destinazione Drive:", n || "account principale"); await login(n); await toDrive(); }
