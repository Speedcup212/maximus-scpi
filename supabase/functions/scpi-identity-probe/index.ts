// #311 (02/12/2026) — sonde de diagnostic en LECTURE SEULE pour la porte d'identité
// de scpi-bulletin-watch. Le lecteur double (MuPDF/Poppler) confirme l'identité et la
// période de bulletins que la porte Edge (unpdf) rejette encore. Cette sonde renvoie le
// début du texte tel que la porte Edge le voit, à partir du PDF DÉJÀ archivé et haché
// dans le bucket privé `scpi-bulletins` (aucun téléchargement externe, aucune URL libre).
// Elle n'écrit rien : ni base, ni stockage, ni promotion. Elle applique la VRAIE porte
// (../scpi-bulletin-watch/identityGate.mjs) et accepte un contrôle négatif `as_slug` :
// le PDF de `slug` est évalué avec l'identité d'un autre fonds, qui doit être rejetée.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { readServiceKey } from "../_shared/serviceKey.ts";
import { exactQuarterlyIssuerPdfIdentity, fundMentionCounts, identityNorm } from "../scpi-bulletin-watch/identityGate.mjs";
import { METRIC_PATTERNS, compactSnippet, evidenceForNumeric } from "../scpi-evidence-certify/matcher.mjs";

const MAX_ITEMS = 12;
const HEAD_CHARS = 600;

async function shaText(s: string) {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(h)].map((x) => x.toString(16).padStart(2, "0")).join("");
}
async function shaBytes(b: Uint8Array) {
  const h = await crypto.subtle.digest("SHA-256", b);
  return [...new Uint8Array(h)].map((x) => x.toString(16).padStart(2, "0")).join("");
}

// Copie conforme de extractPdfPages (scpi-bulletin-watch) : même bibliothèque, même version,
// texte fusionné reconstruit comme unpdf mergePages (join("\n") puis espaces compactés).
async function extractPdfPages(bytes: Uint8Array) {
  const unpdf: any = await import("npm:unpdf@0.12.1");
  const pdf = await unpdf.getDocumentProxy(bytes);
  if (pdf.numPages > 80) throw new Error("PDF trop long");
  const out = await unpdf.extractText(pdf, { mergePages: false });
  const clean = (v: string) => String(v || "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, " ");
  const raw: string[] = Array.isArray(out?.text) ? out.text.map((x: unknown) => String(x ?? "")) : [String(out?.text || "")];
  return { text: clean(raw.join("\n").replace(/\s+/g, " ")), pages: raw.map(clean) };
}

// Pages telles que scpi-evidence-certify les construit (items joints par un espace, nettoyage
// identique), pour que la preuve de page calculée ici soit celle que la certification calculera.
function certifyCleanText(value: string): string {
  return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, " ").replace(/\u00a0|\u202f/g, " ")
    .replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim();
}
async function certifyPages(bytes: Uint8Array) {
  const unpdf: any = await import("npm:unpdf@0.12.1");
  const pdf = await unpdf.getDocumentProxy(bytes);
  const pages: { page: number; text: string }[] = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    const content = await (await pdf.getPage(n)).getTextContent();
    pages.push({ page: n, text: certifyCleanText((content?.items || []).map((i: any) => String(i?.str || "")).filter(Boolean).join(" ")) });
  }
  return pages;
}
const SNIPPET_METRICS = ["tof", "capitalisation", "prix_souscription", "nombre_parts"];

