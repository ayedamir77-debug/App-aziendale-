// Funzione "ai-voce": trasforma in voce naturale (italiano) il testo della Segretaria.
// Usa la chiave GEMINI_API_KEY già impostata su Supabase. Risponde solo ai membri attivi con l'assistente IA acceso.
// v3: riprova da sola se Gemini è occupato (limite di richieste) e scrive l'errore nei log.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...cors, "Content-Type": "application/json" } });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function wav(pcm: Uint8Array, rate = 24000): Uint8Array {
  const h = new ArrayBuffer(44), v = new DataView(h);
  const w = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, "RIFF"); v.setUint32(4, 36 + pcm.length, true); w(8, "WAVE"); w(12, "fmt "); v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, "data"); v.setUint32(40, pcm.length, true);
  const out = new Uint8Array(44 + pcm.length); out.set(new Uint8Array(h), 0); out.set(pcm, 44); return out;
}
function b64(u: Uint8Array): string {
  let s = ""; const c = 0x8000;
  for (let i = 0; i < u.length; i += c) s += String.fromCharCode(...u.subarray(i, i + c));
  return btoa(s);
}
function unb64(s: string): Uint8Array {
  const bin = atob(s), u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return u;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
    });
    const { data: u } = await sb.auth.getUser();
    if (!u?.user) return json({ error: "Accesso non valido" }, 401);
    const { data: p } = await sb.from("profiles").select("status, companies(ai_enabled)").eq("id", u.user.id).maybeSingle();
    const c = Array.isArray(p?.companies) ? p?.companies[0] : p?.companies;
    if (!p || p.status !== "active" || !c?.ai_enabled) return json({ error: "L'assistente IA non è attivo" }, 403);

    const body = await req.json();
    const text = String(body.text || "").replace(/\s+/g, " ").trim().slice(0, 1500);
    if (!text) return json({ error: "Niente da leggere" }, 400);
    const key = Deno.env.get("GEMINI_API_KEY");
    if (!key) return json({ error: "Chiave Gemini non configurata su Supabase" }, 500);
    const own = Deno.env.get("GEMINI_TTS_MODEL");
    const voice = Deno.env.get("GEMINI_TTS_VOICE") || "Aoede";
    let last = "Errore voce";
    const models = [...(own ? [own] : []), "gemini-3.8-flash-lite-tts", "gemini-3.8-flash-tts"];
    for (let round = 0; round < 3; round++) {
      let busy = false;
      for (const model of models) {
        const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
          method: "POST",
          headers: { "content-type": "application/json", "x-goog-api-key": key },
          body: JSON.stringify({
            contents: [{ role: "user", parts: [{ text, speech_metadata: { style: "voce di donna calda, naturale e cordiale, come una segretaria gentile, ritmo tranquillo" } }] }],
            generationConfig: { responseModalities: ["AUDIO"], speechConfig: { voiceConfig: { voice } } },
          }),
        });
        let j: any = null;
        try { j = await r.json(); } catch { j = null; }
        if (!r.ok) {
          last = j?.error?.message || ("HTTP " + r.status);
          console.error("TTS " + model + " " + r.status + ": " + String(last).slice(0, 300));
          if (r.status === 429 || r.status >= 500) busy = true;
          continue;
        }
        const part = (j?.candidates?.[0]?.content?.parts || []).find((x: { inlineData?: { data?: string } }) => x.inlineData?.data);
        if (!part) { last = "Voce non generata"; console.error("TTS " + model + ": nessun audio"); busy = true; continue; }
        const raw = part.inlineData.data as string;
        if (raw.startsWith("UklGR")) return json({ b64: raw, mime: "audio/wav" });
        return json({ b64: b64(wav(unb64(raw))), mime: "audio/wav" });
      }
      if (!busy) break;
      await sleep(700 * (round + 1));
    }
    throw new Error(last);
  } catch (e) {
    console.error("ai-voce errore: " + String((e as Error).message || e));
    return json({ error: String((e as Error).message || e) }, 500);
  }
});
