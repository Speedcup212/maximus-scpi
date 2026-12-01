import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { readServiceKey } from "../_shared/serviceKey.ts";

const UA='Mozilla/5.0 (compatible; MaximusSCPI-ProductPage/1.0; +https://maximusscpi.com)';
async function sha(s:string){const h=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s));return [...new Uint8Array(h)].map(x=>x.toString(16).padStart(2,'0')).join('')}
function periodFrom(s:string){const x=s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/\s+/g,' ').toLowerCase();let m=/(?:t|q)\s*([1-4])\s*[-–_]?\s*(20\d{2})/.exec(x)||/([1-4])(?:er|e|eme|ème)?\s*trimestre\s*[-–_]?\s*(20\d{2})/.exec(x);if(m)return `${m[2]}-T${m[1]}`;m=/(20\d{2})\s*[-–_]?\s*(?:t|q)\s*([1-4])/.exec(x);if(m)return `${m[1]}-T${m[2]}`;return null}
Deno.serve(async(req:Request)=>{
 if(req.method!=='POST')return Response.json({error:'POST required'},{status:405});
 const base=Deno.env.get('SUPABASE_URL')||'',key=readServiceKey((k)=>Deno.env.get(k),"scpi_agents");
 if(!base||!key)return Response.json({error:'runtime config missing'},{status:500});
 const db=createClient(base,key,{auth:{persistSession:false,autoRefreshToken:false}});
 const token=req.headers.get('x-cron-token')||''; const hash=await sha(token);
 const {data:cfg}=await db.from('scpi_bulletin_runtime_config').select('value').eq('key','cron_token_sha256').maybeSingle();
 if(!token||!cfg||cfg.value!==hash)return Response.json({error:'unauthorized'},{status:401});
 let body:any={};try{body=await req.json()}catch{}; const slug=String(body.slug||'');
 const {data:c}=await db.from('scpi_source_connectors').select('discovery_url,allowed_hosts').eq('scpi_slug',slug).eq('enabled',true).maybeSingle();
 if(!c)return Response.json({error:'connector missing'},{status:404});
 const r=await fetch(c.discovery_url,{redirect:'follow',headers:{'User-Agent':UA,'Accept':'text/html,*/*;q=0.8'}});if(!r.ok)return Response.json({error:`source ${r.status}`},{status:502});
 const html=await r.text(); const re=/<a\b[^>]*href\s*=\s*(?:"([^"]+)"|'([^']+)')[^>]*>([\s\S]*?)<\/a>/gi;
 let m:RegExpExecArray|null; let recorded=0, found=0; const out:any[]=[];
 while((m=re.exec(html))){const raw=m[1]||m[2]||'';const label=(m[3]||'').replace(/<[^>]+>/g,' ').replace(/&nbsp;/gi,' ').replace(/&amp;/gi,'&').replace(/\s+/g,' ').trim();if(!/bulletin\s+trimestriel/i.test(label))continue;const p=periodFrom(label);if(!p)continue;let u:URL;try{u=new URL(raw,c.discovery_url)}catch{continue};if(!(c.allowed_hosts||[]).includes(u.hostname.toLowerCase()))continue;found++;const {data:ok,error}=await db.rpc('record_scpi_backfill_candidate',{p_slug:slug,p_period:p,p_url:u.href,p_document:label});if(!error&&ok===true)recorded++;out.push({period:p,url:u.href,label,recorded:!error&&ok===true});}
 return Response.json({ok:true,slug,found,recorded,items:out});
});