// Funzione "mail-brief": il riassunto del mattino della segretaria, su Telegram.
// Solo mail di lavoro: importanti delle ultime 24 ore, scadenze dei prossimi 7 giorni, preventivi accettati da fatturare.
// Le mail personali e inutili non compaiono. In prova (mail_config.test_user) lo riceve solo quell'utente. Si autentica con x-mail-secret.
// deno-lint-ignore-file no-explicit-any
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const ROME = "Europe/Rome";
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "content-type, x-mail-secret" };
const jres = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...CORS, "content-type": "application/json" } });
const clip = (v: unknown, n: number) => { const s = String(v ?? "").replace(/\s+/g, " ").trim(); return s.length > n ? s.slice(0, n - 1) + "…" : s; };
const itDay = (ymd: string) => new Intl.DateTimeFormat("it-IT", { timeZone: "UTC", weekday: "short", day: "numeric", month: "long" }).format(new Date(ymd + "T12:00:00Z"));
const romeDay = (d = new Date()) => new Intl.DateTimeFormat("sv-SE", { timeZone: ROME }).format(d);
const ICO: Record<string, string> = { bolla: "📦", fattura: "🧾", fisco: "🏛️", cliente: "👤", altro: "📩" };
const NOWORK = "(inutile,personale)";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return new Response("ok");
  const sb: any = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const sent = req.headers.get("x-mail-secret") || "";
  const { data: cfgs } = await sb.from("mail_config").select("company_id, secret, test_user");
  const cfg = (cfgs || []).find((c: any) => c.secret === sent);
  if (!sent || !cfg) return jres({ error: "Non autorizzato" }, 401);
  const co: string = cfg.company_id, testUser: string | null = cfg.test_user || null;
  const token = Deno.env.get("TELEGRAM_BOT_TOKEN");
  if (!token) return jres({ error: "Bot non configurato" }, 500);

  const { data: links } = await sb.from("telegram_links").select("chat_id, user_id, full_access, profiles(role, company_id)");
  const chats: number[] = (links || []).filter((l: any) => { const p = Array.isArray(l.profiles) ? l.profiles[0] : l.profiles; if (testUser) return p?.company_id === co && l.user_id === testUser; return p?.company_id === co && (l.full_access || p?.role === "owner"); }).map((l: any) => Number(l.chat_id));
  if (!chats.length) return jres({ ok: true, sent: 0 });

  const since = new Date(Date.now() - 24 * 3600000).toISOString();
  const today = romeDay(), in7 = romeDay(new Date(Date.now() + 7 * 86400000));
  const { data: recent } = await sb.from("mail_inbox").select("category, important, from_name, from_addr, summary, extra, status").eq("company_id", co).gte("received_at", since).order("received_at", { ascending: false });
  const { data: due } = await sb.from("mail_inbox").select("category, from_name, summary, deadline, deadline_note").eq("company_id", co).neq("status", "gestita").not("category", "in", NOWORK).not("deadline", "is", null).lte("deadline", in7).order("deadline", { ascending: true }).limit(10);
  const { data: toInvoice } = await sb.from("mail_inbox").select("from_name, from_addr, summary").eq("company_id", co).neq("status", "gestita").eq("category", "cliente").eq("extra->>quote_accepted", "true").limit(8);

  const rec: any[] = recent || [];
  const useful = rec.filter((r) => r.category !== "inutile" && r.category !== "personale");
  const junk = rec.length - useful.length;
  const lines: string[] = [`Buongiorno! Ecco il punto di oggi, ${itDay(today)}.`];
  if (useful.length) {
    lines.push(`\nMail di lavoro nelle ultime 24 ore: ${useful.length}${junk ? ` (altre ${junk} non di lavoro le ho messe da parte)` : ""}`);
    for (const r of useful.slice(0, 8)) lines.push(`${ICO[r.category] || "•"} ${clip(r.from_name || r.from_addr, 30)}: ${clip(r.summary, 110)}`);
    if (useful.length > 8) lines.push(`…e altre ${useful.length - 8} nella pagina Caselle mail.`);
  } else lines.push(rec.length ? `\nNelle ultime 24 ore ${rec.length} mail, nessuna di lavoro: le ho messe da parte.` : "\nNessuna mail nuova nelle ultime 24 ore.");
  if ((due || []).length) {
    lines.push("\nScadenze di lavoro nei prossimi 7 giorni:");
    for (const d of due) lines.push(`${d.deadline < today ? "⚠️ in ritardo – " : ""}${itDay(d.deadline)}: ${clip(d.deadline_note || d.summary, 100)}${d.from_name ? ` (${clip(d.from_name, 24)})` : ""}`);
  } else lines.push("\nNessuna scadenza di lavoro nei prossimi 7 giorni.");
  if ((toInvoice || []).length) {
    lines.push("\nPreventivi accettati, da fatturare:");
    for (const t of toInvoice) lines.push(`💶 ${clip(t.from_name || t.from_addr, 30)}: ${clip(t.summary, 100)}`);
  }
  const text = lines.join("\n");
  for (const c of chats) {
    await fetch(`https://api.telegram.org/bot${token}/sendMessage`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ chat_id: c, text: text.slice(0, 4000) }) }).catch(() => null);
  }
  return jres({ ok: true, sent: chats.length });
});
