// Tests du paquet de ré-extraction Kyaneos T3 (lecture seule).
//
// Deux propriétés rendent ce paquet crédible :
//   1. l'alignement des colonnes ne dépend PAS de la valeur lue — il vient de la
//      géométrie du document, sinon il suffirait de « trouver » le bon nombre ;
//   2. aucune métrique n'est promue par défaut : une valeur absente reste ABSENTE
//      et bloque la certification au lieu d'être remplacée par une valeur plausible.

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  KYANEOS_T3_BULLETIN_ROW,
  KYANEOS_T3_REFERENCE,
  KYANEOS_T3_TD_SEMANTICS,
  assertOfficialDocument,
  atomicWritePlan,
  buildReextractionPlan,
  independentQa,
  parseCountCell,
  parseMonetaryCell,
  reconcilePartsAndPrice,
  sha256,
} from './kyaneosT3ReextractionPackage.mjs';
import { normalizePeriod } from './kyaneosT3LayoutText.mjs';

const PARTS = ['1 965 867', '1 989 709', '2 022 738', '2 045 350'];
const CAPITAL = ['440 354 k€', '445 694 k€', '453 093 k€', '458 158 k€'];
const PERIODS = ['2025-T4', '2026-T1', '2026-T2', '2026-T3'];

function series(values, periods = PERIODS) {
  return values.map((str, index) => ({ period: periods[index], str, x: 0 }));
}

function planWith(overrides = {}) {
  return buildReextractionPlan({
    layout: { pagesCount: 9, pages: [] },
    extraction: {},
    extractionConfidence: 0.3,
    ...overrides,
  });
}

/**
 * Extraction conforme au PDF officiel. Le nombre de parts est volontairement
 * absent : c'est exactement ce que produit le parcours actuel, et le paquet doit
 * le dire au lieu de le combler.
 */
const EXTRACTION_CURRENT = Object.freeze({
  chiffres_cles: {
    prix_part: 224,
    taux_occupation_financier: 0.885,
    taux_distribution: 0.0428,
    capitalisation: 458_000_000,
  },
  maximus_indicators: { valeur_realisation: 186.49, prix_retrait: 199.36 },
  valorisation_risque: { prix_reconstitution: 225.02 },
});

test('les en-têtes « 3T 2026 », « T3 2026 » et « 2026-T3 » désignent la même période', () => {
  assert.equal(normalizePeriod('3T 2026'), '2026-T3');
  assert.equal(normalizePeriod('T3 2026'), '2026-T3');
  assert.equal(normalizePeriod('2026-T3'), '2026-T3');
  assert.equal(normalizePeriod('2025-T4'), '2025-T4');
  assert.equal(normalizePeriod('Cours 224 €'), null);
});

test('un montant en milliers est converti en euros, une cellule illisible reste nulle', () => {
  assert.equal(parseMonetaryCell('458 158 k€'), 458_158_000);
  assert.equal(parseMonetaryCell('458 M€'), 458_000_000);
  assert.equal(parseMonetaryCell('458 158'), null);
  assert.equal(parseMonetaryCell(''), null);
});

test('un nombre de parts se lit tel quel, sans concaténer deux colonnes', () => {
  assert.equal(parseCountCell('2 045 350'), 2_045_350);
  assert.equal(parseCountCell('1 965 8671 989 709'), null);
  assert.equal(parseCountCell('-'), null);
});

test('parts × prix concorde avec la capitalisation publiée sur les quatre colonnes', () => {
  const result = reconcilePartsAndPrice({
    parts: series(PARTS),
    capitalisation: series(CAPITAL),
    price: 224,
  });

  assert.equal(result.ok, true);
  assert.equal(result.rows.length, 4);
  for (const row of result.rows) {
    // La capitalisation est publiée arrondie au millier d'euros.
    assert.ok(Math.abs(row.gapEur) <= 1_000, row.period);
    assert.equal(row.withinRounding, true, row.period);
  }
  assert.equal(result.rows.at(-1).period, '2026-T3');
  assert.equal(result.rows.at(-1).parts, 2_045_350);
});

