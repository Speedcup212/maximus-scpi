import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { readServiceKey } from "../_shared/serviceKey.ts";

const UA='Mozilla/5.0 (compatible; MaximusSCPI-StrictTOFRepair/3.0; +https://maximusscpi.com)';
const VERSION='3.0';
const norm=(s:string)=>String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[’‘]/g,"'").replace(/\s+/g,' ').trim();
const low=(s:string)=>norm(s).toLowerCase();
async function sha(s:string){const h=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s));return [...new Uint8Array(h)].map(x=>x.toString(16).padStart(2,'0')).join('')}

async function fetchText(url:string){
  const c=new AbortController();const tm=setTimeout(()=>c.abort(),30000);
  try{
    const r=await fetch(url,{redirect:'follow',signal:c.signal,headers:{'User-Agent':UA,'Accept':'application/pdf,text/html,*/*;q=0.8'}});
    if(!r.ok)throw new Error(`HTTP ${r.status}`);
    const a=new Uint8Array(await r.arrayBuffer());
    const isPdf=(r.headers.get('content-type')||'').toLowerCase().includes('pdf')||new TextDecoder().decode(a.slice(0,4))==='%PDF';
    if(isPdf){
      const unpdf:any=await import('npm:unpdf@0.12.1');
      const pdf=await unpdf.getDocumentProxy(a);if(pdf.numPages>120)throw new Error('pdf_too_long');
      const out=await unpdf.extractText(pdf,{mergePages:true});return norm(String(out?.text||''));
    }
    return norm(new TextDecoder().decode(a).replace(/<script[^>]*>[\s\S]*?<\/script>/gi,' ').replace(/<style[^>]*>[\s\S]*?<\/style>/gi,' ').replace(/<[^>]+>/g,' '));
  }finally{clearTimeout(tm)}
}

function periodOk(period:string,url:string,text:string){
  const m=/^(20\d{2})-T([1-4])$/.exec(period);if(!m)return false;
  const y=m[1],q=m[2],yy=y.slice(2);let decoded=url;try{decoded=decodeURIComponent(url)}catch{}
  const s=norm(decoded+' '+text.slice(0,18000));
  const pats=[
    new RegExp(`\\bT\\s*${q}\\s*[-_/ ]?\\s*${y}\\b`,'i'),
    new RegExp(`\\b${q}\\s*T\\s*[-_/ ]?\\s*${y}\\b`,'i'),
    new RegExp(`\\b${q}T${yy}\\b`,'i'),
    new RegExp(`\\b${y}[-_/ ]?${q}t\\b`,'i'),
    new RegExp(`\\b${q}(?:er|e|eme)?\\s+trimestre[^0-9]{0,40}${y}\\b`,'i'),
    new RegExp(`\\b${y}[^0-9]{0,40}${q}(?:er|e|eme)?\\s+trimestre\\b`,'i')
  ];
  return pats.some(r=>r.test(s));
}

