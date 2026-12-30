/* Scanner delle bolle: riceve una foto e restituisce la pagina raddrizzata e pulita, come uscita da uno scanner.
   Gira in un worker, cosi' l'app non si blocca. Per i fornitori noti (scanner-moduli.json) riconosce il modulo stampato
   e spiana anche i fogli curvi; per gli altri cerca i quattro angoli del foglio. Se non e' sicuro restituisce null: resta la foto. */
"use strict";
const SCN = (() => {
  const W = 1654, H = 2339, TS = 1600 / H;            // pagina A4 in uscita e scala dei moduli
  const PAT = (() => {                                  // coppie di punti fisse per descrivere un dettaglio
    let s = 12345; const rnd = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
    const ga = () => { let v; do { v = Math.sqrt(-2 * Math.log(rnd() + 1e-9)) * Math.cos(6.283185 * rnd()) * 6.2; } while (Math.abs(v) > 13); return v; };
    const p = new Float32Array(1024); for (let i = 0; i < 1024; i++) p[i] = ga(); return p;
  })();
  const CIR = [[0, -3], [1, -3], [2, -2], [3, -1], [3, 0], [3, 1], [2, 2], [1, 3], [0, 3], [-1, 3], [-2, 2], [-3, 1], [-3, 0], [-3, -1], [-2, -2], [-1, -3]];

  function toGray(d, w, h) { const g = new Uint8Array(w * h); for (let i = 0, p = 0; p < g.length; i += 4, p++) g[p] = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8; return g; }
  function resizeG(g, w, h, nw, nh) {
    const o = new Uint8Array(nw * nh), sx = w / nw, sy = h / nh;
    for (let y = 0; y < nh; y++) { const fy = Math.max(0, (y + .5) * sy - .5), y0 = Math.min(h - 1, fy | 0), y1 = Math.min(h - 1, y0 + 1), b = fy - y0;
      for (let x = 0; x < nw; x++) { const fx = Math.max(0, (x + .5) * sx - .5), x0 = Math.min(w - 1, fx | 0), x1 = Math.min(w - 1, x0 + 1), a = fx - x0;
        o[y * nw + x] = (g[y0 * w + x0] * (1 - a) + g[y0 * w + x1] * a) * (1 - b) + (g[y1 * w + x0] * (1 - a) + g[y1 * w + x1] * a) * b + .5; } }
    return o;
  }
  function blurF(src, w, h, r) {                        // media mobile separabile
    const t = new Float32Array(w * h), o = new Float32Array(w * h), n = 2 * r + 1;
    for (let y = 0; y < h; y++) { let s = 0; for (let k = -r; k <= r; k++) s += src[y * w + Math.min(w - 1, Math.max(0, k))];
      for (let x = 0; x < w; x++) { t[y * w + x] = s / n; s += src[y * w + Math.min(w - 1, x + r + 1)] - src[y * w + Math.max(0, x - r)]; } }
    for (let x = 0; x < w; x++) { let s = 0; for (let k = -r; k <= r; k++) s += t[Math.min(h - 1, Math.max(0, k)) * w + x];
      for (let y = 0; y < h; y++) { o[y * w + x] = s / n; s += t[Math.min(h - 1, y + r + 1) * w + x] - t[Math.max(0, y - r) * w + x]; } }
    return o;
  }
  function flat(g, w, h) {                              // contrasto locale uniforme: ombre e luci non contano piu'
    const m = blurF(g, w, h, 20), o = new Uint8Array(w * h);
    for (let i = 0; i < o.length; i++) o[i] = Math.max(0, Math.min(255, 160 * g[i] / Math.max(12, m[i])));
    return o;
  }
  function fast(g, w, h, thr) {
    const off = CIR.map(([x, y]) => y * w + x), sc = new Float32Array(w * h), B = 19;
    for (let y = B; y < h - B; y++) for (let x = B; x < w - B; x++) {
      const p = y * w + x, c = g[p], hi = c + thr, lo = c - thr;
      let a = 0, b = 0; for (let k = 0; k < 16; k += 4) { const v = g[p + off[k]]; if (v > hi) a++; else if (v < lo) b++; }
      if (a < 2 && b < 2) continue;
      let run = 0, ok = false, up = 0;
      for (let k = 0; k < 25; k++) { const v = g[p + off[k & 15]], s = v > hi ? 1 : v < lo ? -1 : 0; if (s && s === up) run++; else { up = s; run = s ? 1 : 0; } if (run >= 9) { ok = true; break; } }
      if (!ok) continue;
      let ixx = 0, iyy = 0, ixy = 0;                    // Harris: tiene gli angoli veri, non i bordi
      for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) { const q = p + dy * w + dx, gx = g[q + 1] - g[q - 1], gy = g[q + w] - g[q - w]; ixx += gx * gx; iyy += gy * gy; ixy += gx * gy; }
      const r = ixx * iyy - ixy * ixy - .04 * (ixx + iyy) * (ixx + iyy); if (r > 0) sc[p] = Math.sqrt(r);
    }
    return sc;
  }
  function pick(sc, w, h, cell, per) {
    const out = [];
    for (let cy = 0; cy < h; cy += cell) for (let cx = 0; cx < w; cx += cell) {
      const l = [];
      for (let y = Math.max(1, cy); y < Math.min(h - 1, cy + cell); y++) for (let x = Math.max(1, cx); x < Math.min(w - 1, cx + cell); x++) {
        const p = y * w + x, v = sc[p]; if (!v) continue;
        if (v >= sc[p - 1] && v > sc[p + 1] && v >= sc[p - w] && v > sc[p + w] && v >= sc[p - w - 1] && v >= sc[p - w + 1] && v > sc[p + w - 1] && v > sc[p + w + 1]) l.push([v, x, y]);
      }
      l.sort((a, b) => b[0] - a[0]); for (let i = 0; i < Math.min(per, l.length); i++) out.push(l[i]);
    }
    return out;
  }
  function feats(g0, w0, h0, opt) {                     // dettagli della pagina: posizione + firma da 256 bit
    const xs = [], ys = [], ds = [], levels = opt.levels || [1];
    for (const s of levels) {
      const w = Math.round(w0 * s), h = Math.round(h0 * s); if (w < 120 || h < 120) continue;
      const gg = s === 1 ? g0 : resizeG(g0, w0, h0, w, h), g = flat(gg, w, h), sm = blurF(g, w, h, 2);
      for (const [, x, y] of pick(fast(g, w, h, 14), w, h, opt.cell || 40, opt.per || 6)) {
        let ca = 1, sa = 0;
        if (opt.turn) { let mx = 0, my = 0; for (let dy = -14; dy <= 14; dy++) for (let dx = -14; dx <= 14; dx++) { if (dx * dx + dy * dy > 196) continue; const v = g[(y + dy) * w + x + dx]; mx += dx * v; my += dy * v; } const n = Math.hypot(mx, my) || 1; ca = mx / n; sa = my / n; }
        const d = new Uint32Array(8); let bad = false;
        for (let i = 0; i < 256; i++) {
          const ax = PAT[4 * i], ay = PAT[4 * i + 1], bx = PAT[4 * i + 2], by = PAT[4 * i + 3];
          const x1 = x + Math.round(ax * ca - ay * sa), y1 = y + Math.round(ax * sa + ay * ca), x2 = x + Math.round(bx * ca - by * sa), y2 = y + Math.round(bx * sa + by * ca);
          if (x1 < 0 || y1 < 0 || x2 < 0 || y2 < 0 || x1 >= w || x2 >= w || y1 >= h || y2 >= h) { bad = true; break; }
          if (sm[y1 * w + x1] < sm[y2 * w + x2]) d[i >> 5] |= 1 << (i & 31);
        }
        if (bad) continue; xs.push((x + .5) / s - .5); ys.push((y + .5) / s - .5); ds.push(d);
      }
    }
    return { n: xs.length, x: Float32Array.from(xs), y: Float32Array.from(ys), d: ds };
  }
  const pop = (v) => { v -= (v >>> 1) & 0x55555555; v = (v & 0x33333333) + ((v >>> 2) & 0x33333333); return (((v + (v >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24; };
  const ham = (a, b, lim) => { let s = 0; for (let i = 0; i < 8; i++) { s += pop(a[i] ^ b[i]); if (s >= lim) return 256; } return s; };
  function match(q, t, rad, ratio, max) {               // per ogni punto del modulo il gemello nella foto; rad = cerca solo vicino
    const out = [];
    for (let j = 0; j < t.n; j++) {
      let b1 = 256, b2 = 256, bi = -1; const td = t.d[j], tx = t.x[j], ty = t.y[j];
      for (let i = 0; i < q.n; i++) {
        if (rad && (Math.abs(q.x[i] - tx) > rad || Math.abs(q.y[i] - ty) > rad)) continue;
        const h = ham(td, q.d[i], b2); if (h >= b2) continue;
        if (h < b1) { if (bi < 0 || Math.hypot(q.x[i] - q.x[bi], q.y[i] - q.y[bi]) > 5) b2 = b1; b1 = h; bi = i; } else if (Math.hypot(q.x[i] - q.x[bi], q.y[i] - q.y[bi]) > 5) b2 = h;
      }
      if (bi >= 0 && b1 <= max && b1 < ratio * b2) out.push([tx, ty, q.x[bi], q.y[bi], b1]);
    }
    return out;
  }
  function lin(A, B, n) {                               // sistema lineare
    for (let i = 0; i < n; i++) { let m = i; for (let k = i + 1; k < n; k++) if (Math.abs(A[k][i]) > Math.abs(A[m][i])) m = k; if (Math.abs(A[m][i]) < 1e-12) return null; [A[i], A[m]] = [A[m], A[i]]; [B[i], B[m]] = [B[m], B[i]];
      for (let k = i + 1; k < n; k++) { const f = A[k][i] / A[i][i]; if (!f) continue; const Ak = A[k], Ai = A[i]; for (let j = i; j < n; j++) Ak[j] -= f * Ai[j]; for (let c = 0; c < B[k].length; c++) B[k][c] -= f * B[i][c]; } }
    for (let i = n - 1; i >= 0; i--) for (let c = 0; c < B[i].length; c++) { let t = B[i][c]; for (let j = i + 1; j < n; j++) t -= A[i][j] * B[j][c]; B[i][c] = t / A[i][i]; }
    return B;
  }
  const N = 1000;
  function homo(pts) {                                  // modulo (x,y) -> foto (u,v), minimi quadrati
    const A = Array.from({ length: 8 }, () => new Float64Array(8)), B = Array.from({ length: 8 }, () => [0]);
    for (const [X, Y, U, V] of pts) { const x = X / N, y = Y / N, u = U / N, v = V / N;
      for (const [r, b] of [[[x, y, 1, 0, 0, 0, -u * x, -u * y], u], [[0, 0, 0, x, y, 1, -v * x, -v * y], v]]) for (let i = 0; i < 8; i++) { if (!r[i]) continue; B[i][0] += r[i] * b; for (let j = 0; j < 8; j++) A[i][j] += r[i] * r[j]; } }
    const s = lin(A, B, 8); return s && s.map((z) => z[0]);
  }
  const hp = (m, X, Y) => { const x = X / N, y = Y / N, w = m[6] * x + m[7] * y + 1; return [N * (m[0] * x + m[1] * y + m[2]) / w, N * (m[3] * x + m[4] * y + m[5]) / w]; };
  function ransac(M, thr, it) {
    let best = [], s = 7; const rnd = (n) => ((s = (s * 1103515245 + 12345) & 0x7fffffff) >>> 8) % n; if (M.length < 12) return null;
    for (let k = 0; k < it; k++) {
      const p = [M[rnd(M.length)], M[rnd(M.length)], M[rnd(M.length)], M[rnd(M.length)]];
      let mn = 1e9; for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) mn = Math.min(mn, Math.hypot(p[i][0] - p[j][0], p[i][1] - p[j][1])); if (mn < 90) continue;
      const m = homo(p); if (!m || !m.every(isFinite)) continue;
      const a = hp(m, 0, 0), b = hp(m, 1131, 0), c = hp(m, 1131, 1600), d = hp(m, 0, 1600);
      const cr = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]); if (!(cr(a, b, c) > 5e4 && cr(b, c, d) > 5e4 && cr(c, d, a) > 5e4 && cr(d, a, b) > 5e4)) continue;
      const inl = []; for (const q of M) { const e = hp(m, q[0], q[1]); if (Math.abs(e[0] - q[2]) < thr && Math.abs(e[1] - q[3]) < thr) inl.push(q); }
      if (inl.length > best.length) { best = inl; if (best.length > M.length * .8) break; }
    }
    if (best.length < 12) return null;
    let m = homo(best); for (let r = 0; r < 3 && m; r++) { const inl = M.filter((q) => { const e = hp(m, q[0], q[1]); return Math.hypot(e[0] - q[2], e[1] - q[3]) < thr; }); if (inl.length < 12) break; best = inl; m = homo(inl); }
    return m && { m, inl: best };
  }
  function tps(C, lam) {                                // superficie morbida che segue le pieghe del foglio
    const n = C.length, A = Array.from({ length: n + 3 }, () => new Float64Array(n + 3)), B = Array.from({ length: n + 3 }, () => [0, 0]);
    const U = (r2) => r2 < 1e-9 ? 0 : r2 * Math.log(r2);
    for (let i = 0; i < n; i++) { for (let j = 0; j < n; j++) A[i][j] = U((C[i][0] - C[j][0]) ** 2 + (C[i][1] - C[j][1]) ** 2); A[i][i] += lam; A[i][n] = A[n][i] = 1; A[i][n + 1] = A[n + 1][i] = C[i][0]; A[i][n + 2] = A[n + 2][i] = C[i][1]; B[i] = [C[i][2], C[i][3]]; }
    const s = lin(A, B, n + 3); if (!s) return null;
    return (x, y) => { let a = s[n][0] + s[n + 1][0] * x + s[n + 2][0] * y, b = s[n][1] + s[n + 1][1] * x + s[n + 2][1] * y; for (let i = 0; i < n; i++) { const u = U((x - C[i][0]) ** 2 + (y - C[i][1]) ** 2); a += s[i][0] * u; b += s[i][1] * u; } return [a, b]; };
  }
  function field(M, m, tol) {                           // scarti dal piano -> griglia di correzione (coordinate del modulo)
    const cells = new Map();
    for (const q of M) { const e = hp(m, q[0], q[1]), k = ((q[0] / 48) | 0) + "," + ((q[1] / 34) | 0); if (!cells.has(k)) cells.set(k, []); cells.get(k).push([q[0], q[1], q[2] - e[0], q[3] - e[1]]); }
    const med = (l, c) => { const v = l.map((z) => z[c]).sort((a, b) => a - b); return v[v.length >> 1]; };
    let A = [...cells.values()].map((l) => [0, 1, 2, 3].map((c) => med(l, c)));
    for (let r = 0; r < 2 && A.length > 12; r++) A = A.filter((a) => { const nb = A.filter((b) => b !== a).map((b) => [(a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2, b]).sort((p, q) => p[0] - q[0]).slice(0, 6).map((z) => z[1]); return Math.hypot(a[2] - med(nb, 2), a[3] - med(nb, 3)) < tol; });
    const f = A.length >= 10 ? tps(A.map((a) => [a[0] / N, a[1] / N, a[2], a[3]]), .02) : null;
    const gw = 48, gh = 68, G = new Float32Array(gw * gh * 2); if (f) for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) { const v = f(x / (gw - 1) * 1.131, y / (gh - 1) * 1.6); G[2 * (y * gw + x)] = v[0]; G[2 * (y * gw + x) + 1] = v[1]; }
    return (X, Y) => {
      const e = hp(m, X, Y), fx = Math.max(0, Math.min(gw - 1.001, X / 1131 * (gw - 1))), fy = Math.max(0, Math.min(gh - 1.001, Y / 1600 * (gh - 1))), x0 = fx | 0, y0 = fy | 0, a = fx - x0, b = fy - y0, p = 2 * (y0 * gw + x0), r = 2 * gw;
      for (let c = 0; c < 2; c++) e[c] += (G[p + c] * (1 - a) + G[p + 2 + c] * a) * (1 - b) + (G[p + r + c] * (1 - a) + G[p + r + 2 + c] * a) * b;
      return e;
    };
  }
  function warpG(g, w, h, fn) { const o = new Uint8Array(1131 * 1600); for (let y = 0; y < 1600; y++) for (let x = 0; x < 1131; x++) { const [u, v] = fn(x, y), x0 = Math.max(0, Math.min(w - 2, Math.floor(u))), y0 = Math.max(0, Math.min(h - 2, Math.floor(v))), a = Math.max(0, Math.min(1, u - x0)), b = Math.max(0, Math.min(1, v - y0)), p = y0 * w + x0; o[y * 1131 + x] = (g[p] * (1 - a) + g[p + 1] * a) * (1 - b) + (g[p + w] * (1 - a) + g[p + w + 1] * a) * b; } return o; }

  /* --- pulizia --- */
  function morph(s, w, h, r, max) {
    const f = max ? Math.max : Math.min, t = new Uint8Array(w * h), o = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let v = s[y * w + x]; for (let k = Math.max(0, x - r); k <= Math.min(w - 1, x + r); k++) v = f(v, s[y * w + k]); t[y * w + x] = v; }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let v = t[y * w + x]; for (let k = Math.max(0, y - r); k <= Math.min(h - 1, y + r); k++) v = f(v, t[k * w + x]); o[y * w + x] = v; }
    return o;
  }
  function blobs(mask, w, h, keep) {                    // macchie collegate che rispettano la regola
    const seen = new Uint8Array(w * h), out = new Uint8Array(w * h);
    for (let s0 = 0; s0 < mask.length; s0++) { if (!mask[s0] || seen[s0]) continue; const st = [s0]; seen[s0] = 1; let x0 = w, x1 = 0, y0 = h, y1 = 0;
      for (let k = 0; k < st.length; k++) { const q = st[k], x = q % w, y = (q / w) | 0; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        if (x > 0 && mask[q - 1] && !seen[q - 1]) { seen[q - 1] = 1; st.push(q - 1); } if (x < w - 1 && mask[q + 1] && !seen[q + 1]) { seen[q + 1] = 1; st.push(q + 1); } if (y > 0 && mask[q - w] && !seen[q - w]) { seen[q - w] = 1; st.push(q - w); } if (y < h - 1 && mask[q + w] && !seen[q + w]) { seen[q + w] = 1; st.push(q + w); } }
      if (keep(st.length, x0, x1, y0, y1)) for (const q of st) out[q] = 1; }
    return out;
  }
  const hsv = (r, g, b) => { const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn; let h = 0; if (d) h = mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; return [h * 60, mx ? d / mx : 0, mx]; };
  function clean(px, w, h, box, soft) {                 // carta bianca, scritte nitide, via dita e sfondo
    const w4 = w >> 2, h4 = h >> 2, sm = [0, 1, 2].map(() => new Uint8Array(w4 * h4));
    for (let y = 0; y < h4; y++) for (let x = 0; x < w4; x++) for (let c = 0; c < 3; c++) { let s = 0; for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) s += px[4 * ((4 * y + j) * w + 4 * x + i) + c]; sm[c][y * w4 + x] = s >> 4; }
    let skin = null;
    if (!soft) {
      const b3 = sm.map((s) => blurF(s, w4, h4, 1)), k = new Uint8Array(w4 * h4);
      for (let i = 0; i < k.length; i++) { const [a, s, v] = hsv(b3[0][i], b3[1][i], b3[2][i]); k[i] = (a < 37 || a > 344) && s > .24 && v > 45 ? 1 : 0; }
      skin = blobs(morph(morph(k, w4, h4, 2, false), w4, h4, 2, true), w4, h4, (n, x0, x1) => n > 160 && ((x0 < 15 && x1 - x0 < 125) || (x1 > w4 - 15 && x1 - x0 < 125)));
      skin = morph(skin, w4, h4, 5, true);
      const mid = sm.map((s) => { const v = []; for (let y = h4 * .42 | 0; y < h4 * .72; y += 5) for (let x = w4 * .2 | 0; x < w4 * .9; x += 5) v.push(s[y * w4 + x]); v.sort((a, b) => a - b); return v[v.length >> 1]; });
      for (let i = 0; i < skin.length; i++) if (skin[i]) for (let c = 0; c < 3; c++) sm[c][i] = mid[c];
    }
    const bg = sm.map((s) => { let t = morph(morph(s, w4, h4, 11, true), w4, h4, 11, false); for (let r = 0; r < 3; r++) t = blurF(t, w4, h4, 7); return t; });
    const o = new Float32Array(w * h * 3);
    for (let y = 0; y < h; y++) { const fy = Math.max(0, Math.min(h4 - 1.001, (y - 1.5) / 4)), y0 = fy | 0, b = fy - y0;
      for (let x = 0; x < w; x++) { const fx = Math.max(0, Math.min(w4 - 1.001, (x - 1.5) / 4)), x0 = fx | 0, a = fx - x0, p = y0 * w4 + x0, i = y * w + x;
        for (let c = 0; c < 3; c++) { const g = bg[c], v = (g[p] * (1 - a) + g[p + 1] * a) * (1 - b) + (g[p + w4] * (1 - a) + g[p + w4 + 1] * a) * b; o[3 * i + c] = Math.max(0, Math.min(255, (Math.min(255, px[4 * i + c] / Math.max(v, 25) * 255) - 60) * 1.518)); } } }
    for (let c = 0; c < 3; c++) { const ch = new Float32Array(w * h); for (let i = 0; i < ch.length; i++) ch[i] = o[3 * i + c]; const bl = blurF(ch, w, h, 2); for (let i = 0; i < ch.length; i++) o[3 * i + c] = Math.max(0, Math.min(255, ch[i] * 1.45 - bl[i] * .45)); }
    const put = (i, v) => { o[3 * i] = o[3 * i + 1] = o[3 * i + 2] = v; };
    if (skin) for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (skin[Math.min(h4 - 1, y >> 2) * w4 + Math.min(w4 - 1, x >> 2)]) put(y * w + x, 255);
    if (!soft) {                                        // aloni colorati o scuri rimasti ai bordi: resta solo il testo
      const k = new Uint8Array(w4 * h4), L = new Uint8Array(w4 * h4);
      for (let y = 0; y < h4; y++) for (let x = 0; x < w4; x++) { let r = 0, g = 0, b = 0; for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) { const p = 3 * ((4 * y + j) * w + 4 * x + i); r += o[p]; g += o[p + 1]; b += o[p + 2]; } const z = hsv(r / 16, g / 16, b / 16); L[y * w4 + x] = z[1] > .09 || z[2] < 150 ? 1 : 0; }
      for (let y = 0; y < h4; y++) for (let x = 0; x < w4; x++) if (L[y * w4 + x] && (x < 75 || x > w4 - 40)) k[y * w4 + x] = 1;
      let z = blobs(morph(morph(k, w4, h4, 1, false), w4, h4, 1, true), w4, h4, (n, x0, x1, y0) => n > 90 && ((x0 < 32 && y0 > box.top) || x1 > w4 - 18)); z = morph(z, w4, h4, 5, true);
      const lum = new Uint8Array(w * h); for (let i = 0; i < lum.length; i++) lum[i] = (o[3 * i] + o[3 * i + 1] + o[3 * i + 2]) / 3;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { if (!z[Math.min(h4 - 1, y >> 2) * w4 + Math.min(w4 - 1, x >> 2)]) continue;
        let m1 = 0, m2 = 0, m3 = 0, m4 = 0; const v = (xx, yy) => lum[Math.max(0, Math.min(h - 1, yy)) * w + Math.max(0, Math.min(w - 1, xx))];
        for (let q = 1; q <= 7; q++) { m1 = Math.max(m1, v(x - q, y)); m2 = Math.max(m2, v(x + q, y)); m3 = Math.max(m3, v(x, y - q)); m4 = Math.max(m4, v(x, y + q)); }
        const bh = Math.max(Math.min(m1, m2), Math.min(m3, m4)) - lum[y * w + x]; put(y * w + x, bh > 60 ? Math.max(0, 255 - bh * 1.6) : 255); }
    }
    return o;
  }

  function sheetOf(g, w, h) {                           // qualsiasi foglio o scontrino: segue i bordi veri della carta, anche curvi
    const r = 640 / Math.max(w, h), sw = Math.round(w * r), sh = Math.round(h * r), n = sw * sh, L = blurF(resizeG(g, w, h, sw, sh), sw, sh, 2), hist = new Float64Array(256); for (const v of L) hist[v | 0]++;
    let sum = 0; for (let k = 0; k < 256; k++) sum += k * hist[k]; let wB = 0, sB = 0, best = 0, T = 128; for (let k = 0; k < 256; k++) { wB += hist[k]; if (!wB) continue; const wF = n - wB; if (!wF) break; sB += k * hist[k]; const v = wB * wF * (sB / wB - (sum - sB) / wF) ** 2; if (v > best) { best = v; T = k; } }
    let mA = 0, nA = 0, mB2 = 0, nB2 = 0; for (let k = 0; k < 256; k++) if (k > T) { mA += k * hist[k]; nA += hist[k]; } else { mB2 += k * hist[k]; nB2 += hist[k]; } mA /= nA || 1; mB2 /= nB2 || 1;
    const maskAt = (t) => { let k = new Uint8Array(n); for (let i = 0; i < n; i++) k[i] = L[i] > t ? 1 : 0; k = morph(morph(k, sw, sh, 9, true), sw, sh, 9, false); k = morph(morph(k, sw, sh, 4, false), sw, sh, 4, true); let m = 0; blobs(k, sw, sh, (c) => { if (c > m) m = c; return false; }); return [blobs(k, sw, sh, (c) => c === m), m]; };
    let [one, mx] = maskAt(T); if (mx < n * .1 || mx > n * .96) return null;
    for (const f of [.4]) { const [o2, m2] = maskAt(mB2 + (mA - mB2) * f); if (m2 >= mx && m2 < mx * 1.12 && m2 < n * .96) { one = o2; mx = m2; break; } }   // parti del foglio in ombra
    /* direzione del foglio, poi i quattro punti piu' estremi in quella direzione */
    let sx = 0, sy = 0; for (let i = 0; i < n; i++) if (one[i]) { sx += i % sw; sy += (i / sw) | 0; } sx /= mx; sy /= mx;
    let bestA = 1e18, th = 0; const edge = []; for (let y = 0; y < sh; y++) { let a = -1, b = -1; for (let x = 0; x < sw; x++) if (one[y * sw + x]) { if (a < 0) a = x; b = x; } if (a >= 0) edge.push([a - sx, y - sy], [b - sx, y - sy]); }
    for (let d = -45; d < 45; d++) { const c = Math.cos(d * Math.PI / 180), s = Math.sin(d * Math.PI / 180); let a = 1e9, b = -1e9, e = 1e9, f = -1e9; for (const [x, y] of edge) { const u = x * c + y * s, v = -x * s + y * c; if (u < a) a = u; if (u > b) b = u; if (v < e) e = v; if (v > f) f = v; } if ((b - a) * (f - e) < bestA) { bestA = (b - a) * (f - e); th = d * Math.PI / 180; } }
    const c = Math.cos(th), s = Math.sin(th); let u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9; for (const [x, y] of edge) { const u = x * c + y * s, v = -x * s + y * c; u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); }
    const cor = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]].map(([a, b]) => { let m = 1e9, p = null; for (const [x, y] of edge) { const u = x * c + y * s, v = -x * s + y * c, d = Math.abs(u - a) / (u1 - u0) + Math.abs(v - b) / (v1 - v0); if (d < m) { m = d; p = [x + sx, y + sy]; } } return p; });
    let ar = 0; for (let i = 0; i < 4; i++) { const p = cor[i], q = cor[(i + 1) % 4]; ar += p[0] * q[1] - q[0] * p[1]; } ar = Math.abs(ar) / 2; if (mx / ar < .86 || mx / ar > 1.16) return null;
    const D = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]), top = D(cor[0], cor[1]), bot = D(cor[3], cor[2]), lf = D(cor[0], cor[3]), rt = D(cor[1], cor[2]); if (Math.min(top, bot) / Math.max(top, bot) < .55 || Math.min(lf, rt) / Math.max(lf, rt) < .55) return null;
    const NS = 40, side = (p, q) => {                    // bordo vero tra due angoli
      const nx = -(q[1] - p[1]) / D(p, q), ny = (q[0] - p[0]) / D(p, q), R = Math.max(6, Math.round(D(p, q) * .07)), o = [];
      for (let i = 0; i <= NS; i++) { const x = p[0] + (q[0] - p[0]) * i / NS, y = p[1] + (q[1] - p[1]) * i / NS; let off = 0; const at = (k) => { const X = Math.round(x + nx * k), Y = Math.round(y + ny * k); return X >= 0 && Y >= 0 && X < sw && Y < sh ? one[Y * sw + X] : 0; };
        let k = -R; while (k < R && !(at(k) && at(k + 1))) k++; off = k >= R ? 0 : k; o.push(off); }
      o[0] = o[NS] = 0; const m = o.map((_, i) => { const v = o.slice(Math.max(0, i - 3), i + 4).sort((a, b) => a - b); return v[v.length >> 1]; }); m[0] = m[NS] = 0; const f = m.map((_, i) => { let t = 0, k = 0; for (let j = Math.max(0, i - 2); j <= Math.min(NS, i + 2); j++) { t += m[j]; k++; } return t / k; }); f[0] = f[NS] = 0;
      return (t) => { const z = Math.min(NS - 1e-6, t * NS), i = z | 0, a = z - i, k = f[i] * (1 - a) + f[i + 1] * a; return [p[0] + (q[0] - p[0]) * t + nx * k, p[1] + (q[1] - p[1]) * t + ny * k]; };
    };
    const Tn = side(cor[0], cor[1]), Rg = side(cor[1], cor[2]), Bo = side(cor[2], cor[3]), Lf = side(cor[3], cor[0]), m = homo([[0, 0, ...cor[0]], [N, 0, ...cor[1]], [N, N, ...cor[2]], [0, N, ...cor[3]]]); if (!m) return null;
    const rst = (F, a, b) => (t) => { const e = F(t); return [e[0] - (a[0] + (b[0] - a[0]) * t), e[1] - (a[1] + (b[1] - a[1]) * t)]; }, dT = rst(Tn, cor[0], cor[1]), dR = rst(Rg, cor[1], cor[2]), dB = rst(Bo, cor[2], cor[3]), dL = rst(Lf, cor[3], cor[0]);
    return { fn: (u, v) => { u = Math.max(0, Math.min(1, u)); v = Math.max(0, Math.min(1, v)); const e = hp(m, u * N, v * N), a = dT(u), b = dB(1 - u), l = dL(1 - v), q = dR(v); return [(e[0] + a[0] * (1 - v) + b[0] * v + l[0] * (1 - u) + q[0] * u) / r, (e[1] + a[1] * (1 - v) + b[1] * v + l[1] * (1 - u) + q[1] * u) / r]; }, asp: (lf + rt) / (top + bot), px: (top + bot) / 2 / r };
  }

  const LOWOK = 62;
  function scan(img, forms) {                           // img: {data,width,height}
    const sw = img.width, sh = img.height, src = img.data, k = Math.min(1, 1600 / Math.max(sw, sh)), w = Math.round(sw * k), h = Math.round(sh * k);
    const g0 = toGray(src, sw, sh); let gg = g0, cw = sw, ch = sh; while (cw > 2 * w) { gg = resizeG(gg, cw, ch, cw >> 1, ch >> 1); cw >>= 1; ch >>= 1; } const g = cw === w ? gg : resizeG(gg, cw, ch, w, h);
    const q = feats(g, w, h, { levels: [1, .8, .64, .5], cell: 36, per: 7, turn: true });
    let best = null;
    for (const F of forms) { const R = ransac(match(q, F.turn, 0, .86, 80), 24, 2500); if (R && (!best || R.inl.length > best.R.inl.length)) best = { F, R }; }
    let fn, W2 = W, H2 = H, box, name = "";
    if (best && best.R.inl.length >= 30) {
      const F = best.F; name = F.name; const Id = homo([[0, 0, 0, 0], [1131, 0, 1131, 0], [1131, 1600, 1131, 1600], [0, 1600, 0, 1600]]), HM = field(best.R.inl.slice(0, 0), best.R.m, 12);
      const tune = (f0, steps) => {                       // rifinitura: riguardo la pagina gia' raddrizzata
        let f = f0, n = best.R.inl.length, low = 0;
        for (const [rad, tol] of steps) {
          const wg = warpG(g, w, h, f), q2 = feats(wg, 1131, 1600, { levels: [1], cell: 30, per: 9 }), M = match(q2, F.up, rad, rad > 50 ? .84 : .9, rad > 50 ? 70 : 85); if (M.length < 60) { if (rad > 50) continue; break; } n = M.length;
          const prev = f, dl = field(M, Id, tol); f = (x, y) => { const e = dl(x, y); return prev(e[0], e[1]); };
          if (rad < 30) low = bands(M);
        }
        return { f, n, low };
      };
      const bands = (M) => { const b = [0, 0, 0, 0]; for (const m of M) { const X = m[2], Y = m[3]; if (Y < 560) b[X < 565 ? 0 : 1]++; else if (Y > 1290) b[X < 565 ? 2 : 3]++; } return Math.min(...b); };   // punti trovati nel quarto messo peggio
      const F0 = field(best.R.inl, best.R.m, 12), end = [[60, 10], [26, 6], [16, 6]]; let T = tune(F0, [[130, 16], ...end]);
      for (const [f0, st] of [[F0, [[260, 24], [130, 16], ...end]], [HM, [[260, 24], [130, 16], ...end]], [HM, [[130, 16], [90, 12], ...end]]]) { if (T.low >= LOWOK) break; const t = tune(f0, st); if (t.low > T.low) T = t; }
      if (globalThis.SCNDBG) console.log("punti " + T.n + " minimo " + T.low);
      fn = T.f; const good = T.n;
      if (good < 60 || T.low < 25) return null; box = F.box;
    } else {
      const Q = sheetOf(g, w, h); if (!Q) return null;
      let asp = Q.asp; if (Math.abs(asp - 1.414) < .16) asp = 1.4142; else if (Math.abs(1 / asp - 1.414) < .16) asp = 1 / 1.4142; if (asp > 6 || asp < 1 / 6) return null;
      if (asp >= 1) { H2 = 2339; W2 = Math.round(H2 / asp); } else { W2 = 2339; H2 = Math.round(W2 * asp); } W2 &= ~3; H2 &= ~3;
      const iu = 4 / W2, iv = 4 / H2; fn = (x, y) => Q.fn(iu + x / 1131 * (1 - 2 * iu), iv + y / 1600 * (1 - 2 * iv)); box = { x0: 0, x1: W2, y0: 0, y1: H2, top: 0 };
    }
    /* foto -> pagina: posizione esatta ogni 6 punti, in mezzo interpolo */
    const px = new Uint8ClampedArray(W2 * H2 * 4), ST = 6, mw = Math.ceil(W2 / ST) + 2, mh = Math.ceil(H2 / ST) + 2, mp = new Float32Array(mw * mh * 2);
    for (let y = 0; y < mh; y++) for (let x = 0; x < mw; x++) { const e = fn(x * ST / W2 * 1131, y * ST / H2 * 1600); mp[2 * (y * mw + x)] = (e[0] + .5) / k - .5; mp[2 * (y * mw + x) + 1] = (e[1] + .5) / k - .5; }
    const outM = new Uint8Array(W2 * H2);
    for (let y = 0; y < H2; y++) { const gy = (y / ST) | 0, b = y / ST - gy; for (let x = 0; x < W2; x++) { const gx = (x / ST) | 0, a = x / ST - gx, p = 2 * (gy * mw + gx), r = 2 * mw;
      const u = (mp[p] * (1 - a) + mp[p + 2] * a) * (1 - b) + (mp[p + r] * (1 - a) + mp[p + r + 2] * a) * b, v = (mp[p + 1] * (1 - a) + mp[p + 3] * a) * (1 - b) + (mp[p + r + 1] * (1 - a) + mp[p + r + 3] * a) * b;
      if (u < 0 || v < 0 || u > sw - 1 || v > sh - 1) outM[y * W2 + x] = 1;
      const x0 = Math.max(0, Math.min(sw - 2, Math.floor(u))), y0 = Math.max(0, Math.min(sh - 2, Math.floor(v))), fa = Math.max(0, Math.min(1, u - x0)), fb = Math.max(0, Math.min(1, v - y0)), i0 = 4 * (y0 * sw + x0), i1 = i0 + 4 * sw, o = 4 * (y * W2 + x);
      for (let c = 0; c < 3; c++) px[o + c] = (src[i0 + c] * (1 - fa) + src[i0 + 4 + c] * fa) * (1 - fb) + (src[i1 + c] * (1 - fa) + src[i1 + 4 + c] * fa) * fb; px[o + 3] = 255; } }
    const o = clean(px, W2, H2, box, !name), PX = name ? 48 : 20, PY = name ? 34 : 20, OW = W2 + 2 * PX, OH = H2 + 2 * PY, res = new Uint8ClampedArray(OW * OH * 4).fill(255);
    for (let y = Math.max(0, box.y0); y < Math.min(H2, box.y1); y++) for (let x = Math.max(0, box.x0); x < Math.min(W2, box.x1); x++) { const i = y * W2 + x; if (outM[i]) continue; const d = 4 * ((y + PY) * OW + x + PX); res[d] = o[3 * i]; res[d + 1] = o[3 * i + 1]; res[d + 2] = o[3 * i + 2]; }
    return { data: res, width: OW, height: OH, form: name };
  }

  /* moduli: solo i punti stampati uguali su tutte le bolle del fornitore, niente dati della ditta */
  function makeForm(img, name, a, b, box, bad) {
    const g = resizeG(toGray(img.data, img.width, img.height), img.width, img.height, 1131, 1600), pack = (f) => { const x = [], y = [], d = []; for (let i = 0; i < f.n; i++) { const X = f.x[i] / TS, Y = f.y[i] / TS; if ((Y > a * H && Y < b * H) || X < 40 || X > 1614 || Y < 40 || Y > 2290 || bad.some((r) => X > r[0] && Y > r[1] && X < r[2] && Y < r[3])) continue; x.push(Math.round(f.x[i] * 10)); y.push(Math.round(f.y[i] * 10)); d.push([...f.d[i]].map((v) => (v >>> 0).toString(16).padStart(8, "0")).join("")); } return { x, y, d: d.join("") }; };
    return { name, box, turn: pack(feats(g, 1131, 1600, { levels: [1, .8, .64, .5], cell: 36, per: 5, turn: true })), up: pack(feats(g, 1131, 1600, { levels: [1], cell: 30, per: 9 })) };
  }
  const openForm = (f) => { const u = (p) => ({ n: p.x.length, x: Float32Array.from(p.x, (v) => v / 10), y: Float32Array.from(p.y, (v) => v / 10), d: p.x.map((_, i) => Uint32Array.from({ length: 8 }, (_, k) => parseInt(p.d.substr(64 * i + 8 * k, 8), 16))) }); return { name: f.name, box: f.box, turn: u(f.turn), up: u(f.up) }; };
  return { scan, makeForm, openForm };
})();
if (typeof WorkerGlobalScope !== "undefined" && self instanceof WorkerGlobalScope) {
  let forms = null;
  self.onmessage = async (e) => {
    const { id, img, formsUrl } = e.data;
    try {
      if (!forms) { const r = await fetch(formsUrl); if (!r.ok) throw new Error("moduli non trovati"); forms = (await r.json()).map(SCN.openForm); }
      const o = SCN.scan({ data: new Uint8ClampedArray(img.buf), width: img.w, height: img.h }, forms);
      if (o) self.postMessage({ id, buf: o.data.buffer, w: o.width, h: o.height, form: o.form }, [o.data.buffer]); else self.postMessage({ id, none: true });
    } catch (er) { self.postMessage({ id, err: String((er && er.message) || er) }); }
  };
}
