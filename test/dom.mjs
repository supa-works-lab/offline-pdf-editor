import puppeteer from 'puppeteer-core';
const ext = '/home/user/localpdf/dist';
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox', `--disable-extensions-except=${ext}`, `--load-extension=${ext}`] });
const sw = await b.waitForTarget(t => t.type() === 'service_worker');
const id = new URL(sw.url()).host;
const p = await b.newPage();
p.on('console', m => console.log('console', m.type(), m.text()));
await p.goto(`chrome-extension://${id}/viewer.html`); await p.bringToFront();
const inp = await p.$('#dz input[type=file]'); await inp.uploadFile(process.argv[2]);
for (const t of [500,1500,4000,8000]) { await new Promise(r => setTimeout(r, t)); console.log(t, await p.evaluate(() => document.querySelector(".page")?.innerHTML.slice(0, 300))); }
console.log(await p.evaluate(() => document.querySelector('.page')?.outerHTML.slice(0, 1500)));
await b.close();
