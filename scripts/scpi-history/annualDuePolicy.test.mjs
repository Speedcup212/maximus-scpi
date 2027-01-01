import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isPendingFiscalYear, lastDueFiscalYear, withoutPendingYears } from './annualDuePolicy.mjs';

const at = iso => new Date(iso + 'T12:00:00Z');
const all = status => ({ distribution_totale_par_part: status, valeur_realisation_par_part: status, valeur_reconstitution_par_part: status });
const y2026 = (statuses = all('report_to_discover'), missing = 3) =>
  ({ scpi_slug: 'corum-eurion', fiscal_year: 2026, metrics_missing: missing, metric_statuses: statuses });
const eurion = { scpi_slug: 'corum-eurion', years_expected: 7, years_fully_verified: 6, years_documented: 6,
  metrics_missing: 3, historical_status: 'HISTORY_INCOMPLETE', core_historical_ready: false };

test('Un exercice clos devient attendu le 1er juillet suivant', () => {
  assert.equal(lastDueFiscalYear(at('2026-12-31')), 2025);
  assert.equal(lastDueFiscalYear(at('2027-01-01')), 2025);
  assert.equal(lastDueFiscalYear(at('2027-06-30')), 2025);
  assert.equal(lastDueFiscalYear(at('2027-07-01')), 2026);
});

test('1er janvier : la série vérifiée reste complète tant que le rapport n’est pas paru', () => {
  const r = withoutPendingYears(eurion, [y2026()], at('2027-01-01'));
  assert.deepEqual([r.years_expected, r.years_fully_verified, r.metrics_missing], [6, 6, 0]);
  assert.equal(r.historical_status, 'CORE_HISTORY_VERIFIED');
  assert.equal(r.core_historical_ready, true);
});

test('1er juillet : un exercice non chargé redevient manquant', () => {
  assert.deepEqual(withoutPendingYears(eurion, [y2026()], at('2027-07-01')), eurion);
});

test('Un rapport trouvé avant l’échéance fait immédiatement compter l’exercice', () => {
  for (const status of ['report_found_metric_missing', 'report_pending_qa', 'unverified_value', 'verified_value']) {
    const row = y2026({ ...all('report_to_discover'), valeur_realisation_par_part: status });
    assert.equal(isPendingFiscalYear(row, at('2027-03-01')), false);
    assert.deepEqual(withoutPendingYears(eurion, [row], at('2027-03-01')), eurion);
  }
});

test('Un ancien exercice manquant n’est jamais masqué', () => {
  const gap = { ...eurion, years_fully_verified: 5, years_documented: 5, metrics_missing: 6 };
  const y2023 = { ...y2026(), fiscal_year: 2023 };
  const r = withoutPendingYears(gap, [y2023, y2026()], at('2027-01-01'));
  assert.deepEqual([r.years_expected, r.metrics_missing, r.historical_status, r.core_historical_ready],
    [6, 3, 'HISTORY_INCOMPLETE', false]);
});

test('Un statut bloquant reste bloquant et une fiche étrangère n’est pas modifiée', () => {
  const edr = { ...eurion, scpi_slug: 'edr-europa', years_expected: 3, years_fully_verified: 1, years_documented: 2,
    historical_status: 'BLOCKED_MULTIPLE_FISCAL_CLOSINGS' };
  const r = withoutPendingYears(edr, [{ ...y2026(), scpi_slug: 'edr-europa' }], at('2027-01-01'));
  assert.deepEqual([r.years_expected, r.metrics_missing, r.historical_status, r.core_historical_ready],
    [2, 0, 'BLOCKED_MULTIPLE_FISCAL_CLOSINGS', false]);
  assert.deepEqual(withoutPendingYears(edr, [y2026()], at('2027-01-01')), edr);
});
