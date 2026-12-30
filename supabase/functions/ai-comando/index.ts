// Funzione "ai-comando": trasforma una frase detta o scritta in azioni dell'app (rapportino, cliente, lavoro, chiusura lavoro, nota su lavoro).
// Con {audio, mime} trascrive invece la voce (Gemini) e risponde {text}.
// Stessi segreti di ai-assist-: ANTHROPIC_API_KEY o GEMINI_API_KEY. Risponde solo ai membri attivi se l'IA è accesa.
// Veloce: per Gemini il "ragionamento" è spento se il modello lo permette; altrimenti riprova senza.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...cors, "Content-Type": "application/json" } });

async function askClaude(prompt: string, system: string) {
  const key = Deno.env.get("ANTHROPIC_API_KEY");
  if (!key) throw new Error("Chiave Claude non configurata su Supabase");
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model: Deno.env.get("CLAUDE_MODEL") || "claude-sonnet-5-5", max_tokens: 1800, system, messages: [{ role: "user", content: [{ type: "text", text: prompt }] }] }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j?.error?.message || "Errore Claude");
  return (j.content || []).map((c: { text?: string }) => c.text || "").join("");
}
// Chiamata a Gemini: prova prima con il ragionamento spento (veloce); se il modello non lo accetta riprova normale.
async function gemini(parts: unknown[], system: string | null, jsonOut: boolean, temp: number) {
  const key = Deno.env.get("GEMINI_API_KEY");
  if (!key) throw new Error("Chiave Gemini non configurata su Supabase");
  const model = Deno.env.get("GEMINI_MODEL") || "gemini-2.5-flash";
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`;
  const call = async (fast: boolean) => {
    const generationConfig: Record<string, unknown> = { temperature: temp };
    if (jsonOut) generationConfig.responseMimeType = "application/json";
    if (fast) generationConfig.thinkingConfig = { thinkingBudget: 0 };
    const body: Record<string, unknown> = { contents: [{ role: "user", parts }], generationConfig };
    if (system) body.systemInstruction = { parts: [{ text: system }] };
    const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { r, j: await r.json() };
  };
  let { r, j } = await call(true);
  if (!r.ok && r.status === 400) ({ r, j } = await call(false));
  if (!r.ok) throw new Error(j?.error?.message || "Errore Gemini");
  return (j.candidates?.[0]?.content?.parts || []).map((p: { text?: string }) => p.text || "").join("");
}
const askGemini = (prompt: string, system: string) => gemini([{ text: prompt }], system, true, 0.1);
async function transcribe(audio: string, mime: string) {
  const t = await gemini([
    { text: "Trascrivi in italiano quello che dice la persona che parla più vicina al microfono (chi sta dettando un rapportino o un comando). Ignora radio, musica, TV, annunci e altre persone che parlano in sottofondo o da lontano. Rispondi solo con il testo trascritto, senza commenti e senza virgolette. Se non si sente nessun parlato chiaro e vicino, rispondi con una riga vuota." },
    { inline_data: { mime_type: mime, data: audio } },
  ], null, false, 0);
  return t.trim();
}
const parseJson = (t: string) => {
  const m = t.match(/\{[\s\S]*\}/);
  if (!m) throw new Error("Risposta non leggibile");
  return JSON.parse(m[0]);
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
    });
    const { data: u } = await sb.auth.getUser();
    if (!u?.user) return json({ error: "Accesso non valido" }, 401);
    const { data: p } = await sb.from("profiles").select("status, companies(ai_enabled, ai_provider)").eq("id", u.user.id).maybeSingle();
    const c = Array.isArray(p?.companies) ? p?.companies[0] : p?.companies;
    if (!p || p.status !== "active" || !c?.ai_enabled) return json({ error: "L'assistente IA non è attivo" }, 403);

    const body = await req.json();
    if (body.audio) {
      const audio = String(body.audio);
      if (audio.length > 5_000_000) return json({ error: "Registrazione troppo lunga" }, 413);
      return json({ text: await transcribe(audio, String(body.mime || "audio/aac").slice(0, 40)) });
    }
    const text = String(body.text || "").slice(0, 4000).trim();
    if (!text) return json({ error: "Scrivi o detta un comando" }, 400);
    const today = String(body.today || "").slice(0, 10);
    const lst = (a: unknown, n: number) => (Array.isArray(a) ? a.slice(0, n) : []);
    const clients = lst(body.clients, 300).map((x: { id?: string; name?: string }) => `${x.id} = ${String(x.name || "").slice(0, 80)}`).join("\n");
    const jobs = lst(body.jobs, 200).map((x: { id?: string; title?: string; client?: string }) => `${x.id} = ${String(x.title || "").slice(0, 80)}${x.client ? " (cliente " + String(x.client).slice(0, 60) + ")" : ""}`).join("\n");
    const team = lst(body.team, 30).map((x: { id?: string; name?: string }) => `${x.id} = ${String(x.name || "").slice(0, 60)}`).join("\n");

    const system = "Sei l'assistente di un'azienda di impianti elettrici. Capisci comandi dettati in fretta e li trasformi in azioni. Non inventare nulla che non sia stato detto. Rispondi solo in JSON.";
    const prompt = `Oggi è ${today || "(data non nota)"}. Chi parla: ${String(body.me || "un dipendente").slice(0, 60)}.
Clienti esistenti (id = nome):\n${clients || "(nessuno)"}
Lavori aperti (id = titolo):\n${jobs || "(nessuno)"}
Colleghi (id = nome):\n${team || "(nessuno)"}

Comando: """${text}"""

Rispondi SOLO con JSON: {"actions":[...],"unclear":[string]}
Ogni azione ha un "type":
- "report" (rapportino di lavoro fatto): {"type":"report","day":"AAAA-MM-GG"|null,"job_id":id di un lavoro esistente|null,"client_id":id di un cliente esistente|null,"new_client_name":string|null,"summary":string,"minutes":numero di minuti lavorati|null,"with_ids":[id colleghi che hanno lavorato con chi parla],"materials":[{"desc":string,"qty":number|null,"unit":string|null,"src":"nostro"|"comprato"}]}
- "client" (nuovo cliente): {"type":"client","name":string,"phone":string|null,"address":string|null,"category":"privato"|"azienda"|"comune"|"condominio"|"altro"|null}
- "job" (nuovo lavoro): {"type":"job","title":string,"client_id":id esistente|null,"new_client_name":string|null,"address":string|null,"status":"todo"|"doing"|"done"}
- "close_job" (un lavoro esistente è finito/chiuso): {"type":"close_job","job_id":id di un lavoro esistente}
- "job_note" (nota da aggiungere a un lavoro esistente, es. cosa manca o da ricordare): {"type":"job_note","job_id":id di un lavoro esistente,"note":string breve}
Regole:
- Usa solo gli id delle liste sopra. Se il nome detto somiglia a uno della lista (anche con errori di dettatura) usa quell'id; se non c'è, metti il nome in new_client_name e id null.
- Per close_job e job_note il job_id deve essere di un lavoro della lista; se non sei sicuro quale, non creare l'azione e spiegalo in unclear.
- "summary": elenco puntato breve in italiano, una riga per attività, ogni riga inizia con "• ", senza intercalari; includi problemi e cose rimaste da fare.
- "minutes": converti le ore dette (8 ore = 480, mezz'ora = 30). Se non dice le ore, null. Non sottrarre pause se non le cita.
- "day": "ieri", "oggi" ecc. in data AAAA-MM-GG a partire da oggi; se non dice, null.
- "with_ids": solo colleghi citati della lista; non mettere chi parla.
- "materials": solo materiale citato; "comprato" solo se dice che è stato comprato.
- Un comando può contenere più azioni (es. nuovo cliente e poi rapportino).
- Se il testo sembra preso da una radio, da una conversazione tra altre persone o non è rivolto all'assistente, actions = [] e spiegalo in unclear.
- "unclear": ciò che non è chiaro o manca per eseguire bene (scrivi il punto, senza scuse). Se il comando non è né un rapportino né un cliente né un lavoro né una chiusura o nota di lavoro, actions = [] e spiegalo in unclear.`;
    const out = c.ai_provider === "gemini" ? await askGemini(prompt, system) : await askClaude(prompt, system);
    const j = parseJson(out);
    return json({ actions: Array.isArray(j.actions) ? j.actions : [], unclear: Array.isArray(j.unclear) ? j.unclear : [] });
  } catch (e) {
    return json({ error: String((e as Error).message || e) }, 500);
  }
});
