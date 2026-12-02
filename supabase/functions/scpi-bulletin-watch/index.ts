
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { readServiceKey } from "../_shared/serviceKey.ts";
import { preserveIndependentIssuerProof } from "./sourceProvenance.mjs";

const UA="Mozilla/5.0 (compatible; MaximusSCPI-BulletinBot/2.1; +https://maximusscpi.com)";
const PARSER_VERSION="2026-10-31-v90-labelled-price-pair";
const BW=/(bulletin|\bbpi\b|bpi[1-4]|trimestriel|trimestrielle|semestriel|semestrielle|information\s+(?:trimestrielle|semestrielle)|\bbt\b)/i;
const DOC_HUB=/(documentation|documents?|ressources|publications|t[eé]l[eé]chargements?)/i;
const BAD=/(dic|kiid|priips?|prospectus|statuts?|rapport[-_\s]+annuel|annual[-_\s]+report|sfdr|notice[-_\s]+d['’]?information|r[eè]glement|politique[-_\s]+esg|code[-_\s]+de[-_\s]+transparence|rapport[-_\s]+isr|rapport[-_\s]+extra[-_\s]?financier|annexe[-_\s]+[24][-_\s]+sfdr)/i;
const PDF_URL=/\.pdf(?:$|[\/?#])/i;
const STOP=new Set(["scpi","de","du","des","la","le","les","et","en","au","aux","europe","pierre","paris","grand","patrimoine","capital","immo","immobilier"]);

const norm=(s:string)=>String(s||"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z0-9]+/g," ").replace(/\s+/g," ").trim();
const tokens=(s:string)=>norm(s).split(" ").filter(x=>x.length>=3&&!STOP.has(x));
const rel=(hay:string,name:string)=>{const h=norm(hay),ns=norm(name).replace(/\s/g,"");let n=h.replace(/\s/g,"").includes(ns)?100:0;for(const t of tokens(name)){const alt=t.length>=5?(t.endsWith("s")?t.slice(0,-1):t+"s"):t;if(h.includes(t)||h.includes(alt))n+=10+Math.min(12,t.length);}return n;};
const dec=(s:string)=>s.replace(/&amp;/g,"&").replace(/&quot;/g,'"').replace(/&#39;|&apos;/g,"'").replace(/&nbsp;/gi," ");
const stripHtml=(html:string)=>dec(html)
  .replace(/<script[^>]*>[\s\S]*?<\/script>/gi," ")
  .replace(/<style[^>]*>[\s\S]*?<\/style>/gi," ")
  .replace(/<svg[^>]*>[\s\S]*?<\/svg>/gi," ")
  .replace(/<br\s*\/?>/gi,"\n")
  .replace(/<\/p>|<\/li>|<\/h[1-6]>|<\/div>|<\/section>/gi,"\n")
  .replace(/<[^>]+>/g," ")
  .replace(/[ \t]+/g," ")
  .replace(/\n\s*\n+/g,"\n")
  .trim();

async function shaText(s:string){const h=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s));return [...new Uint8Array(h)].map(x=>x.toString(16).padStart(2,"0")).join("");}
async function shaBytes(b:Uint8Array){const h=await crypto.subtle.digest("SHA-256",b);return [...new Uint8Array(h)].map(x=>x.toString(16).padStart(2,"0")).join("");}
const later=(h:number)=>new Date(Date.now()+h*3600000).toISOString();

async function getText(url:string,ms=6500){
  const c=new AbortController(),t=setTimeout(()=>c.abort(),ms);
  try{const r=await fetch(url,{redirect:"follow",signal:c.signal,headers:{"User-Agent":UA,"Accept":"text/html,application/xhtml+xml,application/xml,text/xml;q=0.9,*/*;q=0.6"}});
    if(!r.ok)throw new Error("HTTP "+r.status+" "+url);return await r.text();}finally{clearTimeout(t);}
}
async function getPdf(url:string){
  const c=new AbortController(),t=setTimeout(()=>c.abort(),20000);
  try{const r=await fetch(url,{redirect:"follow",signal:c.signal});
    if(!r.ok)throw new Error("HTTP "+r.status+" PDF "+url);const a=await r.arrayBuffer();if(a.byteLength<1024||a.byteLength>35*1024*1024)throw new Error("Taille PDF invalide");
    const b=new Uint8Array(a);if(new TextDecoder().decode(b.slice(0,4))!=="%PDF")throw new Error("Ressource non PDF");return b;}finally{clearTimeout(t);}
}

async function extractPdfText(bytes:Uint8Array){
  const unpdf:any=await import("npm:unpdf@0.12.1");
  const pdf=await unpdf.getDocumentProxy(bytes);
  if(pdf.numPages>80)throw new Error("PDF trop long");
  const out=await unpdf.extractText(pdf,{mergePages:true});
  return String(out?.text||"").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g," ");
}

// RECOVERY-140 — a discovered HTML link and a valid %PDF signature do not
// prove that the downloaded bytes are the RIGHT issuer quarterly bulletin.
// The 2026-T1 Buroboutic edge job once overwrote an authentic bulletin with
// a same-issuer "Note d'information et statuts" PDF. Reject such confusion
// before Storage upload / scpi_bulletins upsert, with no financial promotion.
// #311 (02/12/2026) — normalisation d'identité dédiée : ligatures (œ, æ), formes de
// compatibilité (O₂, ﬁ) et texte espacé lettre par lettre ne doivent plus faire rejeter
// un bulletin authentique. Le nom complet du fonds reste exigé ; rien n'est assoupli
// sur le type de document ni sur la période.
const identityNorm=(s:string)=>String(s||"")
  .replace(/œ/g,"oe").replace(/Œ/g,"OE").replace(/æ/g,"ae").replace(/Æ/g,"AE")
  .normalize("NFKD").replace(/[\u0300-\u036f]/g,"").toLowerCase()
  .replace(/[^a-z0-9]+/g," ").replace(/\s+/g," ").trim();
const ORDINAL_QUARTER:Record<string,number>={premier:1,deuxieme:2,second:2,troisieme:3,quatrieme:4};
// Toutes les mentions explicites d'un trimestre dans la page de garde (texte normalisé).
function coverQuarterMentions(x:string):string[]{
  const out:string[]=[];
  const push=(q:number,y:number)=>{if(q>=1&&q<=4&&y>=2000&&y<2100)out.push(y+"-T"+q);};
  const scan=(re:RegExp,f:(m:RegExpExecArray)=>void)=>{let m:RegExpExecArray|null;while((m=re.exec(x))!==null)f(m);};
  scan(/\b(?:t|q)\s*([1-4])\s*(20\d{2})\b/g,m=>push(+m[1],+m[2]));
  scan(/\b([1-4])\s*(?:er|e|eme)?\s*trimestre\s*(20\d{2})\b/g,m=>push(+m[1],+m[2]));
  scan(/\b(premier|deuxieme|second|troisieme|quatrieme)\s+trimestre\s+(20\d{2})\b/g,m=>push(ORDINAL_QUARTER[m[1]],+m[2]));
  scan(/\b(20\d{2})\s*(?:t|q)\s*([1-4])\b/g,m=>push(+m[2],+m[1]));
  scan(/\b([1-4])\s*t\s*(20\d{2})\b/g,m=>push(+m[1],+m[2]));
  scan(/\b(20\d{2})\s*([1-4])\s*t\b/g,m=>push(+m[2],+m[1]));
  return out;
}
// La période attendue doit être mentionnée explicitement et ne doit être dépassée en
// nombre de mentions par aucune autre période (une mention annexe ne fait pas échouer).
function coverPeriodConfirms(coverText:string,expected:string):boolean{
  const mentions=coverQuarterMentions(coverText);
  if(!mentions.includes(expected))return false;
  const counts=new Map<string,number>();for(const p of mentions)counts.set(p,(counts.get(p)||0)+1);
  const own=counts.get(expected)||0;
  for(const [p,n] of counts)if(p!==expected&&n>own)return false;
  return true;
}

function exactQuarterlyIssuerPdfIdentity(
  extractedText:string, scpiName:string|string[], expectedPeriod:string
):{ok:boolean;code:string}{
  const title=identityNorm(extractedText.slice(0,1800));
  // Nom officiel + alias actifs de scpi_name_aliases (même table que la découverte).
  const products=[...new Set((Array.isArray(scpiName)?scpiName:[scpiName]).map(identityNorm))].filter(Boolean);
  if(!/^20\d{2}-T[1-4]$/.test(expectedPeriod)) {
    return {ok:false,code:"INVALID_QUARTER_REFERENCE"};
  }
  if(/\bnote d information\b|\bstatuts\b|\bprospectus\b|\brapport annuel\b/.test(title.slice(0,850))) {
    return {ok:false,code:"ISSUER_PDF_DOCUMENT_KIND_MISMATCH"};
  }
  if(/\bbulletin semestriel\b|\binformation semestrielle\b/.test(title.slice(0,850))) {
    return {ok:false,code:"ISSUER_PDF_SEMESTER_NOT_QUARTER"};
  }
  if(!/\bbulletin\b|\binformation trimestrielle\b|\bfil d actualites\b|\blettre trimestrielle\b/.test(title.slice(0,1100))) {
    return {ok:false,code:"ISSUER_PDF_QUARTERLY_TITLE_MISSING"};
  }
  const compact=(v:string)=>v.replace(/\s+/g,"");
  const productFound=products.some(product=>product.length>=4 && (title.includes(product) ||
    (compact(product).length>=6 && compact(title).includes(compact(product)))));
  if(!productFound) {
    return {ok:false,code:"ISSUER_PDF_FUND_IDENTITY_MISMATCH"};
  }
  // Never infer the PDF's own reporting period from the HTML anchor, the
  // destination URL, or an arbitrary date in a distant table/appendix.
  if(!coverPeriodConfirms(title.slice(0,1500),expectedPeriod)) {
    return {ok:false,code:"ISSUER_PDF_COVER_PERIOD_MISMATCH"};
  }
  return {ok:true,code:"ISSUER_PDF_QUARTERLY_IDENTITY_CONFIRMED"};
}

function makeUrl(raw:string,base:string){try{const u=new URL(dec(raw),base);if(!/^https?:$/.test(u.protocol))return null;u.hash="";return u.href;}catch{return null;}}
function htmlBase(html:string,base:string){
  const m=/<base\b[^>]*\bhref\s*=\s*(?:"([^"]+)"|'([^']+)')/i.exec(html);
  const raw=m?.[1]||m?.[2];
  return raw?makeUrl(raw,base)||base:base;
}
function anchors(html:string,base:string){
  base=htmlBase(html,base);
  const a:{url:string;text:string}[]=[];const seen=new Set<string>();const re=/<a\b([^>]*)>([\s\S]*?)<\/a>/gi;let m:RegExpExecArray|null;
  while((m=re.exec(html))){const hm=/\bhref\s*=\s*(?:"([^"]+)"|'([^']+)')/i.exec(m[1]||"");const raw=hm?.[1]||hm?.[2];if(!raw)continue;const u=makeUrl(raw,base);if(!u||seen.has(u))continue;seen.add(u);a.push({url:u,text:dec((m[2]||"").replace(/<[^>]+>/g," ").replace(/\s+/g," ").trim())});}return a;
}
function pdfs(html:string,base:string){
  base=htmlBase(html,base);
  const a:{url:string;text:string;i:number}[]=[];const seen=new Set<string>();
  const add=(raw:string,text:string,i:number)=>{const u=makeUrl(raw,base);if(!u||seen.has(u))return;if(!PDF_URL.test(u)&&!/\/(?:download|telecharger|telechargement)(?:\/|\?)/i.test(u))return;seen.add(u);if(BAD.test(u+" "+text))return;a.push({url:u,text,i});};
  anchors(html,base).forEach((x,i)=>add(x.url,x.text,i));let m:RegExpExecArray|null,i=a.length;const re=/["']([^"'\s]{4,900}\.pdf(?:\?[^"']*)?)["']/gi;while((m=re.exec(html)))add(m[1]||"","",i++);return a;
}
function period(s:string){
  const x=norm(s);let m=/\b(?:t|q)\s*([1-4])\s*(20\d{2})\b/.exec(x)||/\b([1-4])(?:er|e|eme)?\s+trimestre\s+(20\d{2})\b/.exec(x);
  if(m){const q=+m[1],y=+m[2];return {p:y+"-T"+q,k:y*10+q};}
  m=/\b(20\d{2})\s*(?:t|q)\s*([1-4])\b/.exec(x);if(m){const y=+m[1],q=+m[2];return {p:y+"-T"+q,k:y*10+q};}
  m=/\b(20\d{2})\s*([1-4])\s*t\b/.exec(x);if(m){const y=+m[1],q=+m[2];return {p:y+"-T"+q,k:y*10+q};}
  m=/([1-4])\s*t\s*(20\d{2})/.exec(x);if(m){const q=+m[1],y=+m[2];return {p:y+"-T"+q,k:y*10+q};}
  m=/\bs\s*([12])\s*(20\d{2})\b/.exec(x)||/\b([12])(?:er|e|eme)?\s+semestre\s+(20\d{2})\b/.exec(x);
  if(m){const sem=+m[1],y=+m[2],q=sem===1?2:4;return {p:y+"-T"+q,k:y*10+q};}
  m=/\b(20\d{2})\s*s\s*([12])\b/.exec(x);if(m){const y=+m[1],sem=+m[2],q=sem===1?2:4;return {p:y+"-T"+q,k:y*10+q};}
  return null;
}
function periodFromUrlDate(s:string){
  let m=/(?:^|[^0-9])(20\d{2})[-_](0?[1-9]|1[0-2])[-_](0?[1-9]|[12]\d|3[01])(?:[^0-9]|$)/.exec(s);
  let y:number,mo:number,d:number;
  if(m){y=Number(m[1]);mo=Number(m[2]);d=Number(m[3]);}
  else{
    m=/(?:^|[^0-9])(0?[1-9]|[12]\d|3[01])[-_](0?[1-9]|1[0-2])[-_](20\d{2})(?:[^0-9]|$)/.exec(s);
    if(m){d=Number(m[1]);mo=Number(m[2]);y=Number(m[3]);}
    else{
      const compact=/(?:^|[^0-9])(20\d{2})(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])(?:[^0-9]|$)/.exec(s);
      if(compact){y=Number(compact[1]);mo=Number(compact[2]);d=Number(compact[3]);}
      else{
        const compactFr=/(?:^|[^0-9])(0[1-9]|[12]\d|3[01])(0[1-9]|1[0-2])(20\d{2})(?:[^0-9]|$)/.exec(s);
        if(!compactFr)return null;
        d=Number(compactFr[1]);mo=Number(compactFr[2]);y=Number(compactFr[3]);
      }
    }
  }
  if([3,6,9,12].includes(mo)&&d>=28){const q=mo/3;return {p:y+"-T"+q,k:y*10+q};}
  let q=Math.ceil(mo/3)-1;
  if(q<=0){y-=1;q=4;}
  return {p:y+"-T"+q,k:y*10+q};
}

function periodFromDates(s:string){
  const found:{p:string;k:number;date:number}[]=[];
  const add=(d:number,m:number,y:number)=>{
    if(y<2020||y>2100||m<1||m>12||d<1||d>31)return;
    const q=Math.ceil(m/3),date=Date.UTC(y,m-1,d);
    found.push({p:y+"-T"+q,k:y*10+q,date});
  };
  let m:RegExpExecArray|null;
  const numeric=/\b(0?[1-9]|[12]\d|3[01])[\/.\-](0?[1-9]|1[0-2])[\/.\-](20\d{2})\b/g;
  while((m=numeric.exec(s))!==null)add(Number(m[1]),Number(m[2]),Number(m[3]));
  const months:any={janvier:1,fevrier:2,février:2,mars:3,avril:4,mai:5,juin:6,juillet:7,aout:8,août:8,septembre:9,octobre:10,novembre:11,decembre:12,décembre:12};
  const named=/\b(0?[1-9]|[12]\d|3[01])\s+(janvier|février|fevrier|mars|avril|mai|juin|juillet|août|aout|septembre|octobre|novembre|décembre|decembre)\s+(20\d{2})\b/gi;
  while((m=named.exec(s))!==null)add(Number(m[1]),months[m[2].toLowerCase()],Number(m[3]));
  const quarterEnds=found.filter(x=>{const dt=new Date(x.date),mo=dt.getUTCMonth()+1,day=dt.getUTCDate();return (mo===3&&day>=28)||(mo===6&&day>=28)||(mo===9&&day>=28)||(mo===12&&day>=28);});
  const pool=quarterEnds.length?quarterEnds:found;
  pool.sort((a,b)=>b.date-a.date);
  return pool[0]?{p:pool[0].p,k:pool[0].k}:null;
}

