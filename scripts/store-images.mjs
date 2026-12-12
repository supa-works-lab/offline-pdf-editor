// Renders the Chrome Web Store screenshots (five 1280x800 of the real UI); promo-images.mjs then
// overwrites the simple 440x280
// small promo tile and the 1400x560 marquee. Run after `npm run build`:
//   node scripts/store-images.mjs <outdir> <sample.pdf>
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const ext = path.join(root, 'dist');
const [out, pdf] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox', `--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--hide-scrollbars'], defaultViewport: { width: 1280, height: 800 } });
const id = new URL((await b.waitForTarget((t) => t.type() === 'service_worker')).url()).host;
const url = (p) => `chrome-extension://${id}/${p}`;
const p = await b.newPage();
const go = async (u) => { await p.goto(u); await p.bringToFront(); await sleep(1200); };
const shot = (name) => p.screenshot({ path: path.join(out, name) });

// 1 start screen
await go(url('viewer.html'));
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
// 5 multi-file tools
await go(url('tools.html#organize'));
await (await p.$('#orgDrop input[type=file]')).uploadFile(pdf, pdf);
await sleep(2000); await shot('screenshot-5-merge-organise.png');

// promo images, drawn from the start screen's own artwork
const art = fs.readFileSync(path.join(root, 'src/pages/viewer.html'), 'utf8').match(/<svg viewBox="0 0 440 360" class="art">[\s\S]*?<\/svg>/)[0];
const icon = 'data:image/png;base64,' + fs.readFileSync(path.join(root, 'src/icons/icon128.png')).toString('base64');
const promo = (w, h, big) => `<!doctype html><html><body style="margin:0;width:${w}px;height:${h}px;overflow:hidden;font-family:Inter,system-ui,sans-serif;background:radial-gradient(${w}px ${h}px at 10% -10%, #2a1f5c 0%, transparent 60%), linear-gradient(160deg,#0d1022 0%,#151a36 55%,#1d1538 100%);position:relative;color:#fff">
<div style="position:absolute;width:${h}px;height:${h}px;border-radius:50%;background:#e0314b;filter:blur(${h / 6}px);opacity:.5;top:-${h / 2.5}px;right:${w * 0.08}px"></div>
<div style="position:absolute;width:${h * 0.8}px;height:${h * 0.8}px;border-radius:50%;background:#6d5efc;filter:blur(${h / 6}px);opacity:.5;bottom:-${h / 2}px;left:-${h / 6}px"></div>
<div style="position:absolute;left:${big ? 90 : 26}px;top:50%;transform:translateY(-50%);display:flex;align-items:center;gap:${big ? 26 : 14}px">
<img src="${icon}" style="width:${big ? 112 : 64}px;height:${big ? 112 : 64}px"><div style="font-weight:800;font-size:${big ? 58 : 30}px;letter-spacing:-.02em;line-height:1.05">Offline<br><span style="background:linear-gradient(135deg,#ff6b81,#ffb36b);-webkit-background-clip:text;color:transparent">PDF Editor</span></div></div>
<div style="position:absolute;right:${big ? 60 : 8}px;top:50%;transform:translateY(-50%);width:${big ? 620 : 200}px">${art.replace('class="art"', 'style="width:100%;height:auto;display:block"')}</div>
</body></html>`;
for (const [w, h, name, big] of [[440, 280, 'promo-small-440x280.png', false], [1400, 560, 'promo-marquee-1400x560.png', true]]) {
  const q = await b.newPage();
  await q.setViewport({ width: w, height: h });
  await q.setContent(promo(w, h, big));
  await sleep(300);
  await q.screenshot({ path: path.join(out, name) });
  await q.close();
}
await b.close();
console.log('Store images written to', out);
