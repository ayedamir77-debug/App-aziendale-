/* PDF di testo senza librerie: font Helvetica standard (accenti italiani inclusi), pagine A4, a capo automatico */
const W = {
  " ": 278, "!": 278, '"': 355, "#": 556, "$": 556, "%": 889, "&": 667, "'": 191, "(": 333, ")": 333, "*": 389, "+": 584, ",": 278, "-": 333, ".": 278, "/": 278,
  ":": 278, ";": 278, "<": 584, "=": 584, ">": 584, "?": 556, "@": 1015, "A": 667, "B": 667, "C": 722, "D": 722, "E": 667, "F": 611, "G": 778, "H": 722, "I": 278, "J": 500,
  "K": 667, "L": 556, "M": 833, "N": 722, "O": 778, "P": 667, "Q": 778, "R": 722, "S": 667, "T": 611, "U": 722, "V": 667, "W": 944, "X": 667, "Y": 667, "Z": 611,
  "[": 278, "\\": 278, "]": 278, "^": 469, "_": 556, "`": 333, "a": 556, "b": 556, "c": 500, "d": 556, "e": 556, "f": 278, "g": 556, "h": 556, "i": 222, "j": 222, "k": 500,
  "l": 222, "m": 833, "n": 556, "o": 556, "p": 556, "q": 556, "r": 333, "s": 500, "t": 278, "u": 556, "v": 500, "w": 722, "x": 500, "y": 500, "z": 500, "{": 334, "|": 260, "}": 334, "~": 584,
};
for (let d = 0; d <= 9; d++) W[String(d)] = 556;
const BASE = { "à": "a", "á": "a", "â": "a", "ä": "a", "è": "e", "é": "e", "ê": "e", "ë": "e", "ì": "i", "í": "i", "î": "i", "ï": "i", "ò": "o", "ó": "o", "ô": "o", "ö": "o", "ù": "u", "ú": "u", "û": "u", "ü": "u", "ç": "c", "ñ": "n",
  "À": "A", "Á": "A", "È": "E", "É": "E", "Ì": "I", "Í": "I", "Ò": "O", "Ó": "O", "Ù": "U", "Ú": "U", "Ç": "C", "€": "$", "•": "-", "–": "-", "—": "-" };
