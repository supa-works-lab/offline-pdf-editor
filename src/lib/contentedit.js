// Content-stream editing: real changes to what a page draws, not overlays.
//
// A small tokenizer + interpreter walks a page's content stream, tracking the graphics and
// text state, so every glyph and every image placement gets a position on the page.
// Edits splice only the operators they touch and leave every other byte of the stream as it was:
//  - editText: removes the glyphs of one line/run of text (keeping the spacing of anything else in
//    the same operator) and draws the new text at the same baseline,
//    size, colour and transform.
//  - editImage: deletes or moves one image placement.
// Replacement text is drawn, in order of preference, in the original font (when its embedded
// glyphs cover the new text, found via its ToUnicode map), in the closest standard font
// (WinAnsi text), or in an embedded Unicode font added by MuPDF (Greek, Cyrillic, CJK).
// Limits: text and images inside Form XObjects are not reached; Type0 fonts must use
// Identity-H/V encoding; no reflow of the surrounding paragraph.
import { PDFName, PDFDict, PDFArray, PDFNumber, PDFRawStream, PDFStream, PDFRef, decodePDFRawStream, StandardFonts } from 'pdf-lib';
import { Font as StdFont, Encodings } from '@pdf-lib/standard-fonts';

const WS = new Set([0, 9, 10, 12, 13, 32]);
const DELIM = new Set([40, 41, 60, 62, 91, 93, 123, 125, 47, 37]);
const enc = new TextEncoder();
const latin1 = (bytes) => { let s = ''; for (const b of bytes) s += String.fromCharCode(b); return s; };

// ---------------------------------------------------------------- tokenizer
export function parseOps(src) {
  let i = 0;
  const n = src.length;
  const ops = [];
  let operands = [];
  let opStart = -1;
  const stack = []; // nested arrays/dicts

  const push = (tok) => {
    if (stack.length) stack[stack.length - 1].items.push(tok);
    else operands.push(tok);
  };
  const markStart = (p) => { if (opStart < 0 && !stack.length) opStart = p; };

  while (i < n) {
    const c = src[i];
    if (WS.has(c)) { i++; continue; }
    if (c === 37) { while (i < n && src[i] !== 10 && src[i] !== 13) i++; continue; } // % comment
    const tokStart = i;
    if (c === 40) { // ( literal string
      markStart(i);
      i++;
      let depth = 1;
      const out = [];
      while (i < n && depth) {
        let ch = src[i++];
        if (ch === 92) { // backslash
          const e = src[i++];
          const map = { 110: 10, 114: 13, 116: 9, 98: 8, 102: 12, 40: 40, 41: 41, 92: 92 };
          if (e in map) out.push(map[e]);
          else if (e >= 48 && e <= 55) { let v = e - 48; for (let k = 0; k < 2 && src[i] >= 48 && src[i] <= 55; k++) v = v * 8 + (src[i++] - 48); out.push(v & 255); }
          else if (e === 13) { if (src[i] === 10) i++; }
          else if (e === 10) { /* line continuation */ }
          else out.push(e);
          continue;
        }
        if (ch === 40) depth++;
        else if (ch === 41) { depth--; if (!depth) break; }
        out.push(ch);
      }
      push({ t: 'str', v: Uint8Array.from(out) });
      continue;
    }
    if (c === 60 && src[i + 1] === 60) { markStart(i); i += 2; stack.push({ t: 'dict', items: [] }); continue; }
    if (c === 62 && src[i + 1] === 62) { i += 2; const d = stack.pop(); push(d); continue; }
    if (c === 60) { // hex string
      markStart(i);
      i++;
      let hex = '';
      while (i < n && src[i] !== 62) { const ch = src[i++]; if (!WS.has(ch)) hex += String.fromCharCode(ch); }
      i++;
      if (hex.length % 2) hex += '0';
      const v = new Uint8Array(hex.length / 2);
      for (let k = 0; k < v.length; k++) v[k] = parseInt(hex.substr(k * 2, 2), 16);
      push({ t: 'str', v });
      continue;
    }
    if (c === 91) { markStart(i); i++; stack.push({ t: 'arr', items: [] }); continue; }
    if (c === 93) { i++; const a = stack.pop(); push(a); continue; }
    if (c === 47) { // name
      markStart(i);
      i++;
      let s = '';
      while (i < n && !WS.has(src[i]) && !DELIM.has(src[i])) {
        if (src[i] === 35 && i + 2 < n) { s += String.fromCharCode(parseInt(latin1(src.subarray(i + 1, i + 3)), 16)); i += 3; }
        else s += String.fromCharCode(src[i++]);
      }
      push({ t: 'name', v: s });
      continue;
    }
    // regular token: number, keyword, or operator
    markStart(i);
    while (i < n && !WS.has(src[i]) && !DELIM.has(src[i])) i++;
    const word = latin1(src.subarray(tokStart, i));
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(word)) { push({ t: 'num', v: parseFloat(word) }); continue; }
    if (word === 'true' || word === 'false') { push({ t: 'bool', v: word === 'true' }); continue; }
    if (word === 'null') { push({ t: 'null' }); continue; }
    if (stack.length) { push({ t: 'kw', v: word }); continue; }
    if (word === 'BI') {
      // inline image: skip the dictionary up to the ID keyword, then the binary data up to EI
      const dict = {};
      while (i < n && !(WS.has(src[i - 1]) && src[i] === 73 && src[i + 1] === 68 && (i + 2 >= n || WS.has(src[i + 2])))) i++;
      i += 3;
      // find EI preceded by whitespace and followed by whitespace/EOF
      let j = i;
      while (j < n) {
        if (WS.has(src[j]) && src[j + 1] === 69 && src[j + 2] === 73 && (j + 3 >= n || WS.has(src[j + 3]))) break;
        j++;
      }
      i = Math.min(n, j + 3);
      ops.push({ op: 'BI', operands: [], start: opStart, end: i, inline: dict });
      operands = []; opStart = -1;
      continue;
    }
    ops.push({ op: word, operands, start: opStart, end: i });
    operands = []; opStart = -1;
  }
  return ops;
}

