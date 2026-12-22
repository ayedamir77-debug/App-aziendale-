// Elenco articoli: per ogni riga di bolla/fattura l'IA scrive una volta cos'è e con quali parole si chiama. Salvato in article_notes.
// deno-lint-ignore-file no-explicit-any
import { callAI } from "./ai.ts";
import { keyOf } from "./price.ts";

export async function indexArticles(sb: any, company: string, provider: string | null, max = 25): Promise<{ done: number; left: number }> {
  const { data } = await sb.from("documents").select("counterparty,items").eq("company_id", company)
    .in("kind", ["bolla", "fattura", "scontrino", "preventivo"]).not("items", "is", null).limit(4000);
  const want = new Map<string, { desc: string; party: string }>();
  for (const d of data || []) for (const it of Array.isArray(d.items) ? d.items : []) {
    if (!it || !it.desc) continue;
    const k = keyOf(it.desc); if (k.length < 3 || want.has(k)) continue;
    want.set(k, { desc: String(it.desc).trim().slice(0, 100), party: String(d.counterparty || "").trim() });
  }
  // anche i materiali scritti nei rapportini
  const { data: rep } = await sb.from("reports").select("materials").eq("company_id", company).not("materials", "is", null).limit(2000);
  for (const r of rep || []) for (const it of Array.isArray(r.materials) ? r.materials : []) {
    if (!it || !it.desc) continue;
    const k = keyOf(it.desc); if (k.length < 3 || want.has(k)) continue;
    want.set(k, { desc: String(it.desc).trim().slice(0, 100), party: "" });
  }
  const keys = [...want.keys()], have = new Set<string>();
  for (let i = 0; i < keys.length; i += 150) {
    const { data: h } = await sb.from("article_notes").select("key").eq("company_id", company).in("key", keys.slice(i, i + 150));
    for (const r of h || []) have.add(r.key);
  }
  const todo = keys.filter((k) => !have.has(k)), batch = todo.slice(0, max);
  if (!batch.length) return { done: 0, left: 0 };
  const list = batch.map((k, i) => `${i + 1}. "${want.get(k)!.desc}"${want.get(k)!.party ? " (fornitore: " + want.get(k)!.party + ")" : ""}`).join("\n");
  const prompt = `Righe di bolle e fatture di un'impresa elettrica italiana. Per ogni riga scrivi:
- "what": cos'è l'articolo, in italiano semplice, massimo 12 parole (tipo, misura, colore, uso).
- "kw": le parole e i sinonimi con cui un elettricista lo chiamerebbe, separati da spazio, massimo 12 (misure e numeri come parole a parte, per esempio "cordina cavo 6 mmq blu unipolare").
Non inventare marche. Se non capisci cos'è: "what" = "" e "kw" = "".
Rispondi SOLO con JSON: {"a":[{"n":1,"what":"...","kw":"..."}]}

${list}`;
  const raw = await callAI(provider, prompt, "Sei un esperto di materiale elettrico. Rispondi solo con JSON valido.", 8000);
  let arr: any[] = [];
  try { const j = JSON.parse((raw.match(/[\[{][\s\S]*[\]}]/) || [""])[0]); arr = Array.isArray(j) ? j : Array.isArray(j?.a) ? j.a : []; } catch { arr = []; }
  if (!arr.length) console.error("indice articoli: risposta IA non letta: " + String(raw).slice(0, 300));
  const rows = arr.map((x) => { const k = batch[Number(x?.n) - 1]; return k ? { company_id: company, key: k, descr: want.get(k)!.desc, what: String(x.what || "").slice(0, 200), kw: String(x.kw || "").slice(0, 200) } : null; }).filter(Boolean);
  if (rows.length) { const { error } = await sb.from("article_notes").upsert(rows, { onConflict: "company_id,key" }); if (error) { console.error("indice articoli: salvataggio: " + error.message); return { done: 0, left: todo.length }; } }
  return { done: rows.length, left: todo.length - rows.length };
}

// Per il controllo automatico del server: legge le righe nuove di tutte le aziende con la Segretaria attiva (massimo ~100 secondi).
export async function indexAll(sb: any): Promise<{ companies: number; done: number }> {
  const t0 = Date.now(); let total = 0, n = 0;
  const { data: cos } = await sb.from("companies").select("id, ai_provider").eq("ai_enabled", true);
  for (const c of cos || []) {
    n++;
    for (let i = 0; i < 12 && Date.now() - t0 < 90000; i++) {
      try { const r = await indexArticles(sb, c.id, c.ai_provider); total += r.done; if (!r.done || !r.left) break; } catch (e) { console.error("indice articoli: " + String((e as Error).message || e)); break; }
    }
  }
  return { companies: n, done: total };
}
