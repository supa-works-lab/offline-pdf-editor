// Sample files for the website guide screenshots (scripts/guide-images.mjs).
//   node scripts/guide-fixtures.mjs <outdir>
// Writes contract.pdf, report.pdf, form.pdf, scan.pdf, locked.pdf (password "harbor-pine"),
// photo-1..3.png and brochure.pdf (a PDF with photos). All content is made up.
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import * as mupdf from 'mupdf';
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import path from 'node:path';

const out = process.argv[2];
fs.mkdirSync(out, { recursive: true });
const w = (n, b) => fs.writeFileSync(path.join(out, n), b);
const g = rgb(0.2, 0.2, 0.2);

async function contract(v2 = false) {
  const d = await PDFDocument.create();
  d.setTitle('Service agreement: Harbor & Pine / Fieldstone'); d.setAuthor('Maria Lindqvist');
  d.setSubject('Brand refresh contract, confidential'); d.setKeywords(['contract', 'confidential', 'Harbor & Pine']);
  d.setCreator('Word processor'); d.setProducer('PDF export');
  const f = await d.embedFont(StandardFonts.Helvetica), fb = await d.embedFont(StandardFonts.HelveticaBold);
  let p = d.addPage([612, 792]);
  p.drawText('SERVICE AGREEMENT', { x: 72, y: 700, size: 22, font: fb, color: g });
  p.drawText('Between Harbor & Pine Ltd and Fieldstone Design', { x: 72, y: 672, size: 12, font: f, color: g });
  const lines = [
    ['1. Scope', fb], ['Fieldstone Design will deliver the brand refresh described in Annex A.', f], ['', f],
    ['2. Fees', fb], [v2 ? 'The total fee is EUR 13,200, payable within 14 days of each invoice.' : 'The total fee is EUR 12,400, payable within 30 days of each invoice.', f],
    ['Payments go to account DE44 5001 0517 5407 3249 31.', f], ['', f],
    ['3. Confidentiality', fb], ['Both parties keep this agreement and all shared files confidential.', f], ['', f],
    ['4. Term', fb], ['This agreement starts on 6 January 2027 and runs for six months.', f], ...(v2 ? [['Either party may end it with 30 days written notice.', f]] : []),
  ];
  let y = 620;
  for (const [t, ft] of lines) { if (t) p.drawText(t, { x: 72, y, size: 12, font: ft, color: g }); y -= 22; }
  p.drawText('Signed for Harbor & Pine Ltd', { x: 72, y: 184, size: 11, font: f, color: g });
  p.drawLine({ start: { x: 72, y: 200 }, end: { x: 280, y: 200 }, thickness: 0.8, color: g });
  p.drawText('Signed for Fieldstone Design', { x: 330, y: 184, size: 11, font: f, color: g });
  p.drawLine({ start: { x: 330, y: 200 }, end: { x: 540, y: 200 }, thickness: 0.8, color: g });
  const annexes = [['ANNEX A: DELIVERABLES', ['Logo and wordmark', 'Colour palette and type scale', 'Stationery templates', 'Website style guide']],
    ['ANNEX B: TIMELINE', ['Kick-off: week 1', 'First concepts: week 3', 'Final files: week 8']],
    ['ANNEX C: CONTACTS', ['Harbor & Pine: Maria Lindqvist, +46 70 123 45 67', 'Fieldstone Design: Tom Okafor, +44 7700 900123']],
    ['ANNEX D: INVOICING', ['Invoice 1: on signature, EUR 4,000', 'Invoice 2: first concepts, EUR 4,000', 'Invoice 3: final files, EUR 4,400']]];
  for (const [title, body] of annexes) {
    p = d.addPage([612, 792]);
    p.drawText(title, { x: 72, y: 700, size: 18, font: fb, color: g });
    let yy = 650; for (const b of body) { p.drawText('- ' + b, { x: 72, y: yy, size: 12, font: f, color: g }); yy -= 22; }
  }
  return d.save();
}

async function report() {
  const d = await PDFDocument.create();
  const f = await d.embedFont(StandardFonts.Helvetica), fb = await d.embedFont(StandardFonts.HelveticaBold);
  const cols = [rgb(.88, .24, .24), rgb(.2, .45, .8), rgb(.25, .62, .4)];
  ['Q1 SALES REPORT', 'Q2 SALES REPORT', 'Q3 SALES REPORT'].forEach((t, i) => {
    const p = d.addPage([612, 792]);
    p.drawRectangle({ x: 0, y: 742, width: 612, height: 50, color: cols[i] });
    p.drawText(t, { x: 72, y: 700, size: 22, font: fb, color: g });
    p.drawText(`Region North, page ${i + 1}`, { x: 72, y: 672, size: 12, font: f, color: g });
    [120, 180, 150, 210].forEach((h, k) => p.drawRectangle({ x: 90 + k * 110, y: 380, width: 70, height: h + i * 20, color: cols[i] }));
  });
  return d.save();
}

