import puppeteer from 'puppeteer';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const dir=fileURLToPath(new URL('../../dist/', import.meta.url));
const {articles}=JSON.parse(fs.readFileSync(new URL('../../src/data/premiumEditorialPilots.json',import.meta.url)));
const origin='http://127.0.0.1:4197';
const server=http.createServer((req,res)=>{
  const u=new URL(req.url,origin);
  let file=path.join(dir,decodeURIComponent(u.pathname));
  if(fs.existsSync(file)&&fs.statSync(file).isDirectory())file=path.join(file,'index.html');
  if(!fs.existsSync(file)||u.searchParams.has('spa'))file=path.join(dir,'index.html');
  const types={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.webp':'image/webp','.svg':'image/svg+xml','.png':'image/png','.woff2':'font/woff2'};
  res.setHeader('content-type',types[path.extname(file)]||'application/octet-stream');
  res.end(fs.readFileSync(file));
});
await new Promise(r=>server.listen(4197,'127.0.0.1',r));
const browser=await puppeteer.launch({...(process.env.PUPPETEER_EXECUTABLE_PATH?{executablePath:process.env.PUPPETEER_EXECUTABLE_PATH}:{}),headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
try {
  const page=await browser.newPage();
  await page.setRequestInterception(true);
  page.on('request',req=>req.url().startsWith(origin)?req.continue():req.abort());
  await page.evaluateOnNewDocument(()=>{localStorage.setItem('cookie-consent',JSON.stringify({necessary:true,analytics:false,marketing:false,version:'1.0',timestamp:Date.now()}));});
  for(const a of articles){
    let baseline;
    const url='/articles/'+a.slug+'/';
    for(const [width,staticOnly] of [[390,true],[390,false],[1280,true],[1280,false]]){
      await page.setViewport({width,height:900});
      await page.setJavaScriptEnabled(!staticOnly);
      await page.goto(origin+url+(staticOnly?'':'?spa=1'),{waitUntil:'domcontentloaded'});
      if(!staticOnly) await page.waitForSelector('[data-pilot-section-content="reponse"]',{timeout:20000});
      const report=await page.evaluate(()=>{
        const root=document.querySelector('.premium-article');
        const nodes=[...root.querySelectorAll('[data-pilot-section-content]')];
        return {
          h1:root.querySelector('h1')?.textContent?.trim(),
          h1count:root.querySelectorAll('h1').length,
          canonical:document.querySelector('link[rel=canonical]')?.href,
          description:document.querySelector('meta[name=description]')?.content,
          risk:root.querySelector('.pa-risk')?.textContent,
          overflow:document.documentElement.scrollWidth>innerWidth+2||root.scrollWidth>root.clientWidth+2,
          cta:[...root.querySelectorAll('.pa-actions a')].map(a=>a.getAttribute('href')),
          sections:nodes.map(n=>({id:n.dataset.pilotSectionContent,text:n.textContent.replace(/\s+/g,' ').trim(),links:[...n.querySelectorAll('a')].map(a=>a.getAttribute('href'))})),
          brokenAnchors:[...root.querySelectorAll('.pa-mobile-toc a,.pa-toc a')].filter(a=>!document.getElementById(a.hash.slice(1))).length
        };
      });
      assert.equal(report.h1,a.title);
      assert.equal(report.h1count,1);
      assert.equal(report.canonical,'https://maximusscpi.com'+url);
      assert.equal(report.description,a.description);
      assert.match(report.risk,/perte en capital/);
      assert.equal(report.overflow,false,a.slug+' overflow '+width+' static:'+staticOnly);
      assert.ok(report.cta.includes(a.cta.href));
      assert.ok(report.cta.some(h=>h.includes('rdv-strategique-scpi')));
      assert.equal(report.sections.length,7);
      assert.equal(report.sections[0].id,'reponse');
      assert.equal(report.brokenAnchors,0);
      if(!baseline)baseline=report.sections;else assert.deepEqual(report.sections,baseline,a.slug+' disparity static/React');
      console.log('PASS',a.slug,width,staticOnly?'HTML sans JS':'React',report.sections.length+' sections');
      if(!staticOnly&&width===390&&a.slug==='scpi-investir-50000-euros'&&process.env.ARTICLE_SCREENSHOT_DIR){
        await page.screenshot({path:path.join(process.env.ARTICLE_SCREENSHOT_DIR,'pilot-50000-mobile.png'),fullPage:true});
      }
    }
  }
} finally {await browser.close();server.close();}