// ---------------------------------------------------------------- matrices
const I = [1, 0, 0, 1, 0, 0];
export const mul = (m, n) => [m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3], m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3], m[4] * n[0] + m[5] * n[2] + n[4], m[4] * n[1] + m[5] * n[3] + n[5]];
export const apply = (m, x, y) => [x * m[0] + y * m[2] + m[4], x * m[1] + y * m[3] + m[5]];
export const inv = (m) => { const d = m[0] * m[3] - m[1] * m[2]; return [m[3] / d, -m[1] / d, -m[2] / d, m[0] / d, (m[2] * m[5] - m[3] * m[4]) / d, (m[1] * m[4] - m[0] * m[5]) / d]; };
const num = (x) => (Math.abs(x) < 1e-9 ? '0' : (+x.toFixed(5)).toString());
const fmtM = (m) => m.map(num).join(' ');

// ---------------------------------------------------------------- fonts
const stdCache = new Map();
let winAnsiNames;
function stdWidth(baseFont, code) {
  const name = String(baseFont || '').replace(/^\/?[A-Z]{6}\+/, '').replace(/^\//, '');
  const map = { Arial: 'Helvetica', ArialMT: 'Helvetica', 'Arial-BoldMT': 'Helvetica-Bold', TimesNewRoman: 'Times-Roman', TimesNewRomanPSMT: 'Times-Roman', CourierNew: 'Courier', CourierNewPSMT: 'Courier' };
  let std = map[name] || name;
  if (!['Courier', 'Courier-Bold', 'Courier-Oblique', 'Courier-BoldOblique', 'Helvetica', 'Helvetica-Bold', 'Helvetica-Oblique', 'Helvetica-BoldOblique', 'Times-Roman', 'Times-Bold', 'Times-Italic', 'Times-BoldItalic', 'Symbol', 'ZapfDingbats'].includes(std)) std = /Courier|Mono/i.test(name) ? 'Courier' : /Times|Serif/i.test(name) ? 'Times-Roman' : 'Helvetica';
  if (!stdCache.has(std)) stdCache.set(std, StdFont.load(std));
  if (!winAnsiNames) {
    winAnsiNames = new Map();
    for (const cp of Encodings.WinAnsi.supportedCodePoints) { const { code, name: gn } = Encodings.WinAnsi.encodeUnicodeCodePoint(cp); winAnsiNames.set(code, gn); }
  }
  const gn = winAnsiNames.get(code);
  return (gn && stdCache.get(std).getWidthOfGlyph(gn)) || (std.startsWith('Courier') ? 600 : 500);
}


// ToUnicode CMap: code -> Unicode string (bfchar and bfrange entries)
function parseToUnicode(ctx, ref) {
  const s = ctx.lookup(ref);
  if (!(s instanceof PDFStream)) return null;
  let txt;
  try { txt = latin1(s instanceof PDFRawStream ? decodePDFRawStream(s).decode() : s.getContents()); } catch { return null; }
  const map = new Map();
  const hexU = (h) => { let out = ''; for (let k = 0; k + 4 <= h.length; k += 4) out += String.fromCharCode(parseInt(h.slice(k, k + 4), 16)); if (h.length === 2) out = String.fromCharCode(parseInt(h, 16)); return out; };
  for (const blk of txt.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) for (const m of blk[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]*)>/g)) map.set(parseInt(m[1], 16), hexU(m[2]));
  for (const blk of txt.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const m of blk[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(<[0-9a-fA-F]*>|\[[^\]]*\])/g)) {
      const lo = parseInt(m[1], 16), hi = Math.min(parseInt(m[2], 16), lo + 65535);
      if (m[3][0] === '[') { const arr = [...m[3].matchAll(/<([0-9a-fA-F]*)>/g)].map((x) => hexU(x[1])); for (let c = lo; c <= hi && c - lo < arr.length; c++) map.set(c, arr[c - lo]); }
      else { const h = m[3].slice(1, -1); const base = hexU(h); for (let c = lo; c <= hi; c++) map.set(c, base.slice(0, -1) + String.fromCharCode(base.charCodeAt(base.length - 1) + (c - lo))); }
    }
  }
  return map;
}
const STD14 = /^(Courier|Helvetica|Times|Symbol|ZapfDingbats|Arial|TimesNewRoman|CourierNew)/;

