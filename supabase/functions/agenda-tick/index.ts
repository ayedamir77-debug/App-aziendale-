// "agenda-tick": ogni minuto manda i promemoria degli appuntamenti (notifica sul telefono).
// Un appuntamento può essere solo di chi lo crea, per persone scelte (for_users) o per tutti (for_all).
// Chiamata solo dal timer interno (chiave segreta nell'intestazione x-cron-secret).
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json" } });
const TZ = "Europe/Rome";

function romeToUtc(y: number, m: number, d: number, h: number, mi: number): number {
  const guess = Date.UTC(y, m - 1, d, h, mi);
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour12: false, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(guess));
  const g = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  const asRome = Date.UTC(g("year"), g("month") - 1, g("day"), g("hour") % 24, g("minute"));
  return guess - (asRome - guess);
}
function romeParts(ms: number) {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour12: false, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(ms));
  const g = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  return { y: g("year"), m: g("month"), d: g("day"), h: g("hour") % 24, mi: g("minute") };
}
const pad = (n: number) => String(n).padStart(2, "0");

Deno.serve(async (req) => {
  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const { data: sec } = await admin.from("telegram_cron").select("secret").limit(1).maybeSingle();
    if (!sec || req.headers.get("x-cron-secret") !== sec.secret) return json({ error: "no" }, 401);

    const now = Date.now();
    const { data: rows, error: rErr } = await admin.from("appointments").select("*").gte("start_at", new Date(now - 20 * 60000).toISOString()).lte("start_at", new Date(now + 40 * 3600000).toISOString());
    if (rErr) { console.error("agenda-tick: lettura appuntamenti fallita", rErr.message); return json({ error: rErr.message }, 500); }
    const due: { a: any; code: string; start: number }[] = [];
    for (const a of rows || []) {
      const start = new Date(a.start_at).getTime();
      for (const code of a.remind || []) {
        if ((a.sent || []).includes(code)) continue;
        let fire: number;
        if (code === "morning") {
          const p = romeParts(start);
          fire = romeToUtc(p.y, p.m, p.d, 8, 0);
          if (fire >= start - 30 * 60000) fire = start - 60 * 60000;
        } else { const n = Number(code); if (!isFinite(n)) continue; fire = start - n * 60000; }
        if (now >= fire && now < fire + 20 * 60000) due.push({ a, code, start });
      }
    }
    if (!due.length) return json({ sent: 0 });

    const { data: cfg } = await admin.from("push_config").select("*").eq("id", 1).maybeSingle();
    if (!cfg) return json({ error: "Chiavi notifiche mancanti" }, 500);
    webpush.setVapidDetails("mailto:noreply@lightproject.app", cfg.public_key, cfg.private_key);

    let sent = 0;
    for (const { a, code, start } of due) {
      // segno subito come inviato: un promemoria non parte due volte
      const { error: upErr } = await admin.from("appointments").update({ sent: [...(a.sent || []), code] }).eq("id", a.id).not("sent", "cs", "{" + code + "}");
      if (upErr) { console.error("agenda-tick: segno inviato fallito", upErr.message); continue; }
      const p = romeParts(start), hh = pad(p.h) + ":" + pad(p.mi);
      const when = code === "0" ? "adesso" : code === "morning" ? "oggi alle " + hh : "tra " + (Number(code) >= 60 ? (Number(code) / 60) + (Number(code) === 60 ? " ora" : " ore") : code + " minuti") + " (" + hh + ")";

      // destinatari: chi lo crea + persone scelte (o tutta l'azienda)
      let ids: string[] = [a.user_id, ...(a.for_users || [])];
      if (a.for_all) { const { data: pr } = await admin.from("profiles").select("id").eq("company_id", a.company_id); ids = [...ids, ...(pr || []).map((x: any) => x.id)]; }
      ids = [...new Set(ids)];
      let creator = "";
      if (ids.length > 1) { const { data: cr } = await admin.from("profiles").select("full_name").eq("id", a.user_id).maybeSingle(); creator = cr?.full_name || ""; }

      for (const uid of ids) {
        const mine = uid === a.user_id;
        const payload = JSON.stringify({ title: mine || !creator ? "🔔 Appuntamento" : "🔔 Appuntamento di " + creator, body: String(a.title).slice(0, 100) + " — " + when, url: "./?n=agenda" });
        const { data: subs } = await admin.from("push_subs").select("*").eq("user_id", uid);
        await Promise.all((subs || []).map(async (s: any) => {
          try { await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 3600, urgency: "high" }); sent++; }
          catch (e) { const c = (e as { statusCode?: number }).statusCode; if (c === 404 || c === 410) await admin.from("push_subs").delete().eq("id", s.id); }
        }));
      }
    }
    return json({ due: due.length, sent });
  } catch (e) { return json({ error: String((e as Error).message || e) }, 500); }
});
