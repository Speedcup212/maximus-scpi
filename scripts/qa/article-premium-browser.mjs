import puppeteer from 'puppeteer';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
// À lancer après Vite + les générateurs statiques des articles. Aucune requête externe.
const dir=fileURLToPath(new URL('../../dist/', import.meta.url));
const server=http.createServer((req,res)=>{const u=new URL(req.url,'http://127.0.0.1:4189');let f=path.join(dir,decodeURIComponent(u.pathname));if(fs.existsSync(f)&&fs.statSync(f).isDirectory())f=path.join(f,'index.html');if(!fs.existsSync(f)||u.searchParams.has('spa'))f=path.join(dir,'index.html');const types={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.webp':'image/webp','.svg':'image/svg+xml','.png':'image/png','.woff2':'font/woff2'};res.setHeader('content-type',types[path.extname(f)]||'application/octet-stream');res.end(fs.readFileSync(f));});
await new Promise(r=>server.listen(4189,'127.0.0.1',r));
const origin='http://127.0.0.1:4189'; const browser=await puppeteer.launch({...(process.env.PUPPETEER_EXECUTABLE_PATH ? {executablePath:process.env.PUPPETEER_EXECUTABLE_PATH} : {}),headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
try {
const p=await browser.newPage();await p.setRequestInterception(true);p.on('request',req=>req.url().startsWith(origin)?req.continue():req.abort());
await p.evaluateOnNewDocument(()=>{localStorage.setItem('cookie-consent',JSON.stringify({necessary:true,analytics:false,marketing:false,version:'1.0',timestamp:Date.now()}));});
const mgmt=fs.readdirSync(path.join(dir,'societe-gestion')).find(x=>x.startsWith('amundi'))||fs.readdirSync(path.join(dir,'societe-gestion'))[0];
const urls=['/articles/fonds-euros-ou-scpi/','/articles/scpi-en-direct-ou-assurance-vie/','/articles/rendement-scpi-2025-tdvm-taux-distribution/','/articles/'+ 'investir-10000-euros-scpi'+'/','/societe-gestion/'+mgmt+'/','/articles/'];
for(const width of [390,1280]){
  await p.setViewport({width,height:900});
  for(const url of urls){
    const staticOnly=url.includes('investir-10000');
    await p.setJavaScriptEnabled(!staticOnly);
    await p.goto(origin+url+(staticOnly?'':'?spa=1'),{waitUntil:'networkidle0'});
    if(!staticOnly)await p.waitForSelector(url==='/articles/'?'[data-testid="premium-article-index"]':'[data-testid="premium-article"]',{timeout:15000});
    await p.waitForFunction(()=>!!document.querySelector('.premium-article h1'),{timeout:15000}); await new Promise(r=>setTimeout(r,500)); const d=await p.evaluate(()=>{const root=document.querySelector('.premium-article');const hero=root?.querySelector('.pa-hero');const risk=root?.querySelector('.pa-risk');const text=root?.innerText||'';const links=[...root.querySelectorAll('a[href]')].map(a=>a.getAttribute('href'));const h1=root.querySelector('h1');return {h1:h1?.innerText,h1count:root.querySelectorAll('h1').length,overflow:document.documentElement.scrollWidth>innerWidth+2,bodyOverflow:root.scrollWidth>root.clientWidth+2,hero:hero?getComputedStyle(hero).backgroundImage:null,heroOverlap:!!hero&&!!risk&&(hero.getBoundingClientRect().bottom>risk.getBoundingClientRect().top+1||h1.getBoundingClientRect().bottom>hero.getBoundingClientRect().bottom+1),risk:risk?.innerText,href:links.find(x=>x.includes('calendly.com')),compare:links.includes('/comparateur-scpi/'),canonical:document.querySelector('link[rel=canonical]')?.href,length:text.length,anchorCount:[...root.querySelectorAll('.pa-toc a,.pa-mobile-toc a')].filter(a=>!document.getElementById(a.hash.slice(1))).length};});
    console.log(JSON.stringify({url,width,...d}));
    assert.ok(d.h1&&d.length>500,'missing article '+url);assert.equal(d.h1count,1,'duplicate H1 '+url);assert.equal(d.canonical,'https://maximusscpi.com'+url,'canonical '+url);assert.equal(d.overflow,false,'page overflow '+url);assert.equal(d.bodyOverflow,false,'article overflow '+url);assert.ok(d.hero?.includes('gradient'),'hero CSS '+url);
    if(url!='/articles/'){assert.ok(d.risk?.includes('perte en capital'));assert.equal(d.heroOverlap,false,'hero overlap '+url);assert.ok(d.href?.includes('rdv-strategique-scpi'));assert.ok(d.compare);assert.equal(d.anchorCount,0);}
    if(url==='/articles/fonds-euros-ou-scpi/'){const toggle='header button[aria-label="Toggle menu"]'; assert.equal(await p.$eval(toggle,e=>getComputedStyle(e).display!=='none'),true,'navigation mobile visible'); await p.click(toggle);assert.equal(await p.$eval(toggle,e=>e.getAttribute('aria-expanded')),'true');await p.click(toggle);if(width===390){await p.$eval('.pa-mobile-toc summary',e=>e.click());assert.equal(await p.$eval('.pa-mobile-toc',e=>e.open),true);} if(process.env.ARTICLE_SCREENSHOT_DIR) await p.screenshot({path:path.join(process.env.ARTICLE_SCREENSHOT_DIR,`maximus-570-guide-${width}.png`)});}
    if(url==='/articles/' && process.env.ARTICLE_SCREENSHOT_DIR) await p.screenshot({path:path.join(process.env.ARTICLE_SCREENSHOT_DIR,`maximus-570-index-${width}.png`)});
  }
}
}finally{await browser.close();server.close();}
