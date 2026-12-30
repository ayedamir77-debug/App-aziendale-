// Funzione "ai-scontrino": legge la foto di uno scontrino (carburante o altro) e restituisce i dati.
// Stessi segreti e stessi controlli di "ai-assist-" (solo membri attivi, solo se il titolare ha acceso l'IA).
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...cors, "Content-Type": "application/json" } });

async function askClaude(content: unknown[], system: string, maxTokens: number) {
  const key = Deno.env.get("ANTHROPIC_API_KEY");
  if (!key) throw new Error("Chiave Claude non configurata su Supabase");
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model: Deno.env.get("CLAUDE_MODEL") || "claude-sonnet-5-5", max_tokens: maxTokens, system, messages: [{ role: "user", content }] }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j?.error?.message || "Errore Claude");
  return (j.content || []).map((c: { text?: string }) => c.text || "").join("");
}
async function askGemini(parts: unknown[], system: string) {
  const key = Deno.env.get("GEMINI_API_KEY");
  if (!key) throw new Error("Chiave Gemini non configurata su Supabase");
  const model = Deno.env.get("GEMINI_MODEL") || "gemini-2.5-flash";
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents: [{ role: "user", parts }], generationConfig: { responseMimeType: "application/json" } }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j?.error?.message || "Errore Gemini");
  return (j.candidates?.[0]?.content?.parts || []).map((p: { text?: string }) => p.text || "").join("");
}
const parseJson = (t: string) => {
  const m = t.match(/\{[\s\S]*\}/);
  if (!m) throw new Error("Risposta non leggibile");
  return JSON.parse(m[0]);
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
    });
    const { data: u } = await sb.auth.getUser();
    if (!u?.user) return json({ error: "Accesso non valido" }, 401);
    const { data: p } = await sb.from("profiles").select("status, companies(ai_enabled, ai_provider)").eq("id", u.user.id).maybeSingle();
    const c = Array.isArray(p?.companies) ? p?.companies[0] : p?.companies;
    if (!p || p.status !== "active" || !c?.ai_enabled) return json({ error: "L'assistente IA non è attivo" }, 403);

    const body = await req.json();
    const provider = c.ai_provider === "gemini" ? "gemini" : "claude";
    const mime = String(body.mime || "image/jpeg");
    const b64 = String(body.b64 || "");
    if (!b64 || b64.length > 8_000_000) return json({ error: "Manca la foto o è troppo grande" }, 400);
    if (!["image/jpeg", "image/png"].includes(mime)) return json({ error: "Formato non supportato" }, 400);
    const system = "Sei un assistente che legge scontrini italiani con precisione. Rispondi solo in JSON.";
    const prompt = `Leggi lo scontrino nella foto (di solito carburante; può essere un "documento commerciale" o una ricevuta).
Rispondi SOLO con JSON: {"party":string|null,"number":string|null,"date":"AAAA-MM-GG"|null,"time":"HH:MM"|null,"amount":number|null,"liters":number|null,"price_per_liter":number|null,"product":string|null,"unclear":[string]}
Regole:
- "amount": il TOTALE PAGATO in euro ("TOTALE", "TOTALE COMPLESSIVO", "IMPORTO PAGATO", "EURO" accanto al totale). NON il subtotale, NON l'IVA/imponibile, NON il contante dato e NON il resto. Per il carburante è il totale della fornitura, non il prezzo al litro.
- "number": il numero dello scontrino/documento (es. "DOCUMENTO COMMERCIALE n. 0123-0456", "SCONTRINO N.", "N. DOC.", "RICEVUTA N."). Scrivilo come è stampato, con eventuali trattini o barre (es. "0123-0456"). Non scambiarlo con partita IVA, codice pompa, numero cassa, codice fiscale, numero carta o matricola RT. Se non c'è scrivi null.
- "date": la data stampata sullo scontrino (formato italiano GG/MM/AAAA o GG-MM-AA: convertila in AAAA-MM-GG; l'anno a due cifre è 20xx). "time": l'ora stampata.
- "party": il nome dell'esercente/distributore in alto (es. "IP", "Eni Station", "Q8", "Tamoil"), senza indirizzo.
- "liters": litri erogati; "price_per_liter": prezzo al litro; "product": tipo di prodotto (es. "Gasolio", "Benzina").
- Non inventare: se un dato non si legge con sicurezza metti null e scrivi in "unclear" cosa non hai potuto leggere. Controlla che litri × prezzo al litro sia circa uguale all'importo: se non torna, rileggi.`;
    const text = provider === "gemini"
      ? await askGemini([{ inlineData: { mimeType: mime, data: b64 } }, { text: prompt }], system)
      : await askClaude([{ type: "image", source: { type: "base64", media_type: mime, data: b64 } }, { type: "text", text: prompt }], system, 800);
    return json(parseJson(text));
  } catch (e) {
    return json({ error: String((e as Error).message || e) }, 500);
  }
});
