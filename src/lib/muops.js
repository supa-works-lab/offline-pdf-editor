// MuPDF-backed operations (official mupdf.js WASM, AGPL-3.0). Everything runs locally:
// the WASM ships inside the extension and is loaded from the extension's own origin.
//
//  - redact:   true redaction. Text, images and vector art under the marked areas are removed
//              from the content stream itself; the rest of the page stays real, selectable text.
//  - protect:  AES-256 password protection with optional permission restrictions.
//  - unlock:   remove a password (the correct password is required).
//  - clean:    garbage-collect, deduplicate, recompress and sanitise the file.
//  - flatten:  burn form fields and annotations into the page content.
//  - repair:   rebuild a damaged file (MuPDF reconstructs a broken cross-reference table on open).
//  - drawTexts: Unicode stamps (watermark, page numbers) when standard fonts cannot show the text.
//  - drawText: draw replacement text in an embedded Unicode font (used by the text editor when
//              the original font and the standard fonts cannot show the new characters).
//
// `mu` is the imported mupdf module; the caller decides how to load it (worker or Node tests).

const open = (mu, bytes, password) => {
  const doc = mu.PDFDocument.openDocument(bytes, 'application/pdf').asPDF();
  if (!doc) throw new Error('Not a PDF file.');
  if (doc.needsPassword()) {
    if (!password) { doc.destroy?.(); const e = new Error('This PDF is password protected.'); e.code = 'PASSWORD'; throw e; }
    if (!doc.authenticatePassword(password)) { doc.destroy?.(); const e = new Error('Wrong password.'); e.code = 'PASSWORD'; throw e; }
  }
  return doc;
};
const out = (doc, opts) => { const buf = doc.saveToBuffer(opts); const u8 = buf.asUint8Array().slice(); buf.destroy?.(); doc.destroy?.(); return u8; };

// garbage=4 drops unreachable objects and merges duplicates, so removed content never survives in the file
const CLEAN = 'garbage=4,compress=yes,compress-fonts=yes,compress-images=yes';

export function isEncrypted(mu, bytes) {
  const doc = mu.PDFDocument.openDocument(bytes, 'application/pdf').asPDF();
  const e = doc ? doc.getTrailer().get('Encrypt') : null;
  const enc = !!e && !e.isNull();
  const P = enc ? e.get('P').asNumber?.() : undefined;
  const needs = !!doc?.needsPassword();
  doc?.destroy?.();
  return { encrypted: enc, needsPassword: needs, P };
}

/** marks: [{ pageIndex, rects: [{ x, y, w, h }] }] as fractions of the displayed (rotated) page. */
export function redact(mu, { bytes, marks, password }) {
  const doc = open(mu, bytes, password);
  for (const { pageIndex, rects } of marks) {
    if (!rects?.length) continue;
    const page = doc.loadPage(pageIndex);
    const [x0, y0, x1, y1] = page.getBounds();
    const W = x1 - x0, H = y1 - y0;
    for (const r of rects) {
      const a = page.createAnnotation('Redact');
      a.setRect([x0 + r.x * W, y0 + r.y * H, x0 + (r.x + r.w) * W, y0 + (r.y + r.h) * H]);
      a.update?.();
    }
    page.applyRedactions(true, mu.PDFPage.REDACT_IMAGE_PIXELS, mu.PDFPage.REDACT_LINE_ART_REMOVE_IF_COVERED, mu.PDFPage.REDACT_TEXT_REMOVE);
    page.destroy?.();
  }
  // metadata can quote redacted content (titles, subjects), so it goes too
  const info = doc.getTrailer().get('Info');
  if (!info.isNull()) doc.getTrailer().delete?.('Info');
  doc.getTrailer().get('Root').delete?.('Metadata');
  return out(doc, CLEAN + ',clean=yes,sanitize=yes');
}

