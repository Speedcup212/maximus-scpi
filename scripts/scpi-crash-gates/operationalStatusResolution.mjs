// RECOVERY-227 — résolution ciblée des deux prédicats de `scpi_operational_status`.
//
// La contre-vérification privilégiée du 29/11/2026 a établi la définition
// déployée des deux prédicats qui bloquent la certification :
//
//   1. `source_ready` exige `scpi_source_registry.verification_status = 'verified'`
//      ET `confidence_level = 'high'`. Aucune autre condition ne le rend vrai.
//   2. `quarterly_blockers` compte les bulletins de `scpi_backfill_queue`
//      jusqu'à `last_document_period` dont le `status` n'est ni `already_loaded`
//      ni `not_applicable`.
//
// `operational_status = 'DONE'` exige en plus zéro blocker trimestriel, annuel
// et annuel non certifié, `source_ready` et `trajectory_ready`.
//
// Ce module ne force RIEN. Il décompose les deux prédicats en éléments
// vérifiables et refuse de conclure quand la preuve manque. Il est volontairement
// pur : il ne lit pas la base lui-même, pour que la même logique soit testable
// sans réseau ni clé. L'appelant fournit des lignes déjà lues avec les droits
// nécessaires.
//
// ATTENTION : `scpi_source_registry` et `scpi_backfill_queue` ne sont PAS
// lisibles par le rôle `anon` (mesuré le 29/11/2026 : 0 ligne rendue). Une
// lecture publique produit donc un dossier vide, jamais un dossier vert : c'est
// exactement le fail-closed que ce module doit conserver.

export const REGISTRY_VERIFIED = 'verified';
export const REGISTRY_HIGH_CONFIDENCE = 'high';
export const SETTLED_QUEUE_STATUSES = Object.freeze(['already_loaded', 'not_applicable']);

const norm = (value) => String(value ?? '').trim().toLowerCase();

// Un statut de file est « soldé » s'il est déjà chargé ou explicitement sans
// objet. Tout le reste compte comme blocker tant que la période est couverte.
export function isSettledQueueStatus(status) {
  return SETTLED_QUEUE_STATUSES.includes(norm(status));
}

/**
 * Décompose `source_ready` en ses deux littéraux. Une ligne de registre absente
 * ou illisible ne devient jamais « prête » : l'absence de preuve reste une
 * absence, et le prédicat est faux.
 */
export function explainSourceReady(registryRow) {
  if (!registryRow) {
    return {
      predicate: 'source_ready',
      value: false,
      reasons: ['REGISTRY_ROW_ABSENT'],
      detail: { verificationStatus: null, confidenceLevel: null },
    };
  }
  const verificationStatus = registryRow.verification_status ?? null;
  const confidenceLevel = registryRow.confidence_level ?? null;
  const reasons = [];
  if (norm(verificationStatus) !== REGISTRY_VERIFIED) reasons.push('VERIFICATION_STATUS_NOT_VERIFIED');
  if (norm(confidenceLevel) !== REGISTRY_HIGH_CONFIDENCE) reasons.push('CONFIDENCE_LEVEL_NOT_HIGH');
  return {
    predicate: 'source_ready',
    value: reasons.length === 0,
    reasons,
    detail: { verificationStatus, confidenceLevel },
    // Ce qu'il faudrait produire pour faire basculer le prédicat, sans jamais
    // décider soi-même de le faire.
    requiredEvidence: reasons.length === 0 ? [] : [
      'DIC, note d\'information et rapport annuel officiels servis en https',
      'verification_status écrit par une revue traçable, pas par un script de confort',
    ],
  };
}

/**
 * Décompose `quarterly_blockers` : nombre de bulletins dus jusqu'à la borne qui
 * ne sont ni chargés ni sans objet. Un bulletin postérieur à la borne ne compte
 * pas. Une borne inconnue rend le décompte indéterminé — et l'indéterminé n'est
 * pas zéro.
 */
export function explainQuarterlyBlockers({ lastDocumentPeriod, queueRows }) {
  const bound = String(lastDocumentPeriod ?? '').trim();
  if (!bound) {
    return {
      predicate: 'quarterly_blockers',
      value: null,
      determined: false,
      reasons: ['LAST_DOCUMENT_PERIOD_UNKNOWN'],
      blocking: [],
      settled: [],
    };
  }
  const rows = (queueRows ?? []).filter((r) => String(r?.scpi_slug ?? '').trim() || true);
  const blocking = [];
  const settled = [];
  const outOfRange = [];
  for (const row of rows) {
    const period = String(row?.source_period ?? '').trim();
    // Comparaison lexicographique valide pour le format `AAAA-TN`, et sûre pour
    // tout autre format : une période illisible n'est pas comptée comme couverte.
    if (!/^\d{4}-T[1-4]$/.test(period)) {
      outOfRange.push({ period, status: row?.status ?? null, why: 'PERIOD_NOT_CANONICAL' });
      continue;
    }
    if (period > bound) {
      outOfRange.push({ period, status: row?.status ?? null, why: 'AFTER_BOUND' });
      continue;
    }
    const entry = { period, status: row?.status ?? null, sourceKind: row?.source_kind ?? null };
    if (isSettledQueueStatus(row?.status)) settled.push(entry);
    else blocking.push(entry);
  }
  return {
    predicate: 'quarterly_blockers',
    value: blocking.length,
    determined: true,
    reasons: blocking.length ? ['UNSETTLED_QUEUE_ROWS'] : [],
    blocking,
    settled,
    outOfRange,
  };
}

/**
 * Assemble le dossier d'un fonds. `done` n'est vrai que si les deux prédicats
 * sont établis ET vrais ; un prédicat indéterminé rend le fonds non concluable.
 */
export function explainOperationalStatus({ scpiSlug, registryRow, queueRows, lastDocumentPeriod }) {
  const sourceReady = explainSourceReady(registryRow);
  const quarterly = explainQuarterlyBlockers({ lastDocumentPeriod, queueRows });
  const determined = quarterly.determined;
  return {
    schema: 'scpi-operational-status-resolution-v1',
    scpiSlug,
    lastDocumentPeriod: lastDocumentPeriod ?? null,
    sourceReady,
    quarterlyBlockers: quarterly,
    // `notForced` est le garde principal de ce module : il ne propose aucun
    // chemin qui écrive un statut, une confiance ou une période.
    notForced: true,
    done: determined && sourceReady.value && quarterly.value === 0,
    conclusion:
      !determined
        ? 'INDETERMINATE_MISSING_BOUND'
        : sourceReady.value && quarterly.value === 0
          ? 'PREDICATES_SATISFIED'
          : 'BLOCKERS_REMAIN',
  };
}

/**
 * Refuse explicitement de conclure quand les tables nécessaires ne sont pas
 * lisibles par le lecteur courant. C'est le cas d'`anon` en production.
 */
export function assertPrivilegedRead({ registryRowCount, queueRowCount }) {
  if (registryRowCount === 0) {
    throw new Error(
      'REGISTRY_NOT_READABLE: scpi_source_registry ne rend aucune ligne ; '
      + 'la résolution des prédicats exige une lecture privilégiée, pas une lecture publique.',
    );
  }
  if (queueRowCount === 0) {
    throw new Error(
      'QUEUE_NOT_READABLE: scpi_backfill_queue ne rend aucune ligne ; '
      + 'zéro ligne lisible n\'est pas zéro blocker.',
    );
  }
  return true;
}
