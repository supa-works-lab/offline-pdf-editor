// Renders the Chrome Web Store screenshots (five 1280x800 of the real UI).
// Promo tiles come from promo-images.mjs. Run after `npm run build`:
//   node scripts/store-images.mjs <outdir> <sample.pdf> <compare-old.pdf> <compare-new.pdf>
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const ext = path.join(root, 'dist');
const [out, pdf, cmpA, cmpB] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const b = await puppeteer.launch({ executablePath: process.env.BROWSER_BIN || '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox', `--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--hide-scrollbars'], defaultViewport: { width: 1280, height: 800 } });
const id = new URL((await b.waitForTarget((t) => t.type() === 'service_worker')).url()).host;
const url = (p) => `chrome-extension://${id}/${p}`;
const p = await b.newPage();
const go = async (u) => { await p.goto(u); await p.bringToFront(); await sleep(1200); };
const shot = (name) => p.screenshot({ path: path.join(out, name) });

// 1 start screen
await go(url('viewer.html'));
// store images never mention the licence (Andre, 2026-12-14): hide the badge for the shot
await p.evaluate(() => document.querySelectorAll('.trust [data-icon=code]').forEach((el) => (el.hidden = true)));
await shot('screenshot-1-start.png');
// 2 trust section
await p.evaluate(() => { document.querySelector('.badges').scrollIntoView({ block: 'start' }); document.querySelector('#empty').scrollBy(0, -70); });
await sleep(300); await shot('screenshot-2-private-by-design.png');
// 3 editing text in place
await (await p.$('#dz input[type=file]')).uploadFile(pdf);
await p.waitForSelector('.page canvas'); await sleep(800);
await p.click('#btnEditText'); await p.waitForSelector('.ce-text');
await p.click('.ce-text[data-text="Nothing to hide here"]');
await p.keyboard.down('Control'); await p.keyboard.press('a'); await p.keyboard.up('Control');
await p.keyboard.type('Edited right in the page, nothing uploaded');
await sleep(500); await shot('screenshot-3-edit-text.png');
await p.keyboard.press('Escape'); await p.click('#modeDone').catch(() => {}); await sleep(400);
// 4 redaction + tools panel
await p.click('#btnTools'); await sleep(300);
await p.click('#btnRedact'); await p.waitForSelector('.redact-layer');
const pg = await (await p.$('.page[data-page-number="1"]')).boundingBox();
const s = pg.width / 612;
await p.mouse.move(pg.x + 66 * s, pg.y + 168 * s); await p.mouse.down(); await p.mouse.move(pg.x + 520 * s, pg.y + 192 * s, { steps: 5 }); await p.mouse.up();
await sleep(400); await shot('screenshot-4-redact-and-tools.png');
await p.click('#redactDone');
// extra (not uploaded by default, the store takes five): the watermark dialog with its live preview
await p.$eval('#toolsPanel [data-tool="watermark"]', (el) => el.click());
await p.waitForSelector('dialog[data-dialog=watermark]'); await sleep(1500);
await shot('screenshot-alt-watermark.png');
await p.keyboard.press('Escape'); await sleep(300);
// 5 compare two versions
await go(url('tools.html#compare'));
await (await p.$('#cvADrop input[type=file]')).uploadFile(cmpA); await sleep(500);
await (await p.$('#cvBDrop input[type=file]')).uploadFile(cmpB);
await p.waitForSelector('.cv-item'); await sleep(1500);
await p.click('#cvNext'); await sleep(800);
await shot('screenshot-5-compare.png');
// extra: multi-file tools (the old screenshot 5)
await go(url('tools.html#organize'));
await (await p.$('#orgDrop input[type=file]')).uploadFile(pdf, pdf);
await sleep(2000); await shot('screenshot-alt-merge-organise.png');

await b.close();
console.log('Store screenshots written to', out, '(promo tiles: scripts/promo-images.mjs)');
