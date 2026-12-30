import { ImapFlow } from "npm:imapflow@1.0.172";
Deno.serve(async () => {
  const out: Record<string, string> = {};
  for (const [name, host] of [["gmail", "imap.gmail.com"], ["aruba_pec", "imaps.pec.aruba.it"], ["legalmail", "imaps.legalmail.it"], ["outlook", "outlook.office365.com"]]) {
    const c = new ImapFlow({ host, port: 993, secure: true, auth: { user: "test@example.com", pass: "wrong" }, logger: false });
    c.on("error", () => {});
    try { await c.connect(); out[name] = "connesso?!"; await c.logout(); }
    catch (e) { out[name] = String((e as any)?.authenticationFailed ? "TLS ok, login rifiutato (atteso)" : (e as Error).message).slice(0, 160); }
  }
  return new Response(JSON.stringify(out, null, 1), { headers: { "content-type": "application/json" } });
});
