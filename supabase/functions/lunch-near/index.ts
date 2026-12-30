// Cerca bar, trattorie e ristoranti vicino a una posizione (dati OpenStreetMap). Solo utenti attivi.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type" };
const json = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const KN: Record<string, string> = { restaurant: "Ristorante/trattoria", fast_food: "Fast food", cafe: "Bar/caffè", pub: "Pub", bar: "Bar" };
const UA = "LightProjectApp/1.0 (app aziendale)";
const MIRRORS = ["https://overpass-api.de/api/interpreter", "https://overpass.private.coffee/api/interpreter", "https://overpass.kumi.systems/api/interpreter"];
const log: string[] = [];
async function tf(url: string, init: RequestInit, ms: number) {
  const ac = new AbortController(); const t = setTimeout(() => ac.abort(), ms);
  try { return await fetch(url, { ...init, signal: ac.signal }); } finally { clearTimeout(t); }
}
const clean = (t: string) => { const m = t.match(/<remark[^>]*>([\s\S]*?)<\/remark>/); return (m ? m[1] : t.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim().slice(0, 140); };
async function overpass(q: string) {
  for (const base of MIRRORS) {
    const host = base.split("/")[2];
    try {
      const r = await tf(base, { method: "POST", body: "data=" + encodeURIComponent(q), headers: { "User-Agent": UA, "Content-Type": "application/x-www-form-urlencoded" } }, 12000);
      const txt = await r.text();
      if (r.ok && txt.trimStart().startsWith("{")) { const j = JSON.parse(txt); if (Array.isArray(j.elements)) return j.elements; }
      log.push(host + " " + r.status + ": " + clean(txt));
    } catch (e) { log.push(host + ": " + String((e as Error).message || e).slice(0, 60)); }
  }
  return null;
}
async function nominatim(lat: number, lng: number, rad: number) {
  const dLat = rad / 111000, dLng = rad / (111000 * Math.cos(lat * Math.PI / 180));
  const vb = [lng - dLng, lat + dLat, lng + dLng, lat - dLat].join(",");
  const out: any[] = [];
  for (const term of ["ristorante", "trattoria", "bar", "pizzeria"]) {
    try {
      const r = await tf(`https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(term)}&format=jsonv2&limit=40&bounded=1&viewbox=${vb}&addressdetails=1&accept-language=it`, { headers: { "User-Agent": UA } }, 8000);
      if (!r.ok) { log.push("nominatim " + term + ": " + r.status); continue; }
      const a = await r.json();
      for (const x of a) out.push({ name: String(x.name || x.display_name || "").split(",")[0], lat: Number(x.lat), lng: Number(x.lon), kind: term === "bar" ? "Bar" : term === "pizzeria" ? "Pizzeria" : "Ristorante/trattoria", addr: [x.address?.road, x.address?.house_number, x.address?.town || x.address?.village || x.address?.city].filter(Boolean).join(" "), hours: "", phone: "" });
    } catch (e) { log.push("nominatim " + term + ": " + String((e as Error).message || e).slice(0, 60)); }
  }
  return out;
}
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } } });
    const { data: u } = await sb.auth.getUser();
    if (!u?.user) return json({ error: "Accesso non valido" }, 401);
    const { data: p } = await sb.from("profiles").select("status").eq("id", u.user.id).maybeSingle();
    if (!p || p.status !== "active") return json({ error: "Accesso non valido" }, 403);
    const b = await req.json();
    const lat = Number(b.lat), lng = Number(b.lng), rad = Math.min(5000, Math.max(500, Number(b.radius) || 2500));
    if (!isFinite(lat) || !isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return json({ error: "Posizione non valida" }, 400);
    const f = `[amenity~"restaurant|fast_food|cafe|pub|bar"][name]`;
    const q = `[out:json][timeout:20];(node(around:${rad},${lat},${lng})${f};way(around:${rad},${lat},${lng})${f};);out center 120;`;
    let places: any[] = [];
    const els = await overpass(q);
    if (els) {
      places = els.map((x: any) => {
        const t = x.tags || {}, la = x.lat ?? x.center?.lat, ln = x.lon ?? x.center?.lon;
        if (la == null || ln == null) return null;
        return { name: t.name, lat: la, lng: ln, kind: KN[t.amenity] || "", addr: [t["addr:street"], t["addr:housenumber"], t["addr:city"]].filter(Boolean).join(" "), hours: t.opening_hours || "", phone: t.phone || t["contact:phone"] || "" };
      }).filter(Boolean);
    } else {
      places = await nominatim(lat, lng, rad);
      const seen = new Set<string>(); places = places.filter((x) => x.name && isFinite(x.lat) && !seen.has(x.name + x.lat.toFixed(4)) && seen.add(x.name + x.lat.toFixed(4)));
    }
    if (!places.length && log.length) return json({ error: "Il servizio delle mappe non risponde. " + log.join(" | ").slice(0, 500) }, 502);
    return json({ places });
  } catch (e) { return json({ error: String((e as Error).message || e) }, 500); }
});
