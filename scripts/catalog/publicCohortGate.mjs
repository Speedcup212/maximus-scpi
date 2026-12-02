// #512 — Verrou de la cohorte publique appliqué au catalogue commité.
//
// La synchronisation du build lit Supabase avec la clé anon : une SCPI absente de cette
// lecture est hors cohorte publique (publication non autorisée, cf. #311). Sa fiche reste
// en ligne avec ses derniers chiffres prouvés et datés, mais elle n'est jamais présentée
// comme certifiée : régime existant « publication avec réserves » (badge daté, aucun score,
// aucune simulation, sélection bloquée). La levée est automatique au retour dans la cohorte.
// Aucune liste n'est saisie à la main : l'état vient uniquement du verrou Supabase.

export const COHORT_GATE_RESERVATION = 'CERTIFICATION_RENEWAL_PENDING';
export const COHORT_GATE_DISABLED_FEATURES = Object.freeze([
  'suitability_recommendations',
  'uncertified_history_comparison',
  'undated_valuation_comparison',
]);

const union = (current, extra) => {
  const base = Array.isArray(current) ? current.filter((value) => typeof value === 'string') : [];
  return [...new Set([...base, ...extra])];
};

/**
 * Applique (ou lève) le verrou sur une ligne du catalogue. Idempotent.
 * @param {Record<string, any>} row ligne de src/data/scpi_complet.json (modifiée en place)
 * @param {boolean} visibleInPublicCohort vrai si la lecture anon a renvoyé la SCPI
 * @returns {'gated' | 'released' | 'unchanged'}
 */
export function applyPublicCohortGate(row, visibleInPublicCohort) {
  const alreadyGated = row.maximus_cohort_gate === true;

  if (!visibleInPublicCohort) {
    if (!alreadyGated) {
      // Mémoriser l'état antérieur exact pour une levée sans perte (ex. Sofidynamic).
      row.maximus_cohort_gate_previous = {
        status: row.maximus_publication_status ?? null,
        reservations: Array.isArray(row.maximus_publication_reservations) ? [...row.maximus_publication_reservations] : null,
        disabled: Array.isArray(row.maximus_disabled_features) ? [...row.maximus_disabled_features] : null,
      };
    }
    row.maximus_cohort_gate = true;
    row.maximus_publication_status = 'published_with_reserves';
    row.maximus_publication_reservations = union(row.maximus_publication_reservations, [COHORT_GATE_RESERVATION]);
    row.maximus_disabled_features = union(row.maximus_disabled_features, COHORT_GATE_DISABLED_FEATURES);
    return alreadyGated ? 'unchanged' : 'gated';
  }

  if (!alreadyGated) return 'unchanged';

  const previous = row.maximus_cohort_gate_previous || {};
  const restore = (key, value) => {
    if (value === null || value === undefined) delete row[key];
    else row[key] = value;
  };
  restore('maximus_publication_status', previous.status);
  restore('maximus_publication_reservations', previous.reservations);
  restore('maximus_disabled_features', previous.disabled);
  delete row.maximus_cohort_gate;
  delete row.maximus_cohort_gate_previous;
  return 'released';
}
