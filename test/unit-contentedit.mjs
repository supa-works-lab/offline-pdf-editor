// Unit tests for content-stream editing (node). Run: node test/unit-contentedit.mjs
import { PDFDocument, StandardFonts, PDFName, PDFOperator, PDFString, PDFNumber } from 'pdf-lib';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { editText, listImages, editImage } from '../src/lib/contentedit.js';
import zlib from 'node:zlib';
let fails = 0;
const check = (n, ok, info = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${info ? '  — ' + info : ''}`); if (!ok) fails++; };
const items = async (bytes, page = 1) => { const d = await pdfjs.getDocument({ data: new Uint8Array(bytes), verbosity: 0 }).promise; const tc = await (await d.getPage(page)).getTextContent(); return tc.items.filter((i) => i.str.trim()); };
const target = (it) => { const t = it.transform, l = Math.hypot(t[0], t[1]); return { x: t[4], y: t[5], ux: t[0] / l, uy: t[1] / l, width: it.width, height: it.height }; };

// text: simple Tj, and two words in one TJ operator
const d = await PDFDocument.create(); const f = await d.embedFont(StandardFonts.Helvetica);
const pg = d.addPage([612, 792]);
pg.drawText('Nothing to hide here', { x: 72, y: 600, size: 14, font: f });
pg.drawText('Keep me', { x: 72, y: 500, size: 14, font: f });
const fk = pg.node.newFontDictionary('Helv', f.ref);
pg.pushOperators(PDFOperator.of('BT'), PDFOperator.of('Tf', [PDFName.of(fk.asString().slice(1)), PDFNumber.of(14)]), PDFOperator.of('Td', [PDFNumber.of(72), PDFNumber.of(300)]), PDFOperator.of('TJ', [d.context.obj([PDFString.of('Alpha'), PDFNumber.of(-8000), PDFString.of('Beta')])]), PDFOperator.of('ET'));
const bytes = await d.save();
const before = await items(bytes);
const doc = await PDFDocument.load(bytes);
const res1 = await editText(doc, 0, target(before.find((i) => i.str.startsWith('Nothing'))), 'Edited in place');
check('standard font text is rewritten in the original font', res1.method === 'original', res1.method);
let after = await items(await doc.save());
check('replace a line of text', after.some((i) => i.str === 'Edited in place' && i.transform[5] === 600) && !after.some((i) => /Nothing/.test(i.str)) && after.some((i) => i.str === 'Keep me'));
const doc2 = await PDFDocument.load(bytes);
const alpha = before.find((i) => i.str === 'Alpha'), beta = before.find((i) => i.str === 'Beta');
await editText(doc2, 0, target(alpha), 'Gamma Delta');
const out2 = await doc2.save();
after = await items(out2);
const beta2 = after.find((i) => i.str === 'Beta');
check('edit one word inside a TJ keeps the rest in place', !!beta2 && Math.abs(beta2.transform[4] - beta.transform[4]) < 0.01 && after.some((i) => i.str === 'Gamma Delta') && !after.some((i) => i.str === 'Alpha'), JSON.stringify(after.map((i) => [i.str, +i.transform[4].toFixed(2)])));
check('removed text is gone from the file bytes', !Buffer.from(out2).toString('latin1').includes('Alpha'));
const doc3 = await PDFDocument.load(bytes);
const res3 = await editText(doc3, 0, target(alpha), 'Привет');
check('non-WinAnsi text is handed to the Unicode font path', res3.method === 'unicode' && res3.draw.text === 'Привет' && res3.draw.fs === 14);

// images
const di = await PDFDocument.create();
const png = (() => { const w = 400, h = 300, rows = Buffer.alloc((w * 3 + 1) * h); for (let i = 0; i < rows.length; i++) rows[i] = i % 7 ? (i * 31) & 255 : 0; const crcT = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcT[n] = c >>> 0; } const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }; const ch = (t, data) => { const l = Buffer.alloc(4); l.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(t), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); }; const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 2; for (let y = 0; y < h; y++) rows[y * (w * 3 + 1)] = 0; return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), ch('IHDR', ih), ch('IDAT', zlib.deflateSync(rows)), ch('IEND', Buffer.alloc(0))]); })();
const img = await di.embedPng(png);
const ip = di.addPage([612, 792]);
ip.drawImage(img, { x: 100, y: 400, width: 200, height: 150 });
const ib = await di.save();
let dd = await PDFDocument.load(ib);
const list = listImages(dd, 0);
check('find image placement', list.length === 1 && Math.abs(list[0].corners[0][0] - 100) < 0.01 && Math.abs(list[0].corners[2][1] - 550) < 0.01, JSON.stringify(list));
editImage(dd, 0, 0, 'move', 50, -100);
const moved = listImages(await PDFDocument.load(await dd.save()), 0);
check('move image', Math.abs(moved[0].corners[0][0] - 150) < 0.01 && Math.abs(moved[0].corners[0][1] - 300) < 0.01, JSON.stringify(moved[0].corners));
dd = await PDFDocument.load(ib);
editImage(dd, 0, 0, 'delete');
const delBytes = await dd.save();
const pd = await (await pdfjs.getDocument({ data: new Uint8Array(delBytes), verbosity: 0 }).promise).getPage(1);
const opl = await pd.getOperatorList();
check('delete image (no longer painted, data dropped)', listImages(await PDFDocument.load(delBytes), 0).length === 0 && !opl.fnArray.includes(pdfjs.OPS.paintImageXObject) && delBytes.length < ib.length / 2, `${ib.length} -> ${delBytes.length}`);
process.exit(fails ? 1 : 0);
