// Funzione "ai-schemi": (1) trova dove sta lo schema di collegamento in una pagina di manuale (riquadro); (2) con redraw=true lo ridisegna pulito in SVG.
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
async function askGemini(parts: unknown[], system: string, asJson = true) {
  const key = Deno.env.get("GEMINI_API_KEY");
  if (!key) throw new Error("Chiave Gemini non configurata su Supabase");
  const model = Deno.env.get("GEMINI_MODEL") || "gemini-2.5-flash";
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents: [{ role: "user", parts }], generationConfig: asJson ? { responseMimeType: "application/json" } : { maxOutputTokens: 16000 } }),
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
    const imgs = (Array.isArray(body.images) ? body.images : []).slice(0, 4).filter((x: { mime?: string; b64?: string }) => x && ["image/jpeg", "image/png"].includes(String(x.mime)) && String(x.b64 || "").length < 8_000_000);
    if (!imgs.length) return json({ error: "Manca la foto" }, 400);

    if (body.redraw) {
      const system = "Sei un disegnatore tecnico di schemi elettrici. Rifai lo schema che vedi nella foto come SVG pulito e fedele. Rispondi solo con il codice SVG.";
      const prompt = `Guarda l'immagine: è uno schema di collegamento (morsettiera, cablaggio, centralina, motori, pulsanti...).
RIDISEGNALO come SVG vettoriale pulito, IDENTICO all'originale: stessi componenti, stessa disposizione, stessi collegamenti fra gli stessi morsetti, stesse sigle, numeri dei morsetti, nomi e colori dei fili, scritte e didascalie (copiale parola per parola, non tradurre e non inventare nulla).
Regole: <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 W H"> con W e H a tua scelta (max 1600) e rapporto uguale all'originale; sfondo bianco (un <rect> bianco a tutta pagina); linee nere o nei colori dei fili, spessore leggibile; testo con font-family="Arial, sans-serif" e dimensione leggibile; usa solo forme semplici (rect, line, polyline, path, circle, text), niente immagini, niente script, niente font esterni. Se una scritta non è leggibile lasciala come nell'originale con "?" al posto del carattere dubbio.
Rispondi SOLO con il codice SVG, da <svg a </svg>, senza spiegazioni e senza blocchi di codice.`;
      const text = provider === "gemini"
        ? await askGemini([...imgs.slice(0, 1).map((x: { mime: string; b64: string }) => ({ inlineData: { mimeType: x.mime, data: x.b64 } })), { text: prompt }], system, false)
        : await askClaude([...imgs.slice(0, 1).map((x: { mime: string; b64: string }) => ({ type: "image", source: { type: "base64", media_type: x.mime, data: x.b64 } })), { type: "text", text: prompt }], system, 16000);
      const m = text.match(/<svg[\s\S]*<\/svg>/i);
      if (!m) throw new Error("Non sono riuscito a ridisegnare lo schema");
      const svg = m[0].replace(/<script[\s\S]*?<\/script>/gi, "").replace(/\son\w+\s*=\s*("[^"]*"|'[^']*')/gi, "").replace(/<(image|foreignObject)[\s\S]*?(<\/\1>|\/>)/gi, "");
      return json({ svg });
    }

    const only = (Array.isArray(body.only) ? body.only : []).map((n: unknown) => Number(n)).filter((n: number) => n >= 1 && n <= imgs.length);
    const system = "Sei l'assistente di un installatore. Trovi dove si trova uno schema di collegamento in una pagina di manuale. Rispondi solo in JSON.";
    const prompt = `Ricevi ${imgs.length} immagini numerate da 1 nell'ordine in cui le vedi: sono pagine di un manuale di istruzioni.${only.length ? " Guarda SOLO le immagini numero " + only.join(", ") + "." : ""}
Per ogni schema di collegamento, di cablaggio o morsettiera disegnata, trova il riquadro che contiene SOLO il disegno con le sue scritte (sigle, numeri dei morsetti, nomi dei fili, didascalia dello schema). Escludi il testo del manuale intorno, i numeri di pagina e le intestazioni.
Se nella stessa pagina ci sono più schemi separati, dai un riquadro per ciascuno.
Coordinate normalizzate da 0 a 1 rispetto all'immagine intera: x e y = angolo in alto a sinistra, w e h = larghezza e altezza. Includi tutto il disegno, anche i bordi: meglio un riquadro poco più grande che tagliare un filo o una sigla.
Rispondi SOLO con JSON: {"boxes":[{"img":number,"title":string,"x":number,"y":number,"w":number,"h":number}]}. Se non ci sono schemi: {"boxes":[]}.`;
    const text = provider === "gemini"
      ? await askGemini([...imgs.map((x: { mime: string; b64: string }) => ({ inlineData: { mimeType: x.mime, data: x.b64 } })), { text: prompt }], system)
      : await askClaude([...imgs.map((x: { mime: string; b64: string }) => ({ type: "image", source: { type: "base64", media_type: x.mime, data: x.b64 } })), { type: "text", text: prompt }], system, 1500);
    return json(parseJson(text));
  } catch (e) {
    return json({ error: String((e as Error).message || e) }, 500);
  }
});