test('un appariement de colonnes erroné est détecté, jamais publié', () => {
  // Deux colonnes de parts échangées produiraient des écarts de plusieurs
  // millions d'euros : le contrôle doit refuser, pas arrondir.
  const swapped = ['2 045 350', '1 989 709', '2 022 738', '1 965 867'];
  const result = reconcilePartsAndPrice({
    parts: series(swapped),
    capitalisation: series(CAPITAL),
    price: 224,
  });

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'PART_PRICE_RECONCILIATION_FAILED');
  assert.ok(result.rows.some((row) => row.withinRounding === false));
});

test('un prix de part illisible n’autorise aucun calcul', () => {
  const result = reconcilePartsAndPrice({
    parts: series(PARTS), capitalisation: series(CAPITAL), price: null,
  });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'PRICE_UNREADABLE');
});

test('le plan est en lecture seule et ne déclare aucune dépendance à la valeur lue', () => {
  const plan = planWith();
  assert.equal(plan.readOnly, true);
  assert.equal(plan.alignment.dependsOnValueMagnitude, false);
  assert.equal(plan.schema, 'kyaneos-t3-reextraction-plan-v3');
});

test('les dates effectives du bloc « Valeurs de part » restent distinctes du trimestre', () => {
  const plan = planWith();
  assert.equal(plan.effectiveDates.partsBlockEffectiveDate, '2026-06-30');
  assert.equal(plan.effectiveDates.bulletinPeriodEnd, '2026-09-30');
  assert.equal(plan.effectiveDates.conflated, false);
  for (const metric of plan.metrics.filter((m) => m.unit === 'EUR/part')) {
    assert.equal(metric.effectiveDate, '2026-06-30', metric.key);
  }
  for (const key of ['tof', 'td', 'nombreParts', 'capitalisationEur']) {
    const metric = plan.metrics.find((m) => m.key === key);
    assert.equal(metric.effectiveDate, '2026-09-30', key);
  }
});

test('la QA signale le nombre de parts absent au lieu de le considérer comme un succès', () => {
  const qa = independentQa({ plan: planWith(), extraction: EXTRACTION_CURRENT });

  assert.equal(qa.certificationAllowed, false);
  assert.equal(qa.matched, 6);
  assert.equal(qa.total, 8);
  // Deux écarts réels, pas un : le nombre de parts n'est pas extrait par la vue
  // texte, ET la capitalisation extraite est l'encart arrondi (458 M€) alors que
  // la référence est désormais la cellule précise du tableau (458 158 k€).
  // Un contrat unifié rend cet écart visible au lieu de le tolérer.
  assert.deepEqual(qa.blockedBy, ['nombreParts:ABSENT', 'capitalisationEur:MISMATCH']);

  const parts = qa.checks.find((check) => check.key === 'nombreParts');
  assert.equal(parts.actual, null);
  assert.equal(parts.status, 'ABSENT');

  const capitalisation = qa.checks.find((check) => check.key === 'capitalisationEur');
  assert.equal(capitalisation.expected, 458_158_000);
  assert.equal(capitalisation.actual, 458_000_000);
  assert.equal(capitalisation.status, 'MISMATCH');
});

test('une extraction portant la capitalisation précise concorde, sans tolérance', () => {
  const extraction = {
    ...EXTRACTION_CURRENT,
    chiffres_cles: { ...EXTRACTION_CURRENT.chiffres_cles, capitalisation: 458_158_000, nombre_parts: 2_045_350 },
  };
  const qa = independentQa({ plan: planWith(), extraction });

  assert.equal(qa.matched, 8);
  assert.equal(qa.total, 8);
  assert.deepEqual(qa.blockedBy, []);
  // 8/8 n'autorise toujours pas la certification ni la promotion du TD.
  assert.equal(qa.certificationAllowed, false);
  assert.deepEqual(qa.promotionBlockedBy, ['TD_REFERENCE_YEAR_UNKNOWN']);
});

