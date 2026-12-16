// Screenshots of the real extension for the website guides. They go into guides/img/ of the
// website repo (zorro-dev-labs/pdf-editor-site), expected next to this checkout; set SITE_DIR otherwise.
// Run after `npm run build` and `node scripts/guide-fixtures.mjs <fixtures>`:
//   node scripts/guide-images.mjs <fixtures> [only-shot-name ...]
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const ext = process.env.EXT_DIR || path.join(root, 'dist'); // EXT_DIR: a build of a branch with unreleased tools
const out = path.join(process.env.SITE_DIR || path.join(root, '../pdf-editor-site'), 'guides/img');
const [fx, ...only] = process.argv.slice(2);
const F = (n) => path.join(fx, n);
fs.mkdirSync(out, { recursive: true });
const dl = path.join(fx, 'downloads');
fs.mkdirSync(dl, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox', `--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--hide-scrollbars'], defaultViewport: { width: 1280, height: 800 } });
const id = new URL((await b.waitForTarget((t) => t.type() === 'service_worker')).url()).host;
const url = (u) => `chrome-extension://${id}/${u}`;
let p;
const fresh = async (u) => {
  if (p) await p.close();
  p = await b.newPage();
  const cdp = await p.createCDPSession();
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dl }).catch(() => {});
  await p.goto(url(u)); await p.bringToFront(); await sleep(1000);
  await hideSourceBadges();
};
// Marketing rule: screenshots never show the open-source / licence badges.
const hideSourceBadges = () => p.evaluate(() => document.querySelectorAll('li, .badge').forEach((e) => { if (/open source|AGPL/i.test(e.textContent) && e.children.length < 3) e.style.display = 'none'; }));
const shot = async (name) => { await sleep(350); await p.screenshot({ path: path.join(out, name + '.webp'), type: 'webp', quality: 82 }); console.log('shot', name); };
const open = async (file) => {
  await (await p.$('#dz input[type=file]')).uploadFile(F(file));
  await p.waitForSelector('.page canvas', { timeout: 20000 }); await sleep(900);
};
const drop = async (sel, ...files) => { await (await p.$(`#${sel} input[type=file]`)).uploadFile(...files.map(F)); await sleep(1800); };
const page1 = async () => { const bb = await (await p.$('.page[data-page-number="1"]')).boundingBox(); return { ...bb, s: bb.width / 612 }; };
const drag = async (x1, y1, x2, y2) => { const g = await page1(); await p.mouse.move(g.x + x1 * g.s, g.y + y1 * g.s); await p.mouse.down(); await p.mouse.move(g.x + x2 * g.s, g.y + y2 * g.s, { steps: 6 }); await p.mouse.up(); };
const tools = async () => { await p.click('#btnTools'); await sleep(400); };
const tool = async (t) => { await p.click(`#toolsPanel [data-tool="${t}"]`); await sleep(900); };