function fontInfo(ctx, fontDict) {
  const get = (d, k) => ctx.lookup(d?.get(PDFName.of(k)));
  const nm = (v) => (v instanceof PDFName ? v.asString().slice(1) : null);
  const subtype = nm(get(fontDict, 'Subtype'));
  const baseFont = nm(get(fontDict, 'BaseFont')) || '';
  if (subtype === 'Type0') {
    const encName = nm(get(fontDict, 'Encoding'));
    const supported = encName === 'Identity-H' || encName === 'Identity-V';
    const desc = ctx.lookup(get(fontDict, 'DescendantFonts')?.get(0));
    const dw = get(desc, 'DW')?.asNumber?.() ?? 1000;
    const widths = new Map();
    const W = get(desc, 'W');
    if (W instanceof PDFArray) {
      const a = W.asArray().map((x) => ctx.lookup(x));
      for (let k = 0; k < a.length;) {
        const c0 = a[k].asNumber();
        if (a[k + 1] instanceof PDFArray) { a[k + 1].asArray().forEach((w, j) => widths.set(c0 + j, ctx.lookup(w).asNumber())); k += 2; }
        else { const c1 = a[k + 1].asNumber(), w = a[k + 2].asNumber(); for (let c = c0; c <= c1; c++) widths.set(c, w); k += 3; }
      }
    }
    const toUni = parseToUnicode(ctx, fontDict.get(PDFName.of('ToUnicode')));
    return { baseFont, bytes: 2, supported, toUni, known: () => true, width: (code) => (widths.get(code) ?? dw) / 1000 };
  }
  const first = get(fontDict, 'FirstChar')?.asNumber?.() ?? 0;
  const Widths = get(fontDict, 'Widths');
  const ws = Widths instanceof PDFArray ? Widths.asArray().map((x) => ctx.lookup(x)?.asNumber?.() ?? 0) : null;
  const missing = get(get(fontDict, 'FontDescriptor'), 'MissingWidth')?.asNumber?.() ?? 0;
  let scale = 1 / 1000;
  if (subtype === 'Type3') { const fm = get(fontDict, 'FontMatrix'); scale = fm instanceof PDFArray ? ctx.lookup(fm.get(0)).asNumber() : 0.001; }
  const desc = get(fontDict, 'FontDescriptor');
  const embedded = !!desc && ['FontFile', 'FontFile2', 'FontFile3'].some((k) => desc.get(PDFName.of(k)));
  const encName = nm(get(fontDict, 'Encoding'));
  let toUni = parseToUnicode(ctx, fontDict.get(PDFName.of('ToUnicode')));
  // a non-embedded standard font in WinAnsi (or its default) encoding can show any WinAnsi character
  const winAnsi = !embedded && subtype !== 'Type3' && (encName === 'WinAnsiEncoding' || (!get(fontDict, 'Encoding') && STD14.test(baseFont)));
  if (winAnsi && !/Symbol|Dingbats/.test(baseFont)) {
    toUni = toUni || new Map();
    for (const cp of Encodings.WinAnsi.supportedCodePoints) { const { code } = Encodings.WinAnsi.encodeUnicodeCodePoint(cp); if (!toUni.has(code)) toUni.set(code, String.fromCodePoint(cp)); }
  }
  return {
    baseFont, bytes: 1, supported: true, toUni, known: (code) => !ws || (ws[code - first] ?? 0) > 0,
    width: (code) => {
      if (ws) { const w = ws[code - first]; return (w ?? missing) * scale; }
      return stdWidth(baseFont, code) / 1000;
    },
  };
}

