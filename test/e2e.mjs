// End-to-end test: loads the built extension in Chrome and exercises every feature.
// Run: npm run build && node test/e2e.mjs
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { execSync } from 'node:child_process';
import { PDFDocument, StandardFonts, PDFName } from 'pdf-lib';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const tmp = fs.mkdtempSync('/tmp/offline-pdf-e2e-');
const dl = path.join(tmp, 'downloads');
fs.mkdirSync(dl);
const results = [];
const check = (name, ok, info = '') => { results.push({ name, ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? '  — ' + info : ''}`); };

// Test build: same as dist, plus host permission so the opt-in takeover can be tested without a prompt
const ext = path.join(tmp, 'ext');
// test build: the donation website is the example site on localhost:8767 (demo provider)
execSync('node build.mjs', { cwd: root, env: { ...process.env, OUTDIR: ext, DONATE_ORIGIN: 'http://localhost:8767', DONATE_URL: 'http://localhost:8767/donate' }, stdio: 'ignore' });
const donationSite = (await import('node:child_process')).spawn('node', [path.join(root, 'examples/donation-site/server.mjs')], { env: { ...process.env, PORT: '8767' }, stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 800));
const makeToken = (args = '') => execSync(`node ${path.join(root, 'scripts/make-token.mjs')} ${args}`).toString().trim();
const man = JSON.parse(fs.readFileSync(path.join(ext, 'manifest.json')));
man.host_permissions = ['<all_urls>'];
fs.writeFileSync(path.join(ext, 'manifest.json'), JSON.stringify(man));

// ---------- fixtures ----------
async function textPdf(pages = 3) {
  const d = await PDFDocument.create();
  const f = await d.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= pages; i++) {
    const p = d.addPage([612, 792]);
    p.drawText(`Hello page ${i}`, { x: 72, y: 700, size: 24, font: f });
    p.drawText(i === 2 ? 'Account number SECRET-98765 is confidential' : 'Nothing to hide here', { x: 72, y: 600, size: 14, font: f });
  }
  d.setTitle('Fixture title');
  return d.save();
}
async function formPdf() {
  const d = await PDFDocument.create();
  const p = d.addPage([612, 792]);
  const form = d.getForm();
  const tf = form.createTextField('fullname');
  tf.addToPage(p, { x: 72, y: 650, width: 300, height: 28 });
  const cb = form.createCheckBox('agree');
  cb.addToPage(p, { x: 72, y: 600, width: 18, height: 18 });
  return d.save();
}
async function photoPdf() {
  // a PDF with a big noisy RGB image stored with Flate: should compress well
  const d = await PDFDocument.create();
  const w = 1800, h = 1200, raw = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const o = (y * w + x) * 3; raw[o] = (x * 255 / w) | 0; raw[o + 1] = (y * 255 / h) | 0; raw[o + 2] = ((x ^ y) & 255); }
  // build a PNG with node's zlib to embed
  const zlib = await import('node:zlib');
  const rows = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) raw.copy(rows, y * (w * 3 + 1) + 1, y * w * 3, (y + 1) * w * 3);
  const crcT = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcT[n] = c >>> 0; }
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (t, data) => { const l = Buffer.alloc(4); l.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(t), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
  const img = await d.embedPng(png);
  const p = d.addPage([612, 792]);
  p.drawImage(img, { x: 36, y: 300, width: 540, height: 360 });
  p.drawText('Caption stays as text', { x: 72, y: 250, size: 14 });
  return { bytes: await d.save(), png };
}
const files = {
  text: path.join(tmp, 'text.pdf'), form: path.join(tmp, 'form.pdf'), photo: path.join(tmp, 'photo.pdf'), png: path.join(tmp, 'photo.png'),
};
fs.writeFileSync(files.text, await textPdf());
fs.writeFileSync(files.form, await formPdf());
const photo = await photoPdf();
fs.writeFileSync(files.photo, photo.bytes);
fs.writeFileSync(files.png, photo.png);

async function pdfText(bytes) {
  const doc = await pdfjs.getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, verbosity: 0 }).promise;
  const out = [];
  for (let i = 1; i <= doc.numPages; i++) out.push((await (await doc.getPage(i)).getTextContent()).items.map((t) => t.str).join(' '));
  return { pages: out, num: doc.numPages, doc };
}

// ---------- browser ----------
const server = http.createServer((req, res) => {
  if (req.url === '/doc.pdf') { res.writeHead(200, { 'content-type': 'application/pdf' }); return res.end(fs.readFileSync(files.text)); }
  if (req.url === '/no-extension') { res.writeHead(200, { 'content-type': 'application/pdf', 'content-disposition': 'inline; filename="report.pdf"' }); return res.end(fs.readFileSync(files.text)); }
  res.writeHead(404); res.end();
}).listen(8766);

const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome', headless: 'new',
  args: ['--no-sandbox', `--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--window-size=1400,1000'],
  defaultViewport: { width: 1400, height: 950 },
});
const swTarget = await browser.waitForTarget((t) => t.type() === 'service_worker' && t.url().endsWith('background.js'));
const extId = new URL(swTarget.url()).host;
// one browser-level session for downloads: page sessions reset the setting when their page closes
const browserCdp = await browser.target().createCDPSession();
await browserCdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dl, eventsEnabled: true });
const extUrl = (p) => `chrome-extension://${extId}/${p}`;
const consoleErrors = [], consoleWarnings = [];
const externalRequests = [];

