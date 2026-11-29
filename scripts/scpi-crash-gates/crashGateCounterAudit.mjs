// Contrôle read-only des compteurs du gate public de certification.
//
// Constat mesuré le 29/11/2026 : `public.scpi_crash_test_status` calcule ses
// compteurs dans un CTE `canon` déjà filtré sur `source_confidence >= 0.95` et
// sur une période canonique. Les défauts qui auraient dû le faire échouer sont
// donc hors du périmètre mesuré : une ligne à confiance basse ne peut pas être
// comptée comme « ligne à confiance basse » puisqu'elle est éliminée avant le
// comptage. Le compteur vaut alors 0 et le gate rend PASS.
//
// Ce script mesure les mêmes défauts directement sur les lignes brutes, sans
// filtre de confiance ni de période, et compare au compteur publié. Il ne
// contacte aucune API d'écriture et ne lit aucune clé privilégiée.

const CANONICAL_PERIOD = /^20\d{2}-T[1-4]$/;
const MIN_CONFIDENCE = 0.95;

const isInvalid = (qaStatus) => String(qaStatus ?? '').toLowerCase().startsWith('invalid');

// Une ligne est active au sens du gate sauf si elle est explicitement invalidée.
// Le gate historique ré-admet la seule invalidité de politique TOF ; on garde la
// même exception pour ne pas sur-compter.
const isActiveRow = (row) => {
  const qa = String(row?.qa_status ?? '');
  return !isInvalid(qa) || qa === 'invalid_tof_bulletin_source_policy';
};

/**
 * Recalcule, par SCPI, les défauts que le gate est censé refuser.
 * Aucun filtre de confiance : c'est précisément ce filtre qui masquait le défaut.
 */
export function measureRawDefects(rows) {
  const bySlug = new Map();
  for (const row of rows ?? []) {
    const slug = String(row?.scpi_slug ?? '').trim();
    if (!slug) continue;
    if (!bySlug.has(slug)) {
      bySlug.set(slug, { scpi_slug: slug, rows: 0, low_conf: 0, missing_source: 0, noncanonical: 0 });
    }
    const acc = bySlug.get(slug);
    acc.rows += 1;
    if (!isActiveRow(row)) continue;
    if (Number(row?.source_confidence ?? 0) < MIN_CONFIDENCE) acc.low_conf += 1;
    if (row?.source_url == null) acc.missing_source += 1;
    if (!CANONICAL_PERIOD.test(String(row?.source_period ?? '').trim())) acc.noncanonical += 1;
  }
  return bySlug;
}

/**
 * Confronte le compteur publié à la mesure brute.
 * Le sens de l'erreur est important : un compteur inférieur à la mesure brute
 * signifie que le gate a perdu la trace d'un défaut, donc qu'il peut rendre PASS.
 */
export function classifyFunds({ rawRows, reportedRows }) {
  const measured = measureRawDefects(rawRows);
  const reportedBySlug = new Map(
    (reportedRows ?? [])
      .map((r) => [String(r?.scpi_slug ?? '').trim(), r])
      .filter(([slug]) => Boolean(slug)),
  );

  const findings = [];
  for (const [slug, raw] of measured) {
    const reported = reportedBySlug.get(slug);
    if (!reported) {
      findings.push({
        scpi_slug: slug,
        code: 'REPORTED_ROW_MISSING',
        crash_status: null,
        measured: raw,
        reported: null,
      });
      continue;
    }

    const gaps = [];
    if (raw.low_conf > Number(reported.low_confidence ?? 0)) {
      gaps.push({
        counter: 'low_confidence',
        reported: Number(reported.low_confidence ?? 0),
        measured: raw.low_conf,
      });
    }
    if (raw.missing_source > Number(reported.missing_source ?? 0)) {
      gaps.push({
        counter: 'missing_source',
        reported: Number(reported.missing_source ?? 0),
        measured: raw.missing_source,
      });
    }
    if (raw.noncanonical > Number(reported.active_noncanonical ?? 0)) {
      gaps.push({
        counter: 'active_noncanonical',
        reported: Number(reported.active_noncanonical ?? 0),
        measured: raw.noncanonical,
      });
    }

    const crashStatus = String(reported.crash_status ?? '');
    if (!gaps.length) {
      findings.push({ scpi_slug: slug, code: 'CONSISTENT', crash_status: crashStatus, measured: raw, reported: null });
      continue;
    }

    findings.push({
      scpi_slug: slug,
      code: crashStatus === 'PASS' ? 'PASS_ON_HIDDEN_DEFECTS' : 'COUNTER_UNDERCOUNTS',
      crash_status: crashStatus,
      gaps,
      measured: raw,
    });
  }

  const blockers = findings.filter((f) => f.code === 'PASS_ON_HIDDEN_DEFECTS' || f.code === 'REPORTED_ROW_MISSING');
  return {
    schema: 'scpi-crash-gate-counter-audit-v1',
    fundsMeasured: measured.size,
    fundsReported: reportedBySlug.size,
    passOnHiddenDefects: blockers.filter((f) => f.code === 'PASS_ON_HIDDEN_DEFECTS').length,
    undercounting: findings.filter((f) => f.code === 'COUNTER_UNDERCOUNTS').length,
    missingReportedRow: blockers.filter((f) => f.code === 'REPORTED_ROW_MISSING').length,
    // Un gate honnête ne peut pas rendre PASS un fonds dont il cache un défaut.
    gateHonest: blockers.length === 0,
    blockedFunds: blockers.map((f) => f.scpi_slug),
    findings,
  };
}

