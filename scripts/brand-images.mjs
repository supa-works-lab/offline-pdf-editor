// Repository branding: README wordmarks (light and dark) and a 500x500 product icon, from the line logo.
//   node scripts/brand-images.mjs [outdir]   (default assets/brand)
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
const root = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const out = process.argv[2] || root + '/assets/brand';
const logo = fs.readFileSync(root + '/src/icons/logo.svg', 'utf8');
const word = (ink, red, bg) => `<html><body style="margin:0;background:${bg};"><div id="w" style="display:inline-flex;align-items:center;gap:18px;padding:10px 14px;font-family:Inter,'Segoe UI',system-ui,sans-serif;color:${ink}">
  <span style="width:64px;height:64px;display:block">${logo.replace(/#37352f/g, ink).replace(/#e03e3e/g, red).replace('width="26" height="26"', 'width="64" height="64"')}</span>
  <span style="font-size:40px;font-weight:700;letter-spacing:-.02em">Offline <span style="color:${red}">PDF</span> Editor</span></div></body></html>`;
const br = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const p = await br.newPage();
for (const [name, ink, red, bg] of [['wordmark-light', '#37352f', '#e03e3e', 'transparent'], ['wordmark-dark', '#e6e6e4', '#ff6b6b', 'transparent']]) {
  await p.setViewport({ width: 700, height: 120, deviceScaleFactor: 2 });
  await p.setContent(word(ink, red, bg)); await new Promise(r => setTimeout(r, 300));
  const el = await p.$('#w'); await el.screenshot({ path: `${out}/${name}.png`, omitBackground: true });
}
await p.setViewport({ width: 500, height: 500, deviceScaleFactor: 1 });
// Avatar: logo centred on white with room to spare, so GitHub's circular crop never cuts it.
await p.setContent(`<html><body style="margin:0;background:#fff;width:500px;height:500px;display:grid;place-items:center">${logo.replace('width="26" height="26"', 'width="300" height="300" style="margin-left:-8px"')}</body></html>`);
await p.screenshot({ path: out + '/product-icon-500.png', clip: { x: 0, y: 0, width: 500, height: 500 } });
await br.close();
