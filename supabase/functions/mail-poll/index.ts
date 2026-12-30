// Funzione "mail-poll": ogni 5 minuti entra in ogni casella collegata, legge le mail nuove (senza segnarle come lette)
// e le passa a mail-ingest, che le smista. Si autentica con il segreto in mail_config (x-mail-secret).
// Le mail arrivate prima del collegamento della casella vengono ignorate: la segretaria parte da quando la casella e' stata collegata.
// deno-lint-ignore-file no-explicit-any
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { ImapFlow } from "npm:imapflow@1.0.172";
import PostalMime from "npm:postal-mime@2.4.3";
import { encodeBase64 } from "jsr:@std/encoding@1/base64";

const LABEL: Record<string, string> = { gmail: "Gmail", pec_aruba: "PEC Aruba", pec_legalmail: "PEC Legalmail", altro: "Posta" };
const MAX_PER_ACCOUNT = 6;
const FIRST_SCAN = 80;
const MAX_ATT = 10_000_000; // le foto del telefono pesano spesso 4-8 MB

const plain = (html: string) => String(html || "").replace(/<(style|script)[\s\S]*?<\/\1>/gi, " ").replace(/<br\s*\/?>|<\/p>|<\/div>|<\/tr>/gi, "\n").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n");
const bytesOf = (c: any): Uint8Array => (c instanceof Uint8Array ? c : c instanceof ArrayBuffer ? new Uint8Array(c) : new TextEncoder().encode(String(c || "")));

// trasforma una mail letta in quello che serve a mail-ingest; per la PEC guarda dentro l'allegato postacert.eml
async function toPayload(raw: Uint8Array, id: string) {
  const mail: any = await PostalMime.parse(raw);
  let text = String(mail.text || plain(mail.html || ""));
  const atts: any[] = [];
  const take = async (list: any[], depth: number) => {
    for (const a of list || []) {
      const mime = String(a.mimeType || "").toLowerCase(), name = String(a.filename || "allegato");
      const b = bytesOf(a.content);
      if ((mime === "message/rfc822" || /\.eml$/i.test(name)) && depth < 1) {
        try {
          const inner: any = await PostalMime.parse(b);
          const t = String(inner.text || plain(inner.html || ""));
          if (t.trim()) text += "\n\n--- Messaggio allegato ---\n" + t;
          await take(inner.attachments, depth + 1);
        } catch (_) { /* allegato non leggibile */ }
      } else if (/\.xml$/i.test(name) && /daticert|smime/i.test(name)) {
        continue;
      } else if ((mime === "application/pdf" || mime.startsWith("image/")) && b.length <= MAX_ATT) {
        atts.push({ name, mime, data: encodeBase64(b) });
      } else {
        atts.push({ name });
      }
    }
  };
  await take(mail.attachments, 0);
  const from = mail.from ? `${mail.from.name ? '"' + mail.from.name + '" ' : ""}<${mail.from.address || ""}>` : "";
  return { id, from, subject: String(mail.subject || ""), date: mail.date || new Date().toISOString(), body: text, attachments: atts };
}

