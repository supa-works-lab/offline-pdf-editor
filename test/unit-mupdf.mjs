// Unit tests for the MuPDF-backed operations (node). Run: node test/unit-mupdf.mjs
import * as mu from 'mupdf';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { redact, protect, unlock, clean, drawText, isEncrypted } from '../src/lib/muops.js';
let fails = 0;
const check = (n, ok, info = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${info ? '  — ' + info : ''}`); if (!ok) fails++; };
const items = async (bytes, page = 1, password) => { const d = await pdfjs.getDocument({ data: new Uint8Array(bytes), password, verbosity: 0 }).promise; const tc = await (await d.getPage(page)).getTextContent(); return tc.items.filter((i) => i.str.trim()); };

const d = await PDFDocument.create(); const f = await d.embedFont(StandardFonts.Helvetica);
d.setTitle('Secret project SECRET-42');
const pg = d.addPage([612, 792]);
pg.drawText('Account number SECRET-42 is private', { x: 72, y: 700, size: 14, font: f });
pg.drawText('This line stays selectable', { x: 72, y: 600, size: 14, font: f });
pg.drawRectangle({ x: 72, y: 400, width: 100, height: 50, color: rgb(1, 0, 0) });
const bytes = await d.save();

// redact the top line (y 700 baseline => top-left space y ≈ 92)
const r = redact(mu, { bytes, marks: [{ pageIndex: 0, rects: [{ x: 60 / 612, y: 80 / 792, w: 400 / 612, h: 20 / 792 }] }] });
const after = await items(r);
check('redaction removes the marked text', !after.some((i) => /SECRET|Account/.test(i.str)), JSON.stringify(after.map((i) => i.str)));
check('rest of the page stays selectable text', after.some((i) => i.str === 'This line stays selectable'));
const raw = Buffer.from(mu.PDFDocument.openDocument(r, 'application/pdf').asPDF().saveToBuffer('decompress=yes').asUint8Array()).toString('latin1');
check('redacted text and title are gone from the file', !raw.includes('SECRET'));

// password
const enc = protect(mu, { bytes, userPassword: 'hunter2', permissions: { copy: false } });
check('protected file needs a password', isEncrypted(mu, enc).needsPassword);
let opened = null; try { opened = await items(enc, 1, 'hunter2'); } catch (e) { opened = e.message; }
check('pdf.js opens it with the password', Array.isArray(opened) && opened.some((i) => i.str.includes('selectable')), String(opened).slice(0, 80));
let wrong = null; try { unlock(mu, { bytes: enc, password: 'nope' }); } catch (e) { wrong = e.code; }
check('wrong password is refused', wrong === 'PASSWORD');
const un = unlock(mu, { bytes: enc, password: 'hunter2' });
check('unlock removes the password', !isEncrypted(mu, un).encrypted && (await items(un)).length === 2);

// clean
const cl = clean(mu, { bytes, stripMetadata: true });
const rawc = Buffer.from(cl).toString('latin1');
check('clean-up keeps the content and strips metadata', (await items(cl)).length === 2 && !rawc.includes('Secret project'));

// unicode text
for (const [label, text] of [['Cyrillic', 'Привет мир'], ['Greek', 'Γειά σου'], ['CJK', '你好，世界']]) {
  const o = drawText(mu, { bytes, pageIndex: 0, trm: [1, 0, 0, 1, 72, 300], fs: 14, text });
  const its = await items(o);
  const hit = its.find((i) => i.str.replace(/\s/g, '') === text.replace(/\s/g, ''));
  check(`draw ${label} text, searchable`, !!hit && Math.abs(hit.transform[5] - 300) < 0.01, JSON.stringify(its.map((i) => i.str)));
  if (label === 'CJK') check('CJK font is subset (small file)', o.length < 400000, `${o.length} bytes`);
}
let he = null; try { drawText(mu, { bytes, pageIndex: 0, trm: [1, 0, 0, 1, 72, 300], fs: 14, text: 'שלום' }); } catch (e) { he = e.message; }
check('unsupported script gives a clear error', /right-to-left/.test(he || ''), he);
process.exit(fails ? 1 : 0);
