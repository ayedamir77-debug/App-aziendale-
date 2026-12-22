// Funzione "telegram-segretaria": punto d'ingresso (app e Telegram). Il cervello e' in core.ts.
// Telegram disattivato: risponde solo la chat dell'app (?app=1). Il nome della funzione resta perche' l'app lo usa.
// deno-lint-ignore-file no-explicit-any
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { converse, type Out } from "./core.ts";
import { indexArticles, indexAll } from "./art.ts";

const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "authorization, apikey, content-type, x-client-info", "access-control-allow-methods": "POST, OPTIONS" };
const jres = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...CORS, "content-type": "application/json" } });

Deno.serve(async (req) => {
  const url = new URL(req.url);

  // ---- controllo automatico del server: legge le righe nuove dei documenti (chiamato ogni 2 minuti dal database) ----
  if (url.searchParams.get("cron") === "index") {
    const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const { data: cs } = await sb.from("telegram_cron").select("secret").limit(1).maybeSingle();
    if (!cs?.secret || req.headers.get("x-cron-secret") !== cs.secret) return jres({ error: "no" }, 401);
    try { return jres(await indexAll(sb)); } catch (e) { console.error(String((e as Error).message || e)); return jres({ error: "errore" }, 500); }
  }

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
      if (url.searchParams.get("index") === "1") {
        const { data: ip } = await sb.from("profiles").select("company_id, status, companies(ai_enabled, ai_provider)").eq("id", u.user.id).maybeSingle();
        const ic = Array.isArray(ip?.companies) ? ip?.companies[0] : ip?.companies;
        if (!ip || ip.status !== "active" || !ic?.ai_enabled) return jres({ error: "Non attivo." }, 403);
        return jres(await indexArticles(sb, ip.company_id, ic.ai_provider));
      }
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

  // Telegram e' stato tolto: la Segretaria funziona solo dentro l'app (?app=1).
  return new Response("ok");
});
