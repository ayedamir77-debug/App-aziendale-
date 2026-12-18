// Funzione "richiesta-cliente": riceve le richieste dalla pagina pubblica dei clienti.
// NON ancora pubblicata: va caricata su Supabase solo dopo l'ok di Amir.
// Non serve nessuna chiave nuova. Controlli: campi corti, trappola anti-robot, massimo 5 richieste all'ora per ogni telefono/rete.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...cors, "Content-Type": "application/json" } });
const KINDS: Record<string, string> = { preventivo: "Preventivo", intervento: "Intervento", informazione: "Informazione" };

async function sha(s: string) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(b)).map((x) => x.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Richiesta non valida" }, 405);
  try {
    const b = await req.json();
    if (b.sito) return json({ ok: true }); // trappola anti-robot: se è compilato, finge di andare bene
    const kind = String(b.kind || ""), name = String(b.name || "").trim().slice(0, 80), phone = String(b.phone || "").trim().slice(0, 30), message = String(b.message || "").trim().slice(0, 1500);
    if (!KINDS[kind]) return json({ error: "Scegli cosa ti serve." }, 400);
    if (name.length < 2) return json({ error: "Scrivi il tuo nome." }, 400);
    if (phone.replace(/\D/g, "").length < 6) return json({ error: "Scrivi un numero di telefono valido." }, 400);
    if (message.length < 5) return json({ error: "Scrivi due righe su cosa ti serve." }, 400);

    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const ip = (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || "sconosciuto";
    const ipHash = await sha("rc|" + ip);
    const since = new Date(Date.now() - 3600_000).toISOString();
    const { count } = await admin.from("client_requests").select("id", { count: "exact", head: true }).eq("ip_hash", ipHash).gte("created_at", since);
    if ((count || 0) >= 5) return json({ error: "Hai già mandato diverse richieste. Riprova tra un'ora o chiamaci." }, 429);

    const { data: co } = await admin.from("companies").select("id").order("created_at", { ascending: true }).limit(1).maybeSingle();
    if (!co) return json({ error: "Servizio non disponibile." }, 500);
    const { error } = await admin.from("client_requests").insert({ company_id: co.id, kind, name, phone, message, ip_hash: ipHash });
    if (error) return json({ error: "Non sono riuscito a salvare. Riprova." }, 500);

    // avviso al titolare sul telefono (se qualcosa va storto, la richiesta resta comunque salvata)
    try {
      const { data: cfg } = await admin.from("push_config").select("*").eq("id", 1).maybeSingle();
      if (cfg) {
        webpush.setVapidDetails("mailto:noreply@lightproject.app", cfg.public_key, cfg.private_key);
        const { data: ow } = await admin.from("profiles").select("id").eq("company_id", co.id).eq("role", "owner");
        const { data: subs } = await admin.from("push_subs").select("*").eq("company_id", co.id).in("user_id", (ow || []).map((o: { id: string }) => o.id));
        const payload = JSON.stringify({ title: "📩 Nuova richiesta da " + name, body: KINDS[kind] + ": " + message.slice(0, 120), url: "./?n=richieste" });
        await Promise.all((subs || []).map(async (s: { id: string; endpoint: string; p256dh: string; auth: string }) => {
          try { await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 86400 }); }
          catch (e) { const c = (e as { statusCode?: number }).statusCode; if (c === 404 || c === 410) await admin.from("push_subs").delete().eq("id", s.id); }
        }));
      }
    } catch { /* ignora */ }
    return json({ ok: true });
  } catch {
    return json({ error: "Richiesta non valida" }, 400);
  }
});
