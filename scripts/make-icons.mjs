// Renders the extension icons from icon-tile.svg (the line logo on a white tile; logo-16.svg is a simplified
// version drawn for 16 px) with headless Chrome. Run: node scripts/make-icons.mjs
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const icons = path.join(root, 'src/icons');
const svg = (f) => fs.readFileSync(path.join(icons, f), 'utf8');
const b = await puppeteer.launch({ executablePath: process.env.BROWSER_BIN || '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const p = await b.newPage();
async function render(file, size, out, pad = 0) {
  await p.setViewport({ width: size, height: size, deviceScaleFactor: 1 });
  const inner = size - pad * 2;
  await p.setContent(`<html><body style="margin:0;background:transparent"><div style="width:${inner}px;height:${inner}px;margin:${pad}px">${svg(file).replace('<svg ', '<svg width="100%" height="100%" ')}</div></body></html>`);
  await p.screenshot({ path: out, omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
}
await render('logo-16.svg', 16, path.join(icons, 'icon16.png'));
for (const s of [32, 48, 128]) await render('icon-tile.svg', s, path.join(icons, `icon${s}.png`));
// usage: node scripts/make-icons.mjs [chrome-store-icon.png] [edge-logo-300.png]
// Web Store icon: 96x96 artwork with 16 px transparent padding
const store = process.argv[2];
if (store) await render('icon-tile.svg', 128, store, 16);
// Edge Add-ons logo: 300x300 (1:1), same artwork with proportional padding
const edge = process.argv[3];
if (edge) await render('icon-tile.svg', 300, edge, 24);
await b.close();
console.log('icons written');