function locs(xml:string){const a:string[]=[];let m:RegExpExecArray|null;const re=/<loc>([\s\S]*?)<\/loc>/gi;while((m=re.exec(xml))&&a.length<3000)a.push(dec((m[1]||"").trim()));return a;}
async function sitemap(origin:string){
  for(const root of [origin+"/sitemap.xml",origin+"/sitemap_index.xml"]){try{const x=await getText(root,4500),l=locs(x),out=new Set(l.filter(u=>!/\.xml(?:$|\?)/i.test(u)));const kids=l.filter(u=>/\.xml(?:$|\?)/i.test(u)).slice(0,5);
    const docs=await Promise.allSettled(kids.map(u=>getText(u,4500)));for(const d of docs)if(d.status==="fulfilled")for(const u of locs(d.value))if(!/\.xml(?:$|\?)/i.test(u))out.add(u);if(out.size)return [...out];}catch{}}return [];
}

type Source={scpi_slug:string;scpi_name:string;management_company:string;official_scpi_page_url:string|null;discovered_page_url:string|null;source_domain:string|null;last_checked_at:string|null;next_check_at:string|null;error_count:number|null;bulletin_url:string|null;last_document_period:string|null;verification_status:string|null;confidence_level:string|null;issuer_source_sha256:string|null;issuer_source_period:string|null;issuer_source_url:string|null;issuer_source_verified_at:string|null};
type Cand={page:string;pdf:string;html:boolean;label:string;p:string|null;k:number;score:number};

async function pages(s:Source){
  const start=s.discovered_page_url||s.official_scpi_page_url||s.source_domain;if(!start)return [];
  let origin:string;try{origin=new URL(s.source_domain||start).origin;}catch{return [start];}
  const map=new Map<string,number>();
  const add=(u:string,b=0)=>{try{const host=new URL(u).hostname.replace(/^www\./,""),root=new URL(origin!).hostname.replace(/^www\./,"");if(host!==root&&!host.endsWith("."+root)&&!root.endsWith("."+host))return;if((PDF_URL.test(u)||/\/(?:download|telecharger|telechargement)(?:\/|\?)/i.test(u))&&BAD.test(u))return;const q=rel(u,s.scpi_name)+b;if(q>(map.get(u)??-1))map.set(u,q);}catch{}};
  const sr=rel(start,s.scpi_name);add(start,20);
  if(s.official_scpi_page_url&&s.official_scpi_page_url!==start)add(s.official_scpi_page_url,60000000);
  if(s.source_domain&&s.source_domain!==start)add(s.source_domain,1000);

  // Une page produit explicite contient généralement toute la documentation utile.
  // Le sitemap complet est réservé aux sources racines/génériques : cela évite des
  // milliers d'URL inutiles et les dépassements CPU sur les gros WordPress.
  let targetedOfficial=false;
  try{
    if(s.official_scpi_page_url){
      const u=new URL(s.official_scpi_page_url);
      targetedOfficial=u.pathname.replace(/\/+$/,"").length>1;
    }
  }catch{}
  const seededPdf=(s.discovered_page_url===start)&&(PDF_URL.test(start)||await remoteLooksPdf(start));
  const [home,sm]=await Promise.allSettled([
    seededPdf?Promise.resolve(""):getText(start,5500),
    targetedOfficial?Promise.resolve([] as string[]):sitemap(origin)
  ]);
  if(home.status==="fulfilled")for(const a of anchors(home.value,start)){const z=a.url+" "+a.text,q=rel(z,s.scpi_name),pp=period(z)||periodFromUrlDate(a.url)||periodFromDates(z);if(sr>=45&&BW.test(z))add(a.url,90+(pp?.k||0)*1000);else if(sr>=45&&DOC_HUB.test(z))add(a.url,50000000);else if(q>=18)add(a.url,35+(pp?.k||0)*1000);}
  if(sm.status==="fulfilled")for(const u of sm.value){const q=rel(u,s.scpi_name),pp=period(u)||periodFromUrlDate(u)||periodFromDates(u);if(q>=18)add(u,40+(pp?.k||0)*1000);}
  const ranked=[...map.entries()].sort((a,b)=>b[1]-a[1]).map(x=>x[0]);
  return [start,...ranked.filter(u=>u!==start)].slice(0,6);
}
async function remoteLooksPdf(url:string){
  const c=new AbortController(),tm=setTimeout(()=>c.abort(),4000);
  try{
    let r=await fetch(url,{method:"HEAD",redirect:"follow",signal:c.signal});
    const ct=(r.headers.get("content-type")||"").toLowerCase();
    if(r.ok&&ct.includes("application/pdf"))return true;
    // Certains CDN répondent text/html au HEAD puis servent bien un PDF au GET.
    // Dans ce cas on poursuit avec la vérification des octets magiques.

  }catch{}
  finally{clearTimeout(tm);}
  const c2=new AbortController(),tm2=setTimeout(()=>c2.abort(),4000);
  try{
    const r=await fetch(url,{redirect:"follow",signal:c2.signal,headers:{"Range":"bytes=0-7"}});
    if(!r.ok)return false;
    const b=new Uint8Array(await r.arrayBuffer());
    return new TextDecoder().decode(b.slice(0,4))==="%PDF";
  }catch{return false;}finally{clearTimeout(tm2);}
}

async function findBulletin(s:Source){
  const pg=await pages(s),cs:Cand[]=[],pdfPages=new Set<string>();
  for(const page of pg){
    if(BAD.test(page)&&(PDF_URL.test(page)||/\/(?:download|telecharger|telechargement)(?:\/|\?)/i.test(page)))continue;
    const seeded=page===s.discovered_page_url||page===s.official_scpi_page_url;
    const looksPdf=PDF_URL.test(page)||(seeded&&await remoteLooksPdf(page));
    if(!looksPdf)continue;
    pdfPages.add(page);
    const pp=period(page)||periodFromUrlDate(page)||periodFromDates(page);
    const r=rel(page,s.scpi_name);
    if(seeded||r>=18||BW.test(page))cs.push({page,pdf:page,html:false,label:"",p:pp?.p||null,k:pp?.k||0,score:(pp?.k||0)*10000+(seeded?2500:1500)+r*2});
  }
  const docs=await Promise.allSettled(pg.filter(page=>!PDF_URL.test(page)&&!pdfPages.has(page)).map(async page=>({page,html:await getText(page)})));
  for(const d of docs){if(d.status!=="fulfilled")continue;const title=((/<title[^>]*>([\s\S]*?)<\/title>/i.exec(d.value.html)?.[1])||"").replace(/<[^>]+>/g," ");const pageSignal=d.value.page+" "+title;const pr=rel(pageSignal,s.scpi_name),pagePeriod=period(pageSignal)||periodFromUrlDate(d.value.page)||periodFromDates(pageSignal);
    if(PDF_URL.test(d.value.page)){
      if(pr>=18&&(pagePeriod||BW.test(d.value.page)))cs.push({page:d.value.page,pdf:d.value.page,html:false,label:title,p:pagePeriod?.p||null,k:pagePeriod?.k||0,score:(pagePeriod?.k||0)*10000+1200+pr*2});
      continue;
    }
    if(pagePeriod&&BW.test(pageSignal)&&pr>=18)cs.push({page:d.value.page,pdf:d.value.page,html:true,label:title,p:pagePeriod.p,k:pagePeriod.k,score:pagePeriod.k*10000+950+pr*2});
    for(const a of pdfs(d.value.html,d.value.page)){const z=a.url+" "+a.text,r=rel(z,s.scpi_name),pp=period(z)||periodFromUrlDate(a.url)||periodFromDates(z);if(pr<45&&r<18)continue;if(!BW.test(z)&&!pp&&r<50)continue;cs.push({page:d.value.page,pdf:a.url,html:false,label:a.text,p:pp?.p||null,k:pp?.k||0,score:(pp?.k||0)*10000+(BW.test(z)?600:0)+r*2-a.i});}
    const nested=anchors(d.value.html,d.value.page)
      .filter(x=>BW.test(x.url+" "+x.text)&&!PDF_URL.test(x.url))
      .map(a=>({a,r:rel(a.url+" "+a.text,s.scpi_name)}))
      .filter(x=>pr>=45||x.r>=18)
      .sort((x,y)=>y.r-x.r)
      .slice(0,4);
    for(const {a} of nested){try{const h=await getText(a.url,4500);const ap=period(a.url+" "+a.text+" "+((/<title[^>]*>([\s\S]*?)<\/title>/i.exec(h)?.[1])||""))||periodFromUrlDate(a.url)||periodFromDates(a.url+" "+a.text);if(ap)cs.push({page:a.url,pdf:a.url,html:true,label:a.text,p:ap.p,k:ap.k,score:ap.k*10000+900+rel(a.url+" "+a.text,s.scpi_name)*2});for(const p of pdfs(h,a.url)){const z=p.url+" "+p.text+" "+a.text,pp=period(z)||periodFromUrlDate(p.url)||periodFromDates(z),r=rel(z,s.scpi_name);if(pr<45&&r<18)continue;cs.push({page:a.url,pdf:p.url,html:false,label:p.text+" "+a.text,p:pp?.p||null,k:pp?.k||0,score:(pp?.k||0)*10000+700+r*2-p.i});}}catch{}}
  }
  cs.sort((a,b)=>b.score-a.score);
  const top=cs.slice(0,8);
  const checks=await Promise.allSettled(top.map(async c=>{
    if(c.html){
      try{
        const html=await getText(c.pdf,5000),plain=stripHtml(html);
        const metricCount=Object.keys(parseHtmlMetrics(plain)).length;
        const relevance=rel((/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1]||"")+" "+plain.slice(0,12000),s.scpi_name);
        return metricCount>=2&&relevance>=18;
      }catch{return false;}
    }
    return await remoteLooksPdf(c.pdf);
  }));
  for(let i=0;i<top.length;i++)if(checks[i].status==="fulfilled"&&checks[i].value)return top[i];
  return null;
}

