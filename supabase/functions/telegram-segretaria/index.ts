// Funzione "telegram-segretaria": punto d'ingresso (app e Telegram). Il cervello e' in core.ts.
// Segreto su Supabase: TELEGRAM_BOT_TOKEN. Webhook: aprire una volta <url funzione>?setup=1
// deno-lint-ignore-file no-explicit-any
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { seen, tg, send, sha, converse, tgOut, clientMode, cronTick, type Out } from "./core.ts";

const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "authorization, apikey, content-type, x-client-info", "access-control-allow-methods": "POST, OPTIONS" };
const jres = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...CORS, "content-type": "application/json" } });

Deno.serve(async (req) => {
  const url = new URL(req.url);

  // ---- chat dell'app: stessa Segretaria, con la sessione dell'utente ----
  if (url.searchParams.get("app") === "1") {
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
    if (req.method !== "POST") return jres({ error: "Metodo non valido" }, 405);
    const sbUrl = Deno.env.get("SUPABASE_URL")!, sbKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const sb = createClient(sbUrl, sbKey);
    try {
      const jwt = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
      const { data: u } = await sb.auth.getUser(jwt);
      if (!u?.user) return jres({ error: "Sessione scaduta: riapri l'app." }, 401);
      const body = await req.json().catch(() => ({}));
      const text = String(body?.text || "").trim().slice(0, 1000);
      if (!text) return jres({ messages: [] });
      const { data: p } = await sb.from("profiles").select("id, full_name, role, status, company_id, companies(name, ai_enabled, ai_provider)").eq("id", u.user.id).maybeSingle();
      const c = Array.isArray(p?.companies) ? p?.companies[0] : p?.companies;
      if (!p || p.status !== "active" || !c?.ai_enabled) return jres({ error: "La Segretaria non è attiva per il tuo account." }, 403);
      const { data: lk } = await sb.from("telegram_links").select("chat_id, full_access").eq("user_id", p.id).limit(1).maybeSingle();
      // se il collega ha anche Telegram, memoria e regole personali sono le stesse; altrimenti una chiave tutta sua
      const chat = lk ? Number(lk.chat_id) : -parseInt(p.id.replace(/-/g, "").slice(0, 12), 16);
      const full = p.role === "owner" || !!lk?.full_access;
      const msgs: any[] = [];
      const out: Out = {
        text: async (x) => { msgs.push({ t: x }); },
        kb: async (x, b) => { msgs.push({ t: b.length === 2 && b[0] === "Sì" ? `${x} Scrivi sì o no.` : `${x}\n(${b.join(" / ")})` }); },
        typing: async () => {},
        doc: async (doc) => {
          const { data, error } = await sb.storage.from("docs").createSignedUrl(doc.file_path, 3600, { download: doc.file_name || true });
          if (error || !data?.signedUrl) return `Non riesco ad aprire ${doc.file_name || "il file"}.`;
          msgs.push({ file: { name: doc.file_name || doc.title || "documento", url: data.signedUrl } });
          return null;
        },
      };
      await converse(sb, out, chat, p, c, full, text, false);
      return jres({ messages: msgs });
    } catch (e) {
      console.error(String((e as Error).message || e));
      return jres({ error: "Non riesco a rispondere adesso, riprova tra poco." }, 500);
    }
  }

  const token = Deno.env.get("TELEGRAM_BOT_TOKEN");
  if (!token) return new Response("Token Telegram non configurato", { status: 500 });
  const secret = await sha(token);
  const sbUrl = Deno.env.get("SUPABASE_URL")!, sbKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

  if (req.method === "GET") {
    if (url.searchParams.get("setup") === "1") {
      const hook = `${sbUrl}/functions/v1/telegram-segretaria`;
      const r = await tg(token, "setWebhook", { url: hook, secret_token: secret, allowed_updates: ["message", "callback_query"], drop_pending_updates: true });
      return new Response(r.ok ? "Bot collegato" : "Errore collegamento bot", { status: r.ok ? 200 : 500 });
    }
    return new Response("ok");
  }

  if (url.searchParams.get("cron") === "tick") {
    const sb = createClient(sbUrl, sbKey);
    const { data: cs } = await sb.from("telegram_cron").select("secret").limit(1);
    if (!cs?.[0] || req.headers.get("x-cron-secret") !== cs[0].secret) return new Response("no", { status: 401 });
    try { await cronTick(sb, token); } catch (e) { console.error(String((e as Error).message || e)); }
    return new Response("ok");
  }

  if (req.headers.get("x-telegram-bot-api-secret-token") !== secret) return new Response("no", { status: 401 });

  let chat: number | undefined;
  try {
    const up = await req.json();
    if (typeof up.update_id === "number") { if (seen.has(up.update_id)) return new Response("ok"); seen.add(up.update_id); if (seen.size > 200) seen.delete(seen.values().next().value as number); }
    const m = up.message;
    const cq = up.callback_query;
    const text = String(cq ? (cq.data || "") : (m?.text || "")).trim();
    chat = (cq ? cq.message?.chat?.id : m?.chat?.id) as number | undefined;
    const ctype = cq ? cq.message?.chat?.type : m?.chat?.type;
    const from = cq ? cq.from : m?.from;
    if (cq) {
      // tolgo il giro di attesa sul pulsante e i pulsanti gia' usati
      await tg(token, "answerCallbackQuery", { callback_query_id: cq.id });
      if (cq.message?.message_id && chat) await tg(token, "editMessageReplyMarkup", { chat_id: chat, message_id: cq.message.message_id, reply_markup: { inline_keyboard: [] } });
    }
    if (!chat || ctype !== "private") return new Response("ok");

    const sb = createClient(sbUrl, sbKey);
    const { data: link } = await sb.from("telegram_links").select("user_id, full_access").eq("chat_id", chat).maybeSingle();
    if (!link) {
      await clientMode(sb, token, chat, text, !!cq, from);
      return new Response("ok");
    }
    const { data: p } = await sb.from("profiles").select("id, full_name, role, status, company_id, companies(name, ai_enabled, ai_provider)").eq("id", link.user_id).maybeSingle();
    const c = Array.isArray(p?.companies) ? p?.companies[0] : p?.companies;
    if (!p || p.status !== "active" || !c?.ai_enabled) { await send(token, chat, "La Segretaria non è attiva per il tuo account."); return new Response("ok"); }
    if (!text) { await send(token, chat, "Scrivimi la domanda a testo."); return new Response("ok"); }
    const full = p.role === "owner" || !!link.full_access;
    await converse(sb, tgOut(token, chat, sb), chat, p, c, full, text, !!cq);
  } catch (e) {
    console.error(String((e as Error).message || e));
    if (chat) { try { await send(token, chat, "Non riesco a rispondere adesso, riprova tra poco."); } catch (_) { /* niente */ } }
  }
  return new Response("ok");
});