/** permissions: { print, copy, modify, annotate } (true = allowed). */
export function protect(mu, { bytes, password, userPassword, ownerPassword, permissions = {}, rawPermissions }) {
  const doc = open(mu, bytes, password);
  if (!userPassword && !ownerPassword && rawPermissions == null) throw new Error('Choose a password.');
  // PDF permission bits: 3 print, 4 modify, 5 copy, 6 annotate, 9 fill forms, 10 accessibility, 11 assemble, 12 high-quality print
  const p = { print: true, copy: true, modify: true, annotate: true, ...permissions };
  let bits = 0xFFFFF0C0 | (1 << 8) | (1 << 9); // reserved bits set, fill-forms and accessibility always allowed
  if (p.print) bits |= (1 << 2) | (1 << 11);
  if (p.modify) bits |= (1 << 3) | (1 << 10);
  if (p.copy) bits |= 1 << 4;
  if (p.annotate) bits |= 1 << 5;
  if (rawPermissions != null) bits = rawPermissions;
  const owner = ownerPassword || 'owner-' + crypto.getRandomValues(new Uint32Array(4)).join('');
  const opts = [CLEAN, 'encrypt=aes-256', `permissions=${bits | 0}`, `owner-password=${escapeOpt(owner)}`];
  if (userPassword) opts.push(`user-password=${escapeOpt(userPassword)}`);
  return out(doc, opts.join(','));
}

export function unlock(mu, { bytes, password }) {
  const doc = open(mu, bytes, password);
  return out(doc, CLEAN + ',encrypt=none');
}

export function clean(mu, { bytes, password, stripMetadata = false, sanitize = true }) {
  const doc = open(mu, bytes, password);
  if (stripMetadata) { doc.getTrailer().delete?.('Info'); doc.getTrailer().get('Root').delete?.('Metadata'); }
  try { doc.subsetFonts(); } catch { /* fonts that cannot be subset stay as they are */ }
  return out(doc, CLEAN + ',clean=yes' + (sanitize ? ',sanitize=yes' : ''));
}

/** Burn annotations and/or form fields into the page content, so they can no longer be changed. */
export function flatten(mu, { bytes, password, annots = true, widgets = true }) {
  const doc = open(mu, bytes, password);
  doc.bake(annots, widgets);
  return out(doc, CLEAN);
}

/** Rewrite a file from what MuPDF could read. repaired = MuPDF had to rebuild the file structure. */
export function repair(mu, { bytes, password }) {
  const doc = open(mu, bytes, password);
  const repaired = !!doc.wasRepaired?.();
  if (doc.countPages() < 1) { doc.destroy?.(); throw new Error('No readable pages were found in this file.'); }
  return { bytes: out(doc, CLEAN + ',clean=yes'), repaired };
}

// MuPDF's option parser splits on commas; keep passwords from breaking it.
function escapeOpt(s) {
  if (/[,=]/.test(s)) throw new Error('Passwords cannot contain commas or equals signs.');
  return s;
}

// ---------------------------------------------------------------- Unicode text drawing
const fontCache = new Map();
function pickFont(mu, text, { serif, bold, italic }) {
  const names = [];
  const latin = serif ? ['Times-Roman', 'Times-Bold', 'Times-Italic', 'Times-BoldItalic'] : ['Helvetica', 'Helvetica-Bold', 'Helvetica-Oblique', 'Helvetica-BoldOblique'];
  names.push(latin[(bold ? 1 : 0) + (italic ? 2 : 0)], latin[0], 'zh-Hans');
  for (const n of names) {
    if (!fontCache.has(n)) { try { fontCache.set(n, new mu.Font(n)); } catch { fontCache.set(n, null); } }
    const f = fontCache.get(n);
    if (f && [...text].every((ch) => ch === ' ' || f.encodeCharacter(ch.codePointAt(0)) > 0)) return f;
  }
  const missing = [...text].find((ch) => ch !== ' ' && !names.some((n) => fontCache.get(n)?.encodeCharacter(ch.codePointAt(0)) > 0));
  throw new Error(`The character "${missing}" is not in any font bundled with the editor (Latin, Greek, Cyrillic and Chinese/Japanese/Korean are covered; right-to-left scripts are not yet).`);
}