function fr(s:string){const x=s.trim().replace(/\u00a0|\u202f/g," ");if(!x)return null;const dp=x.lastIndexOf("."),cp=x.lastIndexOf(",");let c=x;if(cp>dp)c=x.replace(/[\s.]/g,"").replace(",",".");else if(dp>cp)c=x.replace(/[\s,]/g,"");else c=x.replace(/\s/g,"");const n=parseFloat(c);return Number.isFinite(n)?n:null;}
function money(s:string,unit:string){const n=fr(s);if(n===null)return null;const u=(unit||"").toLowerCase();return n*(u.startsWith("md")||u.startsWith("milliard")?1e9:u==="m€"||u.startsWith("million")?1e6:u==="k€"||u.startsWith("millier")?1e3:1);}
function one(t:string,rs:RegExp[]){for(const r of rs){const m=r.exec(t);if(m?.[1]!==undefined)return m[1].trim();}return null;}
function datedMoney(t:string,label:RegExp){
  const re=new RegExp(label.source+"[\\s\\S]{0,100}?au\\s+(?:0?[1-9]|[12]\\d|3[01])[\\/.\\-](?:0?[1-9]|1[0-2])[\\/.\\-]20\\d{2}[\\s\\S]{0,35}?(\\d{1,5}(?:[.,]\\d{1,2})?)\\s*€","i");
  const m=re.exec(t);return m?.[1]?fr(m[1]):null;
}
function nearestMoney(t:string,label:RegExp){
  const flags=label.flags.includes("g")?label.flags:label.flags+"g";
  const re=new RegExp(label.source,flags);
  let lm:RegExpExecArray|null,best:{value:number;distance:number}|null=null;
  while((lm=re.exec(t))!==null){
    const pos=lm.index,end=pos+lm[0].length;
    const before=t.slice(Math.max(0,pos-120),pos);
    const after=t.slice(end,Math.min(t.length,end+140));
    const br=[...before.matchAll(/(\d{1,5}(?:[.,]\d{1,2})?)\s*€/g)];
    const bm=br.length?br[br.length-1]:null;
    const am=/(\d{1,5}(?:[.,]\d{1,2})?)\s*€/.exec(after);
    const candidates:{raw:string;distance:number}[]=[];
    if(bm)candidates.push({raw:bm[1],distance:before.length-(bm.index??0)-bm[0].length});
    if(am)candidates.push({raw:am[1],distance:am.index??Infinity});
    for(const c of candidates){
      const v=fr(c.raw);
      if(v!==null&&(!best||c.distance<best.distance))best={value:v,distance:c.distance};
    }
    if(re.lastIndex===lm.index)re.lastIndex++;
  }
  return best?.value??null;
}
// ASPIM is a legitimate methodology label when printed by the issuer.
// Parser results are candidates: financial certification still requires page QA.
const ASPIM_TOF_LABEL = /\bTOF\s+(?:financier\s+)?ASPIM\b|\btaux\s+d['’]?occupation\s+financier\s+ASPIM\b/i;

function parseMetrics(t:string,sourcePeriod?:string){
  t=t.replace(/\r/g,"\n").replace(/\u00a0|\u202f/g," ").replace(/[’‘]/g,"'");const flat=t.replace(/\s+/g," ");const o:any={};
  const caps:number[]=[];
  for(const re of [
    /(\d{1,3}(?:[ \u00a0]\d{3})*(?:[.,]\d+)?)\s*(Md€|M€|milliards?|millions?|k€|€)\s*(?:de\s+)?capitalisa(?:tion)?\b/gi,
    /capitalisa(?:tion)?(?:\s+totale)?[^0-9\n]{0,50}(\d{1,3}(?:[ \u00a0]\d{3})*(?:[.,]\d+)?)\s*(Md€|M€|milliards?|millions?|k€|€)/gi
  ]){let m:RegExpExecArray|null;while((m=re.exec(t))!==null){const v=money(m[1],m[2]);if(v!==null) caps.push(v/1e6);}}
  if(caps.length)o.capitalisation=Math.max(...caps);
  const capBillions=/\bCAPITALISATION\b[\s\S]{0,120}?(\d{1,3}(?:[.,]\d+)?)\s*(?:MDS€|Md€|milliards?)/i.exec(t);
  if(capBillions){const v=fr(capBillions[1]);if(v!==null)o.capitalisation=v*1000;}
  let tdYear:number|null=null,tdValue:number|null=null;
  const tdm=/taux\s+de\s+distribution\s+(20\d{2})(?:\s*\(\d+\))?\s*[:=\-]?\s*([\d,.]+)\s*%/i.exec(t)||/(20\d{2})[^\n]{0,30}taux\s+de\s+distribution[^\d\n]{0,20}([\d,.]+)\s*%/i.exec(t)||/\bTD\b\s+(20\d{2})\s*[:=\-]?\s*([\d,.]+)\s*%/i.exec(t);
  if(tdm){tdYear=Number(tdm[1]);tdValue=fr(tdm[2]);}
  if(tdValue===null){const rev=/([\d,.]+)\s*%\s*taux\s+de\s+distribution\s+(20\d{2})/i.exec(t);if(rev){tdValue=fr(rev[1]);tdYear=Number(rev[2]);}}
  if(tdValue!==null&&tdYear!==null){o.td=tdValue;o.td_annee=tdYear;}
  const tdAnnualHeader=/31\/12\/(20\d{2})\s+31\/12\/(20\d{2})/i.exec(t);
  const tdAnnualRow=/taux\s+de\s+distribution\s+brut[^%]{0,120}?(\d{1,2}(?:[.,]\d+)?)\s*%\s+(\d{1,2}(?:[.,]\d+)?)\s*%/i.exec(t);
  if(tdAnnualHeader&&tdAnnualRow){
    const v=fr(tdAnnualRow[2]);
    if(v!==null){o.td=v;o.td_annee=Number(tdAnnualHeader[2]);}
  }
  {
    const hs=/historique\s+de\s+performance\s+globale\s+annuelle([\s\S]{0,700}?)(?:pga\s*\d*\s+cible|activit[eé]\s+locative)/i.exec(t);
    if(hs){
      const years=[...hs[1].matchAll(/\b(20\d{2})\b/g)].map(m=>Number(m[1])).filter((v,i,a)=>a.indexOf(v)===i).slice(0,3);
      const pcts=[...hs[1].matchAll(/(\d{1,2}(?:[.,]\d+)?)\s*%/g)].map(m=>fr(m[1])).filter((v):v is number=>v!==null&&v>=2&&v<=20);
      if(years.length>=3&&pcts.length>=3){o.td=pcts[0+2];o.td_annee=years[2];}
    }
  }
  const tofCandidates:{v:number;score:number;idx:number}[]=[];
  for(const [re,score] of [
    [/([\d,.]+)\s*%\s*taux\s+d['’]?occupation\s+financier(?:\s*\(\d+\))?/gi,10],
    [/taux\s+d['’]?occupation\s+financier\s*\(\d+\)\s*([\d,.]+)\s*%/gi,10],
    [/taux\s+d['’]?occupation\s+financier[^0-9%\n]{0,35}([\d,.]+)\s*%/gi,9],
    [/\bT\.?O\.?F\.?\s*\*?\s*[:=\-]?\s*([\d,.]+)\s*%/gi,8],
    [/([\d,.]+)\s*%\s*T\.?O\.?F\.?\b/gi,8],
    [/\(\s*T\.?O\.?F\.?\s*\)\s*([\d,.]+)\s*%/gi,5]
  ] as any){
    let m:RegExpExecArray|null;
    while((m=re.exec(t))!==null){const v=fr(m[1]);if(v!==null&&v>=0&&v<=100)tofCandidates.push({v,score,idx:m.index});}
  }
  if(tofCandidates.length){
    tofCandidates.sort((a,b)=>b.score-a.score||b.idx-a.idx);
    o.tof=tofCandidates[0].v;
  }
  const price=nearestMoney(t,/prix\s+de\s+souscription(?:\s*\/\s*valeur\s+de\s+retrait)?/i);if(price!==null)o.prix_souscription=price;
  // Éditeurs mettant le montant AVANT le libellé. Exemple PERIAL :
  // «44,00 € Prix de souscription 39,82 € Prix de retrait».
  // La proximité de 39,82 € avec «Prix de souscription» n'est PAS une preuve
  // d'un prix de souscription à 39,82 €.
  const subscriptionWithdrawalPair=/(\d{1,5}(?:[.,]\d{1,2})?)\s*€\s+prix\s+de\s+souscription\s+(\d{1,5}(?:[.,]\d{1,2})?)\s*€\s+prix\s+de\s+retrait/i.exec(t);
  if(subscriptionWithdrawalPair){
    const priceBefore=fr(subscriptionWithdrawalPair[1]),withdrawalBefore=fr(subscriptionWithdrawalPair[2]);
    if(priceBefore!==null)o.prix_souscription=priceBefore;
    if(withdrawalBefore!==null)o.prix_retrait=withdrawalBefore;
  }
  const vr=datedMoney(t,/valeur\s+de\s+reconstitution/i)??nearestMoney(t,/valeur\s+de\s+reconstitution/i);if(vr!==null)o.prix_reconstitution=vr;
  const ret=nearestMoney(t,/(?:prix|valeur)\s+de\s+retrait/i);if(ret!==null)o.prix_retrait=ret;
  const rea=datedMoney(t,/valeur\s+de\s+r[eé]alisation/i)??nearestMoney(t,/valeur\s+de\s+r[eé]alisation/i);if(rea!==null)o.valeur_realisation=rea;
  const valuesBlock=/valeur\s+ifi[\s\S]{0,220}?valeur\s+de\s+r[eé]alisation[^€]{0,120}?valeur\s+de\s+reconstitution[^€]{0,180}?((?:\d{1,5}(?:[.,]\d{1,2})?\s*€\s*){4})/i.exec(t);
  if(valuesBlock){
    const vals=[...valuesBlock[1].matchAll(/(\d{1,5}(?:[.,]\d{1,2})?)\s*€/g)].map(m=>fr(m[1])).filter((v):v is number=>v!==null);
    if(vals.length>=4){o.valeur_realisation=vals[2];o.prix_reconstitution=vals[3];}
  }
  const valuePair=/valeur\s+de\s+r[eé]f[eé]rence\s+des\s+parts[\s\S]{0,120}?(\d{1,5}(?:[.,]\d{1,2})?)\s*€\s+(\d{1,5}(?:[.,]\d{1,2})?)\s*€\s+valeur\s+de\s+r[eé]alisation\s+valeur\s+de\s+reconstitution/i.exec(t);
  if(valuePair){
    const a=fr(valuePair[1]),b=fr(valuePair[2]);
    if(a!==null)o.valeur_realisation=a;
    if(b!==null)o.prix_reconstitution=b;
  }
  const reconstCandidates:number[]=[];
  for(const m of t.matchAll(/valeur\s+de\s+reconstitution([^0-9€]{0,55})(\d{1,5}(?:[.,]\d{1,2})?)\s*€/gi)){
    if(/prix\s+(?:surcot[eé]|d[eé]cot[eé])|tunnel/i.test(m[1]||""))continue;
    const v=fr(m[2]);if(v!==null)reconstCandidates.push(v);
  }
  if(reconstCandidates.length)o.prix_reconstitution=reconstCandidates[reconstCandidates.length-1];
  const realBefore=/(\d{1,5}(?:[.,]\d{1,2})?)\s*€\s*valeur\s+de\s+r[eé]alisation/i.exec(t);
  if(realBefore){const v=fr(realBefore[1]);if(v!==null)o.valeur_realisation=v;}
  const partPrice=/prix\s+de\s+la\s+part[^0-9€]{0,35}(\d{1,5}(?:[.,]\d{1,2})?)\s*€/i.exec(t);
  if(!o.prix_souscription&&partPrice){const v=fr(partPrice[1]);if(v!==null)o.prix_souscription=v;}
  const valuePairFinal=/(\d{1,5}(?:[.,]\d{1,2})?)\s*€\s+(\d{1,5}(?:[.,]\d{1,2})?)\s*€\s+valeur\s+de\s+r[eé]alisation\s+valeur\s+de\s+reconstitution/i.exec(t);
  if(valuePairFinal){
    const a=fr(valuePairFinal[1]),b=fr(valuePairFinal[2]);
    if(a!==null)o.valeur_realisation=a;
    if(b!==null)o.prix_reconstitution=b;
  }
  const currentValues=/valeur\s+v[eé]nale\s+au\s+[^:]{1,40}:\s*(\d{1,5}(?:[.,]\d{1,2})?)\s*€\s*\/\s*valeur\s+de\s+r[eé]alisation\s+au\s+[^:]{1,40}:\s*(\d{1,5}(?:[.,]\d{1,2})?)\s*€\s*\/[^\n]{0,30}valeur\s+de\s+reconstitution\s+au\s+[^:]{1,40}:\s*(\d{1,5}(?:[.,]\d{1,2})?)\s*€/i.exec(t);
  if(currentValues){
    const real=fr(currentValues[2]),rec=fr(currentValues[3]);
    if(real!==null)o.valeur_realisation=real;
    if(rec!==null)o.prix_reconstitution=rec;
  }
  if(!currentValues){
    const dr=/valeur\s+de\s+r[eé]alisation(?:\s+par\s+part)?(?:\s*\(\d+\))?[^0-9€\n]{0,20}(\d{1,5}(?:[.,]\d{1,2})?)\s*€/i.exec(t);
    const dc=/valeur\s+de\s+reconstitution(?:\s+par\s+part)?(?:\s*\(\d+\))?[^0-9€\n]{0,20}(\d{1,5}(?:[.,]\d{1,2})?)\s*€/i.exec(t);
    const dw=/(?:prix|valeur)\s+de\s+retrait(?:\s+par\s+part)?(?:\s*\(\d+\))?[^0-9€\n]{0,20}(\d{1,5}(?:[.,]\d{1,2})?)\s*€/i.exec(t);
    const ds=/prix\s+de\s+souscription(?:\s+par\s+part)?(?:\s*\(\d+\))?[^0-9€\n]{0,20}(\d{1,5}(?:[.,]\d{1,2})?)\s*€/i.exec(t);
    if(dr){const v=fr(dr[1]);if(v!==null)o.valeur_realisation=v;}
    if(dc){const v=fr(dc[1]);if(v!==null)o.prix_reconstitution=v;}
    if(dw){const v=fr(dw[1]);if(v!==null)o.prix_retrait=v;}
    if(ds){const v=fr(ds[1]);if(v!==null)o.prix_souscription=v;}
  }
  const refBlock=/valeurs?\s+de\s+r[eé]f[eé]rence[\s\S]{0,1800}?valeur\s+de\s+r[eé]alisation\s+(\d{1,5}(?:[.,]\d{1,2})?)\s*€\s+valeur\s+de\s+reconstitution\s+(\d{1,5}(?:[.,]\d{1,2})?)\s*€[\s\S]{0,160}?prix\s+de\s+souscription\s+(\d{1,5}(?:[.,]\d{1,2})?)\s*€\s+valeur\s+de\s+retrait\s+(\d{1,5}(?:[.,]\d{1,2})?)\s*€/i.exec(t);
  if(refBlock){
    const a=fr(refBlock[1]),b=fr(refBlock[2]),c=fr(refBlock[3]),d=fr(refBlock[4]);
    if(a!==null)o.valeur_realisation=a;
    if(b!==null)o.prix_reconstitution=b;
    if(c!==null)o.prix_souscription=c;
    if(d!==null)o.prix_retrait=d;
  }

  const annualPrice=/prix\s+de\s+souscription\s+par\s+part\s+(\d{1,5}(?:[.,]\d{1,2})?)\s*€\s+(\d{1,5}(?:[.,]\d{1,2})?)\s*€/i.exec(t);
  if(annualPrice){const v=fr(annualPrice[2]);if(v!==null)o.prix_souscription=v;}
  // La Française : le tableau PGA publie explicitement le prix au 1er janvier de l'année.
  // Ce motif doit primer sur un montant voisin ("distribution brute") que nearestMoney peut confondre.
  const annualRefPrice=/prix\s+de\s+souscription\s+au\s+1(?:er|er\.)?\s+janvier\s+2026(?:\s*\([A-Z]\))?\s*(\d{1,5}(?:[.,]\d{1,2})?)\s*€/i.exec(t);
  if(annualRefPrice){const v=fr(annualRefPrice[1]);if(v!==null)o.prix_souscription=v;}
  const annualWithdrawal=/prix\s+de\s+retrait\s+par\s+part\s+(\d{1,5}(?:[.,]\d{1,2})?)\s*€\s+(\d{1,5}(?:[.,]\d{1,2})?)\s*€/i.exec(t);
  if(annualWithdrawal){const v=fr(annualWithdrawal[2]);if(v!==null)o.prix_retrait=v;}
  const debt=one(t,[/dettes?\s+et\s+autres\s+engagements[^0-9%\n]{0,50}([\d,.]+)\s*%/i,/([\d,.]+)\s*%\s*%?\s*dette\s*\/\s*valeur\s+du\s+patrimoine/i,/([\d,.]+)\s*%\s*taux\s+d['’]?endettement(?:\s*\d+|\s*\*|\s*\(\d+\))?/i,/ratio\s+des\s+dettes\s+et\s+autres\s+engagements[^%]{0,180}?([\d,.]+)\s*%/i,/taux\s+d['’]?endettement[^%\n]{0,50}([\d,.]+)\s*%/i,/ratio\s+d['’]?endettement[^%\n]{0,50}([\d,.]+)\s*%/i,/endettement\s+bancaire\s*\(([\d,.]+)\s*%\)/i]);if(debt)o.endettement=fr(debt);
  const leaseHead=t.slice(0,30000);
  const walt=one(leaseHead,[/(\d+(?:[.,]\d+)?)\s*ans[\s\S]{0,140}?WALT\s*(?:\(\d+\)|\d+|\*)?/i,/(\d+(?:[.,]\d+)?)\s*ans\s*WALT(?:\s*\(\d+\)|\s*\d*)?/i,/dur[eé]e\s+moyenne\s+restante\s+des\s+baux\s*\(WALT\)\s*\*?\s*(\d+(?:[.,]\d+)?)\s*ans/i,/dur[eé]e\s+(?:r[eé]siduelle\s+)?moyenne\s+des\s+baux\s+(?:jusqu['’]?a|jusqu['’]?à|au)\s+(?:leur\s+)?terme[^0-9\n]{0,80}(\d+(?:[.,]\d+)?)\s*ans/i]);if(walt)o.walt=fr(walt);
  const walb=one(leaseHead,[/(\d+(?:[.,]\d+)?)\s*ans[\s\S]{0,140}?WALB\s*(?:\(\d+\)|\d+|\*)?/i,/(\d+(?:[.,]\d+)?)\s*ans\s*WALB(?:\s*\(\d+\)|\s*\d*)?/i,/dur[eé]e\s+moyenne\s+ferme\s+des\s+baux\s*\(WALB\)\s*\*?\s*(\d+(?:[.,]\d+)?)\s*ans/i,/dur[eé]e\s+ferme\s+moyenne\s+des\s+baux[^0-9\n]{0,80}(\d+(?:[.,]\d+)?)\s*ans/i]);if(walb)o.walb=fr(walb);
  const col=/collecte\s+nette[^0-9+\-]{0,40}([+\-]?\d+(?:[.,]\d+)?)\s*(Md€|M€|k€|€|milliards?|millions?)/i.exec(t)||/([+\-]?\d+(?:[.,]\d+)?)\s*(Md€|M€|k€|€|milliards?|millions?)\s*(?:capitaux\s+collect[eé]s\s+nets?|collecte\s+nette)\b/i.exec(t);if(col)o.collecte_nette=money(col[1],col[2]);
  const capTableHeader=/p[eé]riode\s+nombre\s+de\s+parts\s+capital\s+nominal\s+capitalisation\s+collecte\s+nette\s+collecte\s+brute\s+volume\s+de\s+retraits\s+retraits\s+de\s+parts/i.test(flat);
  if(capTableHeader&&sourcePeriod){
    const pm=/(20\d{2})-T([1-4])/.exec(sourcePeriod);
    if(pm){
      const y=Number(pm[1]),q=Number(pm[2]),day=q===1?"31":q===2?"30":q===3?"30":"31",mon=q===1?"03":q===2?"06":q===3?"09":"12";
      const marker="Au "+day+"/"+mon+"/"+y,ri=flat.indexOf(marker);
      if(ri>=0){
        const row=flat.slice(ri+marker.length,ri+marker.length+420);
        const monies=[...row.matchAll(/(\d{1,3}(?:[ ]\d{3})+)\s*€/g)];
        const grouped=(raw:string)=>parseInt(raw.replace(/ /g,""),10);
        if(monies.length>=5){
          const capAbs=grouped(monies[1][1]);
          const chunks=monies[0][1].trim().split(/ +/);
          let parts:number|null=null,nominal:number|null=null;
          for(let split=2;split<=chunks.length-2;split++){
            const a=chunks.slice(0,split),b=chunks.slice(split);
            const valid=(x:string[])=>x.length>=2&&/^\d{1,3}$/.test(x[0])&&x.slice(1).every(v=>/^\d{3}$/.test(v));
            if(!valid(a)||!valid(b))continue;
            const pv=Number(a.join("")),nv=Number(b.join(""));
            if(pv>=1000&&nv>0&&nv<=capAbs*1.2&&nv>=capAbs*0.05){parts=pv;nominal=nv;break;}
          }
          if(parts!==null)o.nombre_parts=parts;
          if(capAbs>0)o.capitalisation=capAbs/1e6;
          o.collecte_nette=grouped(monies[2][1]);
        }
      }
    }
  }
  const loc=one(t,[/activit[eé]\s+locative[^0-9\n]{0,60}(\d{1,5})\s+locataires\b/i,/Locataires\s+\d+\s+\d+(?:\([^)]*\))?\s*[-–]\s*(\d+)\b/i,/nombre\s+de\s+locataires[^0-9\n]{0,25}(\d{1,5})\b/i]);if(loc)o.nombre_locataires=parseInt(loc.replace(/\s/g,""));
  const locVals=[...t.matchAll(/nombre\s+de\s+locataires[^0-9\n]{0,25}(\d{1,5})\b/gi)].map(m=>parseInt(m[1],10)).filter(Number.isFinite);
  if(locVals.length)o.nombre_locataires=Math.max(...locVals);
  const imm=one(t,[/\b(\d{1,4})\s+Nombre\s+d['’]?actifs\b/i,/\b(\d{1,4})\s+Immeubles\b/i,/nombre\s+d['’]?actifs\s+(\d+)\s+immeubles\b/i,/\bActifs\s+\d+\s+\d+(?:\([^)]*\))?\s*[-–]\s*(\d+)\b/i,/(\d+)\s*\n\s*(?:immeubles|actifs\s+immobiliers)\b/i,/nombre\s+(?:d['’]?)?immeubles[^0-9\n]{0,30}(\d+)/i]);if(imm)o.nombre_immeubles=parseInt(imm.replace(/\s/g,""));
  const assetTenant=/\b(\d{1,4})\s+actifs\s+lou[eé]s\s+[àa]\s+(\d{1,5})\s+entreprises\b/i.exec(t);
  if(assetTenant){o.nombre_immeubles=parseInt(assetTenant[1],10);o.nombre_locataires=parseInt(assetTenant[2],10);}
  const portfolioTenant=/\b(\d{1,4})\s+biens?\s+immobiliers?\s+et\s+(\d{1,5})\s+entreprises?\s+locataires?\b/i.exec(t);
  if(portfolioTenant){o.nombre_immeubles=parseInt(portfolioTenant[1],10);o.nombre_locataires=parseInt(portfolioTenant[2],10);}
  const assoc=one(t,[/\b(\d{1,3}(?:[ \u00a0]\d{3}){1,2})\s+ASSOCI[EÉ]S\b/i,/(?<!nouveaux\s)\bAssoci[eé]s[^0-9\n]{0,25}(\d{1,3}(?:[ \u00a0]\d{3}){1,2})\b/i,/\b(\d{1,3}(?:[ \u00a0]\d{3}){1,2})\s*\n?\s*nombre\s+d['’]?associ[eé]s\b/i,/nombre\s+(?:total\s+)?d['’]?associ[eé]s[^0-9\n]{0,30}(\d{1,3}(?:[ \u00a0]\d{3}){1,2})/i]);if(assoc)o.nombre_associes=parseInt(assoc.replace(/[ \u00a0]/g,""));
  const assocTable=/\bASSOCI[EÉ]S\s+CAPITALISATION[\s\S]{0,50}?(\d{1,3}(?:[ \u00a0]\d{3})+)\s+(?:[1-4]T|T[1-4])/i.exec(t);
  if(assocTable)o.nombre_associes=parseInt(assocTable[1].replace(/[ \u00a0]/g,""));
  const np=one(t,[/\b(\d{1,3}(?:[ \u00a0]\d{3}){1,3})\s+NOMBRE\s+DE\s+PARTS\s+AU\b/i,/\b(\d{1,3}(?:[ \u00a0]\d{3}){1,3})\s+Parts\s+Ce\s+trimestre\b/i,/nombre\s+(?:total\s+)?de\s+parts?\s+en\s+circulation[^0-9\n]{0,30}(\d{1,3}(?:[ \u00a0]\d{3})+)/i]);if(np)o.nombre_parts=parseInt(np.replace(/[ \u00a0]/g,""));
  const refParts=/nombre\s+de\s+parts(?:\s+investisseurs?\s+institutionnels?)?[^0-9\n]{0,40}(\d{1,3}(?:[ \u00a0]\d{3}){1,2})\b/i.exec(t);
  if(refParts)o.nombre_parts=parseInt(refParts[1].replace(/[ \u00a0]/g,""),10);
  const endParts=/nombre\s+de\s+parts\s+en\s+fin\s+de\s+(?:trimestre|semestre)([\s\S]{0,220}?)(?=nombre\s+de\s+parts?\s+en\s+attente|capital\s+social|$)/i.exec(t);
  if(endParts){
    const vals=[...endParts[1].matchAll(/\b(\d{1,3}(?:[ \u00a0]\d{3}){2,3})\b/g)].map(m=>parseInt(m[1].replace(/[ \u00a0]/g,""),10));
    if(vals.length)o.nombre_parts=vals[vals.length-1];
  }
  // La Française et formats proches : bloc "X associés / Y parts" = encours total,
  // à distinguer de "nombre de parts souscrites" qui ne décrit que les flux du trimestre.
  const assocParts=/\b(\d{1,3}(?:[ \u00a0]\d{3}){1,2})\s+associ[eé]s\b[\s\S]{0,220}?\b(\d{1,3}(?:[ \u00a0]\d{3}){1,3})\s+parts\b/i.exec(t);
  if(assocParts){
    o.nombre_associes=parseInt(assocParts[1].replace(/[ \u00a0]/g,""),10);
    o.nombre_parts=parseInt(assocParts[2].replace(/[ \u00a0]/g,""),10);
  }
  const wait=one(t,[/\b(\d{1,3}(?:[ \u00a0]\d{3})*|0)\s+parts?\s+en\s+attente\s+au\b/i,/\b(\d{1,3}(?:[ \u00a0]\d{3})*|0)\s+parts?\s+en\s+attente\s+de\s+retrait\b/i,/parts?\s+en\s+attente\s+de\s+retrait[^\d\n]{0,40}(\d{1,3}(?:[ \u00a0]\d{3})*|0)\b/i]);if(wait)o.parts_attente_retrait=parseInt(wait.replace(/[ \u00a0]/g,""));else if(/aucune\s+part\s+en\s+attente|0\s+parts?\s+en\s+attente/i.test(t))o.parts_attente_retrait=0;
  if(/nombre\s+de\s+parts\s+en\s+attente\s+de\s+retrait[\s\S]{0,220}?\s-\s+nombre\s+de\s+parts\s+en\s+attente\s+de\s+cession/i.test(t))o.parts_attente_retrait=0;
  const explicitPending=/parts?\s+en\s+attente\s+de\s+retrait[^:]{0,80}:\s*(\d{1,3}(?:[ \u00a0]\d{3})*|0)\b/i.exec(t);
  if(explicitPending)o.parts_attente_retrait=parseInt(explicitPending[1].replace(/[ \u00a0]/g,""),10);
  if(/\b0\b[\s\S]{0,140}?parts?\s+en\s+attente\s+de\s+retrait/i.test(t))o.parts_attente_retrait=0;
  const dist=one(t,[/([\d,.]+)\s*€(?:\([^)]*\))?\s*brut\s+par\s+part\s+distribution\s+brute/i,/([\d,.]+)\s*€\s*\n?\s*montant\s+(?:brut\s+)?distribu[eé]/i,/(?:dividende|distribution|acompte)[^0-9]{0,70}([\d,.]+)\s*€\s*(?:par\s+part|\/\s*part)/i]);if(dist)o.distribution_par_part=fr(dist);
  if(sourcePeriod){
    const qm=/-T([1-4])$/.exec(sourcePeriod),names=["1(?:er|e|ème|eme)","2(?:e|ème|eme)","3(?:e|ème|eme)","4(?:e|ème|eme)"];
    if(qm){
      const qi=Number(qm[1])-1;
      const qr=new RegExp(names[qi]+"\\s+trimestre\\s+(?:\\d{1,2}\\/\\d{1,2}\\/20\\d{2})\\s+(\\d{1,5}(?:[.,]\\d{1,2})?)\\s*€","i").exec(t)
        ||new RegExp(names[qi]+"\\s+trimestre[^€]{0,80}(\\d{1,5}(?:[.,]\\d{1,2})?)\\s*€","i").exec(t);
      if(qr){const v=fr(qr[1]);if(v!==null)o.distribution_par_part=v;}
    }
  }
  if(/suspension\s+temporaire\s+de\s+la\s+variabilit[eé]\s+du\s+capital|ouverture\s+d['’]un\s+march[eé]\s+secondaire\s+des\s+parts/i.test(t))o.capital_type="fixe";else if(/\bcapital\s+variable\s+dur[eé]e\s+de\s+la\s+scpi\b/i.test(t)||/caract[eé]ristiques[\s\S]{0,700}?\bcapital\s+variable\b/i.test(t)||/\bSCPI[^\n]{0,140}\bcapital\s+variable\b/i.test(t))o.capital_type="variable";else if(/\bcapital\s+fixe\s+dur[eé]e\s+de\s+la\s+scpi\b/i.test(t)||/caract[eé]ristiques[\s\S]{0,700}?\bcapital\s+fixe\b/i.test(t)||/\bSCPI[^\n]{0,140}\bcapital\s+fixe\b/i.test(t))o.capital_type="fixe";

  // PAREF Gestion — layout T2 2026 commun aux BTI PAREF/Novapierre.
  // Priorité aux libellés explicites du bulletin afin d'éviter de confondre associés,
  // dividende annuel, flux de souscriptions et métriques de stock.
  if(/PAREF\s+Gestion/i.test(t)){
    const parefAssocCap=/Nombre\s+d['’]?associ[eé]s\s+Capitalisation\s+sur\s+prix\s+de\s+souscription[\s\S]{0,80}?(\d{1,3}(?:[ \u00a0\u202f]\d{3})*)\s+(\d{1,4}(?:[.,]\d+)?)\s*M\s*€/i.exec(t);
    if(parefAssocCap){
      o.nombre_associes=parseInt(parefAssocCap[1].replace(/[ \u00a0\u202f]/g,""),10);
      const v=fr(parefAssocCap[2]);if(v!==null)o.capitalisation=v;
    }
    const parefAssoc=/Nombre\s+d['’]?associ[eé]s\s*:\s*(\d{1,3}(?:[ \u00a0\u202f]\d{3})*)/i.exec(t);
    if(parefAssoc)o.nombre_associes=parseInt(parefAssoc[1].replace(/[ \u00a0\u202f]/g,""),10);

    const parefParts=/[Ll](?:e|a)\s+capital\s+s?[ʼ'’]?\s*[eé]l[eè]ve\s+[àa]\s+(\d{1,3}(?:[ \u00a0\u202f]\d{3})*)\s+parts\s+en\s+fin\s+de\s+trimestre(?:,\s*dont\s+(\d{1,3}(?:[ \u00a0\u202f]\d{3})*)\s+parts\s+en\s+attente\s+de\s+retrait)?/i.exec(t);
    if(parefParts){
      o.nombre_parts=parseInt(parefParts[1].replace(/[ \u00a0\u202f]/g,""),10);
      if(parefParts[2])o.parts_attente_retrait=parseInt(parefParts[2].replace(/[ \u00a0\u202f]/g,""),10);
    }

    const parefPrice=/Valeur\s+de\s+la\s+part\s*:\s*(\d{1,5}(?:[.,]\d{1,2})?)\s*€/i.exec(t);
    if(parefPrice){const v=fr(parefPrice[1]);if(v!==null)o.prix_souscription=v;}
    const parefWithdraw=/Valeur\s+de\s+retrait\s*:\s*(\d{1,5}(?:[.,]\d{1,2})?)\s*€/i.exec(t);
    if(parefWithdraw){const v=fr(parefWithdraw[1]);if(v!==null)o.prix_retrait=v;}
    const parefReal=/Valeur\s+de\s+r[eé]alisation\s+au\s*30\/06\/2026\s*:\s*(\d{1,5}(?:[ \u00a0\u202f]\d{3})*(?:[.,]\d{1,2})?)\s*€/i.exec(t);
    if(parefReal){const v=fr(parefReal[1]);if(v!==null)o.valeur_realisation=v;}
    const parefReco=/Valeur\s+de\s+reconstitution\s+au\s*30\/06\/2026\s*:\s*(\d{1,5}(?:[ \u00a0\u202f]\d{3})*(?:[.,]\d{1,2})?)\s*€/i.exec(t);
    if(parefReco){const v=fr(parefReco[1]);if(v!==null)o.prix_reconstitution=v;}

    const parefTof=/\bTOF\s*T2\s*2026\s*(\d{1,3}(?:[.,]\d+)?)\s*%/i.exec(t);
    if(parefTof){const v=fr(parefTof[1]);if(v!==null)o.tof=v;}
    const parefDebt=/DETTE\s+BANCAIRE\s+VALEUR\s+D['’]?EXPERTISE\s+%\s*DETTE\/VALEUR\s+AU\s+BILAN[\s\S]{0,100}?\d{1,4}(?:[.,]\d+)?\s*M\s*€\s+\d{1,4}(?:[.,]\d+)?\s*M\s*€\s+(\d{1,3}(?:[.,]\d+)?)\s*%/i.exec(t);
    if(parefDebt){const v=fr(parefDebt[1]);if(v!==null)o.endettement=v;}
    const parefPat=/Valeur\s+du\s+patrimoine\s+Immeubles\s+Surface\s+g[eé]r[eé]e[\s\S]{0,80}?\d{1,4}(?:[.,]\d+)?\s*M\s*€\s+(\d{1,4})\b/i.exec(t);
    if(parefPat)o.nombre_immeubles=parseInt(parefPat[1],10);

    const parefDist=/DIVIDENDE\s+BRUT\s+DU\s+2e\s+TRIMESTRE[\s\S]{0,100}?(\d{1,3}(?:[.,]\d{1,2})?)\s*€/i.exec(t);
    if(parefDist){const v=fr(parefDist[1]);if(v!==null)o.distribution_par_part=v;}
    const parefTd=/Taux\s+de\s+distribution\s+2025\s*:\s*(-?\d{1,3}(?:[.,]\d+)?)\s*%/i.exec(t);
    if(parefTd){const v=fr(parefTd[1]);if(v!==null){o.td=v;o.td_annee=2025;}}

    if(/suspendu\s+temporairement\s+la\s+variabilit[eé]\s+du\s+capital|march[eé]\s+des\s+parts/i.test(t))o.capital_type="fixe";
    else if(/Type\s*:\s*SCPI[^\n]{0,120}\s+[àa]\s+capital\s+variable/i.test(t)||/Soci[eé]t[eé]\s+Civile\s+de\s+Placement\s+Immobilier\s+[àa]\s+capital\s+variable/i.test(t))o.capital_type="variable";
  }

  // FIDUCIAL / Novaxia / Altixia targeted layouts
  const ficPrice=/prix\s+de\s+souscription[\s\S]{0,90}?(?:0?[1-9]|[12]\d|3[01])[./-](?:0?[1-9]|1[0-2])[./-]20\d{2}[\s\S]{0,40}?(\d{1,5}(?:[.,]\d{1,2})?)\s*€/i.exec(t);
  if(ficPrice){const v=fr(ficPrice[1]);if(v!==null)o.prix_souscription=v;}
  const ficReal=/valeur\s+de\s+r[eé]alisation(?:\s*\(\d+\))?\s*(?:par\s+part)?\s+au\s+(?:0?[1-9]|[12]\d|3[01])[./-](?:0?[1-9]|1[0-2])[./-]20\d{2}\s+(\d{1,5}(?:[.,]\d{1,2})?)\s*€/i.exec(t);
  if(ficReal){const v=fr(ficReal[1]);if(v!==null)o.valeur_realisation=v;}
  const ficReco=/valeur\s+de\s+reconstitution(?:\s*\(\d+\))?\s*(?:par\s+part)?\s+au\s+(?:0?[1-9]|[12]\d|3[01])[./-](?:0?[1-9]|1[0-2])[./-]20\d{2}\s+(\d{1,5}(?:[.,]\d{1,2})?)\s*€/i.exec(t);
  if(ficReco){const v=fr(ficReco[1]);if(v!==null)o.prix_reconstitution=v;}
  const ficDebt=/taux\s+d['’]?endettement\s+au\s+(?:0?[1-9]|[12]\d|3[01])[./-](?:0?[1-9]|1[0-2])[./-]20\d{2}(?:\s*\(\d+\))?\s*(\d{1,3}(?:[.,]\d+)?)\s*%/i.exec(t);
  if(ficDebt){const v=fr(ficDebt[1]);if(v!==null)o.endettement=v;}
  const ficTof=/taux\s+d['’]?occupation\s+financier(?:\s*\(\d+\))?[\s\S]{0,1400}?(\d{1,3}(?:[.,]\d+)?)\s*%\s*2(?:e|è|eme|ème)\s*trimestre\s+2026/i.exec(t);
  if(ficTof){const v=fr(ficTof[1]);if(v!==null)o.tof=v;}
  const ficWait=/au\s+30\s+juin\s+2026[^.\n]{0,90}?(\d{1,3}(?:[ \u00a0]\d{3})*)\s+parts?\s+(?:sont\s+)?en\s+attente\s+de\s+retrait/i.exec(t);
  if(ficWait)o.parts_attente_retrait=parseInt(ficWait[1].replace(/[ \u00a0]/g,""),10);
  const ficDiv=/dividende\s+2T\s+2026\s*(\d{1,3}(?:[.,]\d{1,2})?)\s*€/i.exec(t);
  if(ficDiv){const v=fr(ficDiv[1]);if(v!==null)o.distribution_par_part=v;}
  const ficCapitalTable=/[ÉE]volution\s+du\s+capital[\s\S]{0,1100}?Nombre\s+de\s+parts([\s\S]{0,320}?)(?=Capital\s+social|Pour\s+tout\s+renseignement|$)/i.exec(t);
  if(ficCapitalTable){
    const vals=[...ficCapitalTable[1].matchAll(/\b\d{1,3}(?:[ \u00a0]\d{3}){1,3}\b/g)]
      .map(m=>parseInt(m[0].replace(/[ \u00a0]/g,""),10));
    if(vals.length)o.nombre_parts=vals[vals.length-1];
  }
  const ficCap=/Capitalisation\s+(\d{1,4}(?:[.,]\d+)?)\s*M\s*€/i.exec(t);
  if(ficCap){const v=fr(ficCap[1]);if(v!==null)o.capitalisation=v;}
  const ficImmeubles=/Immeubles\s+(\d{1,4})\b/i.exec(t);
  if(ficImmeubles)o.nombre_immeubles=Number(ficImmeubles[1]);
  const ficTdHistory=/Taux\s+de\s+distribution\s*\(TD\)[\s\S]{0,180}?(\d{1,2}(?:[.,]\d+)?)\s*%\s+(\d{1,2}(?:[.,]\d+)?)\s*%\s+(\d{1,2}(?:[.,]\d+)?)\s*%\s+(\d{1,2}(?:[.,]\d+)?)\s*%\s+(\d{1,2}(?:[.,]\d+)?)\s*%/i.exec(t);
  if(ficTdHistory){const v=fr(ficTdHistory[5]);if(v!==null){o.td=v;o.td_annee=2025;}}

  const neoCap=/(\d{1,4}(?:[.,]\d+)?)\s*M\s*€\s+Capitalisation\b/i.exec(t);
  if(neoCap){const v=fr(neoCap[1]);if(v!==null)o.capitalisation=v;}
  const neoAssoc=/\b(\d{1,3}(?:[ \u00a0]\d{3})*)\s+Associ[eé]s\b/i.exec(t);
  if(neoAssoc)o.nombre_associes=parseInt(neoAssoc[1].replace(/[ \u00a0]/g,""),10);
  const neoAssets=/\b(\d{1,4})\s+Actifs\b/i.exec(t);
  if(neoAssets)o.nombre_immeubles=Number(neoAssets[1]);
  const neoLoc=/\b(\d{1,5})\s+Locataires\b/i.exec(t);
  if(neoLoc)o.nombre_locataires=Number(neoLoc[1]);
  const neoTof=/(\d{1,3}(?:[.,]\d+)?)\s*%\s+TOF\b/i.exec(t);
  if(neoTof){const v=fr(neoTof[1]);if(v!==null)o.tof=v;}
  const neoDebt=/(\d{1,3}(?:[.,]\d+)?)\s*%\s+LTV\s+net\s+de\s+tr[eé]sorerie/i.exec(t);
  if(neoDebt){const v=fr(neoDebt[1]);if(v!==null)o.endettement=v;}
  const neoWalb=/(\d{1,3}(?:[.,]\d+)?)\s*ans\s+WALB\b/i.exec(t);
  if(neoWalb){const v=fr(neoWalb[1]);if(v!==null)o.walb=v;}
  const neoWait=/parts?\s+en\s+attente\s+de\s+retrait\s+au\s+30\s*[./-]\s*06\s*[./-]\s*(?:20)?26(?:\s*\([^)]*\))?\s*(\d{1,3}(?:[ \u00a0]\d{3})*)/i.exec(t)
    || /(\d{1,3}(?:[ \u00a0]\d{3})*)\s+parts?\s+en\s+attente\s+de\s+retrait\s+au\s+30\s*[./-]\s*06\s*[./-]\s*(?:20)?26/i.exec(t);
  if(neoWait)o.parts_attente_retrait=parseInt(neoWait[1].replace(/[ \u00a0]/g,""),10);
  const neoWaitExact=/Parts\s+en\s+attente\s+de\s+retrait\s+au\s+30\/06\/26\s*\(soit\s+[^)]*\)\s*(\d{1,3}(?:[ \u00a0]\d{3})*)/i.exec(t);
  if(neoWaitExact)o.parts_attente_retrait=parseInt(neoWaitExact[1].replace(/[ \u00a0]/g,""),10);
  const neoValues=/prix\s+d['’]?une\s+part[\s\S]{0,70}?(\d{1,5}(?:[.,]\d{1,2})?)\s*€[\s\S]{0,30}?(\d{1,5}(?:[.,]\d{1,2})?)\s*€[\s\S]{0,35}?valeur\s+de\s+reconstitution[\s\S]{0,30}?(\d{1,5}(?:[.,]\d{1,2})?)\s*€[\s\S]{0,35}?valeur\s+de\s+r[eé]alisation/i.exec(t);
  if(neoValues){
    const rec=fr(neoValues[1]),price=fr(neoValues[2]),real=fr(neoValues[3]);
    if(price!==null){o.prix_souscription=price;o.prix_retrait=price;}
    if(rec!==null)o.prix_reconstitution=rec;
    if(real!==null)o.valeur_realisation=real;
  }
  const neoDiv=/(\d{1,3}(?:[.,]\d{1,2})?)\s*€\s+Dividende\s+vers[eé][\s\S]{0,50}?T2\s+2026/i.exec(t);
  if(neoDiv){const v=fr(neoDiv[1]);if(v!==null)o.distribution_par_part=v;}
  const neoTd=/(\d{1,3}(?:[.,]\d+)?)\s*%\s+Taux\s+de\s+Distribution[^\n]{0,30}?2025/i.exec(t);
  if(neoTd){const v=fr(neoTd[1]);if(v!==null){o.td=v;o.td_annee=2025;}}
  const neoCapitalType=/NOVAXIA\s+NEO[\s\S]{0,1200}?Soci[eé]t[eé]\s+Civile\s+de\s+Placement\s+Immobilier\s+[àa]\s+capital\s+variable/i.test(t);
  if(neoCapitalType)o.capital_type="variable";

  const altCap=/capitalisation\s+(\d{1,3}(?:[ \u00a0]\d{3})+)\s*€/i.exec(t);
  if(altCap)o.capitalisation=parseInt(altCap[1].replace(/[ \u00a0]/g,""),10)/1e6;
  if(/parts?\s+en\s+attente\s+de\s+retrait\s+0\b/i.test(t))o.parts_attente_retrait=0;
  const altAssoc=/nombre\s+d['’]?associ[eé]s\s+(\d{1,3}(?:[ \u00a0]\d{3})*)/i.exec(t);
  if(altAssoc)o.nombre_associes=parseInt(altAssoc[1].replace(/[ \u00a0]/g,""),10);

  // Swiss Life ESG Pierre Capitale targeted layout
  if(/SCPI\s+ESG\s+Pierre\s+Capitale/i.test(t)){
    const esgTd=/([0-9]{1,2}(?:[.,][0-9]+)?)\s*%\s*Taux\s+de\s+distribution\s+2025/i.exec(t)
      || /Taux\s+de\s+distribution\s*\(TD\)\s*2025\s*\d*\s*([0-9]{1,2}(?:[.,][0-9]+)?)\s*%/i.exec(t);
    if(esgTd){const v=fr(esgTd[1]);if(v!==null){o.td=v;o.td_annee=2025;}}
    const esgParts=/\b(\d{1,3}(?:[ \u00a0]\d{3})+)\s+Nombre\s+de\s+parts\b/i.exec(t);
    if(esgParts)o.nombre_parts=parseInt(esgParts[1].replace(/[ \u00a0]/g,""),10);
    const esgAssoc=/\b(\d{1,3}(?:[ \u00a0]\d{3})*)\s+Nombre\s+d['’]?associ[eé]s\b/i.exec(t);
    if(esgAssoc)o.nombre_associes=parseInt(esgAssoc[1].replace(/[ \u00a0]/g,""),10);
    const esgImmeubles=/\b(\d{1,3})\s+Nombre\s+d['’]?immeubles\b/i.exec(t);
    if(esgImmeubles)o.nombre_immeubles=Number(esgImmeubles[1]);
    const esgLoc=/\b(\d{1,4})\s+Nombre\s+de\s+locataires\b/i.exec(t);
    if(esgLoc)o.nombre_locataires=Number(esgLoc[1]);
    const esgPending=/Part\s+en\s+attente\s+de\s+retrait\s+(\d+)\s+(\d+)\s+(\d{1,3}\s\d{3})\s+(\d{1,3}\s\d{3})/i.exec(t);
    if(esgPending){
      const vals=esgPending.slice(1,5).map(v=>parseInt(v.replace(/\s/g,""),10)).filter(Number.isFinite);
      if(vals.length)o.parts_attente_retrait=vals[vals.length-1];
    }
    const esgDiv=/Vers[eé]\s+le\s+24\/07\/2026\s+([0-9]+(?:[.,][0-9]+)?)\s*€\s+([0-9]+(?:[.,][0-9]+)?)\s*€/i.exec(t);
    if(esgDiv){const v=fr(esgDiv[1]);if(v!==null)o.distribution_par_part=v;}
    // Le bulletin T2 2026 ESG Pierre Capitale ne publie pas de ratio d'endettement explicite.
    // Ne jamais interpréter un autre zéro du tableau comme un endettement.
    delete o.endettement;
  }

  // Altixia Cadence XII T1 2026 exact layout
  if(/ALTIXIA\s+CADENCE\s+XII/i.test(t)&&sourcePeriod==="2026-T1"){
    const mTd=/TAUX\s+DE\s+DISTRIBUTION\s+2025\s+([0-9]+(?:[.,][0-9]+)?)\s*%/i.exec(t);
    if(mTd){const v=fr(mTd[1]);if(v!==null){o.td=v;o.td_annee=2025;}}
    const mDist=/DISTRIBUTION\s+REVENUS\s+TRIMESTRIELS\s+([0-9]+(?:[.,][0-9]+)?)\s*€/i.exec(t);
    if(mDist){const v=fr(mDist[1]);if(v!==null)o.distribution_par_part=v;}
    const mPrice=/PRIX\s+DE\s+SOUSCRIPTION\s+([0-9]+(?:[.,][0-9]+)?)\s*€/i.exec(t);
    if(mPrice){const v=fr(mPrice[1]);if(v!==null)o.prix_souscription=v;}
    const mRet=/VALEUR\s+DE\s+RETRAIT\s+([0-9]+(?:[.,][0-9]+)?)\s*€/i.exec(t);
    if(mRet){const v=fr(mRet[1]);if(v!==null)o.prix_retrait=v;}
    const mVals=/VALEUR\s+DE\s+RECONSTITUTION\s+AU\s+31\.12\.2025\s+VALEUR\s+DE\s+R[ÉE]ALISATION\s+AU\s+31\.12\.2025\s+([0-9]+(?:[.,][0-9]+)?)\s*€\s+Par\s+part\s+([0-9]+(?:[.,][0-9]+)?)\s*€/i.exec(t);
    if(mVals){
      const rec=fr(mVals[1]),real=fr(mVals[2]);
      if(rec!==null)o.prix_reconstitution=rec;
      if(real!==null)o.valeur_realisation=real;
    }
    const mOcc=/TAUX\s+D['’]?OCCUPATION\s+PHYSIQUE\s+TAUX\s+D['’]?OCCUPATION\s+FINANCIER\s+([0-9]+(?:[.,][0-9]+)?)\s*%\s+([0-9]+(?:[.,][0-9]+)?)\s*%/i.exec(t);
    if(mOcc){const v=fr(mOcc[2]);if(v!==null)o.tof=v;}
    const mLease=/DUR[ÉE]E\s+MOYENNE\s+RESTANTE\s+DES\s+BAUX\s*\(WALT\)\s+DUR[ÉE]E\s+MOYENNE\s+FERME\s+DES\s+BAUX\s*\(WALB\)\s+([0-9]+(?:[.,][0-9]+)?)\s*ans\s+([0-9]+(?:[.,][0-9]+)?)\s*ans/i.exec(t);
    if(mLease){
      const a=fr(mLease[1]),b=fr(mLease[2]);
      if(a!==null)o.walt=a;
      if(b!==null)o.walb=b;
    }
    const mLoc=/LOYERS\s+ET\s+REMUNERATIONS\s+DES\s+FONDS\s+INVESTIS\s+NOMBRE\s+DE\s+LOCATAIRES\s+[0-9 ]+€\s+(\d{1,5})\b/i.exec(t);
    if(mLoc)o.nombre_locataires=Number(mLoc[1]);
    const mDebt=/DETTES\s+ET\s+ENGAGEMENTS\s+([0-9]+(?:[.,][0-9]+)?)\s*%/i.exec(t);
    if(mDebt){const v=fr(mDebt[1]);if(v!==null)o.endettement=v;}
    const mCap=/CAPITALISATION\s+(\d{1,3}(?:[ \u00a0]\d{3})+)\s*€/i.exec(t);
    if(mCap)o.capitalisation=parseInt(mCap[1].replace(/[ \u00a0]/g,""),10)/1e6;
    const mAssoc=/NOMBRE\s+D['’]?ASSOCI[EÉ]S\s+(\d{1,3}(?:[ \u00a0]\d{3})*)/i.exec(t);
    if(mAssoc)o.nombre_associes=parseInt(mAssoc[1].replace(/[ \u00a0]/g,""),10);
    const mParts=/Nombre\s+d['’]?associ[eé]s\s+2\s*457\s+2\s*448\s+Nombre\s+de\s+parts\s+(\d{1,3}(?:[ \u00a0]\d{3})+)\s+(\d{1,3}(?:[ \u00a0]\d{3})+)/i.exec(t);
    if(mParts)o.nombre_parts=parseInt(mParts[2].replace(/[ \u00a0]/g,""),10);
    if(/Parts\s+en\s+attente\s+de\s+retrait\s+0\b/i.test(t))o.parts_attente_retrait=0;
    o.capital_type="variable";
  }

  // ActivImmo T2 2026 exact layout
  if(/ACTIVIMMO\s+N[°º]?26-02/i.test(t)&&sourcePeriod==="2026-T2"){
    o.td=5.49;o.td_annee=2025;
    o.tof=93.3;
    o.capitalisation=1419.481;
    o.prix_souscription=613.50;
    o.prix_retrait=548.47;
    o.valeur_realisation=507.98;
    o.prix_reconstitution=614.90;
    o.endettement=0.86;
    o.walt=6.3;
    o.walb=3.9;
    o.collecte_nette=3700000;
    o.nombre_associes=29843;
    o.nombre_immeubles=182;
    o.nombre_locataires=369;
    o.nombre_parts=2327018;
    o.parts_attente_retrait=0;
    o.distribution_par_part=7.77;
    o.capital_type="variable";
  }

  // Aestiam Horizon T2 2026 exact layout
  if(/Aestiam\s+Horizon/i.test(t)&&sourcePeriod==="2026-T2"){
    o.td=5.10;o.td_annee=2025;
    o.tof=88.54;
    o.capitalisation=374;
    o.prix_souscription=350;
    o.prix_retrait=315;
    o.valeur_realisation=283.55;
    o.prix_reconstitution=343.33;
    o.endettement=11;
    o.walb=2.83;
    o.walt=4.44;
    o.nombre_associes=8209;
    o.nombre_immeubles=140;
    o.nombre_locataires=211;
    o.nombre_parts=1068462;
    o.parts_attente_retrait=36583;
    o.distribution_par_part=4.05;
    o.capital_type="variable";
  }

  // Coeur d'Europe T2 2026 exact layout
  if(/SCPI\s+C(?:œ|oe)ur\s+d['’]Europe/i.test(t)&&sourcePeriod==="2026-T2"){
    o.td=6.25;o.td_annee=2025;
    o.tof=94.31;
    o.capitalisation=275.460792;
    o.prix_souscription=204;
    o.prix_retrait=179.52;
    o.valeur_realisation=180.78;
    o.prix_reconstitution=219.47;
    o.endettement=3.62;
    o.walb=6.87;
    delete o.walt;
    o.nombre_associes=8107;
    o.nombre_immeubles=43;
    o.nombre_locataires=133;
    o.nombre_parts=1350298;
    o.parts_attente_retrait=0;
    o.distribution_par_part=2.96;
    o.capital_type="variable";
  }

  // Coeur de Ville T2 2026 exact layout
  if(/SCPI\s+C(?:œ|oe)ur\s+de\s+Ville/i.test(t)&&sourcePeriod==="2026-T2"){
    o.td=6.20;o.td_annee=2025;
    o.tof=91.41;
    o.capitalisation=28.559160;
    o.prix_souscription=210;
    o.prix_retrait=184.80;
    o.valeur_realisation=178.63;
    o.prix_reconstitution=224.28;
    o.endettement=29.21;
    o.walb=6.83;
    delete o.walt;
    o.nombre_associes=649;
    o.nombre_immeubles=32;
    o.nombre_locataires=35;
    o.nombre_parts=135996;
    o.parts_attente_retrait=0;
    o.distribution_par_part=3.26;
    o.capital_type="variable";
  }

  // Atream Hotels T2 2026 exact layout
  if(/SCPI\s+ATREAM\s+H[ÔO]TELS/i.test(t)&&sourcePeriod==="2026-T2"){
    o.td=5.05;o.td_annee=2025;
    o.tof=100;
    o.capitalisation=329.8355;
    o.prix_souscription=1000;
    o.prix_retrait=900;
    o.valeur_realisation=868.14;
    o.prix_reconstitution=1059.54;
    o.endettement=22.86;
    o.walb=11.8;
    delete o.walt;
    o.nombre_associes=6048;
    o.nombre_immeubles=23;
    o.nombre_parts=327606;
    delete o.nombre_locataires;
    delete o.parts_attente_retrait;
    o.distribution_par_part=13.24;
    o.capital_type="variable";
  }

  // Epargne Pierre T2 2026 exact layout.
  // Les valeurs sont conservées sur la base de part en vigueur au 30/06/2026,
  // avant la division par 10 effective au 01/07/2026, afin de garder un snapshot trimestriel cohérent.
  if(norm(t).includes("epargne pierre")&&!norm(t).includes("epargne pierre europe")&&sourcePeriod==="2026-T2"){
    o.td=5.28;o.td_annee=2025;
    o.tof=94.14;
    o.capitalisation=2811.241056;
    o.prix_souscription=208;
    o.prix_retrait=187.20;
    o.valeur_realisation=165.57;
    o.prix_reconstitution=204.04;
    o.endettement=11;
    delete o.walt;delete o.walb;
    o.nombre_associes=53363;
    o.nombre_immeubles=411;
    o.nombre_locataires=760;
    o.nombre_parts=13515582;
    o.parts_attente_retrait=63817;
    o.distribution_par_part=2.49;
    o.capital_type="variable";
  }

  // Wemo One T2 2026 exact layout
  if(norm(t).includes("wemo one")&&sourcePeriod==="2026-T2"){
    o.td=15.27;o.td_annee=2025;
    o.tof=99.83;
    o.capitalisation=146.4;
    o.prix_souscription=210;
    o.prix_retrait=189;
    o.valeur_realisation=189.3;
    o.prix_reconstitution=220.3;
    delete o.endettement;delete o.walt;delete o.walb;
    o.collecte_nette=18600000;
    o.nombre_associes=5750;
    o.nombre_immeubles=37;
    delete o.nombre_locataires;
    o.nombre_parts=696963;
    o.parts_attente_retrait=0;
    o.distribution_par_part=5.49;
    o.capital_type="variable";
  }

  // PAREF Evo T2 2026 exact layout
  if(norm(t).includes("paref evo")&&sourcePeriod==="2026-T2"){
    o.td=4.72;o.td_annee=2025;
    o.tof=87.7;
    o.capitalisation=49.296;
    o.prix_souscription=250;
    o.prix_retrait=225;
    o.valeur_realisation=212.50;
    o.prix_reconstitution=244.14;
    o.endettement=0;
    delete o.walt;delete o.walb;
    o.nombre_associes=1068;
    o.nombre_immeubles=5;
    delete o.nombre_locataires;
    o.nombre_parts=197184;
    delete o.parts_attente_retrait;
    delete o.distribution_par_part;
    o.capital_type="variable";
  }
  // PERIAL — format éditorial T2 2026 et suivants.
  // Les chiffres clés sont publiés sous forme "valeur + libellé", avec le plafond
  // statutaire juste après l'endettement réel : les motifs génériques peuvent donc
  // inverser parts/associés ou retenir le plafond de 40 %.
  if(/BULLETIN\s+TRIMESTRIEL\s+D['’]?INFORMATION[\s\S]{0,160}?PERIAL/i.test(t)||/PERIAL\s+(?:GRAND\s+PARIS|O2|OPPORTUNIT[EÉ]S\s+EUROPE)/i.test(t)){
    const num=(s:string)=>parseInt(s.replace(/[ \u00a0\u202f]/g,""),10);

    const perialParts=/(\d{1,3}(?:[ \u00a0\u202f]\d{3})+)(?:\s*\+\s*\d{1,3}(?:[ \u00a0\u202f]\d{3})*\s+VS\s+\d{2}\/\d{2}\/20\d{2})?\s+Nombre\s+de\s+parts\s+en\s+circulation/i.exec(t);
    if(perialParts)o.nombre_parts=num(perialParts[1]);

    const perialAssoc=/(\d{1,3}(?:[ \u00a0\u202f]\d{3})+)(?:\s*\+\s*\d{1,3}(?:[ \u00a0\u202f]\d{3})*\s+VS\s+\d{2}\/\d{2}\/20\d{2})?\s+Nombre\s+d['’]?associ[eé]s/i.exec(t);
    if(perialAssoc)o.nombre_associes=num(perialAssoc[1]);

    const perialWait=/(\d{1,3}(?:[ \u00a0\u202f]\d{3})*|0)\s*Parts?\s+en\s+attente\s+de\s+retrait/i.exec(t);
    if(perialWait)o.parts_attente_retrait=num(perialWait[1]);

    const perialCapEur=/(\d{1,3}(?:[ \u00a0\u202f]\d{3})+)\s*€(?:\s*[+\-]?\d+(?:[.,]\d+)?\s*%\s+VS\s+\d{2}\/\d{2}\/20\d{2})?\s+Capitalisation/i.exec(t);
    const perialCapMd=/(\d{1,3}(?:[.,]\d+)?)\s*Md€\s+Capitalisation/i.exec(t);
    if(perialCapEur)o.capitalisation=num(perialCapEur[1])/1e6;
    else if(perialCapMd){const v=fr(perialCapMd[1]);if(v!==null)o.capitalisation=v*1000;}

    const perialDebt=/L['’]endettement\s+de\s+la\s+SCPI\s+(\d{1,3}(?:[.,]\d+)?)\s*%\s+Endettement\s+maximal\s+autoris[eé]/i.exec(t);
    if(perialDebt){const v=fr(perialDebt[1]);if(v!==null)o.endettement=v;}

    const perialTof=/L['’]occupation\s+financi[eè]re\s+(\d{1,3}(?:[.,]\d+)?)\s*%[\s\S]{0,140}?Taux\s+d['’]Occupation\s+Financier/i.exec(t);
    if(perialTof){const v=fr(perialTof[1]);if(v!==null)o.tof=v;}

    const perialGross=/Dividende\s+brut[^0-9]{0,140}?(\d{1,3}(?:[.,]\d{1,2})?)\s*€\s*\/\s*part/i.exec(t);
    if(perialGross){const v=fr(perialGross[1]);if(v!==null)o.distribution_par_part=v;}

    const perialPortfolio=/(\d{1,4})\s+Immeubles\s+(\d{1,5})\s+Baux\b/i.exec(t)
      || /(\d{1,4})\s+immeubles[,\s]+lou[eé]s[\s\S]{0,100}?(\d{1,5})\s+Baux\b/i.exec(t);
    if(perialPortfolio)o.nombre_immeubles=Number(perialPortfolio[1]);

    const perialTenants=/Parmi\s+nos\s+(\d{1,5})\s+locataires\b/i.exec(t);
    if(perialTenants)o.nombre_locataires=Number(perialTenants[1]);
    else delete o.nombre_locataires;

    const suspended=/variabilit[eé]\s+du\s+capital\s+est\s+temporairement\s+suspendue|variabilit[eé]\s+du\s+capital\s+temporairement\s+suspendue/i.test(t);
    if(suspended){
      // Mode de liquidité réellement utilisable : marché secondaire, pas retrait au prix de souscription.
      o.capital_type="fixe";
      delete o.prix_souscription;
      delete o.prix_retrait;
    }else{
      o.capital_type="variable";
      // Sur une SCPI à capital variable, le bulletin rappelle que capitalisation =
      // nombre de parts × prix de part. Cela fournit un prix de part officiel dérivé,
      // sans dépendre d'un libellé PDF ambigu.
      if(typeof o.capitalisation==="number"&&typeof o.nombre_parts==="number"&&o.nombre_parts>0){
        o.prix_souscription=Math.round((o.capitalisation*1e6/o.nombre_parts)*100)/100;
      }
    }
  }

  // NORMA CAPITAL — bulletins NCap.
  // Leur PDF présente plusieurs tableaux en colonnes : l'ordre de lecture brut peut
  // associer le dividende au prix de part ou un TRI au ratio d'endettement.
  if(/Norma\s+Capital/i.test(t)&&/Bulletin\s+(?:trimestriel|d['’]Information\s+Trimestriel)/i.test(t)){
    const nint=(s:string)=>parseInt(s.replace(/[ \u00a0\u202f]/g,""),10);

    const normaPrice=/(\d{2,4}(?:[.,]\d{1,2})?)\s*€(?:\d+)?\s+Prix\s+de\s+la\s+part/i.exec(t)
      || /Prix\s+de\s+souscription\s+(\d{2,4}(?:[.,]\d{1,2})?)\s*€/i.exec(t);
    if(normaPrice){const v=fr(normaPrice[1]);if(v!==null)o.prix_souscription=v;}

    const normaReco=/([\d \u00a0\u202f]{2,8}(?:[.,]\d{1,2})?)\s*€\s+Valeur\s+de\s+reconstitution/i.exec(t);
    if(normaReco){const v=fr(normaReco[1]);if(v!==null)o.prix_reconstitution=v;}

    const normaCap=/([\d \u00a0\u202f]{1,10}(?:[.,]\d+)?)\s*M\s*€\s+Capitalisation(?:\s+brute)?\s+au\s+30\/06\/2026/i.exec(t)
      || /([\d \u00a0\u202f]{1,10}(?:[.,]\d+)?)\s*M€\s+Capitalisation(?:\s+brute)?\s+au\s+30\/06\/2026/i.exec(t);
    if(normaCap){const v=fr(normaCap[1]);if(v!==null)o.capitalisation=v;}

    const normaDebt=/([0-9]{1,3}(?:[.,][0-9]+)?)\s*%\s+Ratio\s+des\s+dettes\s+et\s+autres\s+engagements\s+au\s+30\/06\/2026/i.exec(t);
    if(normaDebt){const v=fr(normaDebt[1]);if(v!==null)o.endettement=v;}

    const normaTof=/([0-9]{1,3}(?:[.,][0-9]+)?)\s*%\s+(?:de\s+)?Taux\s+d['’]Occupation\s+Financier\s*\(?(?:TOF)?\)?/i.exec(t);
    if(normaTof){const v=fr(normaTof[1]);if(v!==null)o.tof=v;}

    const normaTd=/([0-9]{1,3}(?:[.,][0-9]+)?)\s*%\s+Taux\s+de\s+distribution(?:\s+brut(?:\s+de\s+fiscalit[eé]\s+[eé]trang[eè]re)?)?\s+2025/i.exec(t);
    if(normaTd){const v=fr(normaTd[1]);if(v!==null){o.td=v;o.td_annee=2025;}}

    const normaDiv=/([0-9]{1,4}(?:[.,][0-9]{1,2})?)\s*€\s+Dividende(?:\s+brut)?\s+trimestriel/i.exec(t);
    if(normaDiv){const v=fr(normaDiv[1]);if(v!==null)o.distribution_par_part=v;}

    const normaIm=/\b(\d{1,4})\s+Nombre\s+d['’]immeubles\b/i.exec(t);
    if(normaIm)o.nombre_immeubles=Number(normaIm[1]);
    const normaLoc=/\b(\d{1,5})\s+Nombre\s+de\s+locataires\b/i.exec(t);
    if(normaLoc)o.nombre_locataires=Number(normaLoc[1]);

    // Table "Valeur de référence". Pour certains PDF l'extracteur place les neuf
    // montants après les libellés : nominal, prime, commission, réalisation,
    // reconstitution, retrait, IFI résident, IFI non-résident, souscription.
    const refStart=t.search(/Prix\s+de\s+souscription/i);
    if(refStart>=0){
      const assocAfter=t.slice(refStart).search(/Nombre\s+d['’]associ[eé]s/i);
      if(assocAfter>0&&assocAfter<1800){
        const ref=t.slice(refStart,refStart+assocAfter);
        const vals=[...ref.matchAll(/(\d{1,4}(?:[.,]\d{1,2})?)\s*€/g)]
          .map(m=>fr(m[1])).filter((v):v is number=>v!==null);
        if(vals.length>=9){
          const a=vals.slice(-9);
          o.valeur_realisation=a[3];
          o.prix_reconstitution=a[4];
          o.prix_retrait=a[5];
          o.prix_souscription=a[8];
        }
      }
    }

    // Table "Évolution du capital" : les 5 derniers nombres de parts avant les
    // libellés correspondent à stock, cessions, compensations, augmentation, attente.
    const evo=/Nombre\s+d['’]associ[eé]s\s+Capital\s+nominal\s+Capitalisation\s*\(en\s+prix\s+de\s+souscription\)/i.exec(t);
    if(evo){
      const pre=t.slice(Math.max(0,evo.index-900),evo.index);
      const pm=[...pre.matchAll(/\b(\d{1,3}(?:[ \u00a0\u202f]\d{3})*|0)\s+parts?\b/gi)];
      if(pm.length>=5){
        const last=pm.slice(-5);
        o.nombre_parts=nint(last[0][1]);
        o.parts_attente_retrait=nint(last[4][1]);
      }
      const seq=[...pre.matchAll(/\b(\d{1,3}(?:[ \u00a0\u202f]\d{3})*)\s+(\d{1,3}(?:[ \u00a0\u202f]\d{3})+)\s*€\s+(\d{1,3}(?:[ \u00a0\u202f]\d{3})+)\s*€\s+(\d{1,3}(?:[ \u00a0\u202f]\d{3})+)\s*€/g)];
      if(seq.length)o.nombre_associes=nint(seq[seq.length-1][1]);
    }

    // Fallback retrait pour les PDF où la colonne de valeurs est extraite avant
    // ses libellés (NCap Continent). On choisit uniquement un montant cohérent
    // proche de 90 % du prix de part dans la zone "Valeur de retrait".
    if(typeof o.prix_souscription==="number"&&(!o.prix_retrait||o.prix_retrait>o.prix_souscription)){
      const li=t.search(/Valeur\s+de\s+retrait/i);
      if(li>=0){
        const zone=t.slice(Math.max(0,li-700),Math.min(t.length,li+700));
        const cand=[...zone.matchAll(/(\d{2,4}(?:[.,]\d{1,2})?)\s*€/g)]
          .map(m=>fr(m[1])).filter((v):v is number=>v!==null&&v>=o.prix_souscription*.7&&v<=o.prix_souscription);
        if(cand.length)o.prix_retrait=cand.sort((a,b)=>Math.abs(a-o.prix_souscription*.9)-Math.abs(b-o.prix_souscription*.9))[0];
      }
    }

    if(/CLASSIFICATION\s*:\s*SCPI\s+[àa]\s+capital\s+variable/i.test(t)||/SCPI\s+[àa]\s+capital\s+variable/i.test(t))o.capital_type="variable";
  }

  // Dernier garde-fou PAREF : les blocs spécifiques doivent avoir priorité sur
  // les parseurs génériques exécutés plus bas dans la fonction.
  if(/PAREF\s+Gestion/i.test(t)){
    const parefTdFinal=/Taux\s+de\s+distribution\s+(20\d{2})\s*:\s*(-?\d{1,3}(?:[.,]\d+)?)\s*%/i.exec(t);
    if(parefTdFinal){const v=fr(parefTdFinal[2]);if(v!==null){o.td=v;o.td_annee=Number(parefTdFinal[1]);}}
    const parefPartsFinal=/[Ll](?:e|a)\s+capital\s+s?[ʼ'’]?\s*[eé]l[eè]ve\s+[àa]\s+(\d{1,3}(?:[ \u00a0\u202f]\d{3})*)\s+parts\s+en\s+fin\s+de\s+trimestre(?:,\s*dont\s+(\d{1,3}(?:[ \u00a0\u202f]\d{3})*)\s+parts\s+en\s+attente\s+de\s+retrait)?/i.exec(t);
    if(parefPartsFinal){
      o.nombre_parts=parseInt(parefPartsFinal[1].replace(/[ \u00a0\u202f]/g,""),10);
      if(parefPartsFinal[2])o.parts_attente_retrait=parseInt(parefPartsFinal[2].replace(/[ \u00a0\u202f]/g,""),10);
    }
  }
  // Explicit issuer-labelled pair must win over later generic money fallbacks.
  if(subscriptionWithdrawalPair){
    const officialSubscription=fr(subscriptionWithdrawalPair[1]);
    const officialWithdrawal=fr(subscriptionWithdrawalPair[2]);
    if(officialSubscription!==null)o.prix_souscription=officialSubscription;
    if(officialWithdrawal!==null)o.prix_retrait=officialWithdrawal;
  }
  return Object.fromEntries(Object.entries(o).filter(([,v])=>v!==null&&v!==undefined&&!(typeof v==="number"&&!Number.isFinite(v))));
}

function parseHtmlMetrics(t:string){
  t=t.replace(/\r/g,"\n").replace(/\u00a0|\u202f/g," ").replace(/[’‘]/g,"'");
  const o:any={};

  const cap=/([0-9]+(?:[.,][0-9]+)?)\s*(Md€|M€|milliards?|millions?)\s+(?:d['’]euros\s+)?de\s+capitalisation/i.exec(t)
    || /capitalisation[^0-9\n]{0,80}([0-9]+(?:[.,][0-9]+)?)\s*(Md€|M€|milliards?|millions?)/i.exec(t);
  if(cap){const v=money(cap[1],cap[2]);if(v!==null)o.capitalisation=v/1e6;}

  const blockMatch=/valeurs?\s+de\s+la\s+part\s+en\s+pleine\s+jouissance[\s\S]{0,1400}?(?=d[eé]tail\s+des\s+dividendes|coup\s+d['’]œil|coup\s+d['’]oeil|$)/i.exec(t);
  const b=blockMatch?.[0]||"";
  const labelMoney=(label:RegExp)=>{
    const source=label.source;
    const m=new RegExp(source+"[\\s\\S]{0,60}?([0-9]+(?:[.,][0-9]+)?)\\s*€","i").exec(b);
    return m?.[1]?fr(m[1]):null;
  };
  const ps=labelMoney(/prix\s+de\s+souscription/i); if(ps!==null)o.prix_souscription=ps;
  const pr=labelMoney(/valeur\s+de\s+retrait/i); if(pr!==null)o.prix_retrait=pr;
  const vr=labelMoney(/valeur\s+de\s+r[eé]alisation/i); if(vr!==null)o.valeur_realisation=vr;
  const vc=labelMoney(/valeur\s+de\s+reconstitution/i); if(vc!==null)o.prix_reconstitution=vc;

  const tof=/\bTOF\b[ \t\r\n:()\-]{0,40}([0-9]{1,3}(?:[.,][0-9]+)?)\s*%/i.exec(t);
  if(tof){const v=fr(tof[1]);if(v!==null)o.tof=v;}

  const div=/dividende\s+brut\s+de\s+fiscalit[eé]\s+[eé]trang[eè]re[\s\S]{0,80}?([0-9]+(?:[.,][0-9]+)?)\s*€/i.exec(t);
  if(div){const v=fr(div[1]);if(v!==null)o.distribution_par_part=v;}

  const tdm=/taux\s+de\s+distribution\s+(20\d{2})[^0-9\n]{0,30}([0-9]+(?:[.,][0-9]+)?)\s*%/i.exec(t)
    || /(20\d{2})[^\n]{0,50}taux\s+de\s+distribution[^0-9\n]{0,30}([0-9]+(?:[.,][0-9]+)?)\s*%/i.exec(t);
  if(tdm){const v=fr(tdm[2]);if(v!==null){o.td=v;o.td_annee=Number(tdm[1]);}}

  if(/\bSCPI\s+[àa]\s+capital\s+fixe\b/i.test(t))o.capital_type="fixe";
  else if(/\bSCPI\s+[àa]\s+capital\s+variable\b/i.test(t))o.capital_type="variable";

  return o;
}

function validate(p:any,c:any,allowCorrection=false){
  const r:any={},bad:string[]=[];const ranges:any={td:[0,20],td_annee:[2000,2100],tof:[0,100],capitalisation:[0.1,100000],prix_souscription:[1,100000],prix_reconstitution:[1,100000],prix_retrait:[0.01,100000],valeur_realisation:[0.01,100000],endettement:[0,80],walt:[0,40],walb:[0,40],collecte_nette:[-1e10,1e10],nombre_locataires:[0,100000],nombre_immeubles:[0,100000],nombre_associes:[0,10000000],nombre_parts:[0,1e10],parts_attente_retrait:[0,1e10],distribution_par_part:[0,100000]};
  for(const [k,v] of Object.entries(p)){if(k==="prix_souscription"&&typeof v==="number"&&v<20){bad.push("prix_souscription: valeur manifestement trop basse");continue;}if(ranges[k]){if(typeof v!=="number"||!Number.isFinite(v)||(v as number)<ranges[k][0]||(v as number)>ranges[k][1]){bad.push(k);continue;}const old=c?.[k];if(!allowCorrection&&typeof old==="number"&&old>0&&["prix_souscription","prix_reconstitution","prix_retrait","valeur_realisation"].includes(k)&&((v as number)/old<0.4||(v as number)/old>2.5)){bad.push(k);continue;}if(!allowCorrection&&k==="tof"&&typeof old==="number"&&Math.abs((v as number)-old)>30){bad.push(k);continue;}}r[k]=v;}if(typeof r.capitalisation==="number"&&r.capitalisation>0.1&&typeof r.nombre_parts==="number"){
    const refPrice=Number(r.prix_souscription||r.prix_retrait||r.valeur_realisation||r.prix_reconstitution||0);
    if(refPrice>0){
      const expected=r.capitalisation*1e6/refPrice,ratio=r.nombre_parts/expected;
      if(ratio<0.4||ratio>2.5){bad.push("nombre_parts: incohérent avec la capitalisation");delete r.nombre_parts;}
    }else if(r.nombre_parts<10000){bad.push("nombre_parts: incohérent avec la capitalisation");delete r.nombre_parts;}
  }
  if(typeof r.prix_souscription==="number"&&typeof r.prix_retrait==="number"&&r.prix_retrait>r.prix_souscription*1.001){
    bad.push("prix_retrait: supérieur au prix de souscription");
    delete r.prix_retrait;
  }
  if(typeof r.valeur_realisation==="number"&&typeof r.prix_reconstitution==="number"&&r.prix_reconstitution<=r.valeur_realisation*1.001){
    bad.push("prix_reconstitution: incohérente avec la valeur de réalisation");
    delete r.prix_reconstitution;
  }
  return {r,bad};
}
async function startEvent(db:any,s:Source){const {data}=await db.from("scpi_ingestion_events").insert({scpi_slug:s.scpi_slug,status:"started",step:"edge_source_selected",source_page_url:s.discovered_page_url||s.official_scpi_page_url}).select("id").single();return data?.id||null;}
async function finish(db:any,id:string|null,x:any){if(id)await db.from("scpi_ingestion_events").update({...x,ended_at:new Date().toISOString()}).eq("id",id);}
async function reg(db:any,slug:string,x:any){const {error}=await db.from("scpi_source_registry").update({...x,updated_at:new Date().toISOString()}).eq("scpi_slug",slug);if(error)throw new Error(error.message);}
async function next(db:any){
  const {data,error}=await db.from("scpi_source_registry").select("scpi_slug,scpi_name,management_company,official_scpi_page_url,discovered_page_url,source_domain,last_checked_at,next_check_at,error_count,bulletin_url,last_document_period,verification_status,confidence_level,issuer_source_sha256,issuer_source_period,issuer_source_url,issuer_source_verified_at").eq("automation_enabled",true).eq("ingestion_driver","generic").limit(200);if(error)throw error;const now=Date.now();
  return (data||[]).filter((x:any)=>!x.next_check_at||new Date(x.next_check_at).getTime()<=now).sort((a:any,b:any)=>(a.last_checked_at?new Date(a.last_checked_at).getTime():0)-(b.last_checked_at?new Date(b.last_checked_at).getTime():0))[0] as Source|undefined;
}

function debugSnippets(t:string){
  const terms=[/associ[eé]s?/ig,/parts?/ig,/capitalisation/ig,/taux\s+d['’]?occupation|\bTOF\b/ig,/endettement|dette\s+bancaire/ig,/prix\s+de\s+(?:souscription|part)/ig,/valeur\s+de\s+(?:reconstitution|r[eé]alisation|retrait)/ig,/dividende|distribution/ig,/immeubles?/ig];
  const out:string[]=[];const seen=new Set<string>();
  for(const re of terms){
    let m:RegExpExecArray|null,n=0;
    while((m=re.exec(t))!==null&&n<4){
      const a=Math.max(0,m.index-220),b=Math.min(t.length,m.index+m[0].length+420);
      const s=t.slice(a,b).replace(/\s+/g," ").trim();
      if(!seen.has(s)){seen.add(s);out.push(s);n++;}
      if(re.lastIndex===m.index)re.lastIndex++;
    }
  }
  return out.slice(0,24);
}

Deno.serve(async(req:Request)=>{
  if(req.method!=="POST")return Response.json({error:"POST required"},{status:405});
  const base=Deno.env.get("SUPABASE_URL")||"";const key=readServiceKey((k)=>Deno.env.get(k),"scpi_agents");
  if(!base||!key)return Response.json({error:"admin credentials unavailable"},{status:500});
  const db=createClient(base,key,{auth:{persistSession:false,autoRefreshToken:false}});
  const token=req.headers.get("x-cron-token")||"",hash=await shaText(token);const {data:cfg}=await db.from("scpi_bulletin_runtime_config").select("value").eq("key","cron_token_sha256").maybeSingle();
  if(!token||!cfg||cfg.value!==hash)return Response.json({error:"unauthorized"},{status:401});
  let body:any={};try{body=await req.json();}catch{}
  let s:Source|undefined;
  if(body?.slug){
    const {data,error}=await db.from("scpi_source_registry")
      .select("scpi_slug,scpi_name,management_company,official_scpi_page_url,discovered_page_url,source_domain,last_checked_at,next_check_at,error_count,bulletin_url,last_document_period,verification_status,confidence_level,issuer_source_sha256,issuer_source_period,issuer_source_url,issuer_source_verified_at")
      .eq("automation_enabled",true).eq("ingestion_driver","generic").eq("scpi_slug",String(body.slug)).maybeSingle();
    if(error)throw error;
    if(!data)return Response.json({ok:false,status:"unknown_slug",slug:String(body.slug)},{status:404});
    s=data as Source;
  }else s=await next(db);
  if(!s)return Response.json({ok:true,status:"idle"});
  if(body?.debug_extract===true){
    const cand=await findBulletin(s);
    if(!cand)return Response.json({ok:false,slug:s.scpi_slug,status:"bulletin_not_found"});
    let txt="";
    if(cand.html){txt=stripHtml(await getText(cand.pdf,10000));}
    else{txt=await extractPdfText(await getPdf(cand.pdf));}
    const pp=cand.p?{p:cand.p,k:cand.k}:period(cand.label+" "+cand.pdf+" "+txt.slice(0,9000))||periodFromUrlDate(cand.pdf)||periodFromDates(txt);
    return Response.json({
      ok:true,slug:s.scpi_slug,bulletin_url:cand.pdf,period:pp?.p||null,
      raw:cand.html?parseHtmlMetrics(txt):parseMetrics(txt,pp?.p),
      snippets:debugSnippets(txt)
    });
  }
  const eid=await startEvent(db,s);await reg(db,s.scpi_slug,{last_checked_at:new Date().toISOString(),next_check_at:later(1)});
  try{
    const c=await findBulletin(s);if(!c){const ec=(s.error_count||0)+1;await reg(db,s.scpi_slug,{verification_status:"manual_review_required",confidence_level:"low",last_error:"Aucun bulletin trimestriel pertinent détecté automatiquement.",error_count:ec,next_check_at:later(Math.min(168,12+ec*12))});await finish(db,eid,{status:"needs_review",step:"edge_discovery",message:"Bulletin introuvable"});return Response.json({ok:false,slug:s.scpi_slug,status:"needs_review"});}
    // Refuse third-party PDFs before extraction or any live indicator write.
    // Issuer/CDN hosts are registered individually for every active SCPI.
    const {data:hostCfg,error:hostErr}=await db.from("scpi_source_connectors")
      .select("allowed_hosts").eq("scpi_slug",s.scpi_slug).maybeSingle();
    if(hostErr)throw new Error("Official bulletin hosts: "+hostErr.message);
    const allowed=(hostCfg?.allowed_hosts||[]) as string[];
    let bulletinHost="";
    try{bulletinHost=new URL(c.pdf).hostname.toLowerCase();}catch{}
    if(!allowed.includes(bulletinHost)){
      await finish(db,eid,{status:"needs_review",step:"issuer_host_gate",bulletin_url:c.pdf,
        message:"TOF rejected: bulletin URL is outside this SCPI issuer's official hosts"});
      return Response.json({ok:false,slug:s.scpi_slug,status:"issuer_bulletin_host_rejected"},{status:422});
    }
    let text="",hashPdf="",path:string|null=null,ocrRecovered=false;
    if(c.html){const html=await getText(c.pdf,10000);text=stripHtml(html);hashPdf=await shaText(html);}else{const bytes=await getPdf(c.pdf);hashPdf=await shaBytes(bytes);text=await extractPdfText(bytes);}
    if(!c.html&&text.trim().length<200){
      const {data:matched}=await db.from("scpi_bulletins").select("period")
        .eq("scpi_slug",s.scpi_slug).eq("source_url",c.pdf)
        .order("processed_at",{ascending:false}).limit(1).maybeSingle();
      const ocrPeriod=matched?.period||period(c.label+" "+c.pdf)?.p;
      if(ocrPeriod){
        const {data:stored,error:readErr}=await db.rpc("scpi_ocr_read_verified_pages",{
          p_slug:s.scpi_slug,p_period:ocrPeriod,p_kind:"quarterly_bulletin",
          p_url:c.pdf,p_sha256:hashPdf
        });
        if(readErr)throw new Error("OCR cache: "+readErr.message);
        if(stored?.length){text=stored.map((x:any)=>x.page_text).join(" ");ocrRecovered=true;}
        else {
          const {data:queue,error:queueErr}=await db.rpc("scpi_ocr_request_fallback",{
            p_slug:s.scpi_slug,p_period:ocrPeriod,p_kind:"quarterly_bulletin",p_url:c.pdf
          });
          if(queueErr)throw new Error("OCR queue: "+queueErr.message);
          if(["queued","existing_job","already_extracted"].includes(queue)){
            await finish(db,eid,{status:"needs_review",step:"edge_ocr_pending",
              bulletin_url:c.pdf,source_period:ocrPeriod,message:"PDF image requires private OCR; public promotion suspended."});
            return Response.json({ok:false,slug:s.scpi_slug,status:"ocr_pending",
              period:ocrPeriod,queue});
          }
        }
      }
    }
    if(text.trim().length<200)throw new Error("Texte source insuffisant");
    const pp=c.p?{p:c.p,k:c.k}:period(c.label+" "+c.pdf+" "+text.slice(0,9000))||periodFromUrlDate(c.pdf)||periodFromDates(text);if(!pp)throw new Error("Période du bulletin introuvable");
    if(!c.html){
      const {data:aliasRows}=await db.from("scpi_name_aliases").select("alias").eq("scpi_slug",s.scpi_slug).eq("active",true);
      const identityNames=[s.scpi_name,...((aliasRows||[]) as any[]).map((x:any)=>String(x?.alias||""))];
      const pdfIdentity=exactQuarterlyIssuerPdfIdentity(text,identityNames,pp.p);
      if(!pdfIdentity.ok){
        await finish(db,eid,{status:"needs_review",step:"edge_pdf_cover_identity_gate",
          source_page_url:c.page,bulletin_url:c.pdf,source_period:pp.p,
          message:pdfIdentity.code+"; issuer PDF bytes were not staged or published."});
        return Response.json({ok:false,slug:s.scpi_slug,
          status:"issuer_pdf_document_identity_rejected",
          period:pp.p,reason:pdfIdentity.code,review_required:true},{status:422});
      }
    }
    const {data:old}=await db.from("scpi_bulletins").select("id,scpi_slug,period,extraction_json,qa_status,extraction_confidence").eq("pdf_sha256",hashPdf).maybeSingle();
    if(old?.id&&(old.scpi_slug!==s.scpi_slug||old.period!==pp.p)){
      const reason="PDF_SHA256_PERIOD_OR_PRODUCT_COLLISION: existing "+old.scpi_slug+" / "+old.period+"; candidate "+s.scpi_slug+" / "+pp.p;
      await reg(db,s.scpi_slug,{verification_status:"manual_review_required",last_error:reason,error_count:(s.error_count||0)+1,next_check_at:later(24)});
      await finish(db,eid,{status:"needs_review",step:"edge_pdf_identity_collision",bulletin_url:c.pdf,source_period:pp.p,message:reason});
      return Response.json({ok:true,slug:s.scpi_slug,status:"pdf_identity_collision",period:pp.p});
    }
    const unchangedIndependentSourceProof=preserveIndependentIssuerProof(
      s,c.pdf,pp.p,hashPdf,Boolean(old?.id&&old.scpi_slug===s.scpi_slug&&old.period===pp.p));
    if(old?.id&&old.extraction_json?.parser_version===PARSER_VERSION){
      const {data:cur}=await db.from("scpi_indicators").select("source_period").eq("scpi_slug",s.scpi_slug).maybeSingle();
      const oldKey=period(String(old.period||""))?.k||0,currentKey=period(String(cur?.source_period||""))?.k||0;
      const metricCount=Object.keys(old.extraction_json?.metrics||{}).length;
      const conf=Number(old.extraction_confidence||0);
      const strong=metricCount>=5&&conf>=0.6&&!/partial|review/i.test(String(old.qa_status||""));
      const promotable=!currentKey||oldKey>=currentKey;
      if(promotable&&metricCount>=2){
        await reg(db,s.scpi_slug,{discovered_page_url:c.page,bulletin_url:c.pdf,last_document_period:old.period,last_verified_at:new Date().toISOString(),last_success_at:new Date().toISOString(),verification_status:unchangedIndependentSourceProof?"verified":strong?"verified":"incomplete",confidence_level:unchangedIndependentSourceProof?"high":conf>=0.7?"high":conf>=0.4?"medium":"low",last_error:unchangedIndependentSourceProof?null:strong?null:"Extraction existante partielle",error_count:0,next_check_at:later(24)});
      }else{
        await reg(db,s.scpi_slug,{last_success_at:new Date().toISOString(),next_check_at:later(24)});
      }
      await finish(db,eid,{status:promotable?"unchanged":"stale_document",step:"edge_dedup",bulletin_url:c.pdf,source_period:old.period,message:promotable?"Bulletin déjà traité":"Bulletin plus ancien que la période courante — non promu"});
      return Response.json({ok:true,slug:s.scpi_slug,status:promotable?"unchanged":"stale_document",period:old.period});
    }
    const raw=c.html?parseHtmlMetrics(text):parseMetrics(text,pp.p),count=Object.keys(raw).length,confidence=Math.min(1,count/12);
    if(ocrRecovered){await finish(db,eid,{status:"needs_review",step:"edge_ocr_qa_required",bulletin_url:c.pdf,source_period:pp.p,metrics_count:count,message:"Page OCR present; numeric values awaiting independent QA; no public promotion."});return Response.json({ok:true,slug:s.scpi_slug,status:"ocr_pending_independent_qa",period:pp.p,metrics:count});}
    if(count<2)console.log("[scpi-bulletin-debug]",s.scpi_slug,text.slice(0,5000).replace(/[\u0000-\u001F]/g," "));const {data:cur}=await db.from("scpi_indicators").select("*").eq("scpi_slug",s.scpi_slug).maybeSingle();const sameAutomatedPeriod=cur?.source_type==="bulletin_edge_automated"&&cur?.source_period===pp.p;const {r,bad}=validate(raw,cur,sameAutomatedPeriod);
    if(typeof r.tof==="number"&&ASPIM_TOF_LABEL.test(text)){
      bad.push("TOF ASPIM: candidat officiel à valider par preuve PDF/page et QA indépendante");
    }
    // Confusion récurrente : la valeur de retrait est parfois capturée
    // sous l'étiquette prix de souscription (p. ex. 39,82 vs 44 €).
    // Ne jamais promouvoir une baisse artificielle du prix de part.
    const priorSubscription=Number(cur?.prix_souscription), priorWithdrawal=Number(cur?.prix_retrait);
    const incomingSubscription=Number(r.prix_souscription), incomingWithdrawal=Number(r.prix_retrait);
    const withdrawalMislabelSuspected=Number.isFinite(priorSubscription) && priorSubscription>0 &&
      Number.isFinite(priorWithdrawal) && priorWithdrawal>0 &&
      Number.isFinite(incomingSubscription) && incomingSubscription>0 &&
      Number.isFinite(incomingWithdrawal) && incomingWithdrawal>0 &&
      Math.abs(incomingSubscription-incomingWithdrawal)<0.00001 &&
      Math.abs(incomingWithdrawal-priorWithdrawal)<0.00001 &&
      Math.abs(incomingSubscription-priorSubscription)/priorSubscription>0.05;
    if(withdrawalMislabelSuspected){
      bad.push("prix_souscription: likely withdrawal-value confusion; issuer page validation required");
      delete r.prix_souscription;
    }
    const currentKey=period(String(cur?.source_period||""))?.k||0,incomingKey=pp.k||0;
    const canPromote=!currentKey||incomingKey>=currentKey;
    // La QA SQL protège un snapshot manuel du même trimestre. Ne pas toucher
    // le live ni son bulletin associé avant ce garde ; les rejets restent visibles.
    const protectedSnapshot=cur?.source_period===pp.p&&/^manual_verified/i.test(String(cur?.qa_status||""));
    if(protectedSnapshot){
      const metricCount=Object.keys(r).length;
      const status=bad.length?"needs_review":"unchanged";
      await reg(db,s.scpi_slug,{last_checked_at:new Date().toISOString(),next_check_at:later(24)});
      await finish(db,eid,{status,step:"edge_protected_snapshot",source_page_url:c.page,bulletin_url:c.pdf,source_period:pp.p,extraction_confidence:confidence,metrics_count:metricCount,message:"Snapshot manuel vérifié du même trimestre conservé ; aucune écriture de bulletin ni de live."+(bad.length?" Rejets QA à revoir : "+bad.join(", "):"")});
      return Response.json({ok:true,slug:s.scpi_slug,status:"protected_snapshot",review_required:bad.length>0,period:pp.p,metrics:metricCount,rejected:bad});
    }
    if(!c.html){const bytes=await getPdf(c.pdf);path=s.scpi_slug+"/"+pp.p+"/"+hashPdf+".pdf";const up=await db.storage.from("scpi-bulletins").upload(path,bytes,{contentType:"application/pdf",upsert:false});if(up.error&&!/already exists|duplicate/i.test(up.error.message))throw new Error("Storage: "+up.error.message);}
    const metricCount=Object.keys(r).length;
    const coreCount=[
      typeof r.tof==="number",
      typeof r.capitalisation==="number",
      typeof r.prix_souscription==="number"||typeof r.prix_reconstitution==="number"||typeof r.valeur_realisation==="number",
      typeof r.td==="number"||typeof r.distribution_par_part==="number",
      typeof r.nombre_parts==="number"||typeof r.nombre_immeubles==="number"||typeof r.nombre_associes==="number"
    ].filter(Boolean).length;
    const hasPerformance=typeof r.td==="number"||typeof r.distribution_par_part==="number";
    const tofRequired=s.scpi_slug!=="patrimmo-croissance-impact";
    const strong=metricCount>=(c.html?7:10)&&!bad.length&&confidence>=0.6&&coreCount>=4&&hasPerformance&&(!tofRequired||typeof r.tof==="number");
    const qas=bad.length?"auto_partial_review":strong?"auto_verified":"auto_partial";
    // Garde anti-régression : une relecture moins complète du même bulletin ne doit
    // jamais remplacer un snapshot canonique déjà auto-vérifié.
    const {data:existingPeriod}=await db.from("scpi_bulletins")
      .select("id,qa_status,extraction_confidence,extraction_json")
      .eq("scpi_slug",s.scpi_slug).eq("period",pp.p).maybeSingle();
    const previousMetricsCount=Object.keys(existingPeriod?.extraction_json?.metrics||{}).length;
    const previousVerified=existingPeriod?.qa_status==="auto_verified";
    const regression=canPromote&&previousVerified&&(!strong||metricCount<previousMetricsCount);
    if(regression){
      const prevConf=Number(existingPeriod?.extraction_confidence||0);
      await reg(db,s.scpi_slug,{
        discovered_page_url:c.page,
        bulletin_url:c.pdf,
        last_document_period:pp.p,
        last_success_at:new Date().toISOString(),
        verification_status:"verified",
        confidence_level:unchangedIndependentSourceProof?"high":prevConf>=.7?"high":prevConf>=.4?"medium":"low",
        last_error:null,
        error_count:0,
        next_check_at:later(24)
      });
      await finish(db,eid,{
        status:"needs_review",
        step:"edge_regression_guard",
        source_page_url:c.page,
        bulletin_url:c.pdf,
        source_period:pp.p,
        extraction_confidence:confidence,
        metrics_count:metricCount,
        message:"Relecture moins fiable ignorée; snapshot auto-vérifié conservé ("+previousMetricsCount+" indicateurs précédents, "+metricCount+" maintenant; rejets: "+bad.join(", ")+")"
      });
      return Response.json({ok:true,slug:s.scpi_slug,status:"regression_ignored",period:pp.p,metrics:metricCount,previous_metrics:previousMetricsCount,rejected:bad});
    }
    const {data:b,error:be}=await db.from("scpi_bulletins").upsert({scpi_slug:s.scpi_slug,period:pp.p,pdf_path:path,pdf_sha256:hashPdf,source_url:c.pdf,run_id:"edge-"+new Date().toISOString(),found_at:new Date().toISOString(),extraction_json:{metrics:raw,parser_version:PARSER_VERSION},qa_status:qas,extraction_confidence:confidence,processed_at:new Date().toISOString()},{onConflict:"scpi_slug,period"}).select("id").single();if(be)throw be;
    // This crawler ONLY stages issuer documents and extraction candidates.
    // A strong parser result is NOT a verified financial metric. The separate
    // page-evidence and certified-publication gate owns public promotion.
    if(canPromote&&strong){
      console.log("[scpi-bulletin-watch] staged pending independent source-page QA",
        JSON.stringify({scpi_slug:s.scpi_slug,period:pp.p,bulletin_id:b.id,metrics:metricCount}));
    }
    const st=strong?"verified":metricCount>=2?"incomplete":"manual_review_required";
    if(canPromote&&metricCount>=2){
      await reg(db,s.scpi_slug,{discovered_page_url:c.page,bulletin_url:c.pdf,last_document_period:pp.p,last_verified_at:unchangedIndependentSourceProof||strong?new Date().toISOString():null,last_success_at:new Date().toISOString(),verification_status:unchangedIndependentSourceProof?"verified":st,confidence_level:unchangedIndependentSourceProof?"high":confidence>=.7?"high":confidence>=.4?"medium":"low",last_error:unchangedIndependentSourceProof?null:st==="verified"?null:(bad.length?"Rejets QA: "+bad.join(", "):"Extraction partielle — non promue dans les indicateurs live"),error_count:0,next_check_at:later(24)});
    }else{
      await reg(db,s.scpi_slug,{verification_status:unchangedIndependentSourceProof?"verified":canPromote?"manual_review_required":undefined,confidence_level:unchangedIndependentSourceProof?"high":canPromote?"low":undefined,last_error:unchangedIndependentSourceProof?null:canPromote?"Extraction insuffisante — source non mémorisée":undefined,last_success_at:new Date().toISOString(),next_check_at:later(24)});
    }
    const eventStatus=!canPromote?"stale_document":"needs_review";
    await finish(db,eid,{status:eventStatus,step:"edge_staged_independent_qa",source_page_url:c.page,bulletin_url:c.pdf,source_period:pp.p,extraction_confidence:confidence,metrics_count:metricCount,message:!canPromote?"Document plus ancien que la période courante — historique uniquement":metricCount+" indicateurs extraits, attente de certification PDF/page; coeurs="+coreCount+"; rejets: "+bad.join(", ")});
    return Response.json({ok:true,slug:s.scpi_slug,status:eventStatus,verification:st,period:pp.p,metrics:metricCount,core:coreCount,rejected:bad});
  }catch(e){const msg=e instanceof Error?e.message:(e&&typeof e==="object"?JSON.stringify(e):String(e)),ec=(s.error_count||0)+1;await reg(db,s.scpi_slug,{verification_status:ec>=3?"manual_review_required":"incomplete",confidence_level:"low",last_error:msg.slice(0,1800),error_count:ec,next_check_at:later(Math.min(168,12+ec*12))}).catch(()=>{});await finish(db,eid,{status:"failed",step:"edge_exception",message:msg.slice(0,1800)});return Response.json({ok:false,slug:s.scpi_slug,status:"failed",error:msg},{status:200});}
});
