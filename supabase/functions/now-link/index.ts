const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'content-type',
  'Content-Type': 'application/json',
};

const QUERY = `query($s:String!){popularTitles(country:IT,first:8,filter:{searchQuery:$s}){edges{node{objectType content(country:IT,language:it){title originalReleaseYear} offers(country:IT,platform:WEB){package{shortName} standardWebURL}}}}}`;
const PLATS = ['ntv', 'nfx', 'dnp', 'mxx', 'prv'];

function norm(s: string) {
  return (s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
  const u = new URL(req.url);
  const t = (u.searchParams.get('t') || '').slice(0, 120);
  const year = parseInt(u.searchParams.get('y') || '0', 10);
  const p = PLATS.includes(u.searchParams.get('p') || '') ? u.searchParams.get('p')! : 'ntv';
  if (!t) return new Response(JSON.stringify({ error: 'manca t' }), { status: 400, headers: CORS });
  try {
    const r = await fetch('https://apis.justwatch.com/graphql', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query: QUERY, variables: { s: t } }),
    });
    const j = await r.json();
    const edges = j?.data?.popularTitles?.edges || [];
    const want = norm(t);
    let best: any = null;
    let bestScore = -1;
    for (const e of edges) {
      const n = e.node;
      const off = (n.offers || []).find((o: any) => o.package?.shortName === p && o.standardWebURL);
      if (!off) continue;
      const title = n.content?.title || '';
      let score = 0;
      if (norm(title) === want) score += 10;
      if (year && n.content?.originalReleaseYear === year) score += 5;
      if (score > bestScore) { bestScore = score; best = { title, year: n.content?.originalReleaseYear, type: n.objectType, url: off.standardWebURL }; }
    }
    if (!best) return new Response(JSON.stringify({ found: false }), { headers: CORS });
    const url: string = best.url;
    const rid = (url.match(/R_\d+_HD/) || [])[0] || null;
    const serie = (url.match(/sky[a-z0-9]+_[0-9a-f]{16,}/) || [])[0] || null;
    const slug = (url.match(/\/streaming\/([a-z0-9-]+)\//) || [])[1] || null;
    const nid = (url.match(/netflix\.com\/(?:[a-z-]+\/)?title\/(\d+)/) || [])[1] || null;
    const uuid = (url.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/) || [])[0] || null;
    return new Response(JSON.stringify({ found: true, ...best, rid, serie, slug, nid, uuid }), { headers: CORS });
  } catch (e) {
    return new Response(JSON.stringify({ error: String(e) }), { status: 502, headers: CORS });
  }
});
