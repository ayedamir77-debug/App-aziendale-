// Insegnamento a parole, senza IA: "cordina è FS17 1X6" -> il programma salva un sinonimo e lo usa nelle ricerche.
// deno-lint-ignore-file no-explicit-any
const norm = (v: unknown) => String(v ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
export const toks2 = (v: unknown) => (norm(v).match(/\d+(?:[.,]\d+)?|[a-z]+/g) || []).map((x) => x.replace(",", "."));
const clean = (v: string) => v.replace(/^[\s"'«“”‘’]+|[\s"'»“”‘’.!?,;:]+$/g, "").replace(/\s+/g, " ").trim().slice(0, 80);

export type Syn = { a: string[]; b: string[] };
// sinonimi insegnati: righe "SINONIMO: x = y" tra le regole dell'azienda
export async function loadSyn(sb: any, company: string): Promise<Syn[]> {
  const { data } = await sb.from("telegram_rules").select("body").eq("company_id", company).eq("scope", "azienda").ilike("body", "SINONIMO:%").limit(500);
  const out: Syn[] = [];
  for (const r of data || []) { const m = String(r.body).match(/^SINONIMO:\s*(.+?)\s*=\s*(.+)$/i); if (m) { const a = toks2(m[1]), b = toks2(m[2]); if (a.length && b.length) out.push({ a, b }); } }
  return out;
}
// gruppi di parole alternativi: se la ricerca contiene "x" (di un sinonimo) prova anche con "y" al suo posto
export function expandGroups(words: string[], syn: Syn[]): string[][] {
  const groups: string[][] = [words];
  for (let round = 0; round < 2; round++) {
    for (const g of [...groups]) for (const s of syn) {
      if (!s.a.every((t) => g.includes(t))) continue;
      const rest = g.filter((t) => !s.a.includes(t));
      const ng = [...new Set([...rest, ...s.b])];
      if (!groups.some((x) => x.length === ng.length && x.every((t) => ng.includes(t)))) groups.push(ng);
    }
  }
  return groups.slice(0, 12);
}

const P1 = /^quando\s+(?:dico|scrivo|chiedo)\s+(.+?)\s+(?:intendo|voglio\s+dire|vuol\s+dire|vuole\s+dire|significa|[eè]|sono)\s+(.+)$/i;
const P2 = /^(.{2,60}?)\s+(?:vuol\s+dire|significa|si\s+chiama|[eè]\s+lo\s+stesso\s+di|[eè]|sono)\s+(.{2,80})$/i;
const P3 = /^(?:[eè]|sono|si\s+chiama|si\s+scrive|vuol\s+dire|intendo)\s+(.{2,80})$/i;

// true = ha risposto lui
export async function teachFast(sb: any, out: any, company: string, full: boolean, text: string, conv: string): Promise<boolean> {
  const t = text.trim();
  if (t.length > 160 || t.includes("?")) return false;
  const lastBot = (conv.split("\n").reverse().find((l) => l.startsWith("Tu:")) || "");
  const asked = /lo imparo/i.test(lastBot);
  let x = "", y = "";
  let m = t.match(P1);
  if (m) { x = m[1]; y = m[2]; }
  else if (asked) {
    const m3 = t.match(P3), q = lastBot.match(/«([^»]+)»/);
    if (m3 && q) { x = q[1]; y = m3[1]; }
    else { const m2 = t.match(P2); if (m2) { x = m2[1]; y = m2[2]; } }
  }
  if (!x || !y) return false;
  x = clean(x); y = clean(y);
  if (x.length < 2 || y.length < 2 || norm(x) === norm(y)) return false;
  if (!full) { await out.text("Posso imparare solo da chi ha l'accesso completo."); return true; }
  const body = `SINONIMO: ${x.toLowerCase()} = ${y.toLowerCase()}`;
  const { data: ex } = await sb.from("telegram_rules").select("id").eq("company_id", company).eq("body", body).limit(1);
  if (!ex || !ex.length) {
    const { error } = await sb.from("telegram_rules").insert({ company_id: company, chat_id: null, scope: "azienda", body });
    if (error) { await out.text("Non sono riuscita a salvarlo, riprova tra poco."); return true; }
  }
  await out.text(`Imparato: quando dici «${x}» cerco anche «${y}». Ripeti la domanda e lo uso subito.`);
  return true;
}