test('une valeur différente de la référence est un MISMATCH, pas un match tolérant', () => {
  const extraction = {
    ...EXTRACTION_CURRENT,
    chiffres_cles: {
      ...EXTRACTION_CURRENT.chiffres_cles,
      nombre_parts: 1_965_867, // ancienne formule, mauvaise colonne
    },
    maximus_indicators: { ...EXTRACTION_CURRENT.maximus_indicators, prix_retrait: 225.02 },
  };
  const qa = independentQa({ plan: planWith(), extraction });

  assert.equal(qa.certificationAllowed, false);
  assert.equal(qa.checks.find((c) => c.key === 'nombreParts').status, 'MISMATCH');
  assert.equal(qa.checks.find((c) => c.key === 'valeurRetrait').status, 'MISMATCH');
  assert.ok(qa.blockedBy.includes('nombreParts:MISMATCH'));
  assert.ok(qa.blockedBy.includes('valeurRetrait:MISMATCH'));
});

test('la QA ne peut pas certifier sur un 7/7 partiel', () => {
  const qa = independentQa({ plan: planWith(), extraction: EXTRACTION_CURRENT });
  assert.equal(qa.matched / qa.total < 1, true);
  assert.equal(qa.certificationAllowed, false);
});

test('le plan d’écriture n’est pas exécutable et n’écrit qu’après lecture et archivage', () => {
  const plan = atomicWritePlan();
  assert.equal(plan.executable, false);
  assert.match(plan.requires, /Supabase/);

  const actions = plan.steps.map((step) => step.action);
  assert.deepEqual(actions, [
    'SNAPSHOT_TOUCHED_ROWS',
    'READ_PUBLIC_ROW',
    'RESOLVE_REGISTRY_AND_QUEUE',
    'ARCHIVE_PREVIOUS_EXTRACTION',
    'UPSERT_BULLETIN',
    'UPSERT_INDICATORS',
    'UPDATE_REGISTRY',
    'UPDATE_QUEUE_IF_PRESENT',
    'READBACK',
    'STRICT_COUNTER_READBACK',
  ]);

  const readback = plan.steps.at(-2);
  assert.equal(readback.action, 'READBACK');
  assert.match(plan.rollback.invariant, /empreinte du document ne change jamais/);
});

test('la colonne cible est la période du bulletin, jamais la dernière colonne lue', () => {
  const plan = planWith();
  assert.equal(plan.targetPeriod.period, '2026-T3');
  assert.equal(plan.targetPeriod.defaultToLastColumn, false);
  assert.equal(plan.targetPeriod.refuseIfPeriodAbsent, true);
  assert.equal(plan.targetPeriod.refuseIfPeriodAmbiguous, true);
  assert.equal(plan.targetPeriod.refuseIfNotQuarterly, true);
});

test('un TD sans millésime nommé bloque la promotion, même à 8/8', () => {
  const qa = independentQa({ plan: planWith(), extraction: EXTRACTION_CURRENT });
  assert.equal(qa.promotionBlockedBy.includes('TD_REFERENCE_YEAR_UNKNOWN'), true);
  assert.equal(qa.certificationAllowed, false);
});

test('le rollback supprime les lignes qui n’existaient pas avant le lot', () => {
  const plan = atomicWritePlan();
  assert.match(plan.rollback.restoreRule, /existedBefore = false/);
  assert.match(plan.rollback.restoreRule, /SUPPRIMER/);

  const history = plan.rollback.restores.find((entry) => entry.table === 'public.scpi_indicator_history');
  assert.match(history.onMissingBefore, /DELETE/);
  const indicators = plan.rollback.restores.find((entry) => entry.table === 'public.scpi_indicators');
  assert.match(indicators.onMissingBefore, /DELETE/);

  // Chaque étape de résolution consigne l'existence préalable.
  for (const step of plan.resolveBeforeWrite) {
    assert.equal(step.captureExistence, true, step.step);
  }
});

test('la ligne de file est identifiée par sa clé complète, sans motif', () => {
  const plan = atomicWritePlan();
  assert.deepEqual(plan.queueRowKey, {
    scpi_slug: 'kyaneos-pierre', source_period: '2026-T3', source_kind: 'bulletin',
  });
});