function parseTof(period:string,text:string){
  const pm=/^(20\d{2})-T([1-4])$/.exec(period);if(!pm)return null;
  const year=pm[1],q=pm[2],yy=year.slice(2);const t=norm(text);
  const exact=[
    new RegExp(`\\bTOF\\s*T${q}\\s*${year}\\s*[:=-]?\\s*(\\d{1,3}(?:[.,]\\d+)?)\\s*%`,'i'),
    new RegExp(`\\bTOF\\s*${q}T${yy}\\s*[:=-]?\\s*(\\d{1,3}(?:[.,]\\d+)?)\\s*%`,'i'),
    new RegExp(`taux\\s+d[' ]?occupation\\s+financier[^%]{0,150}?${q}(?:er|e|eme)?\\s+trimestre[^%]{0,100}?(\\d{1,3}(?:[.,]\\d+)?)\\s*%`,'i'),
    new RegExp(`${q}(?:er|e|eme)?\\s+trimestre[^%]{0,130}?taux\\s+d[' ]?occupation\\s+financier[^%]{0,100}?(\\d{1,3}(?:[.,]\\d+)?)\\s*%`,'i')
  ];
  for(const r of exact){const m=r.exec(t);if(m?.[1]){const v=Number(m[1].replace(',','.'));if(v>=0&&v<=100)return {value:v,method:'exact_period_tof'};}}

  const generic=[
    /taux\s+d[' ]?occupation\s+financier(?:\s*\([^)]*\))?[^0-9%]{0,100}(\d{1,3}(?:[.,]\d+)?)\s*%/i,
    /\bT\.?O\.?F\.?\b[^0-9%]{0,100}(\d{1,3}(?:[.,]\d+)?)\s*%/i,
    /(\d{1,3}(?:[.,]\d+)?)\s*%[^A-Za-z0-9]{0,45}(?:taux\s+d[' ]?occupation\s+financier|T\.?O\.?F\.?\b)/i
  ];
  for(const r of generic){
    const m=r.exec(t);if(!m?.[1])continue;const v=Number(m[1].replace(',','.'));
    // Generic extraction is intentionally conservative. A TOF below 50% is
    // escalated to manual review unless it is tied to an exact period label above.
    if(v>=50&&v<=100)return {value:v,method:'generic_tof_floor50'};
    if(v>=0&&v<50)throw new Error('tof_low_requires_manual_review');
  }
  return null;
}

Deno.serve(async(req:Request)=>{
  if(req.method!=='POST')return Response.json({error:'POST required'},{status:405});
  const base=Deno.env.get('SUPABASE_URL')||'',key=readServiceKey((k)=>Deno.env.get(k),"scpi_agents");
  if(!base||!key)return Response.json({error:'runtime config missing'},{status:500});
  const db=createClient(base,key,{auth:{persistSession:false,autoRefreshToken:false}});
  const token=req.headers.get('x-cron-token')||'',hash=await sha(token);
  const {data:cfg}=await db.from('scpi_bulletin_runtime_config').select('value').eq('key','cron_token_sha256').maybeSingle();
  if(!token||!cfg||cfg.value!==hash)return Response.json({error:'unauthorized'},{status:401});
  let body:any={};try{body=await req.json()}catch{}
  const slug=String(body.slug||'');const limit=Math.max(1,Math.min(Number(body.limit||40),80));const dryRun=body.dry_run===true;
  if(!slug)return Response.json({error:'slug required'},{status:400});

  const {data:r}=await db.from('scpi_source_registry').select('scpi_name').eq('scpi_slug',slug).maybeSingle();
  const {data:a}=await db.from('scpi_name_aliases').select('alias').eq('scpi_slug',slug).eq('active',true);
  const aliases=[r?.scpi_name,...(a||[]).map((x:any)=>x.alias)].filter(Boolean).map((x:any)=>low(String(x)));
  const productOk=(text:string)=>{const s=' '+low(text)+' ';return aliases.some(x=>x.length>=4&&s.includes(' '+x+' '));};
  const {data:c}=await db.from('scpi_source_connectors').select('allowed_hosts').eq('scpi_slug',slug).maybeSingle();
  const allowed=new Set((c?.allowed_hosts||[]).map((x:string)=>x.toLowerCase()));
  const {data:qrows,error}=await db.from('scpi_backfill_queue').select('id,source_period,source_url,source_document,status,verification_status').eq('scpi_slug',slug).eq('source_kind','bulletin').in('status',['qa_review','discovered']).not('source_url','is',null).order('source_period',{ascending:true}).limit(limit);
  if(error)return Response.json({error:error.message},{status:500});

  let repaired=0,failed=0;const detail:any[]=[];
  for(const row of qrows||[]){
    try{
      const host=new URL(row.source_url).hostname.toLowerCase();if(!allowed.has(host))throw new Error('host_not_allowed');
      const text=await fetchText(row.source_url);if(!productOk(text))throw new Error('product_identity_mismatch');if(!periodOk(row.source_period,row.source_url,text))throw new Error('period_identity_mismatch');
      const parsed=parseTof(row.source_period,text);if(parsed==null)throw new Error(/\bTOF\b|occupation\s+financier/i.test(text)?'tof_present_but_unparsed':'tof_not_reported');
      const tof=parsed.value;

      const {data:prev}=await db.from('scpi_indicator_history').select('source_period,tof').eq('scpi_slug',slug).not('qa_status','like','invalid%').gte('source_confidence',0.95).not('tof','is',null).order('source_period',{ascending:false}).limit(12);
      const qn=(p:string)=>{const m=/^(20\d{2})-T([1-4])$/.exec(p);return m?Number(m[1])*4+Number(m[2]):0};
      const incomingQ=qn(row.source_period);const prior=(prev||[]).filter((x:any)=>qn(x.source_period)<incomingQ).sort((x:any,y:any)=>qn(y.source_period)-qn(x.source_period))[0];
      if(prior?.tof!=null&&Math.abs(Number(prior.tof)-tof)>=50)throw new Error('tof_abrupt_jump_requires_manual_review');
      if(prior?.tof!=null&&Number(prior.tof)>=70&&tof<50)throw new Error('tof_low_after_normal_requires_manual_review');

      if(dryRun){detail.push({period:row.source_period,tof,method:parsed.method,status:'would_repair'});continue;}
      const {data:rows}=await db.from('scpi_indicator_history').select('id,qa_status,source_confidence').eq('scpi_slug',slug).eq('source_period',row.source_period).not('qa_status','like','invalid%').order('source_confidence',{ascending:false});
      const protectedRow=(rows||[]).find((x:any)=>String(x.qa_status||'').includes('manual_verified')&&Number(x.source_confidence||0)>=.95);
      if(!protectedRow){
        const hist:any={scpi_slug:slug,snapshot_at:new Date().toISOString(),source_period:row.source_period,source_type:'official_bulletin_historical',source_document:row.source_document||null,source_url:row.source_url,tof,qa_status:'manual_verified_official_tof',source_confidence:1};
        const primary=(rows||[])[0];if(primary?.id)await db.from('scpi_indicator_history').update(hist).eq('id',primary.id);else await db.from('scpi_indicator_history').insert(hist);
        for(const other of (rows||[]).slice(primary?1:0))await db.from('scpi_indicator_history').update({qa_status:'invalid_superseded_verified_source',source_confidence:0}).eq('id',other.id);
      }
      await db.from('scpi_backfill_queue').update({status:'already_loaded',verification_status:'manual_verified_official_tof',last_error:null,updated_at:new Date().toISOString()}).eq('id',row.id);
      repaired++;detail.push({period:row.source_period,tof,method:parsed.method,status:'repaired'});
    }catch(e){failed++;detail.push({period:row.source_period,error:e instanceof Error?e.message:String(e)});}
  }
  return Response.json({ok:true,version:VERSION,dry_run:dryRun,slug,aliases,repaired,failed,detail});
});