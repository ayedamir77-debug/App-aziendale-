// Chiamate all'IA (Claude o Gemini) per la Segretaria. Le chiavi sono segreti di Supabase.
// deno-lint-ignore-file no-explicit-any
async function gemini(key: string, prompt: string, sys: string): Promise<string> {
  const own = Deno.env.get("SEC_GEMINI_MODEL");
  const models = [...(own ? [own] : []), "gemini-3.8-flash", "gemini-3.5-flash"];
  let last = "Errore Gemini";
  for (const model of models) {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST", signal: AbortSignal.timeout(40000), headers: { "content-type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({ systemInstruction: { parts: [{ text: sys }] }, contents: [{ role: "user", parts: [{ text: prompt }] }], generationConfig: { maxOutputTokens: 1500, responseMimeType: "application/json" } }),
    });
    const j = await r.json().catch(() => ({}));
    if (r.ok) return (j.candidates?.[0]?.content?.parts || []).map((x: { text?: string }) => x.text || "").join("");
    last = j?.error?.message || last;
  }
  throw new Error(last);
}
async function claude(key: string, prompt: string, sys: string): Promise<string> {
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST", signal: AbortSignal.timeout(55000), headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model: Deno.env.get("SEC_CLAUDE_MODEL") || "claude-sonnet-5-5", max_tokens: 3000, system: sys, messages: [{ role: "user", content: [{ type: "text", text: prompt }] }] }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j?.error?.message || "Errore Claude");
  return (j.content || []).map((x: { text?: string }) => x.text || "").join("");
}
export async function callAI(provider: string | null, prompt: string, sys: string): Promise<string> {
  if (provider === "gemini") {
    const key = Deno.env.get("GEMINI_API_KEY");
    if (!key) throw new Error("Chiave Gemini non configurata");
    return gemini(key, prompt, sys);
  }
  const key = Deno.env.get("ANTHROPIC_API_KEY");
  if (!key) throw new Error("Chiave Claude non configurata");
  return claude(key, prompt, sys);
}

// Cerca in rete (Gemini con la ricerca Google): serve per capire cos'e' un articolo letto su una bolla.
export async function askWeb(prompt: string): Promise<{ text: string; src: string[] }> {
  const key = Deno.env.get("GEMINI_API_KEY");
  if (!key) throw new Error("Chiave Gemini non configurata");
  const own = Deno.env.get("GEMINI_MODEL");
  const models = [...(own ? [own] : []), "gemini-3.8-flash", "gemini-3.5-flash"];
  let last = "Errore Gemini";
  for (const model of models) {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST", headers: { "content-type": "application/json", "x-goog-api-key": key }, signal: AbortSignal.timeout(20000),
      body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: prompt }] }], tools: [{ google_search: {} }], generationConfig: { maxOutputTokens: 600 } }),
    });
    const j = await r.json().catch(() => ({}));
    if (r.ok) {
      const text = (j.candidates?.[0]?.content?.parts || []).map((x: { text?: string }) => x.text || "").join("").trim();
      const seen = new Set<string>(); const src: string[] = [];
      for (const c of (j.candidates?.[0]?.groundingMetadata?.groundingChunks || []) as any[]) { const u = c?.web?.uri; if (u && !seen.has(u)) { seen.add(u); src.push(u); } }
      return { text, src };
    }
    last = j?.error?.message || last;
  }
  throw new Error(last);
}
