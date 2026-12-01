import "jsr:@supabase/functions-js/edge-runtime.d.ts";
Deno.serve(async (_req: Request) => {
  const base = Deno.env.get("SUPABASE_URL") || "";
  const key = Deno.env.get("SUPABASE_ANON_KEY") || "";
  if (!base || !key) return Response.json({ok:false,error:"missing runtime config"},{status:500});
  const r = await fetch(`${base}/rest/v1/scpi_trajectory_pilot_dashboard?select=pilot_order,scpi_slug,latest_period,tof,niveau_tof,trajectoire_tof,retrait_attente_pct,niveau_liquidite,trajectoire_liquidite&order=pilot_order.asc`, {headers:{apikey:key,Authorization:`Bearer ${key}`}});
  if(!r.ok) return Response.json({ok:false,error:`read ${r.status}`},{status:500});
  return Response.json({ok:true,data:await r.json()});
});
