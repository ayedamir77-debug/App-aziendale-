// Documenti di una data: "bolle del 18 dicembre" -> il programma le manda tutte, senza IA.
// deno-lint-ignore-file no-explicit-any
const norm = (v: unknown) => String(v ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const MONTHS = ["gennaio", "febbraio", "marzo", "aprile", "maggio", "giugno", "luglio", "agosto", "settembre", "ottobre", "novembre", "dicembre"];
const pad = (n: number) => String(n).padStart(2, "0");
const addDays = (ymd: string, n: number) => { const x = new Date(ymd + "T12:00:00Z"); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const itd = (ymd: string) => ymd.split("-").reverse().join("/");

function findDate(t: string, today: string): string | null {
  if (/\bieri l['’ ]?altro\b/.test(t)) return addDays(today, -2);
  if (/\bieri\b/.test(t)) return addDays(today, -1);
  if (/\boggi\b/.test(t)) return today;
  const ty = Number(today.slice(0, 4));
  const fix = (d: number, m: number, y?: number) => {
    if (d < 1 || d > 31 || m < 1 || m > 12) return null;
    let yy = y ?? ty; if (y !== undefined && y < 100) yy = 2000 + y;
    let s = `${yy}-${pad(m)}-${pad(d)}`;
    if (y === undefined && s > today) s = `${yy - 1}-${pad(m)}-${pad(d)}`;
    return s;
  };
  let m = t.match(new RegExp(`\\b(\\d{1,2})\\s*(?:°|o)?\\s*(${MONTHS.join("|")})(?:\\s+(\\d{4}))?`));
  if (m) return fix(Number(m[1]), MONTHS.indexOf(m[2]) + 1, m[3] ? Number(m[3]) : undefined);
  m = t.match(/\b(\d{1,2})[\/\-.](\d{1,2})(?:[\/\-.](\d{2,4}))?\b/);
  if (m) return fix(Number(m[1]), Number(m[2]), m[3] ? Number(m[3]) : undefined);
  return null;
}

// true = ha risposto lui (e mandato i file); false = non è una richiesta di documenti per data
export async function docFast(sb: any, out: any, company: string, full: boolean, text: string, today: string): Promise<boolean> {
  const t = norm(text);
  if (/\bquant[eio]\b|\bperche\b|\bchi\b|\bprezz|\bcost/.test(t)) return false;
  const kinds: string[] = [];
  if (/\bboll[ae]\b/.test(t)) kinds.push("bolla");
  if (/\bfattur[ae]\b/.test(t)) kinds.push("fattura");
  if (/\bpreventiv[oi]\b/.test(t)) kinds.push("preventivo");
  if (/\bscontrin[oi]\b/.test(t)) kinds.push("scontrino");
  const all = /\bdocument[oi]\b/.test(t);
  if (!kinds.length && !all) return false;
  const day = findDate(t, today);
  if (!day) return false;
  const label = kinds.length === 1 ? (kinds[0] === "bolla" ? "bolle" : kinds[0] === "fattura" ? "fatture" : kinds[0] === "preventivo" ? "preventivi" : "scontrini") : "documenti";
  const q = sb.from("documents").select("id,kind,doc_date,created_at,counterparty,doc_number,file_path,file_name,mime,title").eq("company_id", company).not("file_path", "is", null);
  const { data, error } = await (kinds.length ? q.in("kind", kinds) : q.in("kind", ["bolla", "fattura", "preventivo", "scontrino", "contratto", "altro"])).limit(500);
  if (error) return false;
  let docs = (data || []).filter((d: any) => (String(d.doc_date || "").slice(0, 10) || String(d.created_at || "").slice(0, 10)) === day);
  if (!full) docs = docs.filter((d: any) => !String(d.kind).toLowerCase().startsWith("fattur"));
  // fornitore indicato nel messaggio (per esempio "bolle di Sacchi del 18 dicembre")
  const skip = new Set(["bolla", "bolle", "fattura", "fatture", "preventivo", "preventivi", "scontrino", "scontrini", "documento", "documenti", "del", "dello", "della", "dei", "di", "da", "il", "lo", "la", "le", "dal", "mi", "puoi", "mandami", "manda", "dammi", "voglio", "vorrei", "tutte", "tutti", "ieri", "oggi", "altro", "in", "per", "me", "ho", "hai", "metti", "fammi", "vedere", "inviami", "invia", "scaricare", "scarica", "e", "a", "ai", "con", "un", "una", "questo", "questa", "ecco", ...MONTHS]);
  const words = (t.match(/[a-z]{3,}/g) || []).filter((w) => !skip.has(w));
  if (words.length) { const f = docs.filter((d: any) => { const c = norm(d.counterparty); return words.some((w) => c.includes(w)); }); if (f.length) docs = f; }
  if (!docs.length) { await out.text(`Non trovo ${label} del ${itd(day)}.`); return true; }
  docs.sort((a: any, b: any) => String(a.counterparty || "").localeCompare(String(b.counterparty || "")));
  const lst = docs.slice(0, 8).map((d: any) => `• ${d.kind === "bolla" ? "Bolla" : d.kind === "fattura" ? "Fattura" : String(d.kind || "Documento")} ${d.counterparty || "fornitore non letto"}${d.doc_number ? " n. " + d.doc_number : ""}`);
  await out.text(`Ho trovato ${docs.length} ${docs.length === 1 ? label.replace(/e$/, "a").replace(/i$/, "o") : label} del ${itd(day)}:\n${lst.join("\n")}${docs.length > 8 ? "\n(ne mando le prime 8)" : ""}`);
  const failed: string[] = [];
  for (const d of docs.slice(0, 8)) { const err = await out.doc(d); if (err) failed.push(err); }
  if (failed.length) await out.text(failed.join("\n"));
  return true;
}
