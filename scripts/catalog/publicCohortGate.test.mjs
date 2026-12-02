import test from 'node:test';
import assert from 'node:assert/strict';
import {
  COHORT_GATE_DISABLED_FEATURES,
  COHORT_GATE_RESERVATION,
  applyPublicCohortGate,
} from './publicCohortGate.mjs';

test('une SCPI hors cohorte publique passe en publication avec réserves', () => {
  const row = { 'Nom SCPI': 'X', maximus_publication_status: 'certified' };
  assert.equal(applyPublicCohortGate(row, false), 'gated');
  assert.equal(row.maximus_publication_status, 'published_with_reserves');
  assert.deepEqual(row.maximus_publication_reservations, [COHORT_GATE_RESERVATION]);
  assert.deepEqual(row.maximus_disabled_features, [...COHORT_GATE_DISABLED_FEATURES]);
  assert.equal(row.maximus_cohort_gate, true);
});

test('le verrou est idempotent', () => {
  const row = { 'Nom SCPI': 'X' };
  applyPublicCohortGate(row, false);
  const snapshot = structuredClone(row);
  assert.equal(applyPublicCohortGate(row, false), 'unchanged');
  assert.deepEqual(row, snapshot);
});

test('le retour dans la cohorte restaure exactement l’état antérieur', () => {
  const original = { 'Nom SCPI': 'X', maximus_publication_status: 'certified', TOF: 95 };
  const row = structuredClone(original);
  applyPublicCohortGate(row, false);
  assert.equal(applyPublicCohortGate(row, true), 'released');
  assert.deepEqual(row, original);
});

test('les réserves existantes (cas Sofidynamic) sont conservées puis restaurées', () => {
  const original = {
    'Nom SCPI': 'Sofidynamic',
    maximus_publication_status: 'published_with_reserves',
    maximus_publication_reservations: ['HISTORY_NOT_RECONCILED'],
    maximus_disabled_features: ['suitability_recommendations', 'share_movement_trend'],
  };
  const row = structuredClone(original);
  applyPublicCohortGate(row, false);
  assert.deepEqual(row.maximus_publication_reservations, ['HISTORY_NOT_RECONCILED', COHORT_GATE_RESERVATION]);
  assert.deepEqual(row.maximus_disabled_features, [
    'suitability_recommendations', 'share_movement_trend',
    'uncertified_history_comparison', 'undated_valuation_comparison',
  ]);
  applyPublicCohortGate(row, true);
  assert.deepEqual(row, original);
});

test('une SCPI visible et jamais verrouillée n’est pas modifiée', () => {
  const row = { 'Nom SCPI': 'X', maximus_publication_status: 'certified' };
  const snapshot = structuredClone(row);
  assert.equal(applyPublicCohortGate(row, true), 'unchanged');
  assert.deepEqual(row, snapshot);
});
