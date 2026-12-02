// Contrat de la résolution ciblée des deux prédicats de scpi_operational_status.
// Aucune requête réseau, aucune clé : la logique est pure et testée sur fixtures.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assertPrivilegedRead,
  explainOperationalStatus,
  explainQuarterlyBlockers,
  explainSourceReady,
  isSettledQueueStatus,
} from './operationalStatusResolution.mjs';

const registry = (over = {}) => ({
  scpi_slug: 'x',
  verification_status: 'verified',
  confidence_level: 'high',
  ...over,
});

const queueRow = (period, status, extra = {}) => ({
  scpi_slug: 'x',
  source_period: period,
  source_kind: 'bulletin',
  status,
  ...extra,
});

test('source_ready exige exactement verified + high', () => {
  assert.equal(explainSourceReady(registry()).value, true);
  for (const bad of [
    registry({ verification_status: 'incomplete' }),
    registry({ confidence_level: 'low' }),
    registry({ verification_status: 'verified', confidence_level: null }),
    registry({ verification_status: null }),
  ]) {
    assert.equal(explainSourceReady(bad).value, false, JSON.stringify(bad));
  }
});

test('une ligne de registre absente ne rend jamais source_ready vrai', () => {
  const result = explainSourceReady(null);
  assert.equal(result.value, false);
  assert.deepEqual(result.reasons, ['REGISTRY_ROW_ABSENT']);
  assert.equal(result.detail.verificationStatus, null);
});

test('les raisons du refus sont nommées, pas résumées', () => {
  const result = explainSourceReady({ verification_status: 'incomplete', confidence_level: 'low' });
  assert.deepEqual(result.reasons, ['VERIFICATION_STATUS_NOT_VERIFIED', 'CONFIDENCE_LEVEL_NOT_HIGH']);
  assert.equal(result.requiredEvidence.length, 2, 'la preuve manquante doit être explicite');
  assert.equal(/SET |UPDATE /i.test(JSON.stringify(result)), false, 'aucune écriture proposée');
});

test('already_loaded et not_applicable sont soldés, tout le reste bloque', () => {
  for (const s of ['already_loaded', 'not_applicable', 'ALREADY_LOADED', ' not_applicable ']) {
    assert.equal(isSettledQueueStatus(s), true, s);
  }
  for (const s of ['to_discover', 'qa_review', 'needs_review', '', null, 'failed']) {
    assert.equal(isSettledQueueStatus(s), false, String(s));
  }
});

test('quarterly_blockers ne compte que les périodes couvertes par la borne', () => {
  const result = explainQuarterlyBlockers({
    lastDocumentPeriod: '2026-T3',
    queueRows: [
      queueRow('2026-T1', 'already_loaded'),
      queueRow('2026-T2', 'not_applicable'),
      queueRow('2026-T3', 'to_discover'),
      queueRow('2026-T4', 'to_discover'),
    ],
  });
  assert.equal(result.value, 1, 'seul 2026-T3, non soldé, est dans le périmètre');
  assert.deepEqual(result.blocking.map((b) => b.period), ['2026-T3']);
  assert.equal(result.outOfRange.length, 1);
  assert.equal(result.outOfRange[0].why, 'AFTER_BOUND');
});

test('une borne inconnue rend le décompte indéterminé, jamais nul', () => {
  for (const bound of [null, '', '   ']) {
    const result = explainQuarterlyBlockers({ lastDocumentPeriod: bound, queueRows: [] });
    assert.equal(result.value, null, 'l’indéterminé ne doit pas devenir 0');
    assert.equal(result.determined, false);
    assert.deepEqual(result.reasons, ['LAST_DOCUMENT_PERIOD_UNKNOWN']);
  }
});

test('une période illisible n’est jamais comptée comme couverte ni comme soldée', () => {
  const result = explainQuarterlyBlockers({
    lastDocumentPeriod: '2026-T3',
    queueRows: [queueRow('3T 2026', 'already_loaded'), queueRow(null, 'already_loaded')],
  });
  assert.equal(result.value, 0);
  assert.equal(result.settled.length, 0);
  assert.equal(result.outOfRange.length, 2);
  assert.ok(result.outOfRange.every((r) => r.why === 'PERIOD_NOT_CANONICAL'));
});

test('le cas Kyaneos mesuré : registre incomplete/low et file T3 to_discover', () => {
  const dossier = explainOperationalStatus({
    scpiSlug: 'kyaneos-pierre',
    registryRow: { verification_status: 'incomplete', confidence_level: 'low' },
    lastDocumentPeriod: '2026-T3',
    queueRows: [queueRow('2026-T2', 'already_loaded'), queueRow('2026-T3', 'to_discover')],
  });
  assert.equal(dossier.sourceReady.value, false);
  assert.equal(dossier.quarterlyBlockers.value, 1);
  assert.equal(dossier.done, false);
  assert.equal(dossier.conclusion, 'BLOCKERS_REMAIN');
  assert.equal(dossier.notForced, true);
});

test('les deux prédicats vrais et zéro blocker donnent PREDICATES_SATISFIED', () => {
  const dossier = explainOperationalStatus({
    scpiSlug: 'sain',
    registryRow: registry(),
    lastDocumentPeriod: '2026-T3',
    queueRows: [queueRow('2026-T3', 'already_loaded')],
  });
  assert.equal(dossier.done, true);
  assert.equal(dossier.conclusion, 'PREDICATES_SATISFIED');
});

test('sans borne, le fonds n’est pas concluable même si le registre est vert', () => {
  const dossier = explainOperationalStatus({
    scpiSlug: 'sans-borne',
    registryRow: registry(),
    lastDocumentPeriod: null,
    queueRows: [queueRow('2026-T3', 'already_loaded')],
  });
  assert.equal(dossier.done, false);
  assert.equal(dossier.conclusion, 'INDETERMINATE_MISSING_BOUND');
});

test('une lecture publique vide est refusée explicitement, pas interprétée comme verte', () => {
  assert.throws(() => assertPrivilegedRead({ registryRowCount: 0, queueRowCount: 0 }), /REGISTRY_NOT_READABLE/);
  assert.throws(() => assertPrivilegedRead({ registryRowCount: 5, queueRowCount: 0 }), /QUEUE_NOT_READABLE/);
  assert.equal(assertPrivilegedRead({ registryRowCount: 5, queueRowCount: 3 }), true);
});

test('aucun chemin de ce module ne produit un ordre d’écriture', () => {
  const sample = explainOperationalStatus({
    scpiSlug: 'x',
    registryRow: registry({ verification_status: 'incomplete' }),
    lastDocumentPeriod: '2026-T3',
    queueRows: [queueRow('2026-T3', 'to_discover')],
  });
  const serialized = JSON.stringify(sample);
  for (const forbidden of ['SET source_confidence', 'SET verification_status', 'UPDATE ', 'INSERT INTO']) {
    assert.equal(serialized.includes(forbidden), false, `« ${forbidden} » ne doit jamais apparaître`);
  }
});
