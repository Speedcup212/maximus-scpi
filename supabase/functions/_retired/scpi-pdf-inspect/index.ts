import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const UA = "Mozilla/5.0 (compatible; MaximusSCPI-PDFInspect/1.0; +https://maximusscpi.com)";

function allowedUrl(raw: string) {
  const u = new URL(raw);
  if (!['https:','http:'].includes(u.protocol)) throw new Error('unsupported_protocol');
  const h = u.hostname.toLowerCase();
  if (h === 'localhost' || h === '127.0.0.1' || h === '::1' || h.endsWith('.local')) throw new Error('private_host');
  return u.href;
}

function norm(s: string) {
  return String(s || '').replace(/[\u0000-\u001f]/g,' ').replace(/\s+/g,' ').trim();
}

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') return Response.json({error:'POST required'},{status:405});
  try {
    const body = await req.json();
    const url = allowedUrl(String(body?.url || ''));
    const controller = new AbortController();
    const timer = setTimeout(()=>controller.abort(), 30000);
    let r: Response;
    try {
      r = await fetch(url,{redirect:'follow',signal:controller.signal,headers:{'User-Agent':UA,'Accept':'application/pdf,*/*;q=0.8'}});
    } finally { clearTimeout(timer); }
    if (!r.ok) throw new Error(`HTTP_${r.status}`);
    const bytes = new Uint8Array(await r.arrayBuffer());
    if (bytes.byteLength < 1000 || bytes.byteLength > 40*1024*1024) throw new Error('bad_size');
    if (new TextDecoder().decode(bytes.slice(0,4)) !== '%PDF') throw new Error('not_pdf');
    const unpdf:any = await import('npm:unpdf@0.12.1');
    const pdf = await unpdf.getDocumentProxy(bytes);
    if (pdf.numPages > 120) throw new Error('too_many_pages');
    const out = await unpdf.extractText(pdf,{mergePages:true});
    const text = norm(String(out?.text || ''));
    const re = /(taux\s+d['’ ]?occupation\s+financier|\bT\.?O\.?F\.?\b)/ig;
    const snippets:string[] = [];
    let m:RegExpExecArray|null;
    while ((m=re.exec(text)) && snippets.length < 12) {
      const a = Math.max(0,m.index-220), b=Math.min(text.length,m.index+420);
      snippets.push(text.slice(a,b));
      if (re.lastIndex===m.index) re.lastIndex++;
    }
    return Response.json({ok:true,url:r.url,pages:pdf.numPages,text_length:text.length,snippets});
  } catch (e) {
    return Response.json({ok:false,error:e instanceof Error?e.message:String(e)},{status:400});
  }
});