async function newPage(url) {
  const page = await browser.newPage();
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(`${url}: ${m.text()}`); else if (m.type() === 'warn' || m.type() === 'warning') consoleWarnings.push(`${url}: ${m.text()}`); });
  page.on('pageerror', (e) => consoleErrors.push(`${url}: ${e.message}`));
  page.on('request', (r) => { const u = r.url(); if (!/^(chrome-extension|chrome|blob|data):/.test(u) && !u.startsWith('http://localhost:876')) externalRequests.push(u); });
  if (url) await page.goto(url);
  await page.bringToFront();
  return page;
}
async function waitDownload(match, timeout = 60000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    const f = fs.readdirSync(dl).find((x) => match.test(x) && !x.endsWith('.crdownload'));
    if (f) { await new Promise((r) => setTimeout(r, 300)); const b = fs.readFileSync(path.join(dl, f)); fs.renameSync(path.join(dl, f), path.join(tmp, 'got-' + f)); return b; }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('download timeout ' + match);
}
const { unzipSync } = await import('fflate');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const upload = async (page, sel, ...paths) => { const input = await page.$(`${sel} input[type=file]`); await input.uploadFile(...paths); };

try {
  // ---------- viewer ----------
  const v = await newPage(extUrl('viewer.html'));
  check('start screen: hero, open and make-default buttons', await v.evaluate(() => !!document.querySelector('.hero h1') && !!document.querySelector('#ctaOpen') && /Make default/.test(document.querySelector('#ctaDefault').textContent) && !document.querySelector('#empty').hidden));
  await upload(v, '#dz', files.text);
  await v.waitForSelector('.page[data-page-number="1"] canvas', { timeout: 15000 }).catch(async (e) => { await v.screenshot({ path: tmp + '/viewer-fail.png' }); console.log(tmp); throw e; });
  check('viewer renders pages', (await v.$$('.page')).length === 3);
  check('page count shown', (await v.$eval('#pageCount', (e) => e.textContent)) === '/ 3');
  await v.click('#btnSidebar');
  await v.waitForFunction(() => document.querySelectorAll('#thumbs canvas').length === 3 && [...document.querySelectorAll('#thumbs canvas')].every((c) => c.width > 120), { timeout: 10000 }).then(() => check('thumbnails render', true)).catch(() => check('thumbnails render', false));
  await v.type('#findInput', 'SECRET');
  await v.waitForFunction(() => /1 of 1/.test(document.querySelector('#findStatus').textContent), { timeout: 10000 }).then(() => check('search finds text', true)).catch(async () => check('search finds text', false, await v.$eval('#findStatus', (e) => e.textContent)));
  await v.select('#zoom', '1.5');
  await sleep(500);
  check('zoom changes scale', Math.abs((await v.evaluate(() => PDFViewerApplication.pdfViewer.currentScale)) - 1.5) < 0.01);

  // free text annotation
  await v.click('#editTools [data-mode="3"]');
  await sleep(500);
  const p1 = await v.$('.page[data-page-number="1"]');
  const box = await p1.boundingBox();
  await v.evaluate(() => PDFViewerApplication.pdfViewer.currentPageNumber = 1);
  await sleep(300);
  const box1 = await (await v.$('.page[data-page-number="1"]')).boundingBox();
  await v.mouse.click(box1.x + 150, box1.y + 300);
  await sleep(500);
  await v.keyboard.type('Annotated locally');
  await v.keyboard.press('Escape');
  await sleep(300);
  // ink
  await v.click('#editTools [data-mode="15"]');
  await sleep(500);
  await v.mouse.move(box1.x + 200, box1.y + 450); await v.mouse.down();
  for (let i = 0; i < 10; i++) await v.mouse.move(box1.x + 200 + i * 15, box1.y + 450 + (i % 2) * 20);
  await v.mouse.up();
  await sleep(300);
  // signature (typed)
  await v.click('#btnSign');
  await v.click('#signDialog [data-tab="type"]');
  await v.type('#sigText', 'Andre Test');
  await v.click('#sigInsert');
  await sleep(1500);
  check('signature inserted as image', (await v.$$('.stampEditor')).length > 0);
  await v.click('#btnSave');
  const saved = await waitDownload(/^text\.pdf$/);
  const savedDoc = await PDFDocument.load(saved);
  const annots = (savedDoc.getPage(0).node.Annots()?.asArray() || []).map((r) => String(savedDoc.context.lookup(r).get(PDFName.of('Subtype'))));
  check('saved PDF contains annotations', annots.includes('/FreeText') && annots.includes('/Ink') && annots.includes('/Stamp'), annots.join(','));

  // forms
  await upload(v, '#dz', files.form).catch(async () => { const input = await v.$('#dz input[type=file]'); await input.uploadFile(files.form); });
  await v.waitForSelector('.annotationLayer input[type=text], .annotationLayer .textWidgetAnnotation input', { timeout: 15000 });
  await v.click('.annotationLayer .textWidgetAnnotation input');
  await v.keyboard.type('Jane Local');
  await v.click('.annotationLayer .buttonWidgetAnnotation.checkBox input');
  await v.keyboard.press('Tab');
  await sleep(400);
  await v.click('#btnSave');
  const formSaved = await waitDownload(/^form\.pdf$/);
  const fd = await PDFDocument.load(formSaved);
  check('form fields filled and saved', fd.getForm().getTextField('fullname').getText() === 'Jane Local' && fd.getForm().getCheckBox('agree').isChecked());

  // recent files (OPFS)
  const v2 = await newPage(extUrl('viewer.html'));
  await v2.waitForSelector('#recent .item', { timeout: 5000 }).then(() => check('recent files kept in OPFS', true)).catch(() => check('recent files kept in OPFS', false));
  await v2.close();

  // everything is free: no Pro badges, gates or licence UI anywhere
  check('all features free: no PRO badges, no licence UI', await v.evaluate(() => !document.querySelector('.pro-badge, #renewBtn') && !document.documentElement.dataset.plan));
  const opt = await newPage(extUrl('options.html'));
  check('settings: Support section instead of licence', !!(await opt.$('#support')) && !(await opt.$('#licence, #licenseKey')) && /AGPL|Affero/.test(await opt.$eval('#about', (e) => e.textContent).catch(() => '')));

  // yearly pay-what-you-want card
  const cardShown = async () => { const l = await newPage(extUrl('viewer.html')); await sleep(600); const on = await l.evaluate(() => !!document.querySelector('#supportCard:not([hidden]) .support-card')); return { l, on }; };
  let c = await cardShown();
  check('donation card hidden right after install', !c.on); await c.l.close();
  await opt.evaluate(() => Promise.all([chrome.storage.local.set({ installedAt: Date.now() - 22 * 864e5, opens: 2 }), chrome.storage.sync.set({ installedAt: Date.now() - 22 * 864e5, opens: 2 })]));
  c = await cardShown();
  check('donation card waits for some real use', !c.on); await c.l.close();
  await opt.evaluate(() => Promise.all([chrome.storage.local.set({ opens: 6 }), chrome.storage.sync.set({ opens: 6 })]));
  c = await cardShown();
  check('donation card appears after 3 weeks of use, on the start screen', c.on && (await c.l.$$('.sc-amt')).length === 5 && /Not now/.test(await c.l.$eval('.sc-close', (e) => e.textContent)));
  await c.l.click('.sc-close');
  check('"Not now" hides it', await c.l.evaluate(() => document.querySelector('#supportCard').hidden));
  await c.l.close();
  // reinstall: local storage is wiped, the synced copy restores the grace period and the snooze
  await opt.evaluate(() => chrome.storage.local.remove(['installedAt', 'opens', 'supportSnoozedAt', 'supporterToken']));
  c = await cardShown();
  const restored = await opt.evaluate(async () => chrome.storage.local.get(['installedAt', 'supportSnoozedAt']));
  check('donation state survives a reinstall via chrome.storage.sync', !c.on && restored.installedAt < Date.now() - 21 * 864e5 && restored.supportSnoozedAt > Date.now() - 6e4, JSON.stringify(restored)); await c.l.close();
  check('stays hidden for a year after "Not now"', !c.on && (await opt.evaluate(async () => (await chrome.storage.local.get('supportSnoozedAt')).supportSnoozedAt > Date.now() - 6e4)));
  await c.l.close().catch(() => {}); // Chrome may already have discarded this background tab
  await opt.evaluate(() => Promise.all([chrome.storage.local.set({ supportSnoozedAt: Date.now() - 366 * 864e5 }), chrome.storage.sync.set({ supportSnoozedAt: Date.now() - 366 * 864e5 })]));
  c = await cardShown();
  check('asks again after a year', c.on);
  await upload(c.l, '#dz', files.text);
  await c.l.waitForSelector('.page[data-page-number="1"] canvas', { timeout: 15000 });
  check('never shown while a document is open', await c.l.evaluate(() => !document.querySelector('#supportCard').offsetParent));
  await c.l.close();
  await opt.evaluate(() => { document.querySelector('#supporterToken').value = 'eyJ0eXAiOiJzdXBwb3J0ZXIiLCJleHAiOiIyMDk5LTAxLTAxIn0.AAAA'; document.querySelector('details').open = true; });
  await opt.click('#saveToken'); await sleep(300);
  check('forged supporter token rejected', !(await opt.evaluate(async () => (await chrome.storage.local.get('supporterToken')).supporterToken)));
  await v.bringToFront();

  // redaction
  await v.bringToFront();
  await upload(v, '#dz', files.text);
  await v.waitForSelector('.page[data-page-number="1"] canvas', { timeout: 15000 });
  await v.evaluate(() => { PDFViewerApplication.pdfViewer.currentScaleValue = '1'; PDFViewerApplication.pdfViewer.currentPageNumber = 2; });
  await sleep(800);
  await v.click('#btnRedact');
  await v.waitForSelector('body.redacting .redact-layer');
  const pg2 = await (await v.$('.page[data-page-number="2"]')).boundingBox();
  // text at y=600pt from bottom => 192pt from top on a 792pt page; scale 1 * CSS 96/72
  const s = pg2.width / 612;
  await v.mouse.move(pg2.x + 60 * s, pg2.y + 175 * s); await v.mouse.down(); await v.mouse.move(pg2.x + 500 * s, pg2.y + 200 * s, { steps: 5 }); await v.mouse.up();
  check('redaction box drawn', (await v.$$('.redact-box')).length === 1);
  await v.click('#btnSave');
  const red = await waitDownload(/text-redacted\.pdf$/);
  const rt = await pdfText(red);
  check('redacted text removed from file', !rt.pages.join(' ').includes('SECRET') && rt.pages[0].includes('Hello page 1') && rt.pages[2].includes('Hello page 3'), JSON.stringify(rt.pages));
  check('true redaction: rest of the redacted page stays selectable text', rt.pages[1].includes('Hello page 2'), rt.pages[1]);
  const mu = await import('mupdf');
  const redRaw = Buffer.from(mu.PDFDocument.openDocument(red, 'application/pdf').asPDF().saveToBuffer('decompress=yes').asUint8Array()).toString('latin1');
  check('redacted file has no leftover secret bytes (decompressed)', !redRaw.includes('SECRET') && !redRaw.includes('Fixture title'));
  // apply in place, with undo
  await v.click('#btnRedact');
  await v.waitForSelector('body.redacting .redact-layer');
  const pg1 = await (await v.$('.page[data-page-number="1"]')).boundingBox();
  const s1 = pg1.width / 612;
  await v.mouse.move(pg1.x + 60 * s1, pg1.y + 70 * s1); await v.mouse.down(); await v.mouse.move(pg1.x + 400 * s1, pg1.y + 100 * s1, { steps: 5 }); await v.mouse.up();
  await v.click('#redactApply');
  await v.waitForFunction(() => document.querySelector('#busy').hidden && !document.body.classList.contains('redacting'), { timeout: 60000 }); await sleep(700);
  const ip = await v.evaluate(async () => { const d = PDFViewerApplication.pdfViewer.pdfDocument; return (await (await d.getPage(1)).getTextContent()).items.map((t) => t.str).join(' '); });
  check('apply redactions in place (no save needed)', !ip.includes('Hello page 1') && ip.includes('Nothing to hide here'), ip);

  // ---------- in-editor tools and content editing ----------
  await v.bringToFront();
  await upload(v, '#dz', files.text);
  await v.waitForSelector('.page[data-page-number="1"] canvas', { timeout: 15000 });
  await v.evaluate(() => { PDFViewerApplication.pdfViewer.currentScaleValue = '1'; PDFViewerApplication.pdfViewer.currentPageNumber = 1; });
  await sleep(600);
  const pageTexts = () => v.evaluate(async () => { const d = PDFViewerApplication.pdfViewer.pdfDocument; const out = []; for (let i = 1; i <= d.numPages; i++) out.push((await (await d.getPage(i)).getTextContent()).items.map((t) => t.str).join(' ')); return out; });
  const settle = () => v.waitForFunction(() => document.querySelector('#busy').hidden, { timeout: 60000 }).then(() => sleep(700));
  await v.click('#btnEditText');
  await v.waitForSelector('.ce-text[data-text="Nothing to hide here"]', { timeout: 8000 });
  await v.click('.page[data-page-number="1"] .ce-text[data-text="Nothing to hide here"]');
  await v.keyboard.type('Edited in place');
  await v.keyboard.press('Enter');
  await settle();
  let pt = await pageTexts();
  check('edit existing text in place', pt[0].includes('Edited in place') && !pt[0].includes('Nothing to hide here') && pt[0].includes('Hello page 1'), pt[0]);
  check('edit text mode stays on after the change', !!(await v.$('.page[data-page-number="1"] .ce-text[data-text="Edited in place"]')));
  await v.click('#modeDone');
  await v.click('#btnTools');
  await v.waitForSelector('#toolsPanel:not([hidden])');
  await v.click('#tpUndo');
  await settle();
  pt = await pageTexts();
  check('undo restores the original text', pt[0].includes('Nothing to hide here'));
  await v.click('[data-tool="rotR"]'); await settle();
  check('panel: rotate current page', (await v.evaluate(async () => (await PDFViewerApplication.pdfViewer.pdfDocument.getPage(1)).rotate)) === 90);
  await v.evaluate(() => { PDFViewerApplication.pdfViewer.currentPageNumber = 2; }); await sleep(300);
  await v.click('[data-tool="delPage"]'); await settle();
  pt = await pageTexts();
  check('panel: delete current page', pt.length === 2 && !pt.join(' ').includes('SECRET'), JSON.stringify(pt));
  await v.click('#tpUndo'); await settle();
  check('panel: undo page delete', (await pageTexts()).length === 3);
  await v.click('[data-tool="split"]');
  await v.waitForSelector('dialog[data-dialog=split]');
  check('split dialog previews the file count', (await v.$eval('dialog[data-dialog=split] .td-summary', (e) => e.textContent)) === 'Creates 3 files');
  await v.click('dialog[data-dialog=split] .td-ok');
  const sp = unzipSync(new Uint8Array(await waitDownload(/text-split\.zip$/)));
  check('panel: split current PDF', Object.keys(sp).length === 3);
  await v.click('[data-tool="extract"]');
  await v.waitForSelector('dialog[data-dialog=extract] .td-thumb canvas', { timeout: 10000 });
  await v.$eval('dialog[data-dialog=extract] [data-pick=none]', (b) => b.click());
  await v.$eval('dialog[data-dialog=extract] .td-thumb[data-i="0"]', (b) => b.click());
  await v.$eval('dialog[data-dialog=extract] .td-thumb[data-i="2"]', (b) => b.click());
  check('extract dialog syncs clicked pages to ranges', (await v.$eval('#tdRanges', (e) => e.value)) === '1, 3');
  await v.click('dialog[data-dialog=extract] .td-ok');
  const exP = await waitDownload(/text-pages-1_3\.pdf$/);
  check('extract chosen pages', (await pdfText(exP)).num === 2);
  // recent files: a draft saved right after an in-place edit must reopen (it used to be saved empty)
  await v.evaluate(() => { PDFViewerApplication.pdfViewer.currentPageNumber = 1; });
  await v.click('[data-tool="rotAll"]'); await settle(); await sleep(800);
  const rv = await newPage(extUrl('viewer.html'));
  await rv.waitForSelector('#recent .item', { timeout: 10000 });
  await rv.$eval('#recent .item', (e) => e.click());
  await rv.waitForFunction(() => PDFViewerApplication.pdfViewer.pdfDocument, { timeout: 15000 }).catch(() => {});
  const rc = await rv.evaluate(async () => !PDFViewerApplication.pdfViewer.pdfDocument ? { error: document.querySelector(".toast")?.textContent } : ({ n: PDFViewerApplication.pdfViewer.pdfDocument.numPages, rot: (await PDFViewerApplication.pdfViewer.pdfDocument.getPage(2)).rotate }));
  check('reopen a recent file after an edit', rc.n === 3 && rc.rot === 90, JSON.stringify(rc));
  await rv.close().catch(() => {}); await v.bringToFront();

  await upload(v, '#dz', files.photo);
  await v.waitForSelector('.page[data-page-number="1"] canvas', { timeout: 15000 });
  await v.evaluate(() => { PDFViewerApplication.pdfViewer.currentScaleValue = '1'; });
  await sleep(600);
  await v.click('#btnEditImages');
  await v.waitForSelector('.ce-img', { timeout: 8000 });
  const ib0 = await (await v.$('.ce-img')).boundingBox();
  await v.mouse.move(ib0.x + 40, ib0.y + 40); await v.mouse.down(); await v.mouse.move(ib0.x + 140, ib0.y + 90, { steps: 6 }); await v.mouse.up();
  await settle();
  await v.waitForSelector('.ce-img', { timeout: 8000 });
  const ib1 = await (await v.$('.ce-img')).boundingBox();
  check('move an existing image', Math.abs(ib1.x - ib0.x - 100) < 3 && Math.abs(ib1.y - ib0.y - 50) < 3, `${ib0.x},${ib0.y} -> ${ib1.x},${ib1.y}`);
  await v.click('.ce-img'); await v.keyboard.press('Delete'); await settle();
  const painted = await v.evaluate(async () => { const p = await PDFViewerApplication.pdfViewer.pdfDocument.getPage(1); const ol = await p.getOperatorList(); return ol.fnArray.filter((f) => f === 85).length; });
  check('delete an existing image', painted === 0 && !(await v.$('.ce-img')) && (await pageTexts())[0].includes('Caption stays as text'));
  await v.click('#tpUndo'); await settle();
  await v.click('[data-tool="extractImages"]');
  await v.waitForSelector('dialog[data-dialog=extractImages] .td-img img', { timeout: 15000 });
  const imgDlg = await v.evaluate(() => ({ cards: document.querySelectorAll('.td-img:not([hidden])').length, sel: document.querySelectorAll('.td-img.sel').length, ok: document.querySelector('dialog[data-dialog=extractImages] .td-ok').textContent }));
  check('extract images shows a preview with selection', imgDlg.cards >= 1 && imgDlg.sel === imgDlg.cards, JSON.stringify(imgDlg));
  await v.$eval('dialog[data-dialog=extractImages] [data-pick=none]', (b) => b.click());
  check('unselecting every image disables download', await v.$eval('dialog[data-dialog=extractImages] .td-ok', (b) => b.disabled));
  await v.$eval('dialog[data-dialog=extractImages] .td-img input', (b) => b.click());
  await v.click('dialog[data-dialog=extractImages] .td-ok');
  const exImg = await waitDownload(/photo-page001-image001-1800x1200\.png$/);
  check('extract embedded images', exImg[0] === 0x89 && exImg[1] === 0x50);
  const sizeBefore = (await v.evaluate(() => PDFViewerApplication.state.bytes.length));
  await v.click('[data-tool="compress"]');
  await v.waitForSelector('dialog[data-dialog=compress]');
  await v.click('dialog[data-dialog=compress] .td-ok'); await settle();
  const sizeAfter = (await v.evaluate(() => PDFViewerApplication.state.bytes.length));
  check('panel: compress the open PDF', sizeAfter < sizeBefore * 0.5, `${sizeBefore} -> ${sizeAfter}`);

  // ---------- MuPDF tools: Unicode text, clean-up, passwords ----------
  await upload(v, '#dz', files.text);
  await v.waitForSelector('.page[data-page-number="1"] canvas', { timeout: 15000 });
  await v.evaluate(() => { PDFViewerApplication.pdfViewer.currentScaleValue = '1'; PDFViewerApplication.pdfViewer.currentPageNumber = 1; });
  await sleep(600);
  await v.click('#btnEditText');
  await v.waitForSelector('.page[data-page-number="1"] .ce-text[data-text="Nothing to hide here"]', { timeout: 8000 });
  await v.click('.page[data-page-number="1"] .ce-text[data-text="Nothing to hide here"]');
  await v.keyboard.type('Привет, 世界');
  await v.keyboard.press('Enter');
  await settle();
  pt = await pageTexts();
  check('edit text with Cyrillic and Chinese (MuPDF font, still searchable)', pt[0].replace(/\s/g, '').includes('Привет,世界') && !pt[0].includes('Nothing to hide'), pt[0]);
  await v.click('#modeDone');
  if (await v.$('#toolsPanel[hidden]')) await v.click('#btnTools');
  await v.click('[data-tool="clean"]'); await settle();
  check('panel: clean up keeps the content', (await pageTexts())[2].includes('Hello page 3'));
  await v.click('[data-tool="protect"]');
  await v.waitForSelector('dialog[data-dialog=protect]');
  await v.type('#tdPw', 's3cret');
  await v.type('#tdPw2', 's3creX');
  check('protect dialog refuses mismatched passwords', await v.$eval('dialog[data-dialog=protect] .td-ok', (b) => b.disabled));
  await v.keyboard.press('Backspace'); await v.keyboard.type('t');
  await v.click('#tdNoCopy');
  await v.click('dialog[data-dialog=protect] .td-ok');
  check('panel: password shown as set', await v.waitForFunction(() => document.querySelector('#tpPwSummary').textContent.startsWith('On'), { timeout: 3000 }).then(() => true, () => false));
  await v.click('#btnSave');
  const enc = await waitDownload(/text\.pdf$/);
  let encOpen = 'opened without password';
  try { await pdfjs.getDocument({ data: new Uint8Array(enc), verbosity: 0 }).promise; } catch (e) { encOpen = e.name; }
  const encText = await pdfjs.getDocument({ data: new Uint8Array(enc), password: 's3cret', verbosity: 0 }).promise.then(async (d) => (await (await d.getPage(3)).getTextContent()).items.map((t) => t.str).join(' '));
  check('saved file is AES-256 password protected', encOpen === 'PasswordException' && encText.includes('Hello page 3') && Buffer.from(enc).toString('latin1').includes('/AESV3'), encOpen);
  fs.writeFileSync(path.join(tmp, 'locked.pdf'), enc);
  await upload(v, '#dz', path.join(tmp, 'locked.pdf'));
  await v.waitForSelector('dialog.pw-dialog input', { timeout: 15000 });
  await v.type('dialog.pw-dialog input', 'wrong');
  await v.keyboard.press('Enter');
  await v.waitForSelector('dialog.pw-dialog .err:not([hidden])', { timeout: 10000 });
  check('wrong password asks again', true);
  await v.type('dialog.pw-dialog input', 's3cret');
  await v.keyboard.press('Enter');
  await v.waitForSelector('.page[data-page-number="3"]', { timeout: 15000 });
  await settle();
  check('open a protected PDF with its password, editable', (await pageTexts())[2].includes('Hello page 3') && await v.evaluate(() => document.querySelector('#tpPwSummary').textContent.startsWith('On')));
  await v.click('[data-tool="rotR"]'); await settle();
  await v.click('#btnSave');
  const enc2 = await waitDownload(/locked\.pdf$/);
  let enc2Open = 'opened without password';
  try { await pdfjs.getDocument({ data: new Uint8Array(enc2), verbosity: 0 }).promise; } catch (e) { enc2Open = e.name; }
  check('edited protected PDF keeps its password', enc2Open === 'PasswordException');
  await v.click('[data-tool="protect"]');
  await v.waitForSelector('dialog[data-dialog=protect] [data-act=unprotect]');
  await v.click('dialog[data-dialog=protect] [data-act=unprotect]');
  await v.click('#btnSave');
  const dec = await waitDownload(/locked\.pdf$/);
  check('remove password', (await pdfText(dec)).num === 3);

  // ---------- tools ----------
  const t = await newPage(extUrl('tools.html#organize'));
  await upload(t, '#orgDrop', files.text, files.form);
  await t.waitForFunction(() => document.querySelectorAll('#orgGrid .card').length === 4, { timeout: 10000 });
  // rotate page 1, delete page 2, move last to first
  await t.evaluate(() => { document.querySelectorAll('#orgGrid .card')[0].querySelector('[data-a="r"]').click(); });
  await t.evaluate(() => { document.querySelectorAll('#orgGrid .card')[1].querySelector('[data-a="d"]').click(); });
  const cards = await t.$$('#orgGrid .card');
  const a = await cards[2].boundingBox(), b = await cards[0].boundingBox();
  await t.evaluate(() => {
    const cs = document.querySelectorAll('#orgGrid .card'); const dt = new DataTransfer();
    cs[2].dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt }));
    cs[0].dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
    cs[0].dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
  });
  await t.click('#orgSave');
  const merged = await waitDownload(/^merged\.pdf$/);
  const md = await PDFDocument.load(merged);
  const mt = await pdfText(merged);
  check('merge + reorder + rotate + delete', md.getPageCount() === 3 && mt.pages[0] === '' && mt.pages[1].includes('Hello page 1') && md.getPage(1).getRotation().angle === 90 && mt.pages[2].includes('Hello page 3'), JSON.stringify(mt.pages));

  await t.goto(extUrl('tools.html#split'));
  await upload(t, '#splitDrop', files.text);
  await t.waitForSelector('#splitOpts:not([hidden])');
  await t.click('#splitRun');
  const zip = await waitDownload(/text-split\.zip$/);
  const parts = unzipSync(new Uint8Array(zip));
  check('split into one file per page (zip)', Object.keys(parts).length === 3);
  await t.click('input[value=extract]');
  await t.type('#splitExtract', '3,1');
  await t.click('#splitRun');
  const ex = await pdfText(await waitDownload(/text-pages\.pdf$/));
  check('extract pages in custom order', ex.num === 2 && ex.pages[0].includes('page 3') && ex.pages[1].includes('page 1'));

  await t.goto(extUrl('tools.html#images'));
  await upload(t, '#imgDrop', files.png, files.png);
  await t.waitForSelector('#imgOpts:not([hidden])');
  await t.select('#imgSize', 'a4');
  await t.click('#imgRun');
  const imgs = await PDFDocument.load(await waitDownload(/^images\.pdf$/));
  check('images to PDF', imgs.getPageCount() === 2 && Math.round(imgs.getPage(0).getWidth()) === 842);

  await t.goto(extUrl('tools.html#compress'));
  await upload(t, '#cmpDrop', files.photo);
  await t.waitForSelector('#cmpOpts:not([hidden])');
  await t.click('#cmpRun');
  const cmp = await waitDownload(/photo-compressed\.pdf$/);
  const ct = await pdfText(cmp);
  check('compress shrinks images, keeps text', cmp.length < photo.bytes.length * 0.5 && ct.pages[0].includes('Caption stays as text'), `${photo.bytes.length} -> ${cmp.length}`);

  await t.goto(extUrl('tools.html#toimages'));
  await upload(t, '#tiDrop', files.text);
  await t.waitForSelector('#tiOpts:not([hidden])');
  await t.click('#tiRun');
  const tiz = unzipSync(new Uint8Array(await waitDownload(/text-images\.zip$/)));
  check('PDF to images', Object.keys(tiz).length === 3 && tiz[Object.keys(tiz)[0]][1] === 0x50);

  // OCR: make a "scan" (image-only PDF) of text, then OCR it
  const scanPng = await t.evaluate(async () => {
    const c = document.createElement('canvas'); c.width = 1700; c.height = 2200;
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.fillStyle = '#111'; g.font = '64px serif';
    ['The quick brown fox jumps', 'over the lazy dog.', 'Invoice number 4821 due today.'].forEach((l, i) => g.fillText(l, 150, 300 + i * 120));
    return c.toDataURL('image/png');
  });
  const scanDoc = await PDFDocument.create();
  const sImg = await scanDoc.embedPng(Buffer.from(scanPng.split(',')[1], 'base64'));
  scanDoc.addPage([612, 792]).drawImage(sImg, { x: 0, y: 0, width: 612, height: 792 });
  const scanPath = path.join(tmp, 'scan.pdf');
  fs.writeFileSync(scanPath, await scanDoc.save());
  await t.goto(extUrl('tools.html#ocr'));
  await upload(t, '#ocrDrop', scanPath);
  await t.waitForSelector('#ocrOpts:not([hidden])');
  await t.click('#ocrRun');
  const ocr = await pdfText(await waitDownload(/scan-searchable\.pdf$/, 120000));
  check('OCR adds searchable text', /quick/i.test(ocr.pages[0]) && /4821/.test(ocr.pages[0]), ocr.pages[0].slice(0, 120));

  await t.goto(extUrl('tools.html#batch'));
  await upload(t, '#batchDrop', files.photo, files.text);
  await t.waitForSelector('#batchOpts:not([hidden])');
  await t.click('#batchRun');
  const bz = unzipSync(new Uint8Array(await waitDownload(/batch-compress\.zip$/)));
  check('batch compress to zip', Object.keys(bz).length === 2);

  // ---------- PDF link takeover (opt-in) ----------
  const tk = await newPage();
  await tk.goto('http://localhost:8766/doc.pdf');
  await sleep(1500);
  check('takeover is off by default', !(await tk.$('iframe')));
  await opt.evaluate(async () => { await chrome.storage.local.set({ takeover: true }); await chrome.runtime.sendMessage({ type: 'syncTakeover' }); });
  await sleep(500);
  await tk.goto('http://localhost:8766/no-extension');
  await tk.waitForSelector('iframe', { timeout: 8000 }).catch(() => {});
  const frame = (await tk.$('iframe')) && (await (await tk.$('iframe')).contentFrame());
  let tkOk = false;
  if (frame) tkOk = await frame.waitForSelector('.page[data-page-number="1"] canvas', { timeout: 15000 }).then(() => true).catch(() => false);
  check('takeover opens tab PDFs in Offline PDF Editor viewer', tkOk && (await tk.title()) === 'report.pdf');
  const land = await newPage(extUrl('viewer.html'));
  await land.waitForSelector('#ctaDefault.is-default', { timeout: 3000 }).catch(() => {});
  check('start screen shows Offline PDF Editor as default viewer', !!(await land.$('#ctaDefault.is-default')) && (await land.$$('.feature')).length === 11);
  await land.close();

  // ---------- yearly donation + supporter token ----------
  const real = JSON.parse(fs.readFileSync(path.join(root, 'dist/manifest.json')));
  check('release manifest: no host permissions, one donation origin, CSP unchanged', !real.host_permissions && real.externally_connectable.matches.length === 1 && /connect-src 'self' blob: data:;/.test(real.content_security_policy.extension_pages));
  const supporterDays = () => opt.evaluate(async () => { const k = (await chrome.storage.local.get('supporterToken')).supporterToken; if (!k) return 0; const p = JSON.parse(atob(k.split('.')[0].replace(/-/g, '+').replace(/_/g, '/'))); return (Date.parse(p.exp) - Date.now()) / 864e5; });
  const v3 = await newPage(extUrl('viewer.html?supportPreview=1'));
  await v3.waitForSelector('.support-card .sc-amt.suggested', { timeout: 5000 });
  const tabP = browser.waitForTarget((t) => t.type() === 'page' && t.url().startsWith('http://localhost:8767/donate'), { timeout: 10000 });
  await v3.click('.support-card .sc-amt.suggested');
  const donatePage = await (await tabP).page();
  donatePage.on('request', (r) => { const u = r.url(); if (!u.startsWith('http://localhost:876')) externalRequests.push(u); });
  await donatePage.waitForSelector('#donate');
  check('Donate button in every header', await v3.$('.topbar [data-donate]') && await opt.$('.topbar [data-donate]') && await t.$('.topbar [data-donate]'));
  check('trust badges and company-use section, no unbacked endorsements', await v3.evaluate(() => document.querySelectorAll('.badges .badge').length === 6 && document.querySelectorAll('.biz-item').length === 4 && /GDPR-friendly/.test(document.body.innerText) && !/recommended by|approved for|certified|GDPR compliant/i.test(document.body.innerText)));
  check('security one-pager ships inside the extension', await v3.evaluate(async () => (await (await fetch('SECURITY.txt')).text()).includes('Security one-pager')));
  const tabD = browser.waitForTarget((x) => x.type() === 'page' && x.url().startsWith('http://localhost:8767/donate?currency=EUR'), { timeout: 10000 });
  await v3.bringToFront(); await v3.$eval('.topbar [data-donate]', (b) => b.click());
  const dp = await (await tabD).page();
  check('Donate button opens the donation page', !!dp, dp?.url());
  await dp?.close();
  check('picking an amount opens the donation page with amount and extension id', donatePage.url().startsWith(`http://localhost:8767/donate?amount=5&currency=EUR&ext=${extId}`), donatePage.url());
  await donatePage.click('#donate');
  await donatePage.waitForSelector('body[data-done]', { timeout: 10000 }).catch(() => {});
  const sd = await supporterDays();
  check('supporter token is synced to other computers', !!(await opt.evaluate(async () => (await chrome.storage.sync.get('supporterToken')).supporterToken)));
  check('donation site hands a supporter token to the extension', sd > 364 && sd < 366, `${sd.toFixed(1)} days, page says: ${await donatePage.$eval('#status', (e) => e.textContent)}`);
  await opt.evaluate(() => Promise.all([chrome.storage.local.set({ supportSnoozedAt: Date.now() - 400 * 864e5 }), chrome.storage.sync.set({ supportSnoozedAt: Date.now() - 400 * 864e5 })]));
  c = await cardShown();
  check('supporters do not see the card for a year', !c.on); await c.l.close();
  await opt.reload(); await sleep(500);
  check('settings thanks the supporter', /Thank you/.test(await opt.$eval('#supportStatus', (e) => e.textContent)));
  const send = (token) => donatePage.evaluate((ext, token) => new Promise((r) => chrome.runtime.sendMessage(ext, { type: 'offlinepdf:supporter', token }, (x) => r(x || { ok: false, error: chrome.runtime.lastError?.message }))), extId, token);
  const forged = await send('eyJ0eXAiOiJzdXBwb3J0ZXIiLCJleHAiOiIyMDk5LTAxLTAxIn0.' + 'A'.repeat(86));
  check('forged token from the donation page rejected', forged.ok === false && /Signature/.test(forged.error), JSON.stringify(forged));
  const expired = await send(makeToken('--days -1'));
  check('expired token rejected', expired.ok === false && /expired/i.test(expired.error), JSON.stringify(expired));
  const other = await newPage('http://localhost:8766/doc-page');
  check('pages on other origins cannot message the extension', await other.evaluate((ext) => typeof chrome === 'undefined' || !chrome.runtime?.sendMessage, extId));
  await other.close();
  await donatePage.close(); await v3.close();

  // ---------- network ----------
  check('no external network requests', externalRequests.length === 0, externalRequests.join(', '));
  check('network indicator reads 0', /0 external/.test(await v.$eval('#netlog', (e) => e.textContent)));
} catch (e) {
  console.error(e);
  check('test run completed', false, e.message);
} finally {
  const ours = consoleWarnings.filter((w) => /saveDocument called|annotationStorage/.test(w));
  check('no pdf.js misuse warnings in the console', !ours.length, ours[0]);
  const relevant = consoleErrors.filter((e) => !/favicon|Failed to load resource.*404/.test(e));
  if (relevant.length) console.log('Console errors:\n  ' + relevant.slice(0, 20).join('\n  '));
  await browser.close();
  server.close();
  donationSite.kill();
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
}
