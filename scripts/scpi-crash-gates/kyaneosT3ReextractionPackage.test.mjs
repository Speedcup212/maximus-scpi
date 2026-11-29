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
  assert.equal(plan.schema, 'kyaneos-t3-reextraction-plan-v1');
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
  assert.equal(qa.matched, 7);
  assert.equal(qa.total, 8);
  assert.deepEqual(qa.blockedBy, ['nombreParts:ABSENT']);

  const parts = qa.checks.find((check) => check.key === 'nombreParts');
  assert.equal(parts.actual, null);
  assert.equal(parts.status, 'ABSENT');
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
    'READ_PUBLIC_ROW',
    'ARCHIVE_PREVIOUS_EXTRACTION',
    'UPSERT_BULLETIN',
    'UPSERT_INDICATORS',
    'READBACK',
    'STRICT_COUNTER_READBACK',
  ]);

  const readback = plan.steps.at(-2);
  assert.equal(readback.action, 'READBACK');
  assert.match(plan.rollback, /empreinte du document ne change jamais/);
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
