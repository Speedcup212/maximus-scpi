import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { readServiceKey } from "../_shared/serviceKey.ts";

const UA = "Mozilla/5.0 (compatible; MaximusSCPI-HistoricalBot/1.0; +https://maximusscpi.com)";
const PARSER_VERSION = "historical-pilot-2026-09-30-v1";
const SOFIDY_HOST = "www.sofidy.com";

type Metrics = Record<string, number | string>;
type Candidate = { period: string; url: string; label: string };

const norm = (s: string) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[’‘]/g, "'");
const flat = (s: string) => norm(s).replace(/\u00a0|\u202f/g, " ").replace(/\s+/g, " ").trim();
const fr = (s: string | undefined | null) => {
  if (!s) return null;
  const x = s.trim().replace(/\u00a0|\u202f/g, " ");
  const dp = x.lastIndexOf("."), cp = x.lastIndexOf(",");
  let c = x;
  if (cp > dp) c = x.replace(/[\s.]/g, "").replace(",", ".");
  else if (dp > cp) c = x.replace(/[\s,]/g, "");
  else c = x.replace(/\s/g, "");
  const n = Number.parseFloat(c);
  return Number.isFinite(n) ? n : null;
};
const intFr = (s: string) => Number.parseInt(s.replace(/[\s\u00a0\u202f]/g, ""), 10);

function periodFrom(s: string) {
  const x = flat(s).toLowerCase();
  let m = /(?:t|q)\s*([1-4])\s*[-–]?\s*(20\d{2})/.exec(x) || /([1-4])(?:er|e|eme|ème)?\s*trimestre\s*[-–]?\s*(20\d{2})/.exec(x);
  if (m) return `${m[2]}-T${m[1]}`;
  m = /(20\d{2})\s*[-–_]?\s*(?:t|q)\s*([1-4])/.exec(x);
  if (m) return `${m[1]}-T${m[2]}`;
  m = /([1-4])\s*t\s*[-–_]?\s*(20\d{2})/.exec(x);
  if (m) return `${m[2]}-T${m[1]}`;
  return null;
}

function qEnd(period: string) {
  const m = /(20\d{2})-T([1-4])/.exec(period)!;
  const y = Number(m[1]), q = Number(m[2]);
  const month = q * 3;
  const d = new Date(Date.UTC(y, month, 0, 23, 59, 59));
  return d.toISOString();
}

async function sha256Text(s: string) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, "0")).join("");
}
async function sha256Bytes(b: Uint8Array) {
  const h = await crypto.subtle.digest("SHA-256", b);
  return [...new Uint8Array(h)].map(x => x.toString(16).padStart(2, "0")).join("");
}

async function fetchText(url: string, ms = 15000) {
  const c = new AbortController(); const t = setTimeout(() => c.abort(), ms);
  try {
    const r = await fetch(url, { redirect: "follow", signal: c.signal, headers: { "User-Agent": UA, "Accept": "text/html,application/xhtml+xml,*/*;q=0.8" } });
    if (!r.ok) throw new Error(`HTTP ${r.status} ${url}`);
    return await r.text();
  } finally { clearTimeout(t); }
}

async function fetchPdf(url: string) {
  const c = new AbortController(); const t = setTimeout(() => c.abort(), 25000);
  try {
    const r = await fetch(url, { redirect: "follow", signal: c.signal, headers: { "User-Agent": UA } });
    if (!r.ok) throw new Error(`HTTP ${r.status} PDF ${url}`);
    const a = await r.arrayBuffer();
    if (a.byteLength < 1000 || a.byteLength > 12 * 1024 * 1024) throw new Error(`PDF size invalid ${a.byteLength}`);
    const b = new Uint8Array(a);
    if (new TextDecoder().decode(b.slice(0, 4)) !== "%PDF") throw new Error("Not a PDF");
    return b;
  } finally { clearTimeout(t); }
}

