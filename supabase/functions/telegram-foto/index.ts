// Imposta la foto profilo del bot Telegram con l'icona dell'app. Usa il segreto TELEGRAM_BOT_TOKEN gia' presente.
Deno.serve(async () => {
  const token = Deno.env.get("TELEGRAM_BOT_TOKEN");
  if (!token) return new Response("Token non configurato", { status: 500 });
  const img = await fetch("https://ayedamir77-debug.github.io/App-aziendale-/icon-512.png");
  if (!img.ok) return new Response("Icona non raggiungibile", { status: 502 });
  const blob = await img.blob();
  const fd = new FormData();
  fd.append("photo", JSON.stringify({ type: "static", photo: "attach://logo" }));
  fd.append("logo", new Blob([await blob.arrayBuffer()], { type: "image/png" }), "icon.png");
  const r = await fetch(`https://api.telegram.org/bot${token}/setMyProfilePhoto`, { method: "POST", body: fd });
  const j = await r.json().catch(() => ({}));
  return new Response(j.ok ? "Foto del bot impostata" : `Errore: ${j.description || r.status}`, { status: j.ok ? 200 : 500 });
});