const shots = {
  async start() { await fresh('viewer.html'); await shot('start-screen'); },
  async opened() { await fresh('viewer.html'); await open('contract.pdf'); await shot('pdf-open'); },
  async editText() {
    await fresh('viewer.html'); await open('contract.pdf');
    await p.click('#btnEditText'); await p.waitForSelector('.ce-text');
    await p.click('.ce-text[data-text^="The total fee is"]');
    await p.keyboard.down('Control'); await p.keyboard.press('a'); await p.keyboard.up('Control');
    await p.keyboard.type('The total fee is EUR 13,200, payable within 14 days of each invoice.');
    await shot('edit-text');
  },
  async redact() {
    await fresh('viewer.html'); await open('contract.pdf');
    await p.click('#btnRedact'); await p.waitForSelector('.redact-layer');
    await drag(66, 266, 400, 288);
    await shot('redact-mark');
    await p.click('#redactApply'); await sleep(2500);
    await shot('redact-applied');
    await p.click('#redactDone').catch(() => {}); await sleep(400);
    await p.type('#findInput', '5407'); await p.keyboard.press('Enter'); await sleep(1200);
    await shot('redact-search-check');
  },
  async sign() {
    await fresh('viewer.html'); await open('contract.pdf');
    await p.evaluate(() => document.querySelector('#viewerContainer').scrollBy(0, 330)); await sleep(500);
    await p.click('#btnSign'); await p.waitForSelector('#signDialog[open]');
    const c = await (await p.$('#sigCanvas')).boundingBox();
    // A looping, handwriting-like stroke (prolate cycloid) with a slight upward slant.
    const pt = (t) => [c.x + 50 + 9 * t - 20 * Math.sin(t), c.y + c.height * 0.55 - 26 * Math.cos(t) - 1.2 * t];
    await p.mouse.move(...pt(0)); await p.mouse.down();
    for (let t = 0; t <= 6 * Math.PI; t += 0.15) await p.mouse.move(...pt(t));
    await p.mouse.up();
    await shot('sign-draw');
    await p.click('#sigInsert'); await sleep(800);
    const ed = await (await p.$('.annotationEditorLayer .selectedEditor, .annotationEditorLayer .stampEditor')).boundingBox();
    const g = await page1();
    await p.mouse.move(ed.x + ed.width / 2, ed.y + ed.height / 2); await p.mouse.down();
    await p.mouse.move(g.x + 72 * g.s + ed.width / 2, g.y + 594 * g.s - ed.height / 2, { steps: 10 }); await p.mouse.up(); await sleep(800);
    await shot('sign-placed');
  },
  async fillForm() {
    await fresh('viewer.html'); await open('form.pdf');
    const inputs = await p.$$('.annotationLayer input[type=text], .annotationLayer input:not([type])');
    const vals = ['Alex Morgan', 'alex.morgan@example.com', '+44 20 7946 0958', '12/05/1990'];
    for (const [i, v] of vals.entries()) if (inputs[i]) { await inputs[i].click(); await p.keyboard.type(v); }
    await p.select('.annotationLayer select', 'Adult').catch(() => {});
    const cb = await p.$('.annotationLayer input[type=checkbox]'); if (cb) await cb.click();
    await shot('fill-form');
  },
  async highlight() {
    await fresh('viewer.html'); await open('contract.pdf');
    await p.click('#editTools [data-mode="9"]'); await sleep(400);
    const spans = await p.$$('.textLayer span');
    for (const s of spans) {
      if (!(await s.evaluate((e) => e.textContent)).includes('Both parties keep')) continue;
      const bb = await s.boundingBox();
      await p.mouse.move(bb.x + 2, bb.y + bb.height / 2); await p.mouse.down(); await p.mouse.move(bb.x + bb.width - 2, bb.y + bb.height / 2, { steps: 8 }); await p.mouse.up();
      break;
    }
    await sleep(500);
    await shot('highlight');
  },
  async panel() {
    await fresh('viewer.html'); await open('contract.pdf'); await tools(); await shot('tools-panel');
    await p.click('#btnSidebar'); await sleep(800); await shot('rotate-delete-page');
  },
  async protect() {
    await fresh('viewer.html'); await open('contract.pdf'); await tools(); await tool('protect');
    await p.type('#tdPw', 'Correct-Horse-7'); await p.type('#tdPw2', 'Correct-Horse-7');
    await shot('protect-dialog');
    await p.click('#tdNoCopy'); await p.click('#tdNoPrint'); await shot('protect-restrict');
  },
  async unlock() {
    await fresh('viewer.html');
    await (await p.$('#dz input[type=file]')).uploadFile(F('locked.pdf')); await sleep(1500); await hideSourceBadges();
    await p.keyboard.type('harbor-pine'); await shot('unlock-password');
    await p.keyboard.press('Enter'); await p.waitForSelector('.page canvas', { timeout: 20000 }); await sleep(1000);
    await tools(); await tool('protect'); await shot('unlock-remove');
  },
  async metadata() { await fresh('viewer.html'); await open('contract.pdf'); await tools(); await tool('metadata'); await shot('metadata'); },
  async extract() {
    await fresh('viewer.html'); await open('contract.pdf'); await tools(); await tool('extract');
    await p.waitForSelector('.td-thumb canvas'); await sleep(500);
    for (const i of [1, 2]) await p.$eval(`.td-thumb[data-i="${i}"]`, (e) => e.click());
    await shot('extract-pages');
  },
  async organize() {
    await fresh('viewer.html'); await open('contract.pdf'); await tools(); await tool('organize'); await sleep(1200);
    await shot('organize-pages');
  },
  async extractImages() {
    await fresh('viewer.html'); await open('brochure.pdf'); await tools(); await tool('extractImages');
    await p.waitForSelector('.td-img img', { timeout: 20000 }); await sleep(600); await shot('extract-images');
  },
  async toImagesViewer() {
    await fresh('viewer.html'); await open('contract.pdf'); await tools(); await tool('toImages'); await shot('pages-as-images');
  },
  async compressViewer() { await fresh('viewer.html'); await open('brochure.pdf'); await tools(); await tool('compress'); await shot('compress-dialog'); },
  async merge() { await fresh('tools.html#organize'); await drop('orgDrop', 'contract.pdf', 'report.pdf'); await shot('merge'); },
  async split() { await fresh('tools.html#split'); await drop('splitDrop', 'contract.pdf'); await shot('split'); },
  async jpgToPdf() { await fresh('tools.html#images'); await drop('imgDrop', 'photo-1.png', 'photo-2.png', 'photo-3.png'); await p.select('#imgSize', 'a4'); await shot('images-to-pdf'); },
  async pdfToJpg() { await fresh('tools.html#toimages'); await drop('tiDrop', 'report.pdf'); await p.select('#tiFormat', 'image/jpeg'); await shot('pdf-to-jpg'); },
  async compress() {
    await fresh('tools.html#compress'); await drop('cmpDrop', 'brochure.pdf'); await shot('compress');
    await p.click('#cmpRun'); await p.waitForFunction(() => document.querySelector('#cmpResult').textContent.trim(), { timeout: 60000 }).catch(() => {});
    await shot('compress-result');
  },
  async ocr() {
    await fresh('tools.html#ocr'); await drop('ocrDrop', 'scan.pdf'); await shot('ocr');
    await p.click('#ocrRun'); await p.waitForFunction(() => document.querySelector('#ocrResult').textContent.trim(), { timeout: 120000 }).catch(() => {});
    await shot('ocr-result');
  },
  // ----- tools not released yet (wave 3 guides); run with EXT_DIR pointing at a build that has them
  async watermark() {
    await fresh('viewer.html'); await open('contract.pdf'); await tools(); await tool('watermark'); await sleep(1200); await shot('watermark-dialog');
    await p.click('.td-ok, dialog[open] button.primary'); await sleep(2500); await p.keyboard.press('Escape').catch(() => {}); await shot('watermark-applied');
  },
  async pageNumbers() {
    await fresh('viewer.html'); await open('contract.pdf'); await tools(); await tool('pageNumbers'); await sleep(1000);
    await p.select('#pnFormat', 'Page {page} of {total}'); await sleep(800); await shot('page-numbers-dialog');
  },
  async headerFooter() {
    await fresh('viewer.html'); await open('contract.pdf'); await tools(); await tool('headerFooter'); await sleep(800);
    await p.type('#hf_tl', 'Harbor & Pine: confidential');
    const tags = await p.$$('[data-tag]');
    for (const t of tags) { const v = await t.evaluate((e) => e.dataset.tag); if (/bates/i.test(v)) { await p.click('#hf_br'); await t.click(); } }
    await sleep(800); await shot('header-footer-dialog');
  },
  async crop() {
    await fresh('viewer.html'); await open('contract.pdf'); await tools(); await tool('crop'); await sleep(1200);
    const auto = await p.$('[data-act="auto"]'); if (auto) await auto.click(); await sleep(800); await shot('crop-dialog');
  },
  async resize() { await fresh('viewer.html'); await open('contract.pdf'); await tools(); await tool('resize'); await sleep(800); await shot('resize-dialog'); },
  async flatten() {
    await fresh('viewer.html'); await open('form.pdf');
    const inputs = await p.$$('.annotationLayer input[type=text], .annotationLayer input:not([type])');
    for (const [i, v] of ['Alex Morgan', 'alex.morgan@example.com'].entries()) if (inputs[i]) { await inputs[i].click(); await p.keyboard.type(v); }
    await tools(); await tool('flatten'); await shot('flatten-dialog');
  },
  async repair() {
    await fresh('viewer.html');
    await (await p.$('#dz input[type=file]')).uploadFile(F('damaged.pdf'));
    await p.waitForSelector('.page canvas', { timeout: 20000 }).catch(() => {}); await sleep(1500);
    await tools(); await shot('repair-tools');
  },
  async compare() {
    await fresh('tools.html#compare');
    await (await p.$('#cvADrop input[type=file]')).uploadFile(F('contract.pdf'));
    await (await p.$('#cvBDrop input[type=file]')).uploadFile(F('contract-v2.pdf'));
    await p.waitForSelector('#cvView:not([hidden])', { timeout: 30000 }); await sleep(1500); await shot('compare-text');
    await p.click('input[name=cvMode][value=visual]').catch(async () => { await p.evaluate(() => document.querySelector('input[name=cvMode][value=visual]').click()); });
    await sleep(2000); await shot('compare-visual');
  },
  async netlog() {
    await fresh('viewer.html'); await open('contract.pdf');
    await p.click('#netlog'); await sleep(600); await shot('network-counter');
  },
};

for (const [k, fn] of Object.entries(shots)) {
  if (only.length && !only.includes(k)) continue;
  try { await fn(); } catch (e) { console.error('FAILED', k, e.message); }
}
await b.close();
