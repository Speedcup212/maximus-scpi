// Contrat de régression du contrôle de compteurs du gate public.
// Aucune requête réseau : la surface est simulée par des fixtures.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  auditPublicSurface,
  classifyFunds,
  classifyPerimeter,
  measureRawDefects,
} from './crashGateCounterAudit.mjs';

const row = (slug, period, confidence, extra = {}) => ({
  scpi_slug: slug,
  source_period: period,
  qa_status: 'manual_verified',
  source_confidence: confidence,
  source_url: 'https://issuer.example/bulletin.pdf',
  ...extra,
});

const reported = (slug, crashStatus, counters = {}) => ({
  scpi_slug: slug,
  crash_status: crashStatus,
  low_confidence: 0,
  missing_source: 0,
  active_noncanonical: 0,
  ...counters,
});

const bounded = (slug, period = '2026-T3') => ({ scpi_slug: slug, last_document_period: period });
const unbounded = (slug) => ({ scpi_slug: slug, last_document_period: null });

test('la mesure brute ignore le filtre de confiance du gate et voit les lignes sous le seuil', () => {
  const measured = measureRawDefects([
    row('edissimo', '2026-T2', 0),
    row('edissimo', '2026-T1', 0),
    row('edissimo', '2026-T4', 1),
    row('edissimo', '3T 2026', 1),
  ]);
  const acc = measured.get('edissimo');
  assert.equal(acc.rows, 4);
  assert.equal(acc.low_conf, 2, 'deux lignes sous le seuil doivent rester visibles');
  assert.equal(acc.noncanonical, 1, 'seul l’intitulé « 3T 2026 » sort du format canonique');
});

test('une période hors format canonique est comptée comme non canonique', () => {
  const measured = measureRawDefects([
    row('x', 'T3 2025', 1),
    row('x', '2026/03', 1),
    row('x', null, 1),
    row('x', '2026-T3', 1),
  ]);
  assert.equal(measured.get('x').noncanonical, 3);
});

test('une source sans URL est comptée comme source manquante', () => {
  const measured = measureRawDefects([row('y', '2026-T3', 1, { source_url: null })]);
  assert.equal(measured.get('y').missing_source, 1);
});

test('une ligne invalidée n’est pas un défaut actif, sauf l’exception de politique TOF', () => {
  const measured = measureRawDefects([
    row('z', '2026-T3', 0, { qa_status: 'invalid_tof_rejected' }),
    row('z', '2026-T2', 0, { qa_status: 'invalid_tof_bulletin_source_policy' }),
  ]);
  assert.equal(measured.get('z').low_conf, 1, 'seule l’exception de politique reste active');
});

test('la borne temporelle masquée est mesurée comme un périmètre non vérifiable', () => {
  const perimeter = classifyPerimeter([unbounded('a'), unbounded('b')]);
  assert.equal(perimeter.funds, 2);
  assert.equal(perimeter.boundVisible, 0);
  assert.equal(perimeter.perimeterVerifiable, false);

  const ok = classifyPerimeter([bounded('a'), unbounded('b')]);
  assert.equal(ok.boundVisible, 1);
  assert.equal(ok.perimeterVerifiable, true, 'une seule borne visible suffit à qualifier le régime');
});

test('borne masquée : un compteur nul n’est pas déclaré « défaut masqué » mais non vérifiable', () => {
  // C'est exactement le cas de production : anon ne voit pas la borne, donc
  // low_confidence=0 ne démontre pas l'absence de défaut, mais on ne peut pas
  // non plus affirmer que le gate a menti sur un périmètre constitué.
  const report = classifyFunds({
    rawRows: [row('edissimo', '2026-T2', 0), row('edissimo', '2026-T1', 0)],
    reportedRows: [reported('edissimo', 'PASS', { low_confidence: 0 })],
    operationalRows: [unbounded('edissimo')],
  });
  assert.equal(report.passOnHiddenDefects, 0);
  assert.equal(report.perimeterUnverifiable, 1);
  assert.equal(report.gateHonest, false, 'un périmètre non vérifiable n’est jamais honnête');
  const finding = report.findings.find((f) => f.scpi_slug === 'edissimo');
  assert.equal(finding.code, 'PERIMETER_UNVERIFIABLE');
  assert.equal(finding.gaps[0].measured, 2);
  assert.equal(finding.gaps[0].reported, 0);
});

