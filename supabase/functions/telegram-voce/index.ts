// "telegram-voce": porta d'ingresso del bot Telegram. Se un collega collegato manda un vocale lo trascrive (Gemini)
// e lo gira alla Segretaria come testo; tutto il resto passa identico a "telegram-segretaria".
// Con ?transcribe=1 (POST, sessione dell'utente) trascrive anche i vocali registrati nell'app.
// Segreti: TELEGRAM_BOT_TOKEN, GEMINI_API_KEY. Webhook: aprire una volta <url funzione>?setup=1
// deno-lint-ignore-file no-explicit-any
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "authorization, apikey, content-type, x-client-info", "access-control-allow-methods": "POST, OPTIONS" };
const tg = (token: string, method: string, body: unknown) =>
  fetch(`https://api.telegram.org/bot${token}/${method}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json()).catch(() => ({}));
async function sha(s: string) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("").slice(0, 48);
}
async function gem(b64: string, mime: string, key: string): Promise<string> {
  const own = Deno.env.get("SEC_GEMINI_MODEL");
  const models = [...(own ? [own] : []), "gemini-3.5-flash-lite", "gemini-3.5-flash"];
  let last = "errore";
  for (const model of models) {
    const rr = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST", headers: { "content-type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({ contents: [{ role: "user", parts: [
        { text: "Trascrivi alla lettera questo messaggio vocale in italiano (e' di un elettricista che parla di lavori, cantieri, materiali, ore). Rispondi SOLO con il testo trascritto, senza commenti. Se non si sente nulla di comprensibile rispondi con una riga vuota." },
        { inline_data: { mime_type: mime, data: b64 } }] }], generationConfig: { maxOutputTokens: 1200 } }),
    });
    const j: any = await rr.json().catch(() => ({}));
    if (rr.ok) return (j.candidates?.[0]?.content?.parts || []).map((x: any) => x.text || "").join("").trim();
    last = j?.error?.message || last;
  }
  throw new Error(last);
}
async function transcribe(token: string, fileId: string, mime: string, key: string): Promise<string> {
  const gf: any = await tg(token, "getFile", { file_id: fileId });
  const path = gf?.result?.file_path;
  if (!path) throw new Error("download");
  const r = await fetch(`https://api.telegram.org/file/bot${token}/${path}`);
  if (!r.ok) throw new Error("download");
  const bytes = new Uint8Array(await r.arrayBuffer());
  if (bytes.length > 8_000_000) throw new Error("lungo");
  let bin = ""; for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return gem(btoa(bin), mime, key);
}
const J = (o: unknown, st = 200) => new Response(JSON.stringify(o), { status: st, headers: { ...CORS, "content-type": "application/json" } });

Deno.serve(async (req) => {
  const url = new URL(req.url);
  const sbUrl = Deno.env.get("SUPABASE_URL")!, sbKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

  // ---- vocale registrato nell'app ----
  if (url.searchParams.get("transcribe") === "1") {
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
    if (req.method !== "POST") return J({ error: "Metodo non valido" }, 405);
    try {
      const sb = createClient(sbUrl, sbKey);
      const jwt = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
      const { data: u } = await sb.auth.getUser(jwt);
      if (!u?.user) return J({ error: "Sessione scaduta: riapri l'app." }, 401);
      const { data: p } = await sb.from("profiles").select("status, companies(ai_enabled)").eq("id", u.user.id).maybeSingle();
      const c: any = Array.isArray((p as any)?.companies) ? (p as any).companies[0] : (p as any)?.companies;
      if (!p || (p as any).status !== "active" || !c?.ai_enabled) return J({ error: "La Segretaria non è attiva per il tuo account." }, 403);
      const key = Deno.env.get("GEMINI_API_KEY");
      if (!key) return J({ error: "I vocali non sono attivi: manca la chiave Gemini." }, 500);
      const body = await req.json().catch(() => ({}));
      const b64 = String(body?.b64 || "");
      if (!b64 || b64.length > 11_000_000) return J({ error: "Vocale vuoto o troppo lungo." }, 400);
      const mime = String(body?.mime || "audio/webm").split(";")[0];
      const text = (await gem(b64, mime, key)).slice(0, 1000);
      return J({ text });
    } catch (e) {
      console.error(String((e as Error).message || e));
      return J({ error: "Non sono riuscita a capire il vocale, riprova." }, 500);
    }
  }

  const token = Deno.env.get("TELEGRAM_BOT_TOKEN");
  if (!token) return new Response("Token Telegram non configurato", { status: 500 });
  const secret = await sha(token);
  const main = `${sbUrl}/functions/v1/telegram-segretaria`;

  if (req.method === "GET") {
    if (url.searchParams.get("setup") === "1") {
      const r: any = await tg(token, "setWebhook", { url: `${sbUrl}/functions/v1/telegram-voce`, secret_token: secret, allowed_updates: ["message", "callback_query"] });
      return new Response(r.ok ? "Bot collegato con i vocali" : "Errore collegamento bot", { status: r.ok ? 200 : 500 });
    }
    return new Response("ok");
  }
  if (req.headers.get("x-telegram-bot-api-secret-token") !== secret) return new Response("no", { status: 401 });

  const raw = await req.text();
  let body = raw;
  try {
    const up = JSON.parse(raw);
    const m = up.message;
    const vo = m?.voice || m?.audio;
    if (vo && !m.text && m.chat?.type === "private") {
      const sb = createClient(sbUrl, sbKey);
      const { data: link } = await sb.from("telegram_links").select("user_id").eq("chat_id", m.chat.id).maybeSingle();
      if (link) {
        const say = (t: string) => tg(token, "sendMessage", { chat_id: m.chat.id, text: t });
        const key = Deno.env.get("GEMINI_API_KEY");
        if (!key) { await say("I vocali non sono ancora attivi: manca la chiave Gemini nei Secrets di Supabase. Per ora scrivimi a testo."); return new Response("ok"); }
        if (vo.duration && vo.duration > 180) { await say("Il vocale è troppo lungo (massimo 3 minuti): dividilo in due."); return new Response("ok"); }
        await tg(token, "sendChatAction", { chat_id: m.chat.id, action: "typing" });
        let text = "";
        try { text = (await transcribe(token, vo.file_id, vo.mime_type || "audio/ogg", key)).slice(0, 1000); }
        catch (e) { console.error(String((e as Error).message || e)); await say("Non sono riuscita a capire il vocale, riprova o scrivimi a testo."); return new Response("ok"); }
        if (!text) { await say("Non si sente niente nel vocale, riprova."); return new Response("ok"); }
        await say(`🎤 Ho capito: «${text}»`);
        delete m.voice; delete m.audio; m.text = text;
        body = JSON.stringify(up);
      }
    }
  } catch (e) { console.error(String((e as Error).message || e)); }

  await fetch(main, { method: "POST", headers: { "content-type": "application/json", "x-telegram-bot-api-secret-token": secret }, body });
  return new Response("ok");
});
