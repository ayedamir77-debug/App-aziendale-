// Prezzi letti dai documenti: ricerca righe, medie calcolate dal programma. Usato da telegram-segretaria.
type Deps = { loadRules: (sb: any, company: string, chat: number) => Promise<{ id: string; scope: string; body: string }[]>; callAI: (provider: string | null, prompt: string, sys: string) => Promise<string>; romeNow: () => { iso: string } };
const num = (v: unknown) => { const n = Number(v); return v === null || v === undefined || v === "" || !isFinite(n) ? null : n; };
const ymd = (v: unknown) => { const m = String(v || "").match(/^\d{4}-\d{2}-\d{2}/); return m ? m[0] : null; };

// ---------- prezzi letti dai documenti (calcolati dal programma, non dall'IA) ----------
const PRICE_Q = /prezz|quanto\s+(costa|costano|ho\s+pagat|l['’]?ho\s+pagat|abbiamo\s+pagat|pago|paghiamo|pagavamo|paga)|a\s+quanto\s+(l['’]?|lo\s+|la\s+|le\s+|li\s+)?(ho|abbiamo|comprat|pagat)|\bcosto\s+(di|del|dello|della|dei|degli|delle)\b/i;
const normTxt = (v: unknown) => String(v ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const toks = (v: unknown) => (normTxt(v).match(/\d+(?:[.,]\d+)?|[a-z]+/g) || []).map((x) => x.replace(",", "."));
function tokMatch(q: string, d: string) {
  if (/^\d/.test(q) || /^\d/.test(d)) return q === d;
  if (q === d) return true;
  const stem = q.length >= 5 ? q.slice(0, q.length - 1) : q;
  if (d.startsWith(stem) && d.length <= q.length + 3) return true;
  const dstem = d.length >= 5 ? d.slice(0, d.length - 1) : d;
  return d.length >= 4 && q.startsWith(dstem) && q.length <= d.length + 3;
}
function lineMatches(desc: string, groups: string[][]) {
  const dt = toks(desc);
  return groups.some((g) => g.length > 0 && g.every((q) => dt.some((d) => tokMatch(q, d))));
}
const eur = (n: number) => n.toLocaleString("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 3 });
const addDays = (ymdS: string, n: number) => { const x = new Date(ymdS + "T12:00:00Z"); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };

type PLine = { day: string; party: string; kind: string; number: string; desc: string; qty: number | null; unit: string; price: number | null };
// righe dei documenti che corrispondono ai gruppi di parole; il prezzo unitario è quello scritto o, se manca, totale / quantità
function collectLines(docs: any[], groups: string[][]): PLine[] {
  const out: PLine[] = [];
  for (const d of docs) {
    const day = ymd(d.doc_date) || ymd(d.created_at) || "";
    for (const it of Array.isArray(d.items) ? d.items : []) {
      if (!it || !it.desc || !lineMatches(String(it.desc), groups)) continue;
      const q = num(it.qty); let price = num(it.price);
      if (price == null) { const tot = num(it.total); if (tot != null && q != null && q > 0) price = Math.round((tot / q) * 10000) / 10000; }
      out.push({ day, party: String(d.counterparty || "").trim(), kind: String(d.kind || ""), number: String(d.doc_number || "").trim(), desc: String(it.desc).trim().slice(0, 80), qty: q, unit: String(it.unit || "").trim().toLowerCase(), price });
    }
  }
  return out;
}
function priceReport(lines: PLine[], from: string, to: string, label: string, widerFrom: string): string {
  const inP = lines.filter((l) => l.day >= from && l.day <= to).sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0));
  const withP = inP.filter((l) => l.price != null);
  const noP = inP.length - withP.length;
  const older = lines.filter((l) => l.day < from);
  const olderP = older.filter((l) => l.price != null);
  const L: string[] = [`=== PREZZI TROVATI, CALCOLATI DAL PROGRAMMA ===`, `Articolo cercato: ${label}`, `Periodo: dal ${from} al ${to}`];
  if (!withP.length) L.push("Nessuna riga con prezzo nel periodo.");
  for (const l of withP.slice(0, 40)) L.push(`- ${l.day} · ${l.party || "fornitore non letto"} · ${l.kind}${l.number ? " n. " + l.number : ""} · "${l.desc}"${l.qty != null ? " · " + l.qty + (l.unit ? " " + l.unit : "") : ""} · ${eur(l.price as number)} €${l.unit ? "/" + l.unit : ""}`);
  if (withP.length > 40) L.push(`(altre ${withP.length - 40} righe non elencate, ma incluse nella media)`);
  const byUnit = new Map<string, PLine[]>();
  for (const l of withP) { const k = l.unit || "(unità non indicata)"; byUnit.set(k, [...(byUnit.get(k) || []), l]); }
  for (const [u, ls] of byUnit) {
    const ps = ls.map((x) => x.price as number), avg = ps.reduce((a, b) => a + b, 0) / ps.length;
    const wl = ls.filter((x) => x.qty != null && (x.qty as number) > 0), wq = wl.reduce((a, b) => a + (b.qty as number), 0);
    const wavg = wl.length && wq > 0 ? wl.reduce((a, b) => a + (b.price as number) * (b.qty as number), 0) / wq : null;
    L.push(`MEDIA${byUnit.size > 1 ? " per " + u : ""}: ${eur(avg)} €${u.startsWith("(") ? "" : "/" + u} su ${ls.length} righe (minimo ${eur(Math.min(...ps))}, massimo ${eur(Math.max(...ps))})${wavg != null && wl.length > 1 ? `; media pesata sulle quantità ${eur(wavg)} €` : ""}`);
  }
  if (noP) L.push(`Righe trovate nel periodo ma senza prezzo scritto (di solito bolle senza prezzi): ${noP}.`);
  if (older.length) L.push(`Fuori dal periodo, più vecchie del ${from}: ${older.length} righe${olderP.length ? ", di cui " + olderP.length + " con prezzo" : ""} (cercato fino al ${widerFrom}). Se serve si può allargare il periodo.`);
  return L.join("\n");
}

