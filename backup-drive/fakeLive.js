/* finto Supabase per il backup: serve i dati già scaricati (window.__DUMP) all'app vera, così Excel e PDF escono identici a quelli dell'app */
const D = window.__DUMP || {};
const store = {}; for (const t of Object.keys(D)) store[t] = D[t].map((r) => ({ ...r }));
const EMB = { clients: "client_id", jobs: "job_id", profiles: "user_id", companies: "company_id" };
const embed = (table, r, sel) => {
  const out = { ...r };
  for (const m of String(sel || "").matchAll(/(\w+)\(([^)]*)\)/g)) {
    const n = m[1];
    if (n === "job_assignments" || n === "reports" || n === "documents") out[n] = (store[n] || []).filter((x) => x.job_id === r.id);
    else { const fk = n === "profiles" ? (r.user_id ? "user_id" : r.uploaded_by ? "uploaded_by" : r.id && table === "companies" ? null : "user_id") : EMB[n]; out[n] = fk ? ((store[n] || []).find((x) => x.id === r[fk]) || null) : null; }
  }
  return out;
};
function qb(table) {
  const f = []; let sel = "*", single = false, ord = null; const b = {};
  b.select = (s) => { sel = s || "*"; return b; }; b.limit = () => b; b.order = (k, o) => { ord = [k, !(o && o.ascending === false)]; return b; };
  b.eq = (k, v) => { f.push((r) => r[k] === v); return b; }; b.is = (k, v) => { f.push((r) => (r[k] ?? null) === v); return b; }; b.neq = (k, v) => { f.push((r) => r[k] !== v); return b; };
  b.gte = (k, v) => { f.push((r) => r[k] >= v); return b; }; b.gt = (k, v) => { f.push((r) => r[k] > v); return b; }; b.lte = (k, v) => { f.push((r) => r[k] <= v); return b; }; b.lt = (k, v) => { f.push((r) => r[k] < v); return b; };
  b.in = (k, vs) => { f.push((r) => vs.includes(r[k])); return b; }; b.not = (k, op, v) => { f.push((r) => (r[k] ?? null) !== v); return b; };
  b.ilike = () => b; b.like = () => b; b.or = () => b; b.insert = () => b; b.update = () => b; b.delete = () => b; b.upsert = () => b;
  b.single = () => { single = true; return b; }; b.maybeSingle = b.single;
  b.then = (res, rej) => {
    let out = (store[table] || []).filter((r) => f.every((x) => x(r)));
    if (ord) out = out.slice().sort((a, c) => { const x = a[ord[0]], y = c[ord[0]]; return (x == null ? 1 : y == null ? -1 : String(x).localeCompare(String(y))) * (ord[1] ? 1 : -1); });
    out = out.map((r) => embed(table, r, sel));
    return Promise.resolve({ data: single ? out[0] || null : out, error: null }).then(res, rej);
  };
  return b;
}
export function createClient() {
  return {
    functions: { invoke: async () => ({ data: null, error: null }) },
    auth: { getSession: async () => ({ data: { session: { user: { id: window.__ME, email: "backup@local" } } } }), onAuthStateChange: () => {}, signOut: async () => {}, updateUser: async () => ({ error: null }), resetPasswordForEmail: async () => ({ error: null }) },
    from: qb, rpc: async () => ({ data: null, error: null }),
    storage: { from: () => ({ upload: async () => ({}), download: async () => ({ data: new Blob(["x"]), error: null }), remove: async () => ({}), list: async () => ({ data: [], error: null }), createSignedUrls: async () => ({ data: [] }), createSignedUrl: async () => ({ data: { signedUrl: "" } }), getPublicUrl: () => ({ data: { publicUrl: "" } }) }) },
    channel: () => ({ on() { return this; }, subscribe() { return this; } }), removeChannel: () => {}
  };
}
