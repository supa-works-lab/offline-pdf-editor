// Renders the Web Store promo tiles (1400x560 marquee, 440x280 small tile) from the logo and a
// real screenshot of the editor. Run after store-images.mjs:
//   node scripts/promo-images.mjs <outdir>   (reads <outdir>/screenshot-3-edit-text.png)
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const out = process.argv[2];
const b64 = (f, t) => `data:${t};base64,` + fs.readFileSync(f).toString('base64');
const logo = b64(path.join(root, 'src/icons/logo.svg'), 'image/svg+xml');
const shotA = b64(path.join(out, 'screenshot-4-redact-and-tools.png'), 'image/png');
const shotB = b64(path.join(out, 'screenshot-3-edit-text.png'), 'image/png');
const chip = (icon, text, s) => `<span class="chip" style="font-size:${s}px"><span class="ci">${icon}</span>${text}</span>`;
const I = {
  device: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/></svg>',
  wifi: '<svg viewBox="0 0 24 24"><path d="M2 2l20 20M8.5 16.5a5 5 0 0 1 7 0M5 13a10 10 0 0 1 5.2-2.8M19 13a10 10 0 0 0-2-1.6M2 8.8a15 15 0 0 1 4.2-2.6M22 8.8A15 15 0 0 0 10.7 5M12 20h.01"/></svg>',
  code: '<svg viewBox="0 0 24 24"><path d="M16 18l6-6-6-6M8 6l-6 6 6 6"/></svg>',
  shield: '<svg viewBox="0 0 24 24"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="M9 12l2 2 4-4"/></svg>',
};
const css = `
*{box-sizing:border-box} body{margin:0;overflow:hidden;font-family:Inter,"Segoe UI",system-ui,sans-serif;color:#fff;position:relative;
background:radial-gradient(60% 90% at 0% 0%,#3b2a8f 0%,transparent 60%),radial-gradient(55% 80% at 100% 100%,#a0173a 0%,transparent 60%),linear-gradient(135deg,#0b0e22 0%,#141a3d 50%,#22123a 100%)}
.grid{position:absolute;inset:0;background-image:linear-gradient(rgb(255 255 255/.045) 1px,transparent 1px),linear-gradient(90deg,rgb(255 255 255/.045) 1px,transparent 1px);background-size:40px 40px;mask-image:radial-gradient(70% 90% at 70% 50%,#000 20%,transparent 75%)}
.orb{position:absolute;border-radius:50%;filter:blur(60px)}
.chip{display:inline-flex;align-items:center;gap:.5em;padding:.5em .95em;border-radius:999px;background:rgb(255 255 255/.09);border:1px solid rgb(255 255 255/.18);backdrop-filter:blur(8px);font-weight:650;white-space:nowrap}
.ci svg{width:1.15em;height:1.15em;display:block;fill:none;stroke:#7ef0b4;stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round}
.grad{background:linear-gradient(90deg,#ff6b81,#ffb36b 60%,#ffd76a);-webkit-background-clip:text;color:transparent}
.win{position:absolute;border-radius:14px;overflow:hidden;background:#fff;box-shadow:0 40px 80px -20px rgb(0 0 0/.7),0 0 0 1px rgb(255 255 255/.25),0 0 90px -10px rgb(224 49 75/.55)}
.bar{height:30px;background:#eceef4;display:flex;align-items:center;gap:7px;padding:0 12px}.bar i{width:11px;height:11px;border-radius:50%;display:block}
.win img{display:block;width:100%}
.badge{position:absolute;display:flex;align-items:center;gap:10px;background:#fff;color:#141824;font-weight:750;border-radius:16px;box-shadow:0 18px 40px -12px rgb(0 0 0/.55)}
`;
const winHtml = (src, style, scale = 1) => `<div class="win" style="${style}"><div class="bar" style="height:${30 * scale}px"><i style="background:#ff5f57"></i><i style="background:#febc2e"></i><i style="background:#28c840"></i></div><img src="${src}"></div>`;