export async function priceBlock(deps: Deps, sb: any, c: any, company: string, chat: number, full: boolean, text: string, conv: string): Promise<string> {
  const { loadRules, callAI, romeNow } = deps;
  if (!PRICE_Q.test(text)) return "";
  if (!full) return "\n\nNOTA: la persona sta chiedendo dei prezzi, ma i prezzi dei documenti li vede solo chi ha accesso completo: diglielo con gentilezza.\n";
  const rules = await loadRules(sb, company, chat);
  const today = romeNow().iso;
  const cls = `Oggi è ${today}. Decidi se il messaggio chiede il PREZZO o il COSTO di un articolo/materiale (cosa è stato pagato nei documenti). Rispondi SOLO con JSON:
{"price":true|false,"label":"articolo in breve","groups":[["parola","parola"],["variante","parola"]],"days":numero}
- "groups": liste di parole che devono comparire TUTTE nella descrizione di una riga di documento. Metti più liste per i sinonimi e per i nomi diversi con cui può essere scritto sulle bolle (usa le REGOLE sotto: se dicono che una parola è un'altra, aggiungi entrambe). Misure e numeri (per esempio "6") come parole a parte. Colori e misure solo se richiesti.
- "days": quanti giorni indietro cercare. Se la persona non dice il periodo, 15. Se dice "ultimo mese" 30, "ultimi 3 mesi" 90, "quest'anno" i giorni dal 1 gennaio a oggi, "dall'inizio" 3650.
- Se non è una domanda di prezzo: {"price":false}.
REGOLE (insegnate dal titolare):\n${rules.map((r) => "- " + r.body).join("\n") || "(nessuna)"}\n${conv ? "Conversazione recente:\n" + conv + "\n" : ""}Messaggio: ${text.slice(0, 500)}`;
  let cj: any = null;
  try { const raw = await callAI(c.ai_provider, cls, "Sei un analizzatore di richieste. Rispondi solo con JSON valido."); cj = JSON.parse((raw.match(/\{[\s\S]*\}/) || [""])[0]); } catch { return ""; }
  if (!cj || !cj.price) return "";
  const groups: string[][] = (Array.isArray(cj.groups) ? cj.groups : []).map((g: unknown) => (Array.isArray(g) ? g : []).flatMap((w) => toks(w))).filter((g: string[]) => g.length > 0).slice(0, 8);
  if (!groups.length) return "";
  const days = Math.min(3650, Math.max(1, Math.round(Number(cj.days) || 15)));
  const to = today, from = addDays(today, -days), widerFrom = addDays(today, -Math.max(days, 400));
  const { data, error } = await sb.from("documents").select("kind,doc_date,created_at,counterparty,doc_number,items").eq("company_id", company)
    .in("kind", ["bolla", "fattura", "scontrino", "preventivo"]).gte("created_at", addDays(widerFrom, -366)).not("items", "is", null).limit(4000);
  if (error) return "\n\nNOTA: non sono riuscita a leggere i documenti per i prezzi (errore); dillo alla persona.\n";
  const lines = collectLines((data || []).filter((d: any) => (ymd(d.doc_date) || ymd(d.created_at) || "") >= widerFrom), groups);
  const label = String(cj.label || groups[0].join(" ")).slice(0, 80);
  const block = priceReport(lines, from, to, label, widerFrom);
  const noneAtAll = lines.length === 0;
  return `\n\n${block}\n=== FINE PREZZI ===\nISTRUZIONI PER QUESTA RISPOSTA: usa SOLO i numeri qui sopra (calcolati dal programma): non rifare i conti e non inventare prezzi. Elenca i prezzi divisi per data, dal più recente, poi la media riferita al periodo indicato. I prezzi sono quelli scritti sui documenti (non dire se con o senza IVA). Se ci sono righe senza prezzo o più vecchie del periodo, dillo in una riga e offri di allargare il periodo. ${noneAtAll ? `NON è stata trovata nessuna riga con quelle parole in ${Math.max(days, 400)} giorni di documenti: dillo e chiedi come è scritto l'articolo sulla bolla o sulla fattura; quando la persona te lo dice, proponi un'azione add_rule (scope "azienda") che insegni il collegamento, per esempio: Per i prezzi, quando dicono "cordina" intendono l'articolo scritto "corda" sulle bolle.` : ""}\n`;
}

