import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

// #122 (SCPI_PUBLICATION_LAG) : découverte des bulletins T3 par le vrai code du watcher,
// sans réseau ni base. Seules les fonctions d'accès HTTP sont simulées.
const source = readFileSync('supabase/functions/scpi-bulletin-watch/index.ts', 'utf8')
  .replace(/^import .*;\s*$/gm, '');
const executable = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;

type Site = { html: Record<string, string>; pdf: Set<string> };

function load(site: Site) {
  const context = vm.createContext({ Request, Response, TextEncoder, TextDecoder, URL, console, site,
    Deno: { env: { get: () => 'test-only' }, serve: () => {} } });
  vm.runInContext(executable, context);
  vm.runInContext(`
    getText=async(url)=>{ if(site.pdf.has(url)) return "%PDF-1.7 binaire"; const h=site.html[url]; if(h===undefined) throw new Error("HTTP 404 "+url); return h; };
    remoteLooksPdf=async(url)=>site.pdf.has(url);
    sitemap=async()=>[];
  `, context);
  return context as any;
}

const LF_HUB = 'https://client.la-francaise.com/bt';
const T3 = 'https://doc.la-francaise.com/Documents/bulletin-trimestriel-epargne-fonciere-30092026';
const T2 = 'https://doc.la-francaise.com/Documents/bulletin-trimestriel-epargne-fonciere-30062026';
const OTHER = 'https://doc.la-francaise.com/Documents/bulletin-trimestriel-lf-europimmo-30092026';
const hubHtml = `<html><title>Bulletins trimestriels</title><body>
  <a href="${OTHER}">Bulletin Trimestriel LF Europimmo 30/09/2026</a>
  <a href="${T2}">Bulletin Trimestriel Épargne Foncière 30/06/2026</a>
  <a href="${T3}">Bulletin Trimestriel Épargne Foncière 30/09/2026</a>
</body></html>`;

const source122 = (over: Record<string, unknown> = {}) => ({
  scpi_slug: 'epargne-fonciere', scpi_name: 'Épargne Foncière', management_company: 'La Française REM',
  official_scpi_page_url: null, discovered_page_url: LF_HUB, source_domain: 'https://client.la-francaise.com',
  last_checked_at: null, next_check_at: null, error_count: 0, bulletin_url: T2, last_document_period: '2026-T2',
  verification_status: null, confidence_level: null, issuer_source_sha256: null, issuer_source_period: null,
  issuer_source_url: null, issuer_source_verified_at: null, discovery_url: null, ...over,
});

describe('#122 découverte des bulletins trimestriels', () => {
  it('retient un PDF émetteur servi sans extension .pdf depuis un hub documentaire, au bon trimestre', async () => {
    const ctx = load({ html: { [LF_HUB]: hubHtml }, pdf: new Set([T3, T2, OTHER]) });
    const c = await ctx.findBulletin(source122());
    expect(c).toBeTruthy();
    expect(c.pdf).toBe(T3);
    expect(c.html).toBe(false);
    expect(c.p).toBe('2026-T3');
    expect(c.page).toBe(LF_HUB);
  });

  it('ne transforme pas une page HTML ordinaire en PDF', async () => {
    const page = 'https://doc.la-francaise.com/Documents/bulletin-trimestriel-epargne-fonciere-30092026';
    const ctx = load({ html: { [LF_HUB]: hubHtml, [page]: '<html>page sans indicateurs</html>' }, pdf: new Set() });
    const c = await ctx.findBulletin(source122());
    expect(c).toBeNull();
  });

  it('explore le hub du connecteur quand la découverte mémorisée est le PDF du trimestre précédent', async () => {
    const stalePdf = 'https://www.aestiam.com/doc/agora/periodique/2026-2t-bti-aestiam-agora.pdf';
    const hub = 'https://www.aestiam.com/nos-scpi/aestiam-agora/';
    const t3 = 'https://www.aestiam.com/doc/agora/periodique/2026-3t-bti-aestiam-agora.pdf';
    const ctx = load({ html: { [hub]: `<a href="${t3}">Bulletin trimestriel 3T 2026</a>` }, pdf: new Set([stalePdf, t3]) });
    const s = source122({ scpi_slug: 'aestiam-agora', scpi_name: 'Aestiam Agora', discovered_page_url: stalePdf,
      official_scpi_page_url: 'https://www.aestiam.com/', source_domain: 'https://www.aestiam.com', discovery_url: hub });
    const pg = await ctx.pages(s);
    expect(pg).toContain(hub);
    const c = await ctx.findBulletin(s);
    expect(c.pdf).toBe(t3);
    expect(c.p).toBe('2026-T3');
  });

  it('ne mémorise jamais un PDF comme page de découverte', () => {
    const ctx = load({ html: {}, pdf: new Set() });
    expect(ctx.discoveryPage({ page: T3, pdf: T3, html: false })).toBeUndefined();
    expect(ctx.discoveryPage({ page: 'https://x.example/a.pdf', pdf: 'https://x.example/b.pdf', html: false })).toBeUndefined();
    expect(ctx.discoveryPage({ page: LF_HUB, pdf: T3, html: false })).toBe(LF_HUB);
    expect(ctx.discoveryPage({ page: LF_HUB, pdf: LF_HUB, html: true })).toBe(LF_HUB);
  });
});
