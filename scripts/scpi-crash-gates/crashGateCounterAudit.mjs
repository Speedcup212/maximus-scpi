// Contrôle read-only du gate public de certification.
//
// DIAGNOSTIC CORRIGÉ le 29/11/2026. La version précédente de ce script
// affirmait que `public.scpi_crash_test_status` comptait ses défauts dans un CTE
// déjà filtré sur `source_confidence >= 0.95`. C'est FAUX : le corps versionné
// (`supabase/migrations/20261028114000_scpi_crash_status_tof_quarantine_fail_closed.sql`)
// n'a aucun filtre de confiance dans son périmètre de comptage, et la
// contre-vérification privilégiée du 29/11/2026 le confirme (edissimo=2,
// iroko-zen=1, rivoli-avenir-patrimoine=1, kyaneos=0).
//
// Le défaut réel est une dépendance aux droits du lecteur. En lecture `anon`,
// `scpi_operational_status.last_document_period` est NULL (mesuré : 54/54), la
// jointure `source_period <= last_document_period` ne retient aucune ligne, tous
// les compteurs valent 0 et le gate rend PASS. Le même corps rend donc deux
// verdicts selon le rôle du lecteur.
//
// Ce script mesure les défauts bruts, puis qualifie l'écart observé :
//   * `PERIMETER_UNVERIFIABLE` : le lecteur ne voit pas la borne temporelle, donc
//     le verdict publié ne peut rien affirmer. Ni PASS ni « gate honnête ».
//   * `PASS_ON_HIDDEN_DEFECTS` : la borne est connue et le compteur est pourtant
//     inférieur à la mesure — là seulement, un défaut est réellement masqué.
//
// Il ne contacte aucune API d'écriture et ne lit aucune clé privilégiée : la
// clé attendue est la clé publishable déjà servie par le bundle du site.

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
 * Recalcule, par SCPI, les défauts bruts des lignes publiées.
 * Aucun filtre de confiance n'est appliqué : c'est la mesure de référence.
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
 * Détermine si la borne temporelle du gate est lisible par le lecteur courant.
 * Tant que `last_document_period` est NULL partout, aucun verdict publié ne peut
 * être interprété comme une validation : la vérification est impossible.
 */
export function classifyPerimeter(operationalRows) {
  const rows = (operationalRows ?? []).filter((r) => String(r?.scpi_slug ?? '').trim());
  const boundVisible = rows.filter((r) => r?.last_document_period != null).length;
  return {
    funds: rows.length,
    boundVisible,
    boundHidden: rows.length - boundVisible,
    perimeterVerifiable: rows.length > 0 && boundVisible > 0,
  };
}

/**
 * Confronte les compteurs publiés à la mesure brute, en tenant compte du fait
 * que la borne soit vérifiable ou non.
 *
 * Sens de l'erreur : un compteur inférieur à la mesure alors que la borne est
 * connue signifie que le gate a perdu la trace d'un défaut. Quand la borne n'est
 * pas connue, un compteur nul n'est pas une preuve d'absence de défaut : c'est
 * l'aveu que le périmètre n'a pas pu être constitué.
 */
export function classifyFunds({ rawRows, reportedRows, operationalRows = null }) {
  const measured = measureRawDefects(rawRows);
  const reportedBySlug = new Map(
    (reportedRows ?? [])
      .map((r) => [String(r?.scpi_slug ?? '').trim(), r])
      .filter(([slug]) => Boolean(slug)),
  );
  const perimeter = operationalRows ? classifyPerimeter(operationalRows) : null;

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

    // La borne de ce fonds est-elle visible ? Si elle ne l'est pas, le compteur
    // nul ne démontre rien : il faut le dire, pas conclure à un masquage.
    const boundRow = (operationalRows ?? []).find((r) => String(r?.scpi_slug ?? '').trim() === slug);
    const boundKnown = boundRow ? boundRow.last_document_period != null : null;
    const code = boundKnown === false
      ? 'PERIMETER_UNVERIFIABLE'
      : crashStatus === 'PASS' ? 'PASS_ON_HIDDEN_DEFECTS' : 'COUNTER_UNDERCOUNTS';

    findings.push({
      scpi_slug: slug,
      code,
      crash_status: crashStatus,
      gaps,
      measured: raw,
    });
  }

  // Un PASS n'est un mensonge que si le périmètre était réellement constituable.
  const hidden = findings.filter((f) => f.code === 'PASS_ON_HIDDEN_DEFECTS');
  const unverifiable = findings.filter((f) => f.code === 'PERIMETER_UNVERIFIABLE');
  const missing = findings.filter((f) => f.code === 'REPORTED_ROW_MISSING');
  const blockers = [...hidden, ...missing];

  return {
    schema: 'scpi-crash-gate-counter-audit-v2',
    fundsMeasured: measured.size,
    fundsReported: reportedBySlug.size,
    perimeter,
    passOnHiddenDefects: hidden.length,
    undercounting: findings.filter((f) => f.code === 'COUNTER_UNDERCOUNTS').length,
    perimeterUnverifiable: unverifiable.length,
    missingReportedRow: missing.length,
    // `gateHonest` ne porte plus que sur ce qui est démontrable avec les droits
    // du lecteur : un périmètre non vérifiable n'est jamais déclaré honnête.
    gateHonest: blockers.length === 0 && (perimeter?.perimeterVerifiable ?? true),
    blockedFunds: blockers.map((f) => f.scpi_slug),
    findings,
  };
}

function redactKey(key) {
  const value = String(key ?? '');
  if (!value) return '(absente)';
  return `${value.slice(0, 4)}…${value.length} caractères`;
}

// PostgREST plafonne toute réponse à 1000 lignes : une lecture non paginée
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
    // Une table dont aucune ligne n'est lisible n'est pas une erreur : c'est un
    // fait à rapporter (rôle sans droit). La pagination s'arrête simplement.
    if (payload.length < PAGE_SIZE) break;
  }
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
  if (!rawRows.length) throw new Error('scpi_indicator_history: aucune ligne lisible, mesure impossible');
  const reportedRows = await readRows({
    baseUrl,
    apiKey,
    table: 'scpi_crash_test_status',
    select: 'scpi_slug,crash_status,legacy_status,missing_source,low_confidence,active_noncanonical',
    fetchImpl,
  });
  if (!reportedRows.length) throw new Error('scpi_crash_test_status: aucune ligne lisible, mesure impossible');
  const operationalRows = await readRows({
    baseUrl,
    apiKey,
    table: 'scpi_operational_status',
    select: 'scpi_slug,last_document_period',
    fetchImpl,
  });
  return classifyFunds({ rawRows, reportedRows, operationalRows });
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
    if (report.perimeter) {
      const p = report.perimeter;
      console.log(
        `Borne temporelle visible : ${p.boundVisible}/${p.funds} · ` +
        (p.perimeterVerifiable ? 'périmètre vérifiable' : 'PÉRIMÈTRE NON VÉRIFIABLE'),
      );
    }
    console.log(`PASS malgré défaut masqué : ${report.passOnHiddenDefects}`);
    console.log(`Périmètre non vérifiable : ${report.perimeterUnverifiable}`);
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
