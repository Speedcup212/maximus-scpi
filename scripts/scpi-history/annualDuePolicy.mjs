// Les comptes annuels d'une SCPI sont soumis aux associés dans les six mois de
// la clôture. Un exercice clos n'est donc attendu qu'après le 30 juin suivant,
// ou dès qu'un rapport ou une valeur de cet exercice est présent en base.
// Sans cette règle, chaque 1er janvier ajoute un exercice « manquant » à toutes
// les séries alors qu'aucun rapport n'est encore publié.

export function lastDueFiscalYear(today = new Date()) {
  const year = today.getUTCFullYear();
  return today.getUTCMonth() >= 6 ? year - 1 : year - 2;
}

/** Vrai si l'exercice est clos mais que rien n'a encore été publié ni chargé. */
export function isPendingFiscalYear(yearRow, today = new Date()) {
  const statuses = Object.values(yearRow?.metric_statuses || {});
  return Number(yearRow?.fiscal_year) > lastDueFiscalYear(today) &&
    statuses.length > 0 && statuses.every(status => status === 'report_to_discover');
}

/**
 * Retire de la couverture les exercices pas encore dus. Les statuts bloquants
 * et les exercices réellement manquants restent inchangés.
 */
export function withoutPendingYears(readiness, yearRows, today = new Date()) {
  const pending = yearRows.filter(row => row.scpi_slug === readiness.scpi_slug && isPendingFiscalYear(row, today));
  if (!pending.length) return readiness;

  const expected = Number(readiness.years_expected) - pending.length;
  const missing = Number(readiness.metrics_missing || 0) -
    pending.reduce((sum, row) => sum + Number(row.metrics_missing || 0), 0);
  if (expected < 0 || missing < 0) {
    throw new Error('[annual-history] Couverture incohérente : ' + readiness.scpi_slug);
  }
  const adjusted = { ...readiness, years_expected: expected, metrics_missing: missing };
  if (String(readiness.historical_status).startsWith('BLOCKED_')) return adjusted;
  if (expected === 0) return { ...adjusted, historical_status: 'NO_CLOSED_FINANCIAL_YEAR', core_historical_ready: false };
  if (Number(readiness.years_fully_verified) === expected) {
    return { ...adjusted, historical_status: 'CORE_HISTORY_VERIFIED', core_historical_ready: true };
  }
  if (Number(readiness.years_documented) === expected) {
    return { ...adjusted, historical_status: 'CORE_HISTORY_WITH_EXCEPTIONS', core_historical_ready: false };
  }
  return adjusted;
}
