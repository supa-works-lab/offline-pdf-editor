import puppeteer from 'puppeteer-core';
const ext = process.argv[2];
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', dumpio: true, args: ['--no-sandbox', `--disable-extensions-except=${ext}`, `--load-extension=${ext}`] });
await new Promise(r => setTimeout(r, 3000));
console.log((await b.targets()).map(t => t.type() + ' ' + t.url()).join('\n'));
await b.close();