test('le plan résout explicitement le registre et la file avant toute écriture', () => {
  const plan = atomicWritePlan();
  assert.equal(plan.schema, 'kyaneos-t3-atomic-write-plan-v3');

  const resolved = plan.resolveBeforeWrite.map((step) => step.step);
  assert.deepEqual(resolved, [
    'RESOLVE_REGISTRY_ROW',
    'RESOLVE_BULLETIN_ROW',
    'RESOLVE_QUEUE_ROW',
    'RESOLVE_INDICATORS_AND_HISTORY_ROWS',
  ]);

  const registry = plan.resolveBeforeWrite.find((step) => step.step === 'RESOLVE_REGISTRY_ROW');
  assert.equal(registry.table, 'public.scpi_source_registry');
  assert.match(registry.abortOn, /0 ligne/);
  assert.match(registry.abortOn, /plus de 1 ligne/);

  const queue = plan.resolveBeforeWrite.find((step) => step.step === 'RESOLVE_QUEUE_ROW');
  assert.equal(queue.table, 'public.scpi_backfill_queue');
  // Une ré-extraction ne doit pas créer de ligne de file.
  assert.match(queue.note, /aucune création/);
});

test('la résolution registre/file précède l’archivage et les écritures', () => {
  const actions = atomicWritePlan().steps.map((step) => step.action);
  const resolveIndex = actions.indexOf('RESOLVE_REGISTRY_AND_QUEUE');
  assert.ok(resolveIndex > 0);
  for (const later of ['ARCHIVE_PREVIOUS_EXTRACTION', 'UPSERT_BULLETIN', 'UPSERT_INDICATORS']) {
    assert.ok(resolveIndex < actions.indexOf(later), `${later} doit suivre la résolution`);
  }
});

test('le rollback restaure TOUTES les lignes touchées, pas seulement extraction_json', () => {
  const plan = atomicWritePlan();
  const restoredTables = plan.rollback.restores.map((entry) => entry.table);

  for (const table of [
    'public.scpi_bulletins',
    'public.scpi_indicators',
    'public.scpi_indicator_history',
    'public.scpi_source_registry',
    'public.scpi_backfill_queue',
  ]) {
    assert.ok(restoredTables.includes(table), `${table} doit être restaurée`);
  }

  // Le bulletin ne restaure jamais l'empreinte du document.
  const bulletin = plan.rollback.restores.find((entry) => entry.table === 'public.scpi_bulletins');
  assert.ok(!bulletin.columns.includes('pdf_sha256'));
  assert.match(bulletin.rule, /pdf_sha256 jamais modifié/);

  // Chaque ligne photographiée doit correspondre à une restauration.
  const touchedTables = plan.touchedRows.map((row) => row.table);
  for (const table of touchedTables) {
    assert.ok(restoredTables.includes(table), `${table} photographiée mais non restaurée`);
  }
});

test('chaque ligne photographiée nomme ses colonnes et son filtre', () => {
  for (const row of atomicWritePlan().touchedRows) {
    assert.ok(row.table.startsWith('public.'), row.table);
    assert.ok(Array.isArray(row.snapshotColumns) && row.snapshotColumns.length > 0, row.table);
    assert.equal(typeof row.filter, 'object', row.table);
    assert.ok(row.filter.scpi_slug === 'kyaneos-pierre', row.table);
  }
});

test('aucun statut de certification n’est forcé par le plan d’écriture', () => {
  const plan = atomicWritePlan();
  const registryStep = plan.steps.find((step) => step.action === 'UPDATE_REGISTRY');
  assert.match(registryStep.abortOn, /promotion automatique/);
  assert.match(registryStep.expect, /verification_status inchangé/);
});

test('le plan porte des préconditions nommées, dont la sémantique du TD', () => {
  const checks = atomicWritePlan().preconditions.map((entry) => entry.check);
  assert.ok(checks.includes('PDF_SHA_UNCHANGED'));
  assert.ok(checks.includes('ALIGNED_SERIES_COMPLETE'));
  assert.ok(checks.includes('INDEPENDENT_QA_COMPLETE'));
  assert.ok(checks.includes('EFFECTIVE_DATES_DISTINCT'));
  assert.ok(checks.includes('TD_SEMANTICS_DECLARED'));
  assert.ok(checks.includes('PREVIOUS_VALUES_CAPTURED'));
});