function redactKey(key) {
  const value = String(key ?? '');
  if (!value) return '(absente)';
  return `${value.slice(0, 4)}…${value.length} caractères`;
}

// PostgREST plafonne toute réponse à 1000 lignes : un lecture non paginée
// tronque silencieusement le corpus et fabrique de faux « fonds sans ligne ».
const PAGE_SIZE = 1000;

async function readRows({ baseUrl, apiKey, table, select, fetchImpl = fetch }) {
  const rows = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const url = new URL(`/rest/v1/${table}`, baseUrl);
    url.searchParams.set('select', select);
    url.searchParams.set('order', 'scpi_slug.asc');
    url.searchParams.set('limit', String(PAGE_SIZE));
    url.searchParams.set('offset', String(offset));
    const response = await fetchImpl(url, {
      headers: {
        apikey: apiKey,
        Authorization: `Bearer ${apiKey}`,
        Range: `${offset}-${offset + PAGE_SIZE - 1}`,
      },
    });
    if (!response.ok) {
      throw new Error(`${table}: HTTP ${response.status} ${(await response.text()).slice(0, 300)}`);
    }
    const payload = await response.json();
    if (!Array.isArray(payload)) throw new Error(`${table}: réponse inattendue`);
    rows.push(...payload);
    if (payload.length < PAGE_SIZE) break;
  }
  if (!rows.length) throw new Error(`${table}: aucune ligne lisible, mesure impossible`);
  return rows;
}

export async function auditPublicSurface({ baseUrl, apiKey, fetchImpl = fetch }) {
  if (!baseUrl || !apiKey) throw new Error('SUPABASE_URL et SUPABASE_ANON_KEY sont requis');
  const rawRows = await readRows({
    baseUrl,
    apiKey,
    table: 'scpi_indicator_history',
    select: 'scpi_slug,source_period,qa_status,source_confidence,source_url',
    fetchImpl,
  });
  const reportedRows = await readRows({
    baseUrl,
    apiKey,
    table: 'scpi_crash_test_status',
    select: 'scpi_slug,crash_status,legacy_status,missing_source,low_confidence,active_noncanonical',
    fetchImpl,
  });
  return classifyFunds({ rawRows, reportedRows });
}

async function main(argv) {
  const args = new Set(argv.slice(2));
  const baseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const apiKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;

  if (args.has('--help') || args.has('-h')) {
    console.log('Usage : SUPABASE_URL=… SUPABASE_ANON_KEY=… node scripts/scpi-crash-gates/crashGateCounterAudit.mjs [--json]');
    console.log('La clé attendue est la clé publishable publique, déjà servie par le bundle du site.');
    return 0;
  }

  if (!baseUrl || !apiKey) {
    console.error('SUPABASE_URL et SUPABASE_ANON_KEY sont requis (clé publishable publique uniquement).');
    return 2;
  }

  console.error(`[audit] surface publique ${baseUrl} · clé ${redactKey(apiKey)}`);
  const report = await auditPublicSurface({ baseUrl, apiKey });

  if (args.has('--json')) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`Fonds mesurés : ${report.fundsMeasured} · lignes publiées : ${report.fundsReported}`);
    console.log(`PASS malgré défaut masqué : ${report.passOnHiddenDefects}`);
    console.log(`Compteur sous-évalué sans PASS : ${report.undercounting}`);
    console.log(`Gate honnête : ${report.gateHonest ? 'oui' : 'NON'}`);
    for (const f of report.findings.filter((x) => x.code !== 'CONSISTENT')) {
      console.log(`  - ${f.scpi_slug} [${f.code}] statut=${f.crash_status}`);
      for (const g of f.gaps ?? []) {
        console.log(`      ${g.counter} : publié=${g.reported} mesuré=${g.measured}`);
      }
    }
  }

  // Code de sortie non nul : le défaut est un état à corriger, pas un succès.
  return report.gateHonest ? 0 : 1;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main(process.argv).then((code) => process.exit(code)).catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(3);
  });
}
