// Funzione "ai-segretaria": risponde alle domande della Segretaria con tutti i dati dell'azienda (contesto lungo), veloce.
// Usa le chiavi già impostate su Supabase (ANTHROPIC_API_KEY o GEMINI_API_KEY). Solo membri attivi con l'assistente IA acceso.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...cors, "Content-Type": "application/json" } });

const SYSTEM = "Sei la segretaria di un'azienda di impianti elettrici e fotovoltaici. Rispondi in italiano, in modo molto breve (al massimo 5 righe), cordiale e preciso, usando SOLO i dati forniti: nomi, orari, indirizzi, numeri. Elenco puntato con \"• \" se sono più voci. Se un dato non c'è, dillo in una riga senza inventare. Non dare consulenza fiscale o legale. Non leggere mai password o codici.";

async function gemini(key: string, models: string[], prompt: string): Promise<string> {
  let last = "Errore Gemini";
  for (const model of models) {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST", headers: { "content-type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({ systemInstruction: { parts: [{ text: SYSTEM }] }, contents: [{ role: "user", parts: [{ text: prompt }] }], generationConfig: { maxOutputTokens: 800 } }),
    });
    const j = await r.json();
    if (r.ok) return (j.candidates?.[0]?.content?.parts || []).map((x: { text?: string }) => x.text || "").join("");
    last = j?.error?.message || last;
  }
  throw new Error(last);
}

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
    const q = String(body.question || "").slice(0, 1000);
    const ctx = String(body.context || "").slice(0, 90000);
    if (!q.trim()) return json({ error: "Scrivi una domanda" }, 400);
    const prompt = `Dati dell'azienda:\n${ctx}\n\nDomanda: ${q}`;

    let text = "";
    if (c.ai_provider === "gemini") {
      const key = Deno.env.get("GEMINI_API_KEY");
      if (!key) throw new Error("Chiave Gemini non configurata su Supabase");
      const own = Deno.env.get("SEC_GEMINI_MODEL");
      text = await gemini(key, [...(own ? [own] : []), "gemini-3.5-flash-lite", "gemini-3.5-flash"], prompt);
    } else {
      const key = Deno.env.get("ANTHROPIC_API_KEY");
      if (!key) throw new Error("Chiave Claude non configurata su Supabase");
      const r = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST", headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
        body: JSON.stringify({ model: Deno.env.get("SEC_CLAUDE_MODEL") || "claude-haiku-5-5", max_tokens: 700, system: SYSTEM, messages: [{ role: "user", content: [{ type: "text", text: prompt }] }] }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j?.error?.message || "Errore Claude");
      text = (j.content || []).map((x: { text?: string }) => x.text || "").join("");
    }
    return json({ text: text.trim() });
  } catch (e) {
    return json({ error: String((e as Error).message || e) }, 500);
  }
});