async function identityOf(db: any, slug: string) {
  const { data: reg } = await db.from("scpi_source_registry").select("scpi_slug,scpi_name,management_company").eq("scpi_slug", slug).maybeSingle();
  const { data: aliasRows } = await db.from("scpi_name_aliases").select("alias").eq("scpi_slug", slug).eq("active", true);
  const names = [String(reg?.scpi_name || ""), ...((aliasRows || []) as any[]).map((x: any) => String(x?.alias || ""))].filter(Boolean);
  let siblings: string[] = [];
  if (reg?.management_company) {
    const { data } = await db.from("scpi_source_registry").select("scpi_slug,scpi_name").eq("management_company", reg.management_company);
    siblings = ((data || []) as any[]).filter((r: any) => r?.scpi_slug && r.scpi_slug !== slug).map((r: any) => String(r?.scpi_name || "")).filter(Boolean);
  }
  return { names, siblings };
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return Response.json({ error: "POST required" }, { status: 405 });
  const base = Deno.env.get("SUPABASE_URL") || "";
  const key = readServiceKey((k) => Deno.env.get(k), "scpi_agents");
  if (!base || !key) return Response.json({ error: "admin credentials unavailable" }, { status: 500 });
  const db = createClient(base, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const token = req.headers.get("x-cron-token") || "";
  const { data: cfg } = await db.from("scpi_bulletin_runtime_config").select("value").eq("key", "cron_token_sha256").maybeSingle();
  if (!token || !cfg || cfg.value !== await shaText(token)) return Response.json({ error: "unauthorized" }, { status: 401 });

  let body: any = {};
  try { body = await req.json(); } catch { /* corps vide */ }
  const items = (Array.isArray(body?.items) ? body.items : []).slice(0, MAX_ITEMS);
  const results: any[] = [];
  for (const it of items) {
    const slug = String(it?.slug || ""), period = String(it?.period || "");
    const asSlug = String(it?.as_slug || slug);
    if (!/^[a-z0-9-]{2,80}$/.test(slug) || !/^[a-z0-9-]{2,80}$/.test(asSlug) || !/^20\d{2}-T[1-4]$/.test(period)) {
      results.push({ slug, period, error: "invalid_item" });
      continue;
    }
    try {
      // Seuls les PDF archivés sous <slug>/<période>/<sha256>.pdf sont lus.
      const prefix = slug + "/" + period;
      const { data: listed, error: listError } = await db.storage.from("scpi-bulletins").list(prefix, { limit: 5 });
      const names = (listed || []).map((o: any) => String(o?.name || "")).filter((n) => /^[0-9a-f]{64}\.pdf$/.test(n)).slice(0, 3);
      if (listError || !names.length) { results.push({ slug, period, error: "archive_not_found" }); continue; }
      for (const name of names) {
        const { data: blob, error } = await db.storage.from("scpi-bulletins").download(prefix + "/" + name);
        if (error || !blob) { results.push({ slug, period, archive: name, error: "archive_download_failed" }); continue; }
        const bytes = new Uint8Array(await blob.arrayBuffer());
        const sha = await shaBytes(bytes);
        const { pages, text } = await extractPdfPages(bytes);
        const id = await identityOf(db, asSlug);
        const verdict = exactQuarterlyIssuerPdfIdentity(text, id.names, period, { pages, siblings: id.siblings });
        const legacy = exactQuarterlyIssuerPdfIdentity(text, id.names, period);
        const firstPages = identityNorm(pages.slice(0, 2).join(" "));
        const counts = fundMentionCounts(firstPages, [{ id: "target", names: id.names }, ...id.siblings.map((n) => ({ id: n, names: [n] }))]);
        const out: any = { slug, as_slug: asSlug, period, archive: name.slice(0, 16), sha256_matches_name: name === sha + ".pdf",
          pages: pages.length, verdict: verdict.code, legacy_verdict: legacy.code,
          counts: Object.fromEntries(Object.entries(counts).filter(([k, v]) => k === "target" || v > 0)),
          cover: identityNorm(text.slice(0, HEAD_CHARS)) };
        // Preuve de page (même rapprocheur que scpi-evidence-certify) pour des valeurs candidates,
        // et contextes des libellés CORE pour une lecture contradictoire. Lecture seule.
        if ((it?.check && typeof it.check === "object") || it?.snippets === true) {
          const cp = await certifyPages(bytes);
          out.page_count_certify = cp.length;
          if (it?.check && typeof it.check === "object") {
            out.check = {};
            for (const [metric, raw] of Object.entries(it.check).slice(0, 20)) {
              const v = Number(raw);
              out.check[metric] = Number.isFinite(v) ? evidenceForNumeric(metric, v, cp, false) : null;
            }
          }
          if (it?.snippets === true) {
            out.snippets = {};
            for (const metric of SNIPPET_METRICS) {
              const found: any[] = [];
              for (const pg of cp) {
                for (const base of ((METRIC_PATTERNS as any)[metric] || []) as RegExp[]) {
                  const re = new RegExp(base.source, base.flags.includes("g") ? base.flags : base.flags + "g");
                  let m: RegExpExecArray | null;
                  while ((m = re.exec(pg.text)) !== null && found.length < 6) {
                    found.push({ page: pg.page, text: compactSnippet(pg.text, Math.max(0, m.index - 60), Math.min(pg.text.length, m.index + m[0].length + 140)) });
                    if (re.lastIndex === m.index) re.lastIndex++;
                  }
                }
              }
              out.snippets[metric] = found;
            }
          }
        }
        results.push(out);
      }
    } catch (e) {
      results.push({ slug, period, error: String((e as Error)?.message || e).slice(0, 200) });
    }
  }
  return Response.json({ ok: true, read_only: true, results });
});
