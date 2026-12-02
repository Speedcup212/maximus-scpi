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
        results.push({ slug, as_slug: asSlug, period, archive: name.slice(0, 16), sha256_matches_name: name === sha + ".pdf",
          pages: pages.length, verdict: verdict.code, legacy_verdict: legacy.code,
          counts: Object.fromEntries(Object.entries(counts).filter(([k, v]) => k === "target" || v > 0)),
          cover: identityNorm(text.slice(0, HEAD_CHARS)) });
      }
    } catch (e) {
      results.push({ slug, period, error: String((e as Error)?.message || e).slice(0, 200) });
    }
  }
  return Response.json({ ok: true, read_only: true, results });
});
