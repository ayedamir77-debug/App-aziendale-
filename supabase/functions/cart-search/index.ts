// Funzione "cart-search": cerca online dove comprare i materiali al prezzo migliore (Gemini con ricerca Google).
// Chiamata dall'app (sessione dell'utente). Salva il risultato in cart_requests come "PREZZI" (status done).
// deno-lint-ignore-file no-explicit-any
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "authorization, apikey, content-type, x-client-info", "access-control-allow-methods": "POST, OPTIONS" };
const jres = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...CORS, "content-type": "application/json" } });

async function ask(key: string, prompt: string) {
  const own = Deno.env.get("GEMINI_MODEL");
  const models = [...(own ? [own] : []), "gemini-3.8-flash", "gemini-3.5-flash"];
  let last = "Errore Gemini";
  for (const model of models) {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST", headers: { "content-type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: prompt }] }], tools: [{ google_search: {} }], generationConfig: { maxOutputTokens: 6000 } }),
    });
    const j = await r.json().catch(() => ({}));
    if (r.ok) {
      const text = (j.candidates?.[0]?.content?.parts || []).map((x: { text?: string }) => x.text || "").join("").trim();
      const chunks = (j.candidates?.[0]?.groundingMetadata?.groundingChunks || []) as any[];
      const seen = new Set<string>(); const src: string[] = [];
      for (const c of chunks) { const u = c?.web?.uri; if (u && !seen.has(u)) { seen.add(u); src.push(`- ${c.web.title || "pagina"}: ${u}`); } }
      return { text, src };
    }
    last = j?.error?.message || last;
  }
  throw new Error(last);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return jres({ error: "Metodo non valido" }, 405);
  try {
    const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const jwt = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
    const { data: u } = await sb.auth.getUser(jwt);
    if (!u?.user) return jres({ error: "Sessione scaduta: riapri l'app." }, 401);
    const { data: p } = await sb.from("profiles").select("id, company_id, status").eq("id", u.user.id).maybeSingle();
    if (!p || p.status !== "active") return jres({ error: "Account non attivo." }, 403);
    const body = await req.json().catch(() => ({}));
    const jobId = String(body?.job_id || "");
    const { data: job } = await sb.from("jobs").select("id, company_id, title").eq("id", jobId).maybeSingle();
    if (!job || job.company_id !== p.company_id) return jres({ error: "Lavoro non trovato." }, 404);
    const items = (Array.isArray(body?.items) ? body.items : []).slice(0, 60).map((x: any) => ({ desc: String(x?.desc || "").slice(0, 200), qty: x?.qty ?? null, unit: String(x?.unit || "").slice(0, 20) })).filter((x: any) => x.desc);
    if (!items.length) return jres({ error: "Nessun materiale da cercare." }, 400);
    const details = String(body?.details || "").slice(0, 1500);
    const key = Deno.env.get("GEMINI_API_KEY");
    if (!key) return jres({ error: "Chiave Gemini non configurata." }, 500);

    const list = items.map((x: any, i: number) => `${i + 1}. ${x.qty ?? "?"} ${x.unit || "pz"} - ${x.desc}`).join("\n");
    const prompt = `Sei l'assistente acquisti di un'azienda di impianti elettrici in Italia. Cerca sul web dove comprare questi materiali, prezzi in euro IVA inclusa, spedizione verso l'Italia.

MATERIALE (quantità - descrizione; la parte prima del "·" è marca, serie e colore):
${list}

DETTAGLI DATI DAL CLIENTE (serie, colore, misure, note):
${details || "nessuno"}

Regole:
- Rispetta esattamente marca, serie, colore e misura. Se una voce è ambigua o non trovi il prodotto giusto, scrivilo: non inventare codici o prezzi.
- Usa solo prezzi che hai davvero letto nelle pagine trovate. Se non li trovi, scrivi "prezzo non trovato".
- Cerca negozi italiani o che spediscono in Italia (marketplace e rivenditori di materiale elettrico). Metti prima i negozi con spedizione gratuita e consegna veloce, poi gli altri.
- Obiettivo: il totale più basso spedizione inclusa, con il minor numero di negozi possibile.
Rispondi in italiano, testo semplice senza markdown, in questa forma:
NEGOZIO: nome
Spedizione: costo o gratis sopra X euro, tempi
- quantità x prodotto (codice se noto): prezzo unitario, totale riga, link diretto https://...
Totale negozio: ...
(ripeti per ogni negozio)
TOTALE GENERALE: ...
DA CONTROLLARE: voci dubbie o non trovate.`;
    const { text, src } = await ask(key, prompt);
    if (!text) return jres({ error: "Nessun risultato: riprova tra poco." }, 502);
    const result = text + (src.length ? "\n\nPagine consultate:\n" + src.slice(0, 15).join("\n") : "") + "\n\nControlla sempre prezzo e disponibilità sulla pagina prima di pagare.";
    const { data: row, error } = await sb.from("cart_requests").insert({ company_id: p.company_id, job_id: job.id, requested_by: p.id, details: "PREZZI (ricerca Gemini)\n" + details, items, status: "done", result }).select("id").single();
    if (error) throw error;
    return jres({ id: row.id, result });
  } catch (e) {
    console.error(String((e as Error).message || e));
    return jres({ error: "Non riesco a cercare adesso, riprova tra poco." }, 500);
  }
});