async function pollAccount(sb: any, acc: any, ingestUrl: string, secret: string, deadline: number) {
  const pass = (await sb.rpc("mail_secret_get", { p_id: acc.vault_secret })).data;
  const upd: any = { last_check: new Date().toISOString() };
  if (!pass) { await sb.from("mail_accounts").update({ ...upd, last_error: "Password non trovata: ricollega la casella." }).eq("id", acc.id); return; }
  const c = new ImapFlow({ host: acc.host, port: acc.port || 993, secure: true, auth: { user: acc.email, pass }, logger: false });
  c.on("error", () => {});
  const since = new Date(acc.created_at).getTime() - 120000; // niente mail precedenti al collegamento
  try {
    await c.connect();
    const lock = await c.getMailboxLock("INBOX", { readOnly: true });
    try {
      const uv = String((c.mailbox as any)?.uidValidity ?? "");
      const fresh = !acc.last_uid || acc.uidvalidity !== uv;
      let uids: number[] = fresh
        ? ((await c.search({ since: new Date(since) }, { uid: true })) || [])
        : ((await c.search({ uid: `${Number(acc.last_uid) + 1}:*` }, { uid: true })) || []);
      uids = [...new Set(uids)].filter((u) => fresh || u > acc.last_uid).sort((a, b) => a - b).slice(0, fresh ? FIRST_SCAN : MAX_PER_ACCOUNT);
      let lastUid = fresh ? 0 : Number(acc.last_uid), failUid = acc.fail_uid, failCount = acc.fail_count || 0, err: string | null = null;
      if (!uids.length) lastUid = lastUid || Math.max(0, Number((c.mailbox as any)?.uidNext || 1) - 1);
      let ingested = 0;
      for (const uid of uids) {
        if (Date.now() > deadline || ingested >= MAX_PER_ACCOUNT) break;
        const msg: any = await c.fetchOne(String(uid), { source: true }, { uid: true });
        let ok = false, old = false;
        try {
          if (!msg?.source) throw new Error("messaggio vuoto");
          const payload = await toPayload(msg.source, `${acc.id}:${uv}:${uid}`);
          const t = new Date(payload.date).getTime();
          if (!isNaN(t) && t < since) { old = true; ok = true; }
          else {
            const r = await fetch(ingestUrl, { method: "POST", headers: { "content-type": "application/json", "x-mail-secret": secret }, body: JSON.stringify({ account: `${LABEL[acc.provider] || "Posta"} ${acc.email}`, messages: [payload] }) });
            const j: any = await r.json().catch(() => ({}));
            ok = r.ok && ((j.done || []).length + (j.skipped || []).length > 0);
            if (!ok) err = "Lettura mail non riuscita";
          }
        } catch (e) { err = String((e as Error).message || e).slice(0, 160); }
        if (ok) { lastUid = uid; failUid = null; failCount = 0; if (!old) ingested++; continue; }
        failCount = failUid === uid ? failCount + 1 : 1; failUid = uid;
        if (failCount >= 3) { lastUid = uid; failUid = null; failCount = 0; err = "Una mail non è stata letta e l'ho saltata (" + (err || "errore") + ")"; continue; }
        break;
      }
      await sb.from("mail_accounts").update({ ...upd, last_uid: lastUid, uidvalidity: uv, fail_uid: failUid, fail_count: failCount, last_error: err, last_ok: new Date().toISOString() }).eq("id", acc.id);
    } finally { lock.release(); }
    await c.logout();
  } catch (e: any) {
    try { c.close(); } catch (_) { /* niente */ }
    const txt = String(e?.responseText || e?.message || "");
    const msg = e?.authenticationFailed || /AUTHENTICATIONFAILED|Invalid credentials/i.test(txt) ? "Password non più accettata: ricollega la casella." : "Non riesco a collegarmi: " + txt.slice(0, 100);
    await sb.from("mail_accounts").update({ ...upd, last_error: msg }).eq("id", acc.id);
  }
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("ok");
  const sb: any = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const sent = req.headers.get("x-mail-secret") || "";
  const { data: cfgs } = await sb.from("mail_config").select("company_id, secret");
  const cfg = (cfgs || []).find((x: any) => x.secret === sent);
  if (!sent || !cfg) return new Response("no", { status: 401 });
  const body = await req.json().catch(() => ({}));
  let q = sb.from("mail_accounts").select("*").eq("company_id", cfg.company_id).eq("active", true).order("last_check", { ascending: true, nullsFirst: true });
  if (body?.account) q = q.eq("id", String(body.account));
  const { data: accs } = await q;
  const ingestUrl = Deno.env.get("SUPABASE_URL") + "/functions/v1/mail-ingest";
  const deadline = Date.now() + 110000;
  for (const acc of accs || []) {
    if (Date.now() > deadline) break;
    await pollAccount(sb, acc, ingestUrl, cfg.secret, deadline);
  }
  return new Response("ok");
});