test('borne visible et compteur nul : là seulement, le défaut est réellement masqué', () => {
  const report = classifyFunds({
    rawRows: [row('edissimo', '2026-T2', 0), row('edissimo', '2026-T1', 0)],
    reportedRows: [reported('edissimo', 'PASS', { low_confidence: 0 })],
    operationalRows: [bounded('edissimo')],
  });
  assert.equal(report.passOnHiddenDefects, 1);
  assert.equal(report.perimeterUnverifiable, 0);
  assert.equal(report.gateHonest, false);
  assert.deepEqual(report.blockedFunds, ['edissimo']);
  assert.equal(report.findings[0].code, 'PASS_ON_HIDDEN_DEFECTS');
});

test('un compteur conforme sous borne visible est un vrai PASS', () => {
  const report = classifyFunds({
    rawRows: [row('ok', '2026-T3', 1)],
    reportedRows: [reported('ok', 'PASS')],
    operationalRows: [bounded('ok')],
  });
  assert.equal(report.gateHonest, true);
  assert.equal(report.passOnHiddenDefects, 0);
  assert.equal(report.perimeterUnverifiable, 0);
  assert.deepEqual(report.blockedFunds, []);
  assert.equal(report.findings[0].code, 'CONSISTENT');
});

test('une sous-évaluation sous borne visible qui ne produit pas de PASS est signalée à part', () => {
  const report = classifyFunds({
    rawRows: [row('w', '2026-T3', 0.5)],
    reportedRows: [reported('w', 'FAIL', { low_confidence: 0 })],
    operationalRows: [bounded('w')],
  });
  assert.equal(report.passOnHiddenDefects, 0);
  assert.equal(report.undercounting, 1);
  assert.equal(report.gateHonest, true, 'un FAIL reste honnête même si son compteur est bas');
});

test('un PASS obtenu en masquant une période non canonique est bloqué', () => {
  const report = classifyFunds({
    rawRows: [row('nc', '3T 2026', 1), row('nc', '2026-T3', 1)],
    reportedRows: [reported('nc', 'PASS', { active_noncanonical: 0 })],
    operationalRows: [bounded('nc')],
  });
  assert.equal(report.passOnHiddenDefects, 1);
  assert.equal(report.gateHonest, false);
  const gap = report.findings.find((f) => f.scpi_slug === 'nc').gaps[0];
  assert.equal(gap.counter, 'active_noncanonical');
  assert.equal(gap.measured, 1);
});

test('un PASS obtenu en masquant une source absente est bloqué', () => {
  const report = classifyFunds({
    rawRows: [row('ms', '2026-T3', 1, { source_url: null })],
    reportedRows: [reported('ms', 'PASS', { missing_source: 0 })],
    operationalRows: [bounded('ms')],
  });
  assert.equal(report.passOnHiddenDefects, 1);
  assert.equal(report.gateHonest, false);
  assert.equal(report.findings[0].gaps[0].counter, 'missing_source');
});

test('un fonds mesuré mais absent du rapport publié bloque le verdict', () => {
  const report = classifyFunds({
    rawRows: [row('ghost', '2026-T3', 1)],
    reportedRows: [],
    operationalRows: [bounded('ghost')],
  });
  assert.equal(report.gateHonest, false);
  assert.equal(report.missingReportedRow, 1);
  assert.equal(report.findings[0].code, 'REPORTED_ROW_MISSING');
});

test('aucune fuite de clé : le rapport ne contient pas la clé utilisée', async () => {
  // Chaîne volontairement non-JWT : un gabarit `eyJ…` déclencherait les
  // scanners de secrets alors qu'il ne s'agit que d'une valeur de test.
  const apiKey = 'cle-de-test-portion-qui-ne-doit-jamais-sortir';
  const fetchImpl = async (input) => {
    const url = String(input);
    if (url.includes('scpi_indicator_history')) {
      return { ok: true, json: async () => [row('edissimo', '2026-T2', 0)] };
    }
    if (url.includes('scpi_operational_status')) {
      return { ok: true, json: async () => [unbounded('edissimo')] };
    }
    return { ok: true, json: async () => [reported('edissimo', 'PASS')] };
  };
  const report = await auditPublicSurface({ baseUrl: 'https://example.supabase.co', apiKey, fetchImpl });
  const serialized = JSON.stringify(report);
  assert.equal(serialized.includes(apiKey), false);
  assert.equal(serialized.includes('ne-doit-jamais-sortir'), false);
  assert.equal(report.perimeterUnverifiable, 1);
});

