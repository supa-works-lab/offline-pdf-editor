// Unit tests for stamps, crop, resize, flatten and repair (node). Run: node test/unit-pageops.mjs
import * as mu from 'mupdf';
import { PDFDocument, StandardFonts, degrees } from 'pdf-lib';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import * as P from '../src/lib/pageops.js';
import { flatten, repair, drawTexts, measureText } from '../src/lib/muops.js';
import { diffDocs } from '../src/lib/textdiff.js';
let fails = 0;
const check = (n, ok, info = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${info ? '  — ' + info : ''}`); if (!ok) fails++; };
const open = (bytes) => pdfjs.getDocument({ data: new Uint8Array(bytes), verbosity: 0 }).promise;
/** Text items of a page with their position on the displayed page (origin top-left, in pt). */
async function shown(bytes, n = 1) {
  const d = await open(bytes), p = await d.getPage(n), vp = p.getViewport({ scale: 1 });
  const tc = await p.getTextContent();
  return { w: vp.width, h: vp.height, items: tc.items.filter((i) => i.str.trim()).map((i) => { const [x, y] = vp.convertToViewportPoint(i.transform[4], i.transform[5]); return { str: i.str, x, y }; }) };
}
async function fixture({ rotate = 0, pages = 3, size = [612, 792] } = {}) {
  const d = await PDFDocument.create(), f = await d.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= pages; i++) {
    const p = d.addPage(size);
    p.drawText(`Body text on page ${i}`, { x: 72, y: 400, size: 14, font: f });
    if (rotate) p.setRotation(degrees(rotate));
  }
  return d;
}
const stamp = async (doc, spec) => {
  P.stampPages(doc.getPageCount(), spec).forEach((i) => P.isolateContent(doc, doc.getPage(i)));
  await P.drawTextStampsPdfLib(doc, P.planTextStamps(doc, spec, await P.helveticaMeasure(doc)));
  return doc.save();
};

// ---------- page numbers, bottom centre, "Page x of y"
{
  const out = await stamp(await fixture(), { items: [{ text: 'Page {page} of {total}', pos: 'bc', size: 10 }] });
  const s = await shown(out, 2);
  const it = s.items.find((i) => i.str.startsWith('Page'));
  check('page numbers: text', it?.str === 'Page 2 of 3', it?.str);
  check('page numbers: bottom centre', it && it.y > s.h - 50 && Math.abs(it.x + 25 - s.w / 2) < 30, JSON.stringify(it));
}
// ---------- rotated page: header top-right is still top-right and upright
{
  const out = await stamp(await fixture({ rotate: 90, pages: 1 }), { items: [{ text: 'CONFIDENTIAL', pos: 'tr', size: 12 }] });
  const s = await shown(out);
  const it = s.items.find((i) => i.str === 'CONFIDENTIAL');
  const d = await open(out), tc = await (await d.getPage(1)).getTextContent();
  const raw = tc.items.find((i) => i.str === 'CONFIDENTIAL');
  check('rotated page: displayed landscape', s.w > s.h, `${s.w}x${s.h}`);
  check('rotated page: stamp in the top-right corner', it && it.x > s.w / 2 && it.y < 60, JSON.stringify(it));
  check('rotated page: stamp drawn at 90° in user space (upright on screen)', raw && Math.abs(raw.transform[1] - 12) < 0.01 && Math.abs(raw.transform[0]) < 0.01);
}
// ---------- skip first page, start number, Bates
{
  const out = await stamp(await fixture({ pages: 4 }), { items: [{ text: '{bates}', pos: 'br', size: 9 }, { text: '{page}', pos: 'bl', size: 9 }], skipFirst: true, start: 1, bates: { prefix: 'ACME-', start: 100, digits: 6 } });
  const p1 = await shown(out, 1), p2 = await shown(out, 2), p4 = await shown(out, 4);
  check('skip first page: cover has no stamp', !p1.items.some((i) => /ACME|^1$/.test(i.str)));
  check('Bates numbers count up', p2.items.some((i) => i.str === 'ACME-000100') && p4.items.some((i) => i.str === 'ACME-000102'), p4.items.map((i) => i.str).join('|'));
  check('numbering starts at the first stamped page', p2.items.some((i) => i.str === '1') && p4.items.some((i) => i.str === '3'));
}
// ---------- diagonal watermark, auto size, opacity
{
  const doc = await fixture({ pages: 1 });
  const draws = P.planTextStamps(doc, { items: [{ text: 'DRAFT', pos: 'c', size: 'auto', angle: 45, opacity: 0.2 }] }, await P.helveticaMeasure(doc));
  check('watermark: auto size is large', draws[0].size > 100, draws[0].size.toFixed(1));
  const out = await stamp(doc, { items: [{ text: 'DRAFT', pos: 'c', size: 'auto', angle: 45, opacity: 0.2, color: [0.8, 0, 0] }] });
  const s = await shown(out);
  check('watermark: text present', s.items.some((i) => i.str === 'DRAFT'));
  const raw = Buffer.from(mu.PDFDocument.openDocument(out, 'application/pdf').asPDF().saveToBuffer('decompress=yes').asUint8Array()).toString('latin1');
  check('watermark: transparency set', /\/ca\s*0?\.2/.test(raw));
}
// ---------- content that leaves the CTM changed does not move the stamp
{
  const d = await PDFDocument.create(), p = d.addPage([612, 792]);
  const ctx = d.context; p.node.set((await import('pdf-lib')).PDFName.of('Contents'), ctx.register(ctx.flateStream('2 0 0 2 100 100 cm')));
  const out = await stamp(d, { items: [{ text: 'Footer', pos: 'bl', size: 10 }] });
  const s = await shown(out);
  const it = s.items.find((i) => i.str === 'Footer');
  check('stamp ignores an unbalanced content stream', it && Math.abs(it.x - 36) < 1 && it.y > 740, JSON.stringify(it));
}
// ---------- Unicode stamp via MuPDF
{
  const doc = await fixture({ pages: 1 });
  const draws = P.planTextStamps(doc, { items: [{ text: 'Черновик', pos: 'c', size: 40, angle: 30, opacity: 0.3 }] }, (t, sz, b) => measureText(mu, t, sz, { bold: b }));
  const out = drawTexts(mu, { bytes: await doc.save(), draws: draws.map((d) => { const a = (d.angle * Math.PI) / 180; return { pageIndex: d.pageIndex, trm: [Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), d.x, d.y], fs: d.size, text: d.text, opacity: d.opacity }; }) });
  const s = await shown(out);
  check('Cyrillic watermark is searchable text', s.items.some((i) => i.str.includes('Черновик')), s.items.map((i) => i.str).join('|'));
  check('Helvetica check rejects Cyrillic, accepts accents', !P.winAnsiOk('Черновик') && P.winAnsiOk('Café – “Entwurf” €5'));
}
// ---------- crop
{
  const doc = await fixture({ pages: 2 });
  P.cropPages(doc, [0], { x: 0.1, y: 0.25, w: 0.5, h: 0.5 });
  const out = await doc.save();
  const s1 = await shown(out, 1), s2 = await shown(out, 2);
  check('crop: page 1 is half size', Math.abs(s1.w - 306) < 0.5 && Math.abs(s1.h - 396) < 0.5, `${s1.w}x${s1.h}`);
  check('crop: page 2 unchanged', s2.w === 612 && s2.h === 792);
  const doc2 = await fixture({ pages: 1, rotate: 90 });
  P.cropPages(doc2, [0], { x: 0, y: 0, w: 0.5, h: 1 });
  const s3 = await shown(await doc2.save());
  check('crop on a rotated page uses the displayed page', Math.abs(s3.w - 396) < 0.5 && Math.abs(s3.h - 612) < 0.5, `${s3.w}x${s3.h}`);
}
// ---------- resize: letter -> A4 and landscape keeps landscape
{
  const d = await fixture({ pages: 1 });
  const p2 = d.addPage([792, 612]);
  const form = d.getForm(); const tf = form.createTextField('name'); tf.addToPage(d.getPage(0), { x: 72, y: 600, width: 200, height: 24 });
  P.resizePages(d, [0, 1], { size: 'a4' });
  const out = await d.save();
  const s1 = await shown(out, 1), s2 = await shown(out, 2);
  check('resize: page is A4', Math.abs(s1.w - 595.28) < 0.1 && Math.abs(s1.h - 841.89) < 0.1, `${s1.w}x${s1.h}`);
  check('resize: landscape page stays landscape', Math.abs(s2.w - 841.89) < 0.1, `${s2.w}x${s2.h}`);
  const scale = 595.28 / 612, it = s1.items.find((i) => i.str.startsWith('Body'));
  check('resize: content scaled and centred', it && Math.abs(it.x - 72 * scale) < 1, JSON.stringify(it));
  const dd = await open(out), ann = await (await dd.getPage(1)).getAnnotations();
  const rect = ann.find((a) => a.fieldName === 'name')?.rect;
  check('resize: form field moves with the content', rect && Math.abs(rect[0] - 72 * scale) < 1, JSON.stringify(rect));
}
// ---------- flatten
{
  const d = await PDFDocument.create(); const p = d.addPage([612, 792]);
  const tf = d.getForm().createTextField('who'); tf.setText('Jane Example'); tf.addToPage(p, { x: 72, y: 600, width: 200, height: 24 });
  const out = flatten(mu, { bytes: await d.save() });
  const dd = await open(out), pg = await dd.getPage(1);
  check('flatten: no form fields left', !(await pg.getAnnotations()).some((a) => a.subtype === 'Widget'));
  check('flatten: the filled value is now page text', (await pg.getTextContent()).items.some((i) => i.str.includes('Jane Example')));
}
// ---------- repair
{
  const good = Buffer.from(await (await fixture({ pages: 2 })).save({ useObjectStreams: false }));
  const s = good.toString('latin1');
  const bad = Buffer.from(s.replace(/startxref\s+\d+/, 'startxref\n99999999').replace(/xref[\s\S]*?trailer/, 'xref\n0 0\ntrailer'), 'latin1');
  const r = repair(mu, { bytes: bad });
  check('repair: rebuilt the damaged file', r.repaired);
  const s2 = await shown(r.bytes, 2);
  check('repair: pages readable afterwards', s2.items.some((i) => i.str === 'Body text on page 2'));
}
// ---------- text diff
{
  const A = [['The quick brown fox jumps over the lazy dog.', 'Payment due in 30 days.'], ['Second page stays the same.']];
  const B = [['The quick red fox jumps over the lazy dog.', 'Payment due in 45 days.'], ['Second page stays the same.', 'A new closing line.']];
  const toWords = (pages) => pages.map((lines, p) => lines.flatMap((l, li) => l.split(' ').map((t, wi) => ({ text: t, page: p, line: li, box: [wi, li, 1, 1] }))));
  const r = diffDocs(toWords(A), toWords(B));
  const sum = r.changes.map((c) => `${c.removed.map((w) => w.text).join(' ')}→${c.added.map((w) => w.text).join(' ')}`);
  check('diff: finds the three changes', sum.join(' | ') === 'brown→red | 30→45 | →A new closing line.', sum.join(' | '));
  check('diff: counts words', r.stats.added === 6 && r.stats.removed === 2, JSON.stringify(r.stats));
  const same = diffDocs(toWords(A), toWords(A));
  check('diff: identical documents have no changes', same.changes.length === 0);
}

console.log(fails ? `\n${fails} failed` : '\nall passed');
process.exit(fails ? 1 : 0);
