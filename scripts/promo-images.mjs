// Renders the Web Store promo tiles (1400x560 marquee, 440x280 small tile) in the Notion-like
// line style: white background, dark gray lines, red accents, the hero line art and line logo.
//   node scripts/promo-images.mjs <outdir>
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const out = process.argv[2];
const INK = '#37352f', RED = '#e03e3e', MUTED = '#787774', LINE = '#e9e9e7';
const b64 = (f, t) => `data:${t};base64,` + fs.readFileSync(f).toString('base64');
const logo = b64(path.join(root, 'src/icons/logo.svg'), 'image/svg+xml');
const viewer = fs.readFileSync(path.join(root, 'src/pages/viewer.html'), 'utf8');
const art = viewer.match(/<svg[^>]*class="art"[\s\S]*?<\/svg>/)[0]
  .replaceAll('var(--accent)', RED).replaceAll('var(--bg)', '#fff').replaceAll('var(--ink)', INK);
const ic = (d) => `<svg viewBox="0 0 24 24">${d}</svg>`;
const I = {
  device: ic('<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>'),
  wifi: ic('<path d="M2 2l20 20M8.5 16.5a5 5 0 0 1 7 0M5 13a10 10 0 0 1 5.2-2.8M19 13a10 10 0 0 0-2-1.6M2 8.8a15 15 0 0 1 4.2-2.6M22 8.8A15 15 0 0 0 10.7 5M12 20h.01"/>'),
  free: ic('<path d="M12.6 2.6a2 2 0 0 0-1.4-.6H4a2 2 0 0 0-2 2v7.2a2 2 0 0 0 .6 1.4l8.7 8.7a2.4 2.4 0 0 0 3.4 0l6.6-6.6a2.4 2.4 0 0 0 0-3.4z"/><circle cx="7.5" cy="7.5" r="1.5"/>'),
  eye: ic('<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><path d="M3 3l18 18"/>'),
};
const chip = (icon, text, s) => `<span class="chip" style="font-size:${s}px"><span class="ci">${icon}</span>${text}</span>`;
const css = `*{box-sizing:border-box} body{margin:0;overflow:hidden;background:#fff;color:${INK};position:relative;
font-family:Inter,"Segoe UI",system-ui,-apple-system,sans-serif}
.chip{display:inline-flex;align-items:center;gap:.5em;padding:.45em .85em;border-radius:999px;border:1.5px solid ${LINE};font-weight:600;white-space:nowrap;background:#fff}
.ci svg{width:1.1em;height:1.1em;display:block;fill:none;stroke:${RED};stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.hl{background:linear-gradient(transparent 62%,#fbe4e4 62%)}
.art{color:${INK};display:block}
.frame{position:absolute;inset:0;border:1.5px solid ${LINE}}`;

const marquee = `<html><head><style>${css}</style></head><body style="width:1400px;height:560px">
<div style="position:absolute;left:90px;top:104px;width:700px">
  <div style="display:flex;align-items:center;gap:12px;margin-bottom:34px"><img src="${logo}" style="width:46px;height:46px"><span style="font-size:23px;font-weight:700">Offline <span style="color:${RED}">PDF</span> Editor</span></div>
  <div style="font-size:64px;line-height:1.06;font-weight:750;letter-spacing:-.03em">Your PDFs <span class="hl">never leave</span><br>your device.</div>
  <div style="font-size:21px;color:${MUTED};margin-top:20px">Edit, sign, redact and protect, 100% on your computer.</div>
  <div style="display:flex;gap:10px;margin-top:32px">${chip(I.device, '0 uploads', 17)}${chip(I.wifi, 'Works offline', 17)}${chip(I.eye, 'No tracking', 17)}${chip(I.free, '100% free', 17)}</div>
</div>
<div style="position:absolute;left:800px;top:78px;width:560px">${art}</div>
</body></html>`;

const small = `<html><head><style>${css}</style></head><body style="width:440px;height:280px">
<div class="frame"></div>
<div style="position:absolute;left:26px;top:26px;width:220px">
  <img src="${logo}" style="width:40px;height:40px">
  <div style="font-size:27px;line-height:1.08;font-weight:750;letter-spacing:-.025em;margin-top:12px">Offline<br><span class="hl">PDF Editor</span></div>
  <div style="display:flex;flex-direction:column;align-items:flex-start;gap:7px;margin-top:16px">${chip(I.device, 'Never uploaded', 12)}${chip(I.wifi, 'Works offline', 12)}${chip(I.free, '100% free', 12)}</div>
</div>
<div style="position:absolute;left:200px;top:40px;width:240px">${art}</div>
</body></html>`;

const social = `<html><head><style>${css}</style></head><body style="width:1280px;height:640px">
<div style="position:absolute;left:80px;top:118px;width:640px">
  <div style="display:flex;align-items:center;gap:12px;margin-bottom:30px"><img src="${logo}" style="width:44px;height:44px"><span style="font-size:22px;font-weight:700">Offline <span style="color:${RED}">PDF</span> Editor</span></div>
  <div style="font-size:58px;line-height:1.07;font-weight:750;letter-spacing:-.03em">Edit PDFs <span class="hl">without</span><br><span class="hl">uploading</span> them.</div>
  <div style="font-size:20px;color:${MUTED};margin-top:20px;line-height:1.45">A free Chrome extension. Edit, sign, redact, OCR and<br>password-protect, 100% on your device.</div>
  <div style="display:flex;gap:10px;margin-top:30px">${chip(I.device, '0 uploads', 16)}${chip(I.wifi, 'Works offline', 16)}${chip(I.eye, 'No tracking', 16)}${chip(I.free, '100% free', 16)}</div>
</div>
<div style="position:absolute;left:740px;top:120px;width:480px">${art}</div>
<div style="position:absolute;left:80px;right:80px;bottom:56px;border-top:1.5px solid ${LINE};padding-top:16px;font-size:15px;color:${MUTED};display:flex;justify-content:space-between"><span>github.com/zorro-dev-labs/offline-pdf-editor</span><span>Free Chrome extension</span></div>
</body></html>`;

const br = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const p = await br.newPage();
for (const [html, w, h, name] of [[marquee, 1400, 560, 'promo-marquee-1400x560.png'], [small, 440, 280, 'promo-small-440x280.png'], [social, 1280, 640, 'github-social-1280x640.png']]) {
  await p.setViewport({ width: w, height: h });
  await p.setContent(html, { waitUntil: 'load' });
  await new Promise((r) => setTimeout(r, 400));
  await p.screenshot({ path: path.join(out, name) });
}
await br.close();
console.log('promo tiles written to', out);
