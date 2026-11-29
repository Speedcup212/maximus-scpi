// Contrat de régression du contrôle de compteurs du gate public.
// Aucune requête réseau : la surface est simulée par des fixtures.
import test from 'node:test';
import assert from 'node:assert/strict';
import { auditPublicSurface, classifyFunds, measureRawDefects } from './crashGateCounterAudit.mjs';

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

test('la mesure brute ignore le filtre de confiance que le gate applique avant de compter', () => {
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

test('le cas mesuré en production est détecté : PASS avec deux lignes à confiance nulle', () => {
  const report = classifyFunds({
    rawRows: [row('edissimo', '2026-T2', 0), row('edissimo', '2026-T1', 0)],
    reportedRows: [reported('edissimo', 'PASS', { low_confidence: 0 })],
  });
  assert.equal(report.gateHonest, false);
  assert.equal(report.passOnHiddenDefects, 1);
  assert.deepEqual(report.blockedFunds, ['edissimo']);
  const finding = report.findings.find((f) => f.scpi_slug === 'edissimo');
  assert.equal(finding.code, 'PASS_ON_HIDDEN_DEFECTS');
  assert.equal(finding.gaps[0].counter, 'low_confidence');
  assert.equal(finding.gaps[0].published === undefined, true);
  assert.equal(finding.gaps[0].reported, 0);
  assert.equal(finding.gaps[0].measured, 2);
});

test('une sous-évaluation qui ne produit pas encore de PASS est signalée séparément', () => {
  const report = classifyFunds({
    rawRows: [row('w', '2026-T3', 0.5)],
    reportedRows: [reported('w', 'FAIL', { low_confidence: 0 })],
  });
  assert.equal(report.passOnHiddenDefects, 0);
  assert.equal(report.undercounting, 1);
  assert.equal(report.gateHonest, true, 'un FAIL reste honnête même si son compteur est bas');
});

test('un PASS obtenu en masquant une période non canonique est aussi bloqué', () => {
  const report = classifyFunds({
    rawRows: [row('nc', '3T 2026', 1), row('nc', '2026-T3', 1)],
    reportedRows: [reported('nc', 'PASS', { active_noncanonical: 0 })],
  });
  assert.equal(report.passOnHiddenDefects, 1);
  assert.equal(report.gateHonest, false);
  const gap = report.findings.find((f) => f.scpi_slug === 'nc').gaps[0];
  assert.equal(gap.counter, 'active_noncanonical');
  assert.equal(gap.measured, 1);
});

test('un PASS obtenu en masquant une source absente est aussi bloqué', () => {
  const report = classifyFunds({
    rawRows: [row('ms', '2026-T3', 1, { source_url: null })],
    reportedRows: [reported('ms', 'PASS', { missing_source: 0 })],
  });
  assert.equal(report.passOnHiddenDefects, 1);
  assert.equal(report.gateHonest, false);
  assert.equal(report.findings[0].gaps[0].counter, 'missing_source');
});

test('un fonds dont le compteur est correct n’est pas signalé', () => {
  const report = classifyFunds({
    rawRows: [row('ok', '2026-T3', 1)],
    reportedRows: [reported('ok', 'PASS')],
  });
  assert.equal(report.gateHonest, true);
  assert.deepEqual(report.blockedFunds, []);
  assert.equal(report.findings[0].code, 'CONSISTENT');
});

test('un fonds mesuré mais absent du rapport publié bloque le verdict', () => {
  const report = classifyFunds({
    rawRows: [row('ghost', '2026-T3', 1)],
    reportedRows: [],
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
    return { ok: true, json: async () => [reported('edissimo', 'PASS')] };
  };
  const report = await auditPublicSurface({ baseUrl: 'https://example.supabase.co', apiKey, fetchImpl });
  const serialized = JSON.stringify(report);
  assert.equal(serialized.includes(apiKey), false);
  assert.equal(serialized.includes('ne-doit-jamais-sortir'), false);
  assert.equal(report.passOnHiddenDefects, 1);
});

test('la lecture pagine au-delà du plafond PostgREST de 1000 lignes', async () => {
  const total = 1061;
  const offsets = [];
  const fetchImpl = async (input) => {
    const url = new URL(String(input));
    const isHistory = url.pathname.includes('scpi_indicator_history');
    const offset = Number(url.searchParams.get('offset'));
    const limit = Number(url.searchParams.get('limit'));
    if (!isHistory) return { ok: true, json: async () => [reported('slug-00000', 'PASS')] };
    offsets.push(offset);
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

test('une lecture vide est une erreur, jamais un rapport rassurant', async () => {
  const fetchImpl = async () => ({ ok: true, json: async () => [] });
  await assert.rejects(
    () => auditPublicSurface({ baseUrl: 'https://example.supabase.co', apiKey: 'k', fetchImpl }),
    /aucune ligne lisible/,
  );
});

test('le contrôle interroge exactement les deux surfaces attendues, en lecture seule', async () => {
  const calls = [];
  const fetchImpl = async (input, init) => {
    const url = String(input);
    calls.push({ url, method: init?.method ?? 'GET' });
    const payload = url.includes('scpi_indicator_history')
      ? [row('a', '2026-T3', 1)]
      : [reported('a', 'PASS')];
    return { ok: true, json: async () => payload };
  };
  await auditPublicSurface({ baseUrl: 'https://example.supabase.co', apiKey: 'k', fetchImpl });
  assert.equal(calls.length, 2, 'une page suffit pour deux tables vides');
  for (const call of calls) assert.equal(call.method, 'GET');
  assert.match(calls[0].url, /scpi_indicator_history/);
  assert.match(calls[1].url, /scpi_crash_test_status/);
});

test('une erreur HTTP est remontée au lieu d’un rapport vide rassurant', async () => {
  const fetchImpl = async () => ({ ok: false, status: 403, text: async () => 'permission denied' });
  await assert.rejects(
    () => auditPublicSurface({ baseUrl: 'https://example.supabase.co', apiKey: 'k', fetchImpl }),
    /HTTP 403/,
  );
});