const clean = (t) => String(t == null ? "" : t).replace(/[\u{1F000}-\u{1FFFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/gu, "").replace(/\r/g, "").replace(/\t/g, " ");
const cw = (ch) => W[ch] || W[BASE[ch]] || (BASE[ch] ? 556 : 556);
const wid = (t, sz, bold) => [...t].reduce((a, ch) => a + cw(ch), 0) * sz / 1000 * (bold ? 1.06 : 1);
const CP = { "€": 0x80, "•": 0x95, "–": 0x96, "—": 0x97, "’": 0x92, "‘": 0x91, "“": 0x93, "”": 0x94, "…": 0x85 };
function enc(t) {
  const out = [];
  for (const ch of t) {
    const c = ch.codePointAt(0);
    if (CP[ch] != null) out.push(CP[ch]); else if (c < 256) out.push(c); else out.push(0x3F);
  }
  const s = Buffer.from(out).toString("latin1").replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
  return Buffer.from(s, "latin1");
}
function wrap(t, maxW, sz, bold) {
  const out = [];
  for (const para of clean(t).split("\n")) {
    let cur = "";
    for (const w of para.split(/\s+/).filter(Boolean)) {
      let word = w;
      while (wid(word, sz, bold) > maxW) { let k = word.length; while (k > 1 && wid(word.slice(0, k), sz, bold) > maxW) k--; if (cur) { out.push(cur); cur = ""; } out.push(word.slice(0, k)); word = word.slice(k); }
      const s = cur ? cur + " " + word : word;
      if (wid(s, sz, bold) > maxW && cur) { out.push(cur); cur = word; } else cur = s;
    }
    out.push(cur);
  }
  return out;
}
/* blocchi: {title}, {kv:[[k,v]]}, {h}, {li:"riga\nriga"}, {t:"testo"} ; head = righe di intestazione */
export function buildPdf(blocks, head = []) {
  const PW = 595, PH = 842, M = 48, pages = []; let ops, y;
  const np = () => { ops = []; pages.push(ops); y = PH - M; };
  const txt = (s, x, yy, sz, bold, gray) => ops.push(Buffer.concat([Buffer.from(`BT /${bold ? "F2" : "F1"} ${sz} Tf ${gray ? "0.30 0.35 0.40" : "0.08 0.12 0.17"} rg ${x.toFixed(1)} ${yy.toFixed(1)} Td (`), enc(s), Buffer.from(") Tj ET\n")]));
  const rule = (yy) => ops.push(Buffer.from(`0.88 0.90 0.92 RG 0.8 w ${M} ${yy.toFixed(1)} m ${PW - M} ${yy.toFixed(1)} l S\n`));
  const need = (h) => { if (y - h < M + 20) np(); };
  np();
  head.forEach((l, i) => { if (!l) return; need(20); txt(clean(l), M, y - 12, i === 0 ? 15 : 9.5, i === 0, i > 0); y -= i === 0 ? 22 : 13; });
  y -= 8; rule(y); y -= 18;
  for (const b of blocks) {
    if (b.title) { for (const l of wrap(b.title, PW - 2 * M, 20, true)) { need(28); txt(l, M, y - 18, 20, true); y -= 28; } y -= 4; }
    else if (b.kv) {
      for (const [k, v] of b.kv) {
        const lines = wrap(v === "" || v == null ? "—" : v, PW - 2 * M - 120, 10.5, false);
        need(16 * lines.length); txt(clean(k), M, y - 11, 10, true, true);
        lines.forEach((l, i) => { txt(l, M + 120, y - 11 - i * 14, 10.5); }); y -= 14 * lines.length + 4;
      }
      y -= 6;
    }
    else if (b.h) { need(50); y -= 8; txt(clean(b.h), M, y - 14, 13, true); y -= 20; rule(y); y -= 12; }
    else if (b.li != null) {
      for (const raw of clean(b.li).split("\n")) {
        const t = raw.trim(); if (!t) { y -= 6; continue; }
        const lines = wrap(t, PW - 2 * M - 14, 10.5, false);
        lines.forEach((l, i) => { need(15); txt(l, M + (i ? 14 : 0), y - 11, 10.5); y -= 14; }); y -= 2;
      }
    }
    else { for (const l of wrap(b.t, PW - 2 * M, 10.5, false)) { need(15); txt(l, M, y - 11, 10.5); y -= 14; } }
  }
  /* pagine → file PDF */
  const objs = []; const add = (buf) => { objs.push(Buffer.isBuffer(buf) ? buf : Buffer.from(buf, "latin1")); return objs.length; };
  add("<< /Type /Catalog /Pages 2 0 R >>"); add(""); // 2 = pages, riempito dopo
  const f1 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"), f2 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
  const kids = [];
  pages.forEach((p, i) => {
    const foot = Buffer.from(`BT /F1 8 Tf 0.5 0.55 0.6 rg ${PW - M - 40} 24 Td (Pag. ${i + 1} di ${pages.length}) Tj ET\n`);
    const body = Buffer.concat([...p, foot]);
    const cid = add(Buffer.concat([Buffer.from(`<< /Length ${body.length} >>\nstream\n`), body, Buffer.from("\nendstream")]));
    kids.push(add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PW} ${PH}] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> >> /Contents ${cid} 0 R >>`));
  });
  objs[1] = Buffer.from(`<< /Type /Pages /Kids [${kids.map((k) => k + " 0 R").join(" ")}] /Count ${kids.length} >>`);
  const parts = [Buffer.from("%PDF-1.4\n")]; const offs = []; let pos = parts[0].length;
  objs.forEach((o, i) => { offs.push(pos); const b = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), o, Buffer.from("\nendobj\n")]); parts.push(b); pos += b.length; });
  const xr = Buffer.from(`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map((o) => String(o).padStart(10, "0") + " 00000 n \n").join("") + `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${pos}\n%%EOF\n`);
  return Buffer.concat([...parts, xr]);
}