// ---------------------------------------------------------------- page access
function pageResources(ctx, page) {
  return ctx.lookup(page.node.getInheritableAttribute(PDFName.of('Resources'))) || ctx.obj({});
}
function contentRefs(page) {
  const c = page.node.get(PDFName.of('Contents'));
  if (!c) return [];
  const v = page.node.context.lookup(c);
  if (v instanceof PDFArray) return v.asArray();
  return [c];
}
export function readContent(ctx, page) {
  const parts = [];
  for (const ref of contentRefs(page)) {
    const s = ctx.lookup(ref);
    if (!(s instanceof PDFStream)) continue;
    parts.push(s instanceof PDFRawStream ? decodePDFRawStream(s).decode() : s.getContents());
    parts.push(Uint8Array.of(10));
  }
  const total = parts.reduce((a, p) => a + p.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
function writeContent(doc, page, bytes) {
  const ctx = doc.context;
  const old = contentRefs(page).filter((r) => r instanceof PDFRef);
  const ref = ctx.register(ctx.flateStream(bytes));
  page.node.set(PDFName.of('Contents'), ref);
  // drop the old streams unless another page shares them, so removed text does not linger in the file
  const shared = new Set();
  for (const p of doc.getPages()) if (p !== page) for (const r of contentRefs(p)) if (r instanceof PDFRef) shared.add(r.toString());
  for (const r of old) if (!shared.has(r.toString())) ctx.delete(r);
}
function splice(src, edits) {
  edits.sort((a, b) => a.start - b.start);
  const chunks = [];
  let pos = 0;
  for (const e of edits) { chunks.push(src.subarray(pos, e.start), enc.encode(e.text)); pos = e.end; }
  chunks.push(src.subarray(pos));
  const total = chunks.reduce((a, c) => a + c.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}

// ---------------------------------------------------------------- interpreter
function interpret(ctx, page, src, ops) {
  const resources = pageResources(ctx, page);
  const fontsDict = ctx.lookup(resources.get(PDFName.of('Font')));
  const xobjs = ctx.lookup(resources.get(PDFName.of('XObject')));
  const fontCache = new Map();
  const getFont = (name) => {
    if (!fontCache.has(name)) {
      const fd = fontsDict instanceof PDFDict ? ctx.lookup(fontsDict.get(PDFName.of(name))) : null;
      fontCache.set(name, fd ? fontInfo(ctx, fd) : null);
    }
    return fontCache.get(name);
  };
  let gs = { ctm: [...I], Tc: 0, Tw: 0, Th: 1, TL: 0, font: null, fontName: null, fs: 0, Ts: 0, fill: [0, 0, 0] };
  const stack = [];
  let Tm = [...I], Tlm = [...I];
  const shows = [];
  const images = [];
  const nums = (o) => o.operands.filter((t) => t.t === 'num').map((t) => t.v);

  const showString = (bytes, glyphs) => {
    const f = gs.font;
    const bpc = f?.bytes || 1;
    for (let k = 0; k + bpc <= bytes.length; k += bpc) {
      const code = bpc === 2 ? (bytes[k] << 8) | bytes[k + 1] : bytes[k];
      const w0 = f ? f.width(code) : 0.5;
      const tx = (w0 * gs.fs + gs.Tc + (bpc === 1 && code === 32 ? gs.Tw : 0)) * gs.Th;
      const trm = mul([1, 0, 0, 1, 0, gs.Ts], mul(Tm, gs.ctm));
      const [x0, y0] = apply(trm, 0, 0);
      const [x1, y1] = apply(mul([1, 0, 0, 1, tx, gs.Ts], mul(Tm, gs.ctm)), 0, 0);
      glyphs.push({ kind: 'g', raw: bytes.subarray(k, k + bpc), tx, x0, y0, x1, y1, trm });
      Tm = mul([1, 0, 0, 1, tx, 0], Tm);
    }
  };

  ops.forEach((o, index) => {
    const a = nums(o);
    switch (o.op) {
      case 'q': stack.push({ ...gs, ctm: [...gs.ctm], fill: [...gs.fill] }); break;
      case 'Q': if (stack.length) gs = stack.pop(); break;
      case 'cm': if (a.length === 6) gs.ctm = mul(a, gs.ctm); break;
      case 'BT': Tm = [...I]; Tlm = [...I]; break;
      case 'Tc': gs.Tc = a[0]; break;
      case 'Tw': gs.Tw = a[0]; break;
      case 'Tz': gs.Th = a[0] / 100; break;
      case 'TL': gs.TL = a[0]; break;
      case 'Ts': gs.Ts = a[0]; break;
      case 'Tf': gs.fontName = o.operands[0]?.v; gs.font = getFont(gs.fontName); gs.fs = a[0] ?? 0; break;
      case 'Td': Tlm = mul([1, 0, 0, 1, a[0], a[1]], Tlm); Tm = [...Tlm]; break;
      case 'TD': gs.TL = -a[1]; Tlm = mul([1, 0, 0, 1, a[0], a[1]], Tlm); Tm = [...Tlm]; break;
      case 'Tm': Tlm = [...a]; Tm = [...a]; break;
      case 'T*': Tlm = mul([1, 0, 0, 1, 0, -gs.TL], Tlm); Tm = [...Tlm]; break;
      case 'g': gs.fill = [a[0], a[0], a[0]]; break;
      case 'rg': gs.fill = a.slice(0, 3); break;
      case 'k': gs.fill = [(1 - a[0]) * (1 - a[3]), (1 - a[1]) * (1 - a[3]), (1 - a[2]) * (1 - a[3])]; break;
      case 'sc': case 'scn': if (a.length === 1) gs.fill = [a[0], a[0], a[0]]; else if (a.length === 3) gs.fill = a; break;
      case "'": case '"': case 'Tj': case 'TJ': {
        if (o.op === '"') { gs.Tw = a[0]; gs.Tc = a[1]; }
        if (o.op === "'" || o.op === '"') { Tlm = mul([1, 0, 0, 1, 0, -gs.TL], Tlm); Tm = [...Tlm]; }
        const glyphs = [];
        const startState = { ...gs, ctm: [...gs.ctm], fill: [...gs.fill] };
        if (o.op === 'TJ') {
          const arr = o.operands.find((t) => t.t === 'arr');
          for (const it of arr?.items || []) {
            if (it.t === 'str') showString(it.v, glyphs);
            else if (it.t === 'num') { const tx = (-it.v / 1000) * gs.fs * gs.Th; glyphs.push({ kind: 'n', v: it.v }); Tm = mul([1, 0, 0, 1, tx, 0], Tm); }
          }
        } else {
          const s = o.operands.find((t) => t.t === 'str');
          if (s) showString(s.v, glyphs);
        }
        shows.push({ index, o, glyphs, state: startState });
        break;
      }
      case 'Do': {
        const name = o.operands[0]?.v;
        const xo = xobjs instanceof PDFDict ? ctx.lookup(xobjs.get(PDFName.of(name))) : null;
        if (xo instanceof PDFStream && xo.dict.get(PDFName.of('Subtype')) === PDFName.of('Image')) images.push({ index, o, name, ctm: [...gs.ctm], ref: xobjs.get(PDFName.of(name)) });
        break;
      }
      case 'BI': images.push({ index, o, name: null, inline: true, ctm: [...gs.ctm] }); break;
    }
  });
  return { shows, images, resources };
}

const corners = (m) => [apply(m, 0, 0), apply(m, 1, 0), apply(m, 1, 1), apply(m, 0, 1)];

// ---------------------------------------------------------------- public API
export function listImages(doc, pageIndex) {
  const page = doc.getPage(pageIndex);
  const src = readContent(doc.context, page);
  const { images } = interpret(doc.context, page, src, parseOps(src));
  return images.map((im, i) => ({ id: i, name: im.name, inline: !!im.inline, corners: corners(im.ctm) }));
}

export function editImage(doc, pageIndex, id, action, dx = 0, dy = 0) {
  const ctx = doc.context;
  const page = doc.getPage(pageIndex);
  const src = readContent(ctx, page);
  const ops = parseOps(src);
  const { images, resources } = interpret(ctx, page, src, ops);
  const im = images[id];
  if (!im) throw new Error('That image could not be found on the page.');
  const original = latin1(src.subarray(im.o.start, im.o.end));
  let text;
  if (action === 'delete') text = '';
  else {
    const M = mul(mul(im.ctm, [1, 0, 0, 1, dx, dy]), inv(im.ctm));
    text = `q ${fmtM(M)} cm ${original} Q`;
  }
  // splice() encodes as UTF-8, so re-insert the original bytes verbatim for inline image data
  const out = action === 'delete' ? splice(src, [{ start: im.o.start, end: im.o.end, text: '' }]) : spliceBytes(src, im.o.start, im.o.end, text, original);
  writeContent(doc, page, out);
  if (action === 'delete' && im.name) dropUnusedImage(doc, page, resources, im.name, im.ref, out);
}

function spliceBytes(src, start, end, text, original) {
  const pre = enc.encode(text.slice(0, text.indexOf(original)));
  const post = enc.encode(text.slice(text.indexOf(original) + original.length));
  const mid = src.subarray(start, end);
  const out = new Uint8Array(start + pre.length + mid.length + post.length + (src.length - end));
  out.set(src.subarray(0, start), 0);
  out.set(pre, start);
  out.set(mid, start + pre.length);
  out.set(post, start + pre.length + mid.length);
  out.set(src.subarray(end), start + pre.length + mid.length + post.length);
  return out;
}

function dropUnusedImage(doc, page, resources, name, ref, content) {
  const ctx = doc.context;
  const stillUsed = parseOps(content).some((o) => o.op === 'Do' && o.operands[0]?.v === name);
  if (stillUsed) return;
  const xobjs = ctx.lookup(resources.get(PDFName.of('XObject')));
  // only touch the page's own resources (inherited ones may be shared)
  if (page.node.get(PDFName.of('Resources')) && xobjs instanceof PDFDict) xobjs.delete(PDFName.of(name));
  if (!(ref instanceof PDFRef)) return;
  // delete the image data itself if no page refers to it any more
  for (const p of doc.getPages()) {
    const r = ctx.lookup(p.node.getInheritableAttribute(PDFName.of('Resources')));
    const xo = r && ctx.lookup(r.get(PDFName.of('XObject')));
    if (xo instanceof PDFDict && xo.values().some((v) => v instanceof PDFRef && v.toString() === ref.toString())) return;
  }
  const img = ctx.lookup(ref);
  const smask = img?.dict?.get(PDFName.of('SMask'));
  ctx.delete(ref);
  if (smask instanceof PDFRef) ctx.delete(smask);
}

/**
 * Replace a run of text. target = { x, y, ux, uy, width, height } in page user space:
 * baseline origin, unit direction, advance width and font height (as pdf.js reports them).
 */
export async function editText(doc, pageIndex, target, newText) {
  const ctx = doc.context;
  const page = doc.getPage(pageIndex);
  const src = readContent(ctx, page);
  const ops = parseOps(src);
  const { shows, resources } = interpret(ctx, page, src, ops);
  const { x, y, ux, uy, width, height } = target;
  const nx = -uy, ny = ux;
  const inside = (g) => {
    const mx = (g.x0 + g.x1) / 2 - x, my = (g.y0 + g.y1) / 2 - y;
    const s = mx * ux + my * uy, t = mx * nx + my * ny;
    return s >= -0.6 && s <= width + 0.6 && Math.abs(t) <= Math.max(1, height * 0.45);
  };
  const edits = [];
  let anchor = null;
  for (const sh of shows) {
    const hit = sh.glyphs.filter((g) => g.kind === 'g' && inside(g));
    if (!hit.length) continue;
    if (sh.state.font && !sh.state.font.supported) throw new Error('This text uses a font encoding that cannot be edited yet.');
    if (!anchor) anchor = { glyph: hit[0], state: sh.state };
    // rebuild the operator as TJ: kept glyphs stay, removed glyphs become equal spacing
    const parts = [];
    let run = [];
    const flush = () => { if (run.length) { parts.push('<' + run.map((b) => Array.from(b, (v) => v.toString(16).padStart(2, '0')).join('')).join('') + '>'); run = []; } };
    for (const g of sh.glyphs) {
      if (g.kind === 'n') { flush(); parts.push(num(g.v)); continue; }
      if (inside(g)) { flush(); const fs = sh.state.fs * sh.state.Th; if (fs) parts.push(num((-g.tx * 1000) / fs)); }
      else run.push(g.raw);
    }
    flush();
    let prefix = '';
    if (sh.o.op === '"') { const a = sh.o.operands.filter((t) => t.t === 'num').map((t) => t.v); prefix = `${num(a[0])} Tw ${num(a[1])} Tc T* `; }
    else if (sh.o.op === "'") prefix = 'T* ';
    edits.push({ start: sh.o.start, end: sh.o.end, text: `${prefix}[${parts.join(' ')}] TJ` });
  }
  if (!anchor) throw new Error('This text could not be located in the page content (it may sit inside a form or graphic).');

  let out = splice(src, edits);
  const text = newText.replace(/\s+/g, ' ').trim();
  let result = { method: 'removed' };
  if (text) {
    const st = anchor.state;
    const unit = anchor.glyph.trm; // text space -> user space at the first replaced glyph; size and scaling set by Tf/Tz
    const [r, g, b] = st.fill.map((v) => Math.min(1, Math.max(0, v)));
    const base = st.font?.baseFont || '';
    const bold = /Bold|Black|Heavy|Semibold|Demi/i.test(base), italic = /Italic|Oblique/i.test(base);
    const family = /Courier|Mono|Consol/i.test(base) ? 'Courier' : /Times|Serif|Georgia|Garamond|Cambria|Book|Minion|Palatino/i.test(base) ? 'Times' : 'Helvetica';
    const head = `q ${fmtM(unit)} cm BT ${num(r)} ${num(g)} ${num(b)} rg`;
    // 1) the original font, when it already has every glyph the new text needs
    const tj = encodeWithFont(st.font, text, family);
    if (tj && /^[A-Za-z0-9_.+\-]+$/.test(st.fontName || '')) {
      out = concat(enc.encode('q\n'), out, enc.encode(`\nQ\n${head} /${st.fontName} ${num(st.fs)} Tf ${num(st.Th * 100)} Tz ${num(st.Tc)} Tc ${num(st.Tw)} Tw 0 0 Td ${tj} TJ ET Q\n`));
      result = { method: 'original' };
    } else {
      const name = {
        Courier: ['Courier', 'CourierBold', 'CourierOblique', 'CourierBoldOblique'],
        Helvetica: ['Helvetica', 'HelveticaBold', 'HelveticaOblique', 'HelveticaBoldOblique'],
        Times: ['TimesRoman', 'TimesRomanBold', 'TimesRomanItalic', 'TimesRomanBoldItalic'],
      }[family][(bold ? 1 : 0) + (italic ? 2 : 0)];
      const winAnsi = [...text].every((ch) => { try { Encodings.WinAnsi.encodeUnicodeCodePoint(ch.codePointAt(0)); return true; } catch { return false; } });
      if (winAnsi) {
        // 2) the closest of the 14 standard fonts
        const font = await doc.embedFont(StandardFonts[name]);
        const key = 'OPE' + name;
        let fonts = ctx.lookup(resources.get(PDFName.of('Font')));
        if (!(fonts instanceof PDFDict)) { fonts = ctx.obj({}); resources.set(PDFName.of('Font'), fonts); }
        fonts.set(PDFName.of(key), font.ref);
        if (!page.node.get(PDFName.of('Resources'))) page.node.set(PDFName.of('Resources'), resources);
        const hex = font.encodeText(text).toString();
        out = concat(enc.encode('q\n'), out, enc.encode(`\nQ\n${head} /${key} ${num(st.fs)} Tf ${num(st.Th * 100)} Tz 0 0 Td ${hex} Tj ET Q\n`));
        result = { method: 'standard' };
      } else {
        // 3) an embedded Unicode font; the caller draws it with MuPDF after this edit is saved
        out = concat(enc.encode('q\n'), out, enc.encode('\nQ\n'));
        result = { method: 'unicode', draw: { pageIndex, trm: unit, fs: st.fs, Th: st.Th, fill: [r, g, b], text, serif: family === 'Times', bold, italic } };
      }
    }
  }
  writeContent(doc, page, out);
  return result;
}

/** Encode text with a font's own codes (reverse ToUnicode). Returns a TJ array string, or null. */
function encodeWithFont(font, text, family) {
  if (!font?.toUni || !font.supported) return null;
  const rev = new Map();
  for (const [code, u] of font.toUni) if (!rev.has(u) || code < rev.get(u)) rev.set(u, code);
  const subset = /^[A-Z]{6}\+/.test(font.baseFont);
  const spaceGap = family === 'Times' ? 250 : family === 'Courier' ? 600 : 278;
  const parts = [];
  let run = '';
  const hex = (c) => c.toString(16).padStart(font.bytes * 2, '0');
  for (const ch of text) {
    const code = rev.get(ch);
    if (code === undefined || (subset && ch !== ' ' && !font.known(code))) {
      if (ch !== ' ') return null;
      if (run) { parts.push(`<${run}>`); run = ''; }
      parts.push(String(-spaceGap)); // no space glyph in this font: leave the gap instead
      continue;
    }
    run += hex(code);
  }
  if (run) parts.push(`<${run}>`);
  return `[${parts.join(' ')}]`;
}


const concat = (...arrs) => { const n = arrs.reduce((a, x) => a + x.length, 0); const o = new Uint8Array(n); let p = 0; for (const x of arrs) { o.set(x, p); p += x.length; } return o; };