async function pdfText(bytes: Uint8Array) {
  const unpdf: any = await import("npm:unpdf@0.12.1");
  const pdf = await unpdf.getDocumentProxy(bytes);
  if (pdf.numPages > 30) throw new Error("Historical bulletin unexpectedly long");
  const out = await unpdf.extractText(pdf, { mergePages: true });
  return String(out?.text || "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, " ");
}

function discover(html: string, pageUrl: string): Candidate[] {
  const out = new Map<string, Candidate>();
  const re = /<a\b[^>]*href\s*=\s*(?:"([^"]+)"|'([^']+)')[^>]*>([\s\S]*?)<\/a>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    const raw = m[1] || m[2] || "";
    const label = (m[3] || "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&").replace(/\s+/g, " ").trim();
    let url = "";
    try { url = new URL(raw, pageUrl).href; } catch { continue; }
    let u: URL; try { u = new URL(url); } catch { continue; }
    if (u.hostname.replace(/^www\./, "") !== SOFIDY_HOST.replace(/^www\./, "")) continue;
    const signal = `${label} ${url}`;
    if (!/bulletin/i.test(signal) || !/\.pdf(?:$|[?#])/i.test(url)) continue;
    const p = periodFrom(signal);
    if (!p) continue;
    const year = Number(p.slice(0, 4));
    if (year < 2018 || year > 2026) continue;
    out.set(p, { period: p, url, label: label || `Bulletin ${p}` });
  }

  // Fallback for WordPress cards where text and href are separated in nested markup.
  if (out.size < 30) {
    const hrefRe = /href\s*=\s*(?:"([^"]+\.pdf(?:\?[^\"]*)?)"|'([^']+\.pdf(?:\?[^']*)?)')/gi;
    while ((m = hrefRe.exec(html))) {
      const raw = m[1] || m[2] || "";
      const around = html.slice(Math.max(0, m.index - 500), Math.min(html.length, m.index + 700)).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
      if (!/bulletin/i.test(around)) continue;
      let url = ""; try { url = new URL(raw, pageUrl).href; } catch { continue; }
      let u: URL; try { u = new URL(url); } catch { continue; }
      if (u.hostname.replace(/^www\./, "") !== SOFIDY_HOST.replace(/^www\./, "")) continue;
      const p = periodFrom(`${around} ${url}`);
      if (!p) continue;
      const year = Number(p.slice(0, 4));
      if (year < 2018 || year > 2026) continue;
      if (!out.has(p)) out.set(p, { period: p, url, label: `Bulletin Trimestriel ${p}` });
    }
  }
  return [...out.values()].sort((a, b) => a.period.localeCompare(b.period));
}

function matchNum(t: string, patterns: RegExp[]) {
  for (const r of patterns) { const m = r.exec(t); if (m?.[1]) { const v = fr(m[1]); if (v !== null) return v; } }
  return null;
}
function matchInt(t: string, patterns: RegExp[]) {
  for (const r of patterns) { const m = r.exec(t); if (m?.[1]) { const v = intFr(m[1]); if (Number.isFinite(v)) return v; } }
  return null;
}

function parseMetrics(text: string, period: string): { metrics: Metrics; evidence: Record<string, string> } {
  const t = flat(text);
  const o: Metrics = {};
  const evidence: Record<string, string> = {};
  const add = (k: string, v: number | string | null, marker?: RegExp) => {
    if (v === null || v === undefined || (typeof v === "number" && !Number.isFinite(v))) return;
    o[k] = v;
    if (marker) { const m = marker.exec(t); if (m) evidence[k] = t.slice(Math.max(0, m.index - 120), Math.min(t.length, m.index + m[0].length + 180)); }
  };

  const tofP = [
    /(\d{1,3}(?:[.,]\d+)?)\s*%\s*(?:TAUX\s+D['’]?OCCUPATION\s+FINANCIER|T\.?O\.?F\.?)\b/i,
    /(?:TAUX\s+D['’]?OCCUPATION\s+FINANCIER|T\.?O\.?F\.?)\b[^0-9%]{0,80}(\d{1,3}(?:[.,]\d+)?)\s*%/i
  ];
  add("tof", matchNum(t, tofP), tofP[0]);

  let cap: number | null = null;
  let mc = /(\d{1,3}(?:[ \u00a0\u202f]\d{3})*(?:[.,]\d+)?)\s*M\s*€\s*CAPITALISATION\b/i.exec(t);
  if (mc) cap = fr(mc[1]);
  if (cap === null) {
    mc = /CAPITALISATION(?:\s+AU\s+[^0-9]{0,30})?[^0-9]{0,40}(\d{1,3}(?:[ \u00a0\u202f]\d{3})*(?:[.,]\d+)?)\s*M\s*€/i.exec(t);
    if (mc) cap = fr(mc[1]);
  }
  if (cap === null) {
    mc = /CAPITALISATION\s+AU\s+\d{2}\/\d{2}\/20\d{2}\s+(\d{1,3}(?:[ \u00a0\u202f]\d{3})+)\s*€/i.exec(t);
    if (mc) { const a = intFr(mc[1]); if (a > 1000000) cap = a / 1e6; }
  }
  add("capitalisation", cap, /CAPITALISATION/i);

  const assocP = [
    /(\d{1,3}(?:[ \u00a0\u202f]\d{3})+)\s+NOMBRE\s+D['’]?ASSOCI[EÉ]S\b/i,
    /NOMBRE\s+D['’]?ASSOCI[EÉ]S[^0-9]{0,40}(\d{1,3}(?:[ \u00a0\u202f]\d{3})+)/i
  ];
  add("nombre_associes", matchInt(t, assocP), assocP[0]);

  const immP = [
    /(\d{1,4})\s+NOMBRE\s+D['’]?IMMEUBLES\b/i,
    /NOMBRE\s+D['’]?IMMEUBLES[^0-9]{0,30}(\d{1,4})\b/i,
    /(\d{1,4})\s+IMMEUBLES\s+REPR[EÉ]SENTANT\b/i
  ];
  add("nombre_immeubles", matchInt(t, immP), immP[0]);

  const psP = [
    /(\d{2,5}(?:[.,]\d{1,2})?)\s*€\s*PRIX\s+DE\s+SOUSCRIPTION/i,
    /PRIX\s+DE\s+SOUSCRIPTION[^0-9€]{0,60}(\d{2,5}(?:[.,]\d{1,2})?)\s*€/i,
    /PRIX\s+DE\s+LA\s+PART[^0-9€]{0,40}(\d{2,5}(?:[.,]\d{1,2})?)\s*€/i
  ];
  add("prix_souscription", matchNum(t, psP), psP[0]);

  const prP = [
    /(\d{2,5}(?:[.,]\d{1,2})?)\s*€\s*(?:PRIX|VALEUR)\s+DE\s+RETRAIT/i,
    /(?:PRIX|VALEUR)\s+DE\s+RETRAIT[^0-9€]{0,50}(\d{2,5}(?:[.,]\d{1,2})?)\s*€/i
  ];
  add("prix_retrait", matchNum(t, prP), prP[0]);

  const refPair = /(?:VALEUR\s+DE\s+R[EÉ]F[EÉ]RENCE\s+DES\s+PARTS[^0-9]{0,120})?(\d{2,5}(?:[.,]\d{1,2})?)\s*€\s+(\d{2,5}(?:[.,]\d{1,2})?)\s*€\s+VALEUR\s+DE\s+R[EÉ]ALISATION\s+VALEUR\s+DE\s+RECONSTITUTION/i.exec(t);
  if (refPair) {
    add("valeur_realisation", fr(refPair[1]), /VALEUR\s+DE\s+R[EÉ]ALISATION/i);
    add("prix_reconstitution", fr(refPair[2]), /VALEUR\s+DE\s+RECONSTITUTION/i);
  } else {
    const realP = [/VALEUR\s+DE\s+R[EÉ]ALISATION(?:\s+PAR\s+PART)?[^0-9€]{0,50}(\d{2,5}(?:[.,]\d{1,2})?)\s*€/i];
    const recoP = [/VALEUR\s+DE\s+RECONSTITUTION(?:\s+PAR\s+PART)?[^0-9€]{0,50}(\d{2,5}(?:[.,]\d{1,2})?)\s*€/i];
    add("valeur_realisation", matchNum(t, realP), realP[0]);
    add("prix_reconstitution", matchNum(t, recoP), recoP[0]);
  }

  const debtP = [
    /(\d{1,2}(?:[.,]\d+)?)\s*%\s*%?\s*DETTE\s*\/\s*VALEUR\s+DU\s+PATRIMOINE/i,
    /TAUX\s+D['’]?ENDETTEMENT[^0-9%]{0,80}(\d{1,2}(?:[.,]\d+)?)\s*%/i,
    /ENDETTEMENT[^0-9%]{0,80}(\d{1,2}(?:[.,]\d+)?)\s*%/i
  ];
  add("endettement", matchNum(t, debtP), debtP[0]);

  const partsP = [
    /(\d{1,3}(?:[ \u00a0\u202f]\d{3})+)\s+NOMBRE\s+DE\s+PARTS\s+AU\b/i,
    /NOMBRE\s+DE\s+PARTS\s+(?:AU|EN\s+FIN\s+DE\s+TRIMESTRE)[^0-9]{0,40}(\d{1,3}(?:[ \u00a0\u202f]\d{3})+)/i
  ];
  add("nombre_parts", matchInt(t, partsP), partsP[0]);

  const waitP = [
    /(\d{1,3}(?:[ \u00a0\u202f]\d{3})*|0)\s+PARTS?\s+EN\s+ATTENTE(?:\s+DE\s+RETRAIT)?\b/i,
    /PARTS?\s+EN\s+ATTENTE\s+DE\s+RETRAIT[^0-9]{0,50}(\d{1,3}(?:[ \u00a0\u202f]\d{3})*|0)/i
  ];
  let wait = matchInt(t, waitP);
  if (wait === null && /AUCUNE\s+PART\s+EN\s+ATTENTE/i.test(t)) wait = 0;
  add("parts_attente_retrait", wait, waitP[0]);

  const distP = [
    /ACOMPTE\s+DE\s+DIVIDENDE[^0-9€]{0,100}(\d{1,3}(?:[.,]\d{1,2})?)\s*€\s+PAR\s+PART/i,
    /(\d{1,3}(?:[.,]\d{1,2})?)\s*€\s+PAR\s+PART[^.]{0,80}(?:DIVIDENDE|ACOMPTE)/i
  ];
  add("distribution_par_part", matchNum(t, distP), distP[0]);

  const td = /(?:TAUX\s+DE\s+DISTRIBUTION|DVM)\s*(20\d{2})?[^0-9%]{0,40}(\d{1,2}(?:[.,]\d+)?)\s*%/i.exec(t)
    || /(\d{1,2}(?:[.,]\d+)?)\s*%\s*TAUX\s+DE\s+DISTRIBUTION\s*(20\d{2})?/i.exec(t);
  if (td) {
    const vals = td.slice(1).map(x => fr(x)).filter((x): x is number => x !== null && x < 100);
    if (vals.length) add("td", vals[vals.length - 1], /TAUX\s+DE\s+DISTRIBUTION|DVM/i);
  }

  // Immorente is explicitly a variable-capital SCPI throughout this archive.
  add("capital_type", "variable");

  // Sanity guards.
  if (typeof o.tof === "number" && (o.tof < 50 || o.tof > 100)) delete o.tof;
  if (typeof o.endettement === "number" && (o.endettement < 0 || o.endettement > 60)) delete o.endettement;
  if (typeof o.prix_retrait === "number" && typeof o.prix_souscription === "number" && o.prix_retrait > o.prix_souscription) delete o.prix_retrait;
  if (typeof o.nombre_associes === "number" && o.nombre_associes < 1000) delete o.nombre_associes;
  if (typeof o.capitalisation === "number" && (o.capitalisation < 100 || o.capitalisation > 10000)) delete o.capitalisation;

  return { metrics: o, evidence };
}

async function rest(base: string, key: string, path: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers || {});
  headers.set("apikey", key); headers.set("Authorization", `Bearer ${key}`);
  if (init.body) headers.set("Content-Type", "application/json");
  const r = await fetch(`${base}/rest/v1/${path}`, { ...init, headers });
  const body = await r.text();
  if (!r.ok) throw new Error(`REST ${r.status} ${path}: ${body.slice(0, 500)}`);
  return body ? JSON.parse(body) : null;
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return Response.json({ error: "POST required" }, { status: 405 });
  const base = Deno.env.get("SUPABASE_URL") || "";
  let key = readServiceKey((k) => Deno.env.get(k), "scpi_agents");
  if (!base || !key) return Response.json({ error: "admin credentials unavailable" }, { status: 500 });

  let body: any = {}; try { body = await req.json(); } catch {}
  const token = String(body?.token || "");
  const cfg = await rest(base, key, `scpi_bulletin_runtime_config?key=eq.historical_backfill_token_sha256&select=value`);
  const expected = cfg?.[0]?.value;
  if (!token || !expected || await sha256Text(token) !== expected) return Response.json({ error: "unauthorized" }, { status: 401 });

  const slug = String(body?.slug || "immorente");
  if (slug !== "immorente") return Response.json({ error: "pilot limited to immorente" }, { status: 400 });
  const fromYear = Math.max(2018, Number(body?.from_year || 2018));
  const toYear = Math.min(2026, Number(body?.to_year || 2026));
  if (toYear < fromYear || toYear - fromYear > 1) return Response.json({ error: "process at most two years per call" }, { status: 400 });

  const reg = await rest(base, key, `scpi_source_registry?scpi_slug=eq.${encodeURIComponent(slug)}&select=official_scpi_page_url`);
  const pageUrl = reg?.[0]?.official_scpi_page_url || "https://www.sofidy.com/solutions/immorente/";
  const page = await fetchText(pageUrl);
  const all = discover(page, pageUrl);
  const selected = all.filter(c => { const y = Number(c.period.slice(0,4)); return y >= fromYear && y <= toYear; });

  if (body?.dry_run === true) return Response.json({ ok: true, discovered_count: all.length, selected });

  const existingBulletins = await rest(base, key, `scpi_bulletins?scpi_slug=eq.${encodeURIComponent(slug)}&select=period`);
  const existingHistory = await rest(base, key, `scpi_indicator_history?scpi_slug=eq.${encodeURIComponent(slug)}&select=source_period,qa_status`);
  const bulletinPeriods = new Set((existingBulletins || []).map((x: any) => x.period));
  const historyByPeriod = new Map((existingHistory || []).map((x: any) => [x.source_period, x]));
  const results: any[] = [];

  for (const c of selected) {
    try {
      const bytes = await fetchPdf(c.url);
      const hash = await sha256Bytes(bytes);
      const text = await pdfText(bytes);
      if (text.trim().length < 300) throw new Error("insufficient extracted text");
      const parsed = parseMetrics(text, c.period);
      const metrics = parsed.metrics;
      const core = ["tof", "capitalisation", "prix_souscription", "nombre_associes"].filter(k => typeof metrics[k] === "number").length;
      const count = Object.keys(metrics).length;
      const confidence = Math.min(0.99, 0.45 + core * 0.10 + Math.min(0.20, Math.max(0, count - 5) * 0.025));
      const qa = core >= 3 ? "historical_auto_extracted" : "historical_auto_partial";
      const filename = decodeURIComponent(new URL(c.url).pathname.split("/").pop() || `immorente-${c.period}.pdf`);

      if (!bulletinPeriods.has(c.period)) {
        await rest(base, key, "scpi_bulletins", {
          method: "POST",
          headers: { "Prefer": "return=minimal" },
          body: JSON.stringify({
            scpi_slug: slug, period: c.period, pdf_path: null, pdf_sha256: hash, source_url: c.url,
            found_at: new Date().toISOString(), run_id: `historical-backfill-${new Date().toISOString()}`,
            extraction_json: { metrics, evidence: parsed.evidence, parser_version: PARSER_VERSION, source: "official_sofidy" },
            qa_status: qa, extraction_confidence: confidence, processed_at: new Date().toISOString()
          })
        });
        bulletinPeriods.add(c.period);
      }

      const existing = historyByPeriod.get(c.period) as any;
      if (!existing || !/verified/i.test(String(existing.qa_status || ""))) {
        const hist: any = {
          scpi_slug: slug, snapshot_at: qEnd(c.period), source_period: c.period,
          source_type: "official_bulletin_historical", source_document: filename, source_url: c.url,
          qa_status: qa, source_confidence: confidence
        };
        const allowed = ["td","tof","capitalisation","prix_souscription","prix_reconstitution","prix_retrait","valeur_realisation","endettement","walt","walb","collecte_nette","distribution_par_part","nombre_immeubles","parts_attente_retrait","nombre_parts","nombre_associes","capital_type"];
        for (const k of allowed) if (metrics[k] !== undefined) hist[k] = metrics[k];
        if (existing) {
          await rest(base, key, `scpi_indicator_history?scpi_slug=eq.${encodeURIComponent(slug)}&source_period=eq.${encodeURIComponent(c.period)}`, {
            method: "PATCH", headers: { "Prefer": "return=minimal" }, body: JSON.stringify(hist)
          });
        } else {
          await rest(base, key, "scpi_indicator_history", {
            method: "POST", headers: { "Prefer": "return=minimal" }, body: JSON.stringify(hist)
          });
        }
        historyByPeriod.set(c.period, hist);
      }
      results.push({ period: c.period, status: "ok", source_url: c.url, metrics, core, confidence, qa });
    } catch (e) {
      results.push({ period: c.period, status: "failed", source_url: c.url, error: e instanceof Error ? e.message : String(e) });
    }
  }
  return Response.json({ ok: true, discovered_count: all.length, selected_count: selected.length, results });
});