// ─── Sémantique temporelle du TD ────────────────────────────────────────────

test('le TD est annuel par définition, même publié dans un bulletin trimestriel', () => {
  const td = KYANEOS_T3_TD_SEMANTICS;

  assert.equal(td.bulletinPeriodicity, 'trimestrielle');
  assert.equal(td.bulletinPeriod, '2026-T3');
  // La définition ASPIM du glossaire porte sur l'année n, base 1er janvier.
  assert.equal(td.tdPeriodicityYearly, true);
  assert.match(td.tdBase, /1er janvier/);
  // Le millésime n'est PAS nommé par le document : il reste inconnu.
  assert.equal(td.tdReferenceYear, null);
  assert.equal(td.tdReferenceYearStatus, 'INCONNU_NON_NOMME_PAR_LE_DOCUMENT');
  assert.equal(td.tdPromotionBlocked, true);
  // Un TD annuel ne peut pas être présenté comme un TD du trimestre seul.
  assert.equal(td.conflationWithQuarter, false);
  assert.equal(td.verifiedAgainstGlossary, true);
  assert.match(td.definitionSource, /page 7/);
});

test('la valeur du TD de référence correspond à celle de la sémantique déclarée', () => {
  assert.equal(KYANEOS_T3_TD_SEMANTICS.value, KYANEOS_T3_REFERENCE.td.value);
  assert.equal(KYANEOS_T3_TD_SEMANTICS.page, KYANEOS_T3_REFERENCE.td.page);
});

test('le plan expose la sémantique du TD et la provenance précise de la capitalisation', () => {
  const plan = planWith();

  assert.equal(plan.schema, 'kyaneos-t3-reextraction-plan-v3');
  assert.equal(plan.tdSemantics.tdPeriodicityYearly, true);
  assert.equal(plan.tdSemantics.conflationWithQuarter, false);

  const capitalisation = plan.capitalisationProvenance;
  // Contrat unique : la référence de QA et la cible d'écriture valent la même chose.
  assert.equal(capitalisation.preciseValueEur, KYANEOS_T3_REFERENCE.capitalisationEur.value);
  assert.equal(capitalisation.preciseValueEur, 458_158_000);
  assert.equal(capitalisation.publishedCell, '458 158 k€');
  assert.equal(capitalisation.period, '2026-T3');
  assert.equal(capitalisation.effectiveDate, '2026-09-30');
  assert.equal(capitalisation.gapVsComputedEur, 400);
  // L'encart arrondi reste publié, à côté de la valeur précise.
  assert.equal(capitalisation.summaryCardValueEur, 458_000_000);
});

test('l’empreinte du document est refusée si elle diffère de la ligne de bulletin', () => {
  assert.throws(() => assertOfficialDocument('a'.repeat(64)), /DOCUMENT_NOT_OFFICIAL/);
  assert.throws(() => assertOfficialDocument(''), /DOCUMENT_SHA_UNREADABLE/);
  assert.equal(assertOfficialDocument(KYANEOS_T3_BULLETIN_ROW.pdfSha256), true);
});

test('toute métrique de référence porte page, unité et date effective', () => {
  for (const [key, spec] of Object.entries(KYANEOS_T3_REFERENCE)) {
    assert.equal(typeof spec.page, 'number', key);
    assert.ok(spec.page >= 1 && spec.page <= 9, key);
    assert.equal(typeof spec.unit, 'string', key);
    assert.equal(typeof spec.value, 'number', key);
    assert.match(spec.effectiveDate, /^20\d{2}-\d{2}-\d{2}$/, key);
  }
});

test('l’empreinte recalculée est stable et de forme sha256', () => {
  const buffer = Buffer.from('contenu de test', 'utf8');
  assert.equal(sha256(buffer), sha256(buffer));
  assert.match(sha256(buffer), /^[0-9a-f]{64}$/);
});