async function form() {
  const d = await PDFDocument.create();
  const f = await d.embedFont(StandardFonts.Helvetica), fb = await d.embedFont(StandardFonts.HelveticaBold);
  const p = d.addPage([612, 792]);
  p.drawText('MEMBERSHIP APPLICATION', { x: 72, y: 700, size: 20, font: fb, color: g });
  p.drawText('Riverside Rowing Club', { x: 72, y: 676, size: 12, font: f, color: g });
  const form = d.getForm();
  const fields = [['Full name', 'name'], ['Email', 'email'], ['Phone', 'phone'], ['Date of birth', 'dob']];
  let y = 620;
  for (const [label, key] of fields) {
    p.drawText(label, { x: 72, y: y + 6, size: 11, font: f, color: g });
    form.createTextField(key).addToPage(p, { x: 200, y, width: 300, height: 22 });
    y -= 44;
  }
  p.drawText('Membership type', { x: 72, y: y + 6, size: 11, font: f, color: g });
  const dd = form.createDropdown('type'); dd.addOptions(['Adult', 'Student', 'Family']); dd.addToPage(p, { x: 200, y: y - 3, width: 150, height: 28 });
  y -= 44;
  const cb = form.createCheckBox('rules'); cb.addToPage(p, { x: 72, y, width: 14, height: 14 });
  p.drawText('I have read the club rules', { x: 94, y: y + 2, size: 11, font: f, color: g });
  return d.save();
}

// Render HTML to PNG with headless Chrome (for "photos" and the scanned page).
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
async function htmlPng(html, width, height) {
  const p = await b.newPage(); await p.setViewport({ width, height });
  await p.setContent(html); const png = await p.screenshot({ type: 'png' }); await p.close(); return png;
}
const photos = [
  ['#f6d365', '#fda085', 'Sunrise'], ['#84fab0', '#8fd3f4', 'Coast'], ['#a18cd1', '#fbc2eb', 'Dusk'],
];
const photoPngs = [];
for (const [i, [a, c, t]] of photos.entries()) {
  const png = await htmlPng(`<body style="margin:0;width:1200px;height:800px;background:linear-gradient(160deg,${a},${c});font:700 90px sans-serif;color:#fff;display:flex;align-items:flex-end;padding:60px;box-sizing:border-box"><div style="position:absolute;left:700px;top:120px;width:300px;height:300px;border-radius:50%;background:rgba(255,255,255,.55)"></div><div style="position:absolute;left:0;bottom:0;width:1200px;height:260px;background:rgba(0,0,0,.18);clip-path:polygon(0 60%,25% 20%,45% 55%,70% 10%,100% 50%,100% 100%,0 100%)"></div>${t}</body>`, 1200, 800);
  photoPngs.push(png); w(`photo-${i + 1}.png`, png);
}
const scanPng = await htmlPng(`<body style="margin:0;width:1275px;height:1650px;background:#f3f1ea;font:28px Georgia,serif;color:#262626"><div style="transform:rotate(-0.6deg);padding:140px 150px;filter:blur(.4px)"><h1 style="font-size:46px">Riverside Rowing Club</h1><p>Minutes of the annual general meeting, 14 March 2026.</p><p>The treasurer reported a surplus of 2,350 euros for the year. Members agreed to replace the two oldest boats before the summer season.</p><p>The new boathouse opening hours are 6:30 to 21:00 on weekdays and 8:00 to 18:00 at weekends.</p><p>Next meeting: 12 September 2026.</p></div></body>`, 1275, 1650);
await b.close();

async function scan() {
  const d = await PDFDocument.create();
  const img = await d.embedPng(scanPng);
  const p = d.addPage([612, 792]); p.drawImage(img, { x: 0, y: 0, width: 612, height: 792 });
  return d.save();
}
async function brochure() {
  const d = await PDFDocument.create();
  const fb = await d.embedFont(StandardFonts.HelveticaBold);
  const p = d.addPage([612, 792]);
  p.drawText('SPRING TRIPS 2027', { x: 72, y: 720, size: 24, font: fb, color: g });
  for (const [i, png] of photoPngs.entries()) {
    const img = await d.embedPng(png);
    p.drawImage(img, { x: 72 + (i % 2) * 240, y: 470 - Math.floor(i / 2) * 200, width: 225, height: 150 });
  }
  return d.save();
}

const c = await contract();
w('contract.pdf', c); w('contract-v2.pdf', await contract(true));
// A damaged copy: the cross-reference table is cut off, the way an interrupted download leaves a file.
const cut = Buffer.from(c); const xi = cut.lastIndexOf('xref'); w('damaged.pdf', Buffer.concat([cut.subarray(0, xi), Buffer.from('xref\n0 9\n0000000000 65535 f \ntrailer\n<< >>\nstartxref\n999999\n%%EOF\n')])); w('report.pdf', await report()); w('form.pdf', await form());
w('scan.pdf', await scan()); w('brochure.pdf', await brochure());
const doc = mupdf.Document.openDocument(c, 'application/pdf');
w('locked.pdf', doc.saveToBuffer('encrypt=aes-256,user-password=harbor-pine,owner-password=harbor-pine-owner').asUint8Array());
console.log('fixtures in', out);
