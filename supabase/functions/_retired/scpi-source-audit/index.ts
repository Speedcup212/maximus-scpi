import "jsr:@supabase/functions-js/edge-runtime.d.ts";
Deno.serve(async (_req: Request) => {
 const base=Deno.env.get("SUPABASE_URL")||"", key=Deno.env.get("SUPABASE_ANON_KEY")||"";
 if(!base||!key) return Response.json({ok:false,error:"missing runtime config"},{status:500});
 const r=await fetch(`${base}/rest/v1/scpi_source_registry?select=scpi_slug,scpi_name,management_company,official_scpi_page_url,verification_status,confidence_level,last_verified_at&automation_enabled=eq.true&order=scpi_slug.asc`,{headers:{apikey:key,Authorization:`Bearer ${key}`}});
 if(!r.ok) return Response.json({ok:false,error:`read ${r.status}`},{status:500});
 const data=await r.json();
 return Response.json({ok:true,count:data.length,data});
});
