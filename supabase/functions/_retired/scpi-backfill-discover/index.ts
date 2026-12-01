import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const UA='Mozilla/5.0 (compatible; MaximusSCPI-Backfill/1.0; +https://maximusscpi.com)';
const flat=(s:string)=>String(s||'').normalize('NFD').replace(/[̀-ͯ]/g,'').replace(/\s+/g,' ').trim();
function periodFrom(s:string){const x=flat(s).toLowerCase();let m=/(?:t|q)\s*([1-4])\s*[-–_]?\s*(20\d{2})/.exec(x)||/([1-4])(?:er|e|eme|ème)?\s*trimestre\s*[-–_]?\s*(20\d{2})/.exec(x);if(m)return `${m[2]}-T${m[1]}`;m=/(20\d{2})\s*[-–_]?\s*(?:t|q)\s*([1-4])/.exec(x);if(m)return `${m[1]}-T${m[2]}`;m=/(?:s|semestre)\s*([12])\s*[-–_]?\s*(20\d{2})/.exec(x)||/([12])(?:er|e|eme|ème)?\s*semestre\s*[-–_]?\s*(20\d{2})/.exec(x);if(m)return `${m[2]}-T${m[1]==='1'?'2':'4'}`;return null;}
Deno.serve(async(req:Request)=>{
 if(req.method!=='POST')return Response.json({error:'POST required'},{status:405});
 const auth=req.headers.get('authorization')||''; if(!auth)return Response.json({error:'authorization required'},{status:401});
 const base=Deno.env.get('SUPABASE_URL')||'',anon=Deno.env.get('SUPABASE_ANON_KEY')||''; if(!base||!anon)return Response.json({error:'runtime config missing'},{status:500});
 let body:any={};try{body=await req.json()}catch{};const slug=String(body.slug||'');if(!slug)return Response.json({error:'slug required'},{status:400});
 const headers={apikey:anon,Authorization:auth};
 const cr=await fetch(`${base}/rest/v1/scpi_source_connectors?scpi_slug=eq.${encodeURIComponent(slug)}&enabled=eq.true&select=discovery_url,allowed_hosts`,{headers});if(!cr.ok)return Response.json({error:`connector ${cr.status}`},{status:500});const conn=(await cr.json())?.[0];if(!conn)return Response.json({error:'connector missing'},{status:404});
 const r=await fetch(conn.discovery_url,{redirect:'follow',headers:{'User-Agent':UA,'Accept':'text/html,application/xhtml+xml,*/*;q=0.8'}});if(!r.ok)return Response.json({error:`source ${r.status}`},{status:502});const html=await r.text();
 const re=/<a\b[^>]*href\s*=\s*(?:"([^"]+)"|'([^']+)')[^>]*>([\s\S]*?)<\/a>/gi;let m:RegExpExecArray|null;const seen=new Set<string>();const candidates:any[]=[];
 while((m=re.exec(html))){const raw=m[1]||m[2]||'';const label=(m[3]||'').replace(/<[^>]+>/g,' ').replace(/&nbsp;/gi,' ').replace(/&amp;/gi,'&').replace(/\s+/g,' ').trim();let url='';try{url=new URL(raw,conn.discovery_url).href}catch{continue};let u:URL;try{u=new URL(url)}catch{continue};if(!(conn.allowed_hosts||[]).includes(u.hostname.toLowerCase()))continue;const signal=`${label} ${url}`;if(!/bulletin|reporting|trimestre|semestre|\bT[1-4]\b|\bQ[1-4]\b|\bS[12]\b/i.test(signal))continue;const p=periodFrom(signal);if(!p||seen.has(`${p}|${url}`))continue;const y=Number(p.slice(0,4));if(y<2018||y>2026)continue;seen.add(`${p}|${url}`);candidates.push({period:p,url,label});}
 let recorded=0;for(const c of candidates){const rr=await fetch(`${base}/rest/v1/rpc/record_scpi_backfill_candidate`,{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({p_slug:slug,p_period:c.period,p_url:c.url,p_document:c.label||null})});if(rr.ok){const ok=await rr.json();if(ok===true)recorded++;}}
 return Response.json({ok:true,slug,discovery_url:conn.discovery_url,found:candidates.length,recorded,candidates});
});