const num = (x) => (Math.abs(x) < 1e-9 ? '0' : (+x.toFixed(5)).toString());

/** Width of text in pt in the font pickFont would choose. */
export function measureText(mu, text, size, { serif, bold, italic } = {}) {
  const font = pickFont(mu, text, { serif, bold, italic });
  return [...text].reduce((w, ch) => w + font.advanceGlyph(font.encodeCharacter(ch.codePointAt(0)), 0), 0) * size;
}

/**
 * t = { pageIndex, trm (text space -> user space at the baseline origin), fs, Th, fill:[r,g,b], text, serif, bold, italic }
 */
export function drawText(mu, { bytes, ...t }) {
  return drawTexts(mu, { bytes, draws: [t] });
}

/** Draw several texts in one pass. Each draw as for drawText, plus opacity (0..1). */
export function drawTexts(mu, { bytes, draws, password }) {
  const doc = open(mu, bytes, password);
  const keys = new Map(), gsKeys = new Map();
  const byPage = new Map();
  for (const t of draws) { if (!byPage.has(t.pageIndex)) byPage.set(t.pageIndex, []); byPage.get(t.pageIndex).push(t); }
  for (const [pageIndex, list] of byPage) {
    const pageObj = doc.findPage(pageIndex);
    let res = pageObj.getInheritable('Resources');
    if (res.isNull()) { res = doc.newDictionary(); pageObj.put('Resources', res); }
    const sub = (name) => { let d = res.get(name); if (d.isNull()) { d = doc.newDictionary(); res.put(name, d); } return d; };
    let ops = '';
    const pageFonts = new Map(), pageGs = new Map();
    for (const { trm, fs, Th = 1, fill = [0, 0, 0], text, serif, bold, italic, opacity = 1 } of list) {
      const font = pickFont(mu, text, { serif, bold, italic });
      if (!keys.has(font)) keys.set(font, doc.addFont(font)); // Type0 / Identity-H, embedded, with a ToUnicode map so the text stays searchable
      if (!pageFonts.has(font)) {
        const fonts = sub('Font');
        let key = 'OPU1'; for (let k = 1; !fonts.get(key).isNull(); k++) key = 'OPU' + k;
        fonts.put(key, keys.get(font)); pageFonts.set(font, key);
      }
      const key = pageFonts.get(font);
      let gs = '';
      if (opacity < 1) {
        const a = num(Math.max(0, opacity));
        if (!gsKeys.has(a)) { const g = doc.newDictionary(); g.put('Type', doc.newName('ExtGState')); g.put('ca', doc.newReal(+a)); g.put('CA', doc.newReal(+a)); gsKeys.set(a, doc.addObject(g)); }
        if (!pageGs.has(a)) {
          const gstates = sub('ExtGState');
          let gk = 'OPG1'; for (let k = 1; !gstates.get(gk).isNull(); k++) gk = 'OPG' + k;
          gstates.put(gk, gsKeys.get(a)); pageGs.set(a, gk);
        }
        gs = `/${pageGs.get(a)} gs `;
      }
      const gids = [...text].map((ch) => font.encodeCharacter(ch.codePointAt(0)));
      const hex = '<' + gids.map((g) => g.toString(16).padStart(4, '0')).join('') + '>';
      const [r, g, b] = fill.map((v) => Math.min(1, Math.max(0, v)));
      ops += `\nq ${gs}${trm.map(num).join(' ')} cm BT ${num(r)} ${num(g)} ${num(b)} rg /${key} ${num(fs)} Tf ${num(Th * 100)} Tz 0 0 Td ${hex} Tj ET Q\n`;
    }
    const stream = doc.addStream(ops, doc.newDictionary());
    const contents = pageObj.get('Contents');
    if (contents.isArray()) contents.push(stream);
    else { const arr = doc.newArray(); if (!contents.isNull()) arr.push(contents); arr.push(stream); pageObj.put('Contents', arr); }
  }
  try { doc.subsetFonts(); } catch { /* keep the full font if subsetting fails */ }
  return out(doc, CLEAN);
}