test('la lecture pagine au-delà du plafond PostgREST de 1000 lignes', async () => {
  const total = 1061;
  const offsets = [];
  const fetchImpl = async (input) => {
    const url = new URL(String(input));
    const isHistory = url.pathname.includes('scpi_indicator_history');
    const offset = Number(url.searchParams.get('offset'));
    const limit = Number(url.searchParams.get('limit'));
    if (isHistory) offsets.push(offset);
    if (url.pathname.includes('scpi_operational_status')) {
      return { ok: true, json: async () => [bounded('slug-00000')] };
    }
    if (!isHistory) return { ok: true, json: async () => [reported('slug-00000', 'PASS')] };
    const rows = [];
    for (let i = offset; i < Math.min(offset + limit, total); i += 1) {
      rows.push(row(`slug-${String(i).padStart(5, '0')}`, '2026-T3', 1));
    }
    return { ok: true, json: async () => rows };
  };
  const report = await auditPublicSurface({ baseUrl: 'https://example.supabase.co', apiKey: 'k', fetchImpl });
  assert.equal(report.fundsMeasured, total, 'aucune ligne ne doit être perdue au-delà de 1000');
  assert.deepEqual(offsets, [0, 1000], 'deux pages suffisent pour 1061 lignes');
});

test('une lecture vide de l’historique est une erreur, jamais un rapport rassurant', async () => {
  const fetchImpl = async () => ({ ok: true, json: async () => [] });
  await assert.rejects(
    () => auditPublicSurface({ baseUrl: 'https://example.supabase.co', apiKey: 'k', fetchImpl }),
    /aucune ligne lisible/,
  );
});

test('une vue de statut vide est aussi une erreur, pas un « tout va bien »', async () => {
  const fetchImpl = async (input) => {
    const url = String(input);
    if (url.includes('scpi_indicator_history')) {
      return { ok: true, json: async () => [row('a', '2026-T3', 1)] };
    }
    return { ok: true, json: async () => [] };
  };
  await assert.rejects(
    () => auditPublicSurface({ baseUrl: 'https://example.supabase.co', apiKey: 'k', fetchImpl }),
    /scpi_crash_test_status: aucune ligne lisible/,
  );
});

test('le contrôle interroge exactement les trois surfaces attendues, en lecture seule', async () => {
  const calls = [];
  const fetchImpl = async (input, init) => {
    const url = String(input);
    calls.push({ url, method: init?.method ?? 'GET' });
    if (url.includes('scpi_indicator_history')) {
      return { ok: true, json: async () => [row('a', '2026-T3', 1)] };
    }
    if (url.includes('scpi_operational_status')) {
      return { ok: true, json: async () => [bounded('a')] };
    }
    return { ok: true, json: async () => [reported('a', 'PASS')] };
  };
  await auditPublicSurface({ baseUrl: 'https://example.supabase.co', apiKey: 'k', fetchImpl });
  assert.equal(calls.length, 3, 'trois tables lues sur une page chacune');
  for (const call of calls) assert.equal(call.method, 'GET');
  assert.match(calls[0].url, /scpi_indicator_history/);
  assert.match(calls[1].url, /scpi_crash_test_status/);
  assert.match(calls[2].url, /scpi_operational_status/);
});

test('une erreur HTTP est remontée au lieu d’un rapport vide rassurant', async () => {
  const fetchImpl = async () => ({ ok: false, status: 403, text: async () => 'permission denied' });
  await assert.rejects(
    () => auditPublicSurface({ baseUrl: 'https://example.supabase.co', apiKey: 'k', fetchImpl }),
    /HTTP 403/,
  );
});
