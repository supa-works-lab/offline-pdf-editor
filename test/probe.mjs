import puppeteer from 'puppeteer-core';
const b=await puppeteer.launch({executablePath:'/usr/bin/google-chrome',headless:'new',args:['--no-sandbox','--disable-extensions-except=/tmp/probe/ext','--load-extension=/tmp/probe/ext']});
const p=await b.newPage();await p.goto('http://localhost:8765/a.pdf');await new Promise(r=>setTimeout(r,2500));
console.log(await p.evaluate(()=>document.documentElement.getAttribute('data-probe')+' '+document.contentType));
const t=await b.targets();console.log(t.map(x=>x.type()+' '+x.url()).join('\n'));await b.close();
