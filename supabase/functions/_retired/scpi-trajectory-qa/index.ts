import "jsr:@supabase/functions-js/edge-runtime.d.ts";
Deno.serve(async (_req:Request)=>{
 const base=Deno.env.get('SUPABASE_URL')||'',key=Deno.env.get('SUPABASE_ANON_KEY')||'';
 if(!base||!key)return Response.json({ok:false,error:'missing runtime config'},{status:500});
 const headers={apikey:key,Authorization:`Bearer ${key}`};
 const [q,w]=await Promise.all([
  fetch(`${base}/rest/v1/scpi_trajectory_qa_queue?select=scpi_slug,source_period,qa_check&qa_check=neq.ok&order=scpi_slug.asc`,{headers}),
  fetch(`${base}/rest/v1/scpi_trajectory_work_plan?select=*&order=pilot_order.asc`,{headers})
 ]);
 if(!q.ok||!w.ok)return Response.json({ok:false,error:`read failure qa=${q.status} work=${w.status}`},{status:500});
 const issues=await q.json(),plan=await w.json();
 return Response.json({ok:true,issue_count:issues.length,issues,plan});
});
