// Risposte rapide senza IA: agenda, ore, lavori, clienti, materiali, rapportini mancanti, prezzi saliti, "dimentica".
// Regola privacy: le ore degli altri le vede solo il titolare (role "owner"); gli altri vedono solo le proprie.
// deno-lint-ignore-file no-explicit-any
import { keyOf } from "./price.ts";

const norm = (v: unknown) => String(v ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const words = (v: unknown) => norm(v).match(/[a-z0-9]+/g) || [];
const ROME = "Europe/Rome";
const rd = (iso: string | null) => (iso ? new Intl.DateTimeFormat("sv-SE", { timeZone: ROME }).format(new Date(iso)) : "");
const rt = (iso: string | null) => (iso ? new Intl.DateTimeFormat("it-IT", { timeZone: ROME, hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(iso)) : "");
const addDays = (y: string, n: number) => { const x = new Date(y + "T12:00:00Z"); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const DOW = ["domenica", "lunedì", "martedì", "mercoledì", "giovedì", "venerdì", "sabato"];
const MONTHS = ["gennaio", "febbraio", "marzo", "aprile", "maggio", "giugno", "luglio", "agosto", "settembre", "ottobre", "novembre", "dicembre"];
const dow = (y: string) => new Date(y + "T12:00:00Z").getUTCDay();
const dayName = (y: string) => `${DOW[dow(y)]} ${Number(y.slice(8, 10))} ${MONTHS[Number(y.slice(5, 7)) - 1]}`;
const hm = (m: number) => `${Math.floor(m / 60)}h${String(m % 60).padStart(2, "0")}`;
const pad = (n: number) => String(n).padStart(2, "0");
const eur = (n: number) => n.toLocaleString("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const cap = (v: string) => v.charAt(0).toUpperCase() + v.slice(1);
const STATUS: Record<string, string> = { doing: "in corso", todo: "da fare", done: "finito" };
const STOP = new Set("di del dello della dei delle da il lo la le un una per con a al alla ai in su sul sulla e ho hai ha che chi cosa come dove quando quanto quante quanti mi mio mia miei mie suo sua dimmi dammi fammi vedere sai puoi lavoro lavori cliente clienti telefono numero email mail indirizzo dati materiale materiali ore oggi ieri domani settimana mese anno scorsa scorso questa questo ultimi ultimo giorni giorno tutti tutte tutto agenda mostra elenco lista quali quale".split(" "));

function findDay(t: string, today: string): string | null {
  if (/\bdopodomani\b/.test(t)) return addDays(today, 2);
  if (/\bieri l altro\b|\bieri laltro\b/.test(t)) return addDays(today, -2);
  if (/\bieri\b/.test(t)) return addDays(today, -1);
  if (/\bdomani\b/.test(t)) return addDays(today, 1);
  if (/\boggi\b/.test(t)) return today;
  const m = t.match(new RegExp(`\\b(\\d{1,2})\\s*(${MONTHS.map(norm).join("|")})(?:\\s+(\\d{4}))?`));
  if (m) { const mo = MONTHS.map(norm).indexOf(m[2]) + 1; let y = m[3] ? Number(m[3]) : Number(today.slice(0, 4)); let s = `${y}-${pad(mo)}-${pad(Number(m[1]))}`; if (!m[3] && s < addDays(today, -200)) s = `${y + 1}-${pad(mo)}-${pad(Number(m[1]))}`; return s; }
  const m2 = t.match(/\b(\d{1,2})[\/.](\d{1,2})(?:[\/.](\d{2,4}))?\b/);
  if (m2) { let y = m2[3] ? Number(m2[3]) : Number(today.slice(0, 4)); if (y < 100) y += 2000; return `${y}-${pad(Number(m2[2]))}-${pad(Number(m2[1]))}`; }
  const names = ["domenica", "lunedi", "martedi", "mercoledi", "giovedi", "venerdi", "sabato"];
  for (let i = 0; i < 7; i++) if (new RegExp(`\\b${names[i]}\\b`).test(t)) { for (let k = 0; k < 7; k++) { const dd = addDays(today, k); if (dow(dd) === i) return dd; } }
  return null;
}
// periodo per le ore: [dal, al, etichetta]
function findPeriod(t: string, today: string): [string, string, string] {
  const d0 = dow(today), mon = addDays(today, -((d0 + 6) % 7));
  const mm = t.match(/ultim[ie]\s+(\d+)\s+giorn/); if (mm) return [addDays(today, -(Number(mm[1]) - 1)), today, `ultimi ${mm[1]} giorni`];
  if (/settimana scorsa|scorsa settimana/.test(t)) return [addDays(mon, -7), addDays(mon, -1), "settimana scorsa"];
  if (/questa settimana|settimana/.test(t)) return [mon, today, "questa settimana"];
  if (/mese scorso|scorso mese/.test(t)) { const y = Number(today.slice(0, 4)), mo = Number(today.slice(5, 7)); const py = mo === 1 ? y - 1 : y, pm = mo === 1 ? 12 : mo - 1; const last = new Date(Date.UTC(py, pm, 0)).getUTCDate(); return [`${py}-${pad(pm)}-01`, `${py}-${pad(pm)}-${pad(last)}`, `${MONTHS[pm - 1]} ${py}`]; }
  if (/quest anno|quest'anno|questanno/.test(t)) return [today.slice(0, 4) + "-01-01", today, "quest'anno"];
  for (let i = 0; i < 12; i++) if (new RegExp(`\\b${norm(MONTHS[i])}\\b`).test(t) && !/\b\d{1,2}\s+(gennaio|febbraio|marzo|aprile|maggio|giugno|luglio|agosto|settembre|ottobre|novembre|dicembre)/.test(t)) { let y = Number(today.slice(0, 4)); if (i + 1 > Number(today.slice(5, 7))) y--; const last = new Date(Date.UTC(y, i + 1, 0)).getUTCDate(); return [`${y}-${pad(i + 1)}-01`, `${y}-${pad(i + 1)}-${pad(last)}`, `${MONTHS[i]} ${y}`]; }
  const dd = findDay(t, today);
  if (dd) return [dd, dd, /\boggi\b/.test(t) ? "oggi" : dayName(dd)];
  if (/\bmese\b/.test(t)) return [today.slice(0, 8) + "01", today, "questo mese"];
  return [mon, today, "questa settimana"];
}
// trova nell'elenco l'elemento il cui nome compare nel testo (almeno una parola utile in comune)
function findIn<T extends Record<string, any>>(list: T[], key: string, t: string): { item: T | null; many: T[] } {
  const tw = new Set(words(t).filter((w) => w.length >= 3 && !STOP.has(w)));
  const sc: [T, number][] = [];
  for (const it of list) {
    const iw = words(it[key]).filter((w) => w.length >= 3 && !["srl", "spa", "snc", "sas", "via", "del", "dei", "ditta", "studio", "impianto"].includes(w));
    const hit = iw.filter((w) => tw.has(w) || [...tw].some((x) => x.length >= 4 && w.length >= 4 && (x.startsWith(w) || w.startsWith(x)))).length;
    if (hit) sc.push([it, hit / Math.max(1, Math.min(iw.length, 3)) + hit]);
  }
  if (!sc.length) return { item: null, many: [] };
  sc.sort((a, b) => b[1] - a[1]);
  const top = sc.filter((x) => x[1] === sc[0][1]);
  return { item: top.length === 1 ? top[0][0] : null, many: top.map((x) => x[0]).slice(0, 5) };
}

export async function fastAnswer(sb: any, p: any, chat: number, full: boolean, text: string, today: string): Promise<string | null> {
  const t = norm(text).replace(/['’]/g, " ").replace(/\s+/g, " ").trim();
  if (!t || t.length > 300) return null;
  const co = p.company_id, owner = p.role === "owner";
  const get = async (tb: string, cols: string, f?: (q: any) => any) => { let q = sb.from(tb).select(cols).eq("company_id", co); if (f) q = f(q); const r = await q; return (r.data || []) as any[]; };
  const team = async () => await get("profiles", "id, full_name, role, status");
  const first = (n: string) => String(n || "").split(" ")[0];

  // ---- dimentica un insegnamento
  const fg = t.match(/^(?:dimentica|togli|cancella|elimina)\s+(?:che\s+|il sinonimo\s+|l insegnamento\s+)?(.{2,60}?)(?:\s*(?:=|e|vuol dire|significa|sono)\s+.{2,80})?$/);
  if (fg) {
    if (!full) return "Posso togliere un insegnamento solo se hai l'accesso completo.";
    const key = norm(fg[1]).replace(/^(cosa vuol dire|cos e)\s+/, "").trim();
    const { data } = await sb.from("telegram_rules").select("id, body").eq("company_id", co).eq("scope", "azienda").ilike("body", "SINONIMO:%").limit(500);
    const hit = key.length < 3 ? [] : (data || []).filter((r: any) => { const m = String(r.body).match(/^SINONIMO:\s*(.+?)\s*=\s*(.+)$/i); return m && (norm(m[1]) === key || norm(m[2]) === key || (key.length >= 5 && norm(m[1]).includes(key))); });
    if (!hit.length) return null;
    for (const r of hit) await sb.from("telegram_rules").delete().eq("id", r.id).eq("company_id", co);
    return `Fatto, ho dimenticato: ${hit.map((r: any) => String(r.body).replace(/^SINONIMO:\s*/i, "")).join("; ")}.`;
  }

  // ---- ore lavorate (privacy: gli altri solo il titolare)
  if (/\bore\b|ha lavorato|ho lavorato|hanno lavorato|quanto lavor/.test(t) && !/\bore\s+\d|alle ore|che ore/.test(t)) {
    const tm = await team();
    const named = tm.filter((x: any) => x.status === "active" && words(x.full_name).some((w) => w.length >= 3 && words(t).includes(w)));
    const everyone = /\b(tutti|squadra|ognuno|dipendenti|colleghi|ciascuno)\b/.test(t);
    const mine = !named.length && !everyone || /\b(mie|mio|ho lavorato|io)\b/.test(t) && !named.length;
    const targets = everyone && !named.length ? tm.filter((x: any) => x.status === "active") : mine ? tm.filter((x: any) => x.id === p.id) : named;
    if (targets.some((x: any) => x.id !== p.id) && !owner) {
      const o = tm.find((x: any) => x.role === "owner");
      return `Le ore degli altri le può vedere solo ${o ? first(o.full_name) : "il titolare"}. Posso dirti le tue: scrivi "le mie ore".`;
    }
    const [from, to, label] = findPeriod(t, today);
    const reps = await get("reports", "user_id, day, minutes, job_id", (q) => q.gte("day", from).lte("day", to).in("user_id", targets.map((x: any) => x.id)).limit(2000));
    const jobs = await get("jobs", "id, title", (q) => q.limit(1000)); const jt = new Map(jobs.map((j: any) => [j.id, j.title]));
    const out: string[] = [];
    if (targets.length === 1) {
      const me = targets[0], rs = reps.filter((r) => r.user_id === me.id).sort((a, b) => (a.day < b.day ? -1 : 1));
      const tot = rs.reduce((a, r) => a + (Number(r.minutes) || 0), 0);
      out.push(`${me.id === p.id ? "Le tue ore" : "Ore di " + first(me.full_name)} · ${label}`);
      if (!rs.length) out.push("", "Non trovo rapportini in questo periodo.");
      const byDay = new Map<string, any[]>(); for (const r of rs) byDay.set(r.day, [...(byDay.get(r.day) || []), r]);
      for (const [dd, ls] of [...byDay].slice(-31)) out.push("", `${dayName(dd)}: ${hm(ls.reduce((a, r) => a + (Number(r.minutes) || 0), 0))}`, ...ls.map((r) => `  ${jt.get(r.job_id) || "senza lavoro"}${r.minutes ? " · " + hm(Number(r.minutes)) : " · ore non scritte"}`));
      if (rs.length) out.push("", `Totale: ${hm(tot)} su ${byDay.size} ${byDay.size === 1 ? "giorno" : "giorni"}.`);
      if (rs.some((r) => !r.minutes)) out.push("Alcuni rapportini non hanno le ore scritte, quindi il totale può essere più alto.");
    } else {
      out.push(`Ore della squadra · ${label}`, "");
      for (const x of targets) { const tot = reps.filter((r) => r.user_id === x.id).reduce((a, r) => a + (Number(r.minutes) || 0), 0); out.push(`${x.full_name}: ${tot ? hm(tot) : "nessuna ora scritta"}`); }
    }
    return out.join("\n");
  }

  // ---- rapportini mancanti
  if (/rapportin\w*/.test(t) && /(mancant|non ha|non hanno|chi non|manca|senza)/.test(t) && full) {
    const days = [today, addDays(today, -1)], tm = (await team()).filter((x: any) => x.status === "active" && x.role !== "owner");
    const reps = await get("reports", "user_id, day", (q) => q.in("day", days).limit(500));
    const lines: string[] = [];
    for (const dd of days) { const miss = tm.filter((x: any) => !reps.some((r) => r.day === dd && r.user_id === x.id)); lines.push(`${dayName(dd)}: ${miss.length ? "manca " + miss.map((x: any) => first(x.full_name)).join(", ") : "tutti hanno fatto il rapportino"}`); }
    return "Rapportini\n\n" + lines.join("\n");
  }

  // ---- prezzi saliti
  if (/(salit|aumentat|rincar|scesi|calat|variat)/.test(t) && /(prezz|cost|material|articol|cavi|tubi)/.test(t) && full) {
    const docs = await get("documents", "doc_date, created_at, counterparty, items", (q) => q.in("kind", ["bolla", "fattura", "scontrino", "preventivo"]).not("items", "is", null).limit(4000));
    const cut = addDays(today, -60), cut2 = addDays(today, -120);
    const agg = new Map<string, { desc: string; unit: string; a: number[]; b: number[] }>();
    for (const d of docs) { const day = String(d.doc_date || d.created_at || "").slice(0, 10); if (day < cut2) continue; for (const it of Array.isArray(d.items) ? d.items : []) { const pr = Number(it?.price), q = Number(it?.qty); const pu = isFinite(pr) && pr > 0 ? pr : (Number(it?.total) > 0 && q > 0 ? Number(it.total) / q : NaN); if (!isFinite(pu) || !it?.desc) continue; const k = keyOf(it.desc) + "|" + String(it.unit || "").toLowerCase(); const e = agg.get(k) || { desc: String(it.desc).slice(0, 60), unit: String(it.unit || ""), a: [], b: [] }; (day >= cut ? e.a : e.b).push(pu); agg.set(k, e); } }
    const rows = [...agg.values()].filter((e) => e.a.length && e.b.length).map((e) => { const a = e.a.reduce((x, y) => x + y, 0) / e.a.length, b = e.b.reduce((x, y) => x + y, 0) / e.b.length; return { ...e, a, b, pc: ((a - b) / b) * 100 }; }).filter((e) => Math.abs(e.pc) >= 5).sort((x, y) => Math.abs(y.pc) - Math.abs(x.pc)).slice(0, 8);
    if (!rows.length) return "Negli ultimi 2 mesi non vedo articoli con il prezzo cambiato di almeno il 5% rispetto ai 2 mesi prima (o non ci sono abbastanza prezzi scritti sulle bolle).";
    return "Prezzi cambiati (ultimi 2 mesi contro i 2 mesi prima)\n\n" + rows.map((e) => `${e.pc > 0 ? "▲" : "▼"} ${e.desc}\n${eur(e.b)} → ${eur(e.a)} €${e.unit ? " / " + e.unit : ""} (${e.pc > 0 ? "+" : ""}${e.pc.toFixed(0)}%)`).join("\n\n");
  }

  // ---- agenda: oggi, domani, settimana, giorno
  if (/(cosa c e|che c e|agenda|chi lavora|dove lavor|riassumi i lavori|programma|impegni)|^(la |questa )?settimana$/.test(t) && !/prezz|cost/.test(t)) {
    const d0 = findDay(t, today);
    let list: string[];
    if (/settimana/.test(t) && !d0) { const mon = addDays(today, -((dow(today) + 6) % 7)); list = Array.from({ length: 7 }, (_, i) => addDays(mon, i)); } else list = [d0 || today];
    const [jobs, asg, cli, tm, leaves, rem] = await Promise.all([
      get("jobs", "id, client_id, title, address, start_at, end_at, status", (q) => q.neq("status", "done").limit(800)),
      sb.from("job_assignments").select("job_id, user_id").limit(3000).then((r: any) => r.data || []),
      get("clients", "id, name", (q) => q.limit(2000)), team(),
      get("leave_requests", "user_id, kind, from_date, to_date, status", (q) => q.lte("from_date", list[list.length - 1]).gte("to_date", list[0]).limit(200)),
      sb.from("reminders").select("body, remind_at").eq("chat_id", chat).gte("remind_at", new Date(Date.parse(list[0] + "T00:00:00Z") - 7200000).toISOString()).lte("remind_at", new Date(Date.parse(list[list.length - 1] + "T23:59:59Z") + 7200000).toISOString()).limit(50).then((r: any) => r.data || []),
    ]);
    const cn = new Map(cli.map((c: any) => [c.id, c.name])), nm = new Map(tm.map((x: any) => [x.id, first(x.full_name)]));
    const out: string[] = [];
    for (const dd of list) {
      const js = jobs.filter((j) => { const s = rd(j.start_at), e = rd(j.end_at) || s; return s && s <= dd && dd <= (e < s ? s : e); }).sort((a, b) => String(a.start_at).localeCompare(String(b.start_at)));
      const lv = leaves.filter((l) => l.from_date <= dd && dd <= l.to_date && l.status !== "rejected" && l.status !== "rifiutata");
      const rm = rem.filter((r: any) => rd(r.remind_at) === dd);
      out.push(cap(dayName(dd)) + (dd === today ? " (oggi)" : dd === addDays(today, 1) ? " (domani)" : ""));
      if (!js.length && !lv.length && !rm.length) out.push("Niente in agenda.");
      for (const j of js) {
        const who = asg.filter((a: any) => a.job_id === j.id).map((a: any) => nm.get(a.user_id)).filter(Boolean).join(", ");
        const tt = rd(j.start_at) === dd && rt(j.start_at) !== "00:00" ? rt(j.start_at) + " · " : "";
        out.push(`• ${tt}${j.title}${cn.get(j.client_id) ? " · " + cn.get(j.client_id) : ""}${j.address ? "\n  " + j.address : ""}${who ? "\n  Chi: " + who : ""}`);
      }
      for (const l of lv) out.push(`• ${nm.get(l.user_id) || "?"}: ${l.kind}`);
      for (const r of rm) out.push(`• Promemoria ${rt(r.remind_at)}: ${r.body}`);
      out.push("");
    }
    return out.join("\n").trim();
  }

  // ---- lavori in corso / da fare
  if (/\blavori\b/.test(t) && /(in corso|aperti|da fare|attivi|in programma)/.test(t) && !/materiali/.test(t)) {
    const [jobs, cli] = await Promise.all([get("jobs", "id, client_id, title, status, address", (q) => q.neq("status", "done").limit(300)), get("clients", "id, name", (q) => q.limit(2000))]);
    const cn = new Map(cli.map((c: any) => [c.id, c.name]));
    const want = /da fare|in programma/.test(t) ? "todo" : /in corso|attivi|aperti/.test(t) ? null : null;
    const ls = jobs.filter((j) => (want ? j.status === want : true));
    if (!ls.length) return "Non ci sono lavori aperti.";
    const doing = ls.filter((j) => j.status === "doing"), todo = ls.filter((j) => j.status === "todo");
    const fmt = (j: any) => `• ${j.title}${cn.get(j.client_id) ? " · " + cn.get(j.client_id) : ""}`;
    return [doing.length ? `In corso (${doing.length})\n${doing.slice(0, 25).map(fmt).join("\n")}` : "", todo.length ? `Da fare (${todo.length})\n${todo.slice(0, 15).map(fmt).join("\n")}` : ""].filter(Boolean).join("\n\n") + (doing.length > 25 ? "\n\n(Ne mostro 25: chiedimi un cliente o un lavoro preciso.)" : "");
  }

  // ---- materiali di un lavoro / dettagli di un lavoro / lavori di un cliente / dati di un cliente
  const wantMat = /\bmaterial\w*|\bcosa serve\b|\bcosa abbiamo messo\b/.test(t), wantJob = /\blavor[oi]\b|\bcantiere\b/.test(t) || wantMat;
  const wantCli = /\b(telefono|numero|cellulare|email|mail|indirizzo|dati|recapito|cliente|chiamo)\b/.test(t);
  if ((wantJob || wantCli) && !/prezz|cost|quanto/.test(t)) {
    const [jobs, cli] = await Promise.all([get("jobs", "id, client_id, title, description, address, start_at, end_at, status, field_notes", (q) => q.limit(800)), get("clients", "id, name, phone, email, address, notes", (q) => q.limit(2000))]);
    const cn = new Map(cli.map((c: any) => [c.id, c.name]));
    const jf = wantJob ? findIn(jobs.map((j) => ({ ...j, _k: j.title + " " + (cn.get(j.client_id) || "") })), "_k", t) : { item: null, many: [] as any[] };
    const cf = findIn(cli, "name", t);
    if (!jf.item && !cf.item && (jf.many.length > 1 || cf.many.length > 1)) { const m = (jf.many.length > 1 ? jf.many.map((j: any) => j.title) : cf.many.map((c: any) => c.name)); return `Ho trovato più risposte possibili, quale intendi?\n${m.map((x: string) => "• " + x).join("\n")}`; }
    const tm = await team(), nm = new Map(tm.map((x: any) => [x.id, first(x.full_name)]));
    // un solo lavoro (se è chiaro quale) -> dettagli o materiali
    let job = jf.item;
    if (!job && cf.item && wantJob) { const cj = jobs.filter((j) => j.client_id === cf.item.id); if (cj.length === 1) job = cj[0]; else if (cj.length > 1) return `Lavori di ${cf.item.name}\n\n` + cj.sort((a, b) => String(b.start_at || "").localeCompare(String(a.start_at || ""))).slice(0, 20).map((j) => `• ${j.title} · ${STATUS[j.status] || j.status}${j.start_at ? " · dal " + rd(j.start_at).split("-").reverse().join("/") : ""}`).join("\n") + "\n\nDimmi quale vuoi vedere.\n"; else if (!cj.length && !wantCli) return `Per ${cf.item.name} non ho lavori registrati.`; }
    if (job) {
      const [mats, asg, reps] = await Promise.all([
        sb.from("job_materials").select("description, quantity, unit, to_buy").eq("job_id", job.id).limit(200).then((r: any) => r.data || []),
        sb.from("job_assignments").select("user_id").eq("job_id", job.id).then((r: any) => r.data || []),
        get("reports", "day, user_id, summary", (q) => q.eq("job_id", job.id).order("day", { ascending: false }).limit(5)),
      ]);
      const ml = mats.map((m: any) => `• ${m.description}${m.quantity != null ? " " + m.quantity : ""}${m.unit ? " " + m.unit : ""}${m.to_buy ? " (da comprare)" : ""}`);
      if (wantMat) return `Materiali · ${job.title}\n\n${ml.length ? ml.slice(0, 40).join("\n") : "Non ci sono materiali segnati su questo lavoro."}`;
      const L = [job.title, `${STATUS[job.status] || job.status}${cn.get(job.client_id) ? " · " + cn.get(job.client_id) : ""}`];
      if (job.address) L.push(job.address);
      if (job.start_at) L.push(`Dal ${rd(job.start_at).split("-").reverse().join("/")}${job.end_at ? " al " + rd(job.end_at).split("-").reverse().join("/") : ""}`);
      const who = asg.map((a: any) => nm.get(a.user_id)).filter(Boolean); if (who.length) L.push("Chi: " + who.join(", "));
      const note = String(job.field_notes || job.description || "").replace(/\s+/g, " ").trim(); if (note) L.push("", "Note: " + note.slice(0, 300));
      if (ml.length) L.push("", `Materiali (${ml.length}):`, ...ml.slice(0, 10), ...(ml.length > 10 ? ["…chiedimi «materiali di " + job.title.slice(0, 30) + "» per l'elenco intero."] : []));
      if (reps.length) L.push("", "Ultimi rapportini:", ...reps.slice(0, 3).map((r: any) => `• ${r.day.slice(8, 10)}/${r.day.slice(5, 7)} ${nm.get(r.user_id) || "?"}: ${String(r.summary || "").replace(/\s+/g, " ").slice(0, 120)}`));
      return L.join("\n");
    }
    if (cf.item && wantCli) {
      const c = cf.item, cj = jobs.filter((j) => j.client_id === c.id);
      const asked = /telefono|numero|cellulare|chiamo/.test(t) ? "tel" : /email|mail/.test(t) ? "mail" : /indirizzo/.test(t) ? "ind" : "";
      const L = [c.name];
      if ((!asked || asked === "tel") && c.phone) L.push("Tel: " + c.phone);
      if ((!asked || asked === "mail") && c.email) L.push("Email: " + c.email);
      if ((!asked || asked === "ind") && c.address) L.push("Indirizzo: " + c.address);
      if (L.length === 1) L.push("Non ho " + (asked === "tel" ? "il telefono" : asked === "mail" ? "l'email" : asked === "ind" ? "l'indirizzo" : "i recapiti") + " di questo cliente.");
      if (!asked && c.notes) L.push("Note: " + String(c.notes).replace(/\s+/g, " ").slice(0, 200));
      if (!asked && cj.length) L.push(`Lavori: ${cj.length}`);
      return L.join("\n");
    }
  }
  return null;
}
