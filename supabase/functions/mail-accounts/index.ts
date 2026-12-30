// Funzione "mail-accounts": collega o scollega una casella di posta dalla pagina "Caselle mail" dell'app. Ognuno gestisce solo le proprie.
// La password viene provata subito sulla casella e poi messa nella cassaforte cifrata (Vault): non viene mai restituita all'app.
// deno-lint-ignore-file no-explicit-any
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { ImapFlow } from "npm:imapflow@1.0.172";

const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "authorization, apikey, content-type, x-client-info", "access-control-allow-methods": "POST, OPTIONS" };
const jres = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...CORS, "content-type": "application/json" } });
const HOSTS: Record<string, string> = { gmail: "imap.gmail.com", pec_aruba: "imaps.pec.aruba.it", pec_legalmail: "mbox.cert.legalmail.it" };
const NAMES: Record<string, string> = { gmail: "Gmail", pec_aruba: "PEC Aruba", pec_legalmail: "PEC Legalmail", altro: "Posta" };

function hostOk(h: string) {
  return /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*\.[a-z]{2,}$/i.test(h) && !/\.(internal|local|lan|localhost|supabase\.co|supabase\.in)$/i.test(h);
}

async function testLogin(host: string, port: number, user: string, pass: string): Promise<string | null> {
  const c = new ImapFlow({ host, port, secure: true, auth: { user, pass }, logger: false });
  c.on("error", () => {});
  try {
    await c.connect();
    const lock = await c.getMailboxLock("INBOX", { readOnly: true });
    lock.release();
    await c.logout();
    return null;
  } catch (e: any) {
    try { c.close(); } catch (_) { /* niente */ }
    const txt = String(e?.responseText || e?.message || "");
    if (e?.authenticationFailed || /AUTHENTICATIONFAILED|Invalid credentials|auth/i.test(txt)) return "Mail o password non accettate. Per Gmail serve una password per app, non quella normale.";
    if (/ENOTFOUND|getaddrinfo/i.test(txt)) return "Non trovo il server di questa posta. Controlla il tipo di posta scelto.";
    return "Non riesco a collegarmi alla casella: " + txt.slice(0, 120);
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return jres({ error: "Metodo non valido" }, 405);
  const sb: any = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  try {
    const jwt = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
    const { data: u } = await sb.auth.getUser(jwt);
    if (!u?.user) return jres({ error: "Sessione scaduta: riapri l'app." }, 401);
    const { data: p } = await sb.from("profiles").select("id, company_id, status").eq("id", u.user.id).maybeSingle();
    if (!p || p.status !== "active") return jres({ error: "Account non attivo." }, 403);
    const body = await req.json().catch(() => ({}));

    if (body?.action === "remove") {
      const { data: acc } = await sb.from("mail_accounts").select("id, vault_secret").eq("id", String(body.id || "")).eq("company_id", p.company_id).eq("created_by", p.id).maybeSingle();
      if (!acc) return jres({ error: "Casella non trovata." }, 404);
      await sb.from("mail_accounts").delete().eq("id", acc.id);
      if (acc.vault_secret) await sb.rpc("mail_secret_del", { p_id: acc.vault_secret });
      return jres({ ok: true });
    }

    if (body?.action === "add") {
      const provider = String(body.provider || "");
      if (!["gmail", "pec_aruba", "pec_legalmail", "altro"].includes(provider)) return jres({ error: "Scegli il tipo di posta." }, 400);
      const email = String(body.email || "").trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 160) return jres({ error: "L'indirizzo mail non sembra giusto." }, 400);
      const password = String(body.password || "").replace(/\s+/g, provider === "gmail" ? "" : " ").trim();
      if (!password || password.length > 200) return jres({ error: "Incolla la password." }, 400);
      const host = provider === "altro" ? String(body.host || "").trim().toLowerCase() : HOSTS[provider];
      if (!hostOk(host)) return jres({ error: "Scrivi il server della posta, per esempio imap.tuodominio.it." }, 400);
      const { data: dup } = await sb.from("mail_accounts").select("id").eq("company_id", p.company_id).eq("email", email).maybeSingle();
      if (dup) return jres({ error: "Questa casella è già collegata." }, 409);
      const bad = await testLogin(host, 993, email, password);
      if (bad) return jres({ error: bad }, 400);
      const { data: sid, error: se } = await sb.rpc("mail_secret_set", { p_pwd: password, p_name: "mail-" + crypto.randomUUID() });
      if (se || !sid) return jres({ error: "Non sono riuscita a salvare la password in modo sicuro." }, 500);
      const { data: row, error: ie } = await sb.from("mail_accounts").insert({ company_id: p.company_id, provider, email, host, port: 993, vault_secret: sid, created_by: p.id }).select("id").single();
      if (ie) { await sb.rpc("mail_secret_del", { p_id: sid }); return jres({ error: "Non sono riuscita a salvare la casella." }, 500); }
      // faccio partire subito la prima lettura, senza aspettare i 5 minuti
      const { data: cfg } = await sb.from("mail_config").select("secret").eq("company_id", p.company_id).maybeSingle();
      if (cfg?.secret) fetch(Deno.env.get("SUPABASE_URL") + "/functions/v1/mail-poll", { method: "POST", headers: { "content-type": "application/json", "x-mail-secret": cfg.secret }, body: JSON.stringify({ account: row.id }) }).catch(() => null);
      return jres({ ok: true, id: row.id, name: NAMES[provider] });
    }
    return jres({ error: "Azione non valida" }, 400);
  } catch (e) {
    console.error(String((e as Error).message || e));
    return jres({ error: "Non riesco a completare adesso, riprova tra poco." }, 500);
  }
});