const marquee = `<html><head><style>${css}
.ring{position:absolute;border-radius:50%;border:1.5px solid rgb(126 240 180/.22)}
</style></head><body style="width:1400px;height:560px">
<div class="grid"></div>
<div class="orb" style="width:440px;height:440px;background:#6d5efc;opacity:.35;left:-140px;top:-180px"></div>
<div class="orb" style="width:560px;height:560px;background:#e0314b;opacity:.28;right:-80px;bottom:-300px"></div>
<div class="orb" style="width:380px;height:380px;background:#12925a;opacity:.22;left:870px;top:90px"></div>
<div style="position:absolute;left:84px;top:70px;width:640px">
  <div style="display:flex;align-items:center;gap:14px;margin-bottom:28px"><img src="${logo}" style="width:54px;height:54px;filter:drop-shadow(0 10px 20px rgb(224 49 75/.5))"><span style="font-size:24px;font-weight:800">Offline <span class="grad">PDF</span> Editor</span></div>
  <div style="font-size:66px;line-height:1.02;font-weight:850;letter-spacing:-.035em">Your PDFs<br><span class="grad">never leave<br>your device.</span></div>
  <div style="font-size:20px;color:rgb(255 255 255/.72);margin-top:18px;font-weight:500">Edit, sign, redact and protect, 100% on your computer.</div>
  <div style="display:flex;gap:10px;margin-top:28px;width:660px">${chip(I.device, '0 uploads', 16.5)}${chip(I.wifi, 'Works offline', 16.5)}${chip(I.shield, 'No tracking', 16.5)}${chip(I.code, 'Open source', 16.5)}</div>
</div>
<div style="position:absolute;left:740px;top:0;width:660px;height:560px;perspective:1600px">
  ${winHtml(shotA, 'width:430px;left:200px;top:150px;transform:rotateY(-20deg) rotateX(6deg);opacity:.55;filter:saturate(.8)')}
  <div class="ring" style="width:460px;height:460px;left:55px;top:50px"></div>
  <div class="ring" style="width:360px;height:360px;left:105px;top:100px;border-color:rgb(126 240 180/.32)"></div>
  <svg viewBox="0 0 200 230" style="position:absolute;left:170px;top:120px;width:230px;height:265px;filter:drop-shadow(0 30px 50px rgb(79 70 229/.7)) drop-shadow(0 0 40px rgb(126 240 180/.35))">
    <defs><linearGradient id="sg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#9d90ff"/><stop offset=".55" stop-color="#5b4ff0"/><stop offset="1" stop-color="#3b2fc9"/></linearGradient>
    <linearGradient id="sh2" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".45"/><stop offset=".5" stop-color="#fff" stop-opacity="0"/></linearGradient></defs>
    <path d="M100 8l84 30v62c0 58-37 96-84 122C53 196 16 158 16 100V38z" fill="url(#sg)" stroke="#fff" stroke-opacity=".9" stroke-width="6"/>
    <path d="M100 8l84 30v62c0 58-37 96-84 122C53 196 16 158 16 100V38z" fill="url(#sh2)"/>
    <path d="M70 62h44l18 18v66a6 6 0 0 1-6 6H70a6 6 0 0 1-6-6V68a6 6 0 0 1 6-6z" fill="#fff"/>
    <path d="M114 62v14a5 5 0 0 0 5 5h13z" fill="#d9d4ff"/>
    <rect x="74" y="94" width="34" height="7" rx="3.5" fill="#e0314b"/><rect x="74" y="108" width="44" height="7" rx="3.5" fill="#cfd3e3"/><rect x="74" y="122" width="26" height="7" rx="3.5" fill="#cfd3e3"/>
    <circle cx="128" cy="146" r="19" fill="#12925a" stroke="#fff" stroke-width="5"/><path d="M119 146l6 6 11-12" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>
  <div class="badge" style="left:10px;top:92px;padding:12px 18px;font-size:19px;transform:rotate(-4deg)"><span style="width:12px;height:12px;border-radius:50%;background:#12925a;box-shadow:0 0 0 5px rgb(18 146 90/.2)"></span>0 external requests</div>
  <div class="badge" style="left:400px;top:70px;padding:11px 16px;font-size:18px;transform:rotate(4deg)"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="#4f46e5" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>AES-256 passwords</div>
  <div class="badge" style="left:30px;top:410px;padding:11px 16px;font-size:18px;transform:rotate(-2deg)"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="#e0314b" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><path d="M3 3l18 18"/></svg>True redaction</div>
  <div class="badge" style="left:420px;top:440px;padding:11px 16px;font-size:18px;transform:rotate(3deg)"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="#12925a" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>No account needed</div>
</div>
</body></html>`;

const small = `<html><head><style>${css}</style></head><body style="width:440px;height:280px">
<div class="grid" style="background-size:22px 22px"></div>
<div class="orb" style="width:220px;height:220px;background:#e0314b;opacity:.4;right:-60px;bottom:-120px;filter:blur(40px)"></div>
<div class="orb" style="width:200px;height:200px;background:#6d5efc;opacity:.35;left:-80px;top:-90px;filter:blur(40px)"></div>
<div style="position:absolute;left:24px;top:22px;width:230px">
  <img src="${logo}" style="width:52px;height:52px;filter:drop-shadow(0 8px 16px rgb(224 49 75/.5))">
  <div style="font-size:27px;line-height:1.05;font-weight:850;letter-spacing:-.03em;margin-top:14px">Offline<br><span class="grad">PDF Editor</span></div>
  <div style="display:flex;flex-direction:column;align-items:flex-start;gap:7px;margin-top:16px">${chip(I.device, 'Never uploaded', 12)}${chip(I.wifi, 'Works offline', 12)}${chip(I.code, 'Open source', 12)}</div>
</div>
<div style="position:absolute;left:230px;top:0;width:260px;height:280px;perspective:700px">
  ${winHtml(shotA, 'width:300px;left:20px;top:52px;transform:rotateY(-22deg) rotateX(5deg);border-radius:9px', 0.5)}
</div>
</body></html>`;

const br = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const p = await br.newPage();
for (const [html, w, h, name] of [[marquee, 1400, 560, 'promo-marquee-1400x560.png'], [small, 440, 280, 'promo-small-440x280.png']]) {
  await p.setViewport({ width: w, height: h });
  await p.setContent(html, { waitUntil: 'load' });
  await new Promise((r) => setTimeout(r, 400));
  await p.screenshot({ path: path.join(out, name) });
}
await br.close();
console.log('promo tiles written to', out);
