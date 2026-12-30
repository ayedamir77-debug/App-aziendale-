// Avvisa su Telegram i colleghi con accesso completo quando qualcuno fa un rapportino. Chiamata dal database (trigger) con segreto.
// deno-lint-ignore-file no-explicit-any
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

Deno.serve(async (req) => {
  const url = new URL(req.url);
  const token = Deno.env.get("TELEGRAM_BOT_TOKEN");
  if (!token) return new Response("no token", { status: 500 });
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data: cs } = await sb.from("telegram_cron").select("secret").limit(1);
  if (!cs?.[0] || req.headers.get("x-cron-secret") !== cs[0].secret) return new Response("no", { status: 401 });
  try {
    const id = String(url.searchParams.get("id") || "");
    const { data: r } = await sb.from("reports").select("user_id,job_id,summary,materials,minutes,t_from,t_to").eq("id", id).maybeSingle();
    if (r) {
      const [{ data: au }, { data: jb }, { data: ls }] = await Promise.all([
        sb.from("profiles").select("full_name").eq("id", r.user_id).maybeSingle(),
        sb.from("jobs").select("title,clients(name)").eq("id", r.job_id).maybeSingle(),
        sb.from("telegram_links").select("chat_id,user_id,full_access"),
      ]);
      const first = String(au?.full_name || "Un collega").split(" ")[0];
      const m0 = Number(r.minutes) || 0;
      const ore = m0 ? ` (${Math.floor(m0 / 60)}h${m0 % 60 ? String(m0 % 60).padStart(2, "0") : ""}${r.t_from ? `, ${r.t_from}-${r.t_to}` : ""})` : "";
      const mats = Array.isArray(r.materials) ? (r.materials as any[]).map((m: any) => `${m?.qty != null ? m.qty + " " : ""}${m?.unit ? m.unit + " " : ""}${m?.desc || ""}`.trim()).filter(Boolean).slice(0, 8) : [];
      const cl = (jb as any)?.clients?.name;
      const msg = `📝 ${first} ha fatto un rapportino${ore}\n${jb?.title || "Lavoro"}${cl ? " · " + cl : ""}\n${String(r.summary || "").slice(0, 900)}${mats.length ? "\nMateriale: " + mats.join("; ") : ""}`;
      for (const l of (ls || []) as any[]) {
        if (l.user_id === r.user_id || !l.full_access) continue;
        await fetch(`https://api.telegram.org/bot${token}/sendMessage`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ chat_id: l.chat_id, text: msg.slice(0, 4000) }) });
      }
    }
  } catch (e) { console.error(String((e as Error).message || e)); }
  return new Response("ok");
});
