// Tests de la lecture géométrique des séries de colonnes et de son application
// fail-closed à l'extraction.
//
// Ce que ces tests protègent, dans l'ordre d'importance :
//   1. un bulletin sans tableau de capital reste EXACTEMENT celui de l'extracteur
//      ligne à ligne — c'est le cas de la grande majorité des SCPI publiées ;
//   2. un tableau illisible, incomplet ou arithmétiquement incohérent ne publie
//      rien, jamais une valeur devinée ;
//   3. l'affectation d'une cellule à sa période ne lit aucune valeur ;
//   4. la capitalisation n'est remplacée qu'avec provenance et cohérence.

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CAPITALISATION_AGREEMENT_RATIO,
  applyPartsDecision,
  decideAlignedParts,
  decideCapitalisationProvenance,
  groupRows,
  isNumericCell,
  normalizePeriod,
  parseCountCell,
  parseMonetaryCell,
  MAX_VALUE_ROW_OFFSET_PT,
  readAlignedCapitalSeries,
  readColumnSeries,
  readLayoutFromPages,
  reconcilePartsAndPrice,
  resolveAlignmentActivation,
  resolveTargetPeriod,
  type Layout,
  type LayoutItem,
} from './columnSeries.js';
import { extractFromText } from './extractor.js';

// ─── Outillage : construction d'une page positionnée ─────────────────────────

/** Construit une ligne : le libellé à gauche, puis les cellules à leurs abscisses. */
function row(y: number, cells: readonly (readonly [x: number, str: string])[]): LayoutItem[] {
  return cells.map(([x, str]) => ({ x, y, str }));
}

const PERIOD_X = [380, 430, 480, 530];
const PERIODS_TEXT = ['4T 2025', '1T 2026', '2T 2026', '3T 2026'];

/** Tableau « Évolution du capital » d'un bulletin trimestriel à quatre colonnes. */
function capitalTable(options: {
  parts?: readonly string[];
  capitalisation?: readonly string[];
  periods?: readonly string[];
  valueX?: readonly number[];
} = {}): LayoutItem[][] {
  const {
    parts = ['1 965 867', '1 989 709', '2 022 738', '2 045 350'],
    capitalisation = ['440 354 k€', '445 694 k€', '453 093 k€', '458 158 k€'],
    periods = PERIODS_TEXT,
    valueX = PERIOD_X,
  } = options;

  return [[
    ...row(700, [[55, 'Évolution du capital']]),
    ...row(690, periods.map((str, index) => [PERIOD_X[index] ?? 0, str])),
    ...row(670, [
      [198, 'Capitalisation (en prix de souscription)'],
      ...capitalisation.map((str, index) => [valueX[index] ?? 0, str] as const),
    ]),
    ...row(650, [
      [198, 'Nombre de parts'],
      ...parts.map((str, index) => [valueX[index] ?? 0, str] as const),
    ]),
  ]];
}

function layoutOf(items: LayoutItem[][]): Layout {
  return readLayoutFromPages(items);
}

/** Extraction minimale telle que la produit l'extracteur ligne à ligne. */
function extractionWith(chiffresCles: Record<string, unknown> = {}) {
  return {
    chiffres_cles: { prix_part: 224, ...chiffresCles } as {
      prix_part?: number;
      nombre_parts?: number;
      capitalisation?: number;
    },
  } as { chiffres_cles: { prix_part?: number; nombre_parts?: number; capitalisation?: number } };
}

// ─── 1. Normalisation et lecture des cellules ────────────────────────────────

test('une période se normalise quel que soit l’ordre trimestre/année', () => {
  assert.equal(normalizePeriod('3T 2026'), '2026-T3');
  assert.equal(normalizePeriod('T3 2026'), '2026-T3');
  assert.equal(normalizePeriod('2026-T3'), '2026-T3');
  assert.equal(normalizePeriod('4T 2025'), '2025-T4');
  assert.equal(normalizePeriod('Cours 224 €'), null);
  assert.equal(normalizePeriod(null), null);
});

test('une cellule concaténée par le rendu texte n’est pas un entier', () => {
  assert.equal(parseCountCell('2 045 350'), 2_045_350);
  // Le défaut exact que ce module corrige.
  assert.equal(parseCountCell('1 965 8671 989 709'), null);
  assert.equal(parseCountCell('-'), null);
});

test('un montant en milliers est converti en euros, une cellule illisible reste nulle', () => {
  assert.equal(parseMonetaryCell('458 158 k€'), 458_158_000);
  assert.equal(parseMonetaryCell('458 M€'), 458_000_000);
  assert.equal(parseMonetaryCell('458 158'), null);
  assert.equal(parseMonetaryCell(''), null);
});

test('les fragments d’une même ligne de base sont regroupés et ordonnés', () => {
  const rows = groupRows([
    { x: 530, y: 292.0, str: '2 045 350' },
    { x: 198, y: 292.3, str: 'Nombre de parts' },
    { x: 379, y: 292.1, str: '1 965 867' },
  ]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.fragments.map((f) => f.str).join('|'), 'Nombre de parts|1 965 867|2 045 350');
  assert.equal(rows[0]?.text, 'Nombre de parts 1 965 867 2 045 350');
});

// ─── 2. Alignement indépendant de la valeur ─────────────────────────────────

test('l’affectation d’une cellule à sa période ne dépend pas de la valeur lue', () => {
  // Mêmes abscisses, valeurs volontairement absurdes : l'affectation est identique.
  const real = readColumnSeries(layoutOf(capitalTable()), { label: 'Nombre de parts', isValueCell: isNumericCell });
  const absurd = readColumnSeries(
    layoutOf(capitalTable({
      parts: ['1 111 111', '2 222 222', '3 333 333', '4 444 444'],
      capitalisation: ['1 111 k€', '2 222 k€', '3 333 k€', '4 444 k€'],
    })),
    { label: 'Nombre de parts', isValueCell: isNumericCell },
  );

  assert.deepEqual(real?.columns.map((c) => c.period), ['2025-T4', '2026-T1', '2026-T2', '2026-T3']);
  assert.deepEqual(absurd?.columns.map((c) => c.period), real?.columns.map((c) => c.period));
  assert.deepEqual(absurd?.columns.map((c) => c.x), real?.columns.map((c) => c.x));
});

test('une cellule hors tolérance rend la série non alignable au lieu de la deviner', () => {
  // Dernière cellule décalée bien au-delà de 12 pt de son en-tête.
  const series = readColumnSeries(
    layoutOf(capitalTable({ valueX: [380, 430, 480, 700] })),
    { label: 'Nombre de parts', isValueCell: isNumericCell },
  );

  assert.equal(series?.alignable, false);
  assert.deepEqual(series?.unassigned.map((cell) => cell.str), ['2 045 350']);
});

test('l’en-tête retenu est celui du tableau du libellé, pas le dernier de la page', () => {
  // Un second tableau, plus bas, possède son propre en-tête de périodes.
  const items = capitalTable();
  const page = items[0];
  assert.ok(page !== undefined);
  page.push(...row(300, [[200, 'Marché des parts'], [380, '1T 2024'], [430, '2T 2024']]));

  const series = readColumnSeries(layoutOf(items), {
    label: 'Nombre de parts', isValueCell: isNumericCell, page: 1,
  });

  assert.equal(series?.label, 'Nombre de parts');
  assert.deepEqual(series?.header.map((cell) => cell.period), ['2025-T4', '2026-T1', '2026-T2', '2026-T3']);
});

// ─── 2 bis. Bornes de la ligne de valeurs ───────────────────────────────────

test('une ligne numérique d’un tableau voisin n’est jamais prise pour la série', () => {
  // Le libellé est ici SANS valeurs (celles-ci sont plus bas, dans un autre
  // tableau). Sans borne verticale, la première ligne numérique rencontrée
  // serait adoptée : des montants plausibles, mais d'un autre tableau.
  //
  // La distance est écrite en clair (80 pt) et NON dérivée de la constante :
  // un test qui suivrait la constante resterait vert même si la borne était
  // supprimée, et ne prouverait donc rien.
  const items: LayoutItem[][] = [[
    ...row(700, [[55, 'Évolution du capital']]),
    ...row(690, PERIOD_X.map((x, index) => [x, PERIODS_TEXT[index] ?? ''] as const)),
    ...row(650, [[198, 'Nombre de parts']]),
    // Tableau distant de 80 pt sous le libellé, hors de toute fenêtre raisonnable.
    ...row(570, [
      [198, 'Marché des parts'],
      [380, '1 965 867'], [430, '1 989 709'], [480, '2 022 738'], [530, '2 045 350'],
    ]),
  ]];

  assert.ok(MAX_VALUE_ROW_OFFSET_PT < 80, 'la borne doit être plus courte que la distance du test');

  const series = readColumnSeries(layoutOf(items), {
    label: 'Nombre de parts', isValueCell: isNumericCell, page: 1,
  });
  assert.equal(series, null, 'aucune série ne doit être attribuée à ce libellé');
});

test('la série s’arrête au libellé suivant, pas au-delà', () => {
  // Libellé sans valeurs, suivi immédiatement du libellé suivant qui, lui,
  // porte des valeurs alignées. Prendre ces valeurs attribuerait au premier
  // libellé les chiffres du second.
  const items: LayoutItem[][] = [[
    ...row(700, [[55, 'Évolution du capital']]),
    ...row(690, PERIOD_X.map((x, index) => [x, PERIODS_TEXT[index] ?? ''] as const)),
    ...row(650, [[198, 'Nombre de parts']]),
    ...row(640, [[198, 'Nombre d’associés']]),
    ...row(630, [
      [380, '1 965 867'], [430, '1 989 709'], [480, '2 022 738'], [530, '2 045 350'],
    ]),
  ]];

  const series = readColumnSeries(layoutOf(items), {
    label: 'Nombre de parts', isValueCell: isNumericCell, page: 1,
  });
  assert.equal(series, null, 'les valeurs du libellé suivant ne doivent pas être empruntées');
});

test('une ligne de valeurs collée au libellé reste lue normalement', () => {
  // Contrôle positif du garde précédent : la même page, mais le libellé porte
  // bien ses propres valeurs sur la ligne suivante.
  const series = readColumnSeries(layoutOf(capitalTable()), {
    label: 'Nombre de parts', isValueCell: isNumericCell, page: 1,
  });
  assert.equal(series?.alignable, true);
  assert.deepEqual(series?.columns.map((c) => c.str), [
    '1 965 867', '1 989 709', '2 022 738', '2 045 350',
  ]);
});

// ─── 2 ter. Période cible : exacte ou refusée ───────────────────────────────

test('la colonne cible est celle de la période demandée, jamais la dernière', () => {
  const layout = layoutOf(capitalTable());
  const first = decideAlignedParts({
    layout, expectedPeriod: '2026-T1', price: 224, currentParts: undefined,
  });
  assert.equal(first.applied, true);
  assert.equal(first.expectedPeriod, '2026-T1');
  assert.equal(first.alignedParts, 1_989_709);
  assert.equal(first.alignedCapitalisationEur, 445_694_000);

  const last = decideAlignedParts({
    layout, expectedPeriod: '3T 2026', price: 224, currentParts: undefined,
  });
  assert.equal(last.expectedPeriod, '2026-T3');
  assert.equal(last.alignedParts, 2_045_350);
});

test('une période absente de l’en-tête est refusée, pas remplacée par la dernière', () => {
  const decision = decideAlignedParts({
    layout: layoutOf(capitalTable()), expectedPeriod: '2026-T4', price: 224, currentParts: undefined,
  });
  assert.equal(decision.applied, false);
  assert.equal(decision.failure, 'EXPECTED_PERIOD_ABSENT');
  assert.equal(decision.alignedParts, null);
});

test('une période non trimestrielle (annuel, rattrapage) est refusée', () => {
  for (const period of ['2026', '2026-T', 'annuel 2026', 'rattrapage 2026-T3', '']) {
    const target = resolveTargetPeriod(
      [{ period: '2025-T4' }, { period: '2026-T1' }, { period: '2026-T3' }],
      period,
    );
    assert.equal('failed' in target, true, period);
    assert.equal('failed' in target ? target.failed : null, 'EXPECTED_PERIOD_NOT_QUARTERLY', period);
  }
});

test('un en-tête qui répète une période est ambigu et rend la colonne non adoptable', () => {
  const target = resolveTargetPeriod(
    [{ period: '2026-T3' }, { period: '2026-T3' }],
    '2026-T3',
  );
  assert.equal('failed' in target, true);
  assert.equal('failed' in target ? target.failed : null, 'EXPECTED_PERIOD_AMBIGUOUS');
});

// ─── 2 quater. Activation étroite ──────────────────────────────────────────

test('le raccordement n’est activé que pour le document contrôlé', () => {
  const activation = resolveAlignmentActivation({
    scpiSlug: 'kyaneos-pierre',
    period: '2026-T3',
    pdfSha256: '4def42a528fa1b75372bc132607895169dbc75899c824a55756ddefdff69413c',
  });
  assert.equal(activation.enabled, true);
});

test('une autre SCPI, une autre période ou un autre PDF ne reçoivent rien', () => {
  const outOfScope = resolveAlignmentActivation({
    scpiSlug: 'iroko-zen', period: '2026-T3', pdfSha256: 'a'.repeat(64),
  });
  assert.equal(outOfScope.enabled, false);
  assert.equal(outOfScope.enabled ? null : outOfScope.reason, 'ALIGNMENT_DISABLED_OUT_OF_SCOPE');

  const otherPeriod = resolveAlignmentActivation({
    scpiSlug: 'kyaneos-pierre',
    period: '2026-T2',
    pdfSha256: '4def42a528fa1b75372bc132607895169dbc75899c824a55756ddefdff69413c',
  });
  assert.equal(otherPeriod.enabled, false);
  assert.equal(
    otherPeriod.enabled ? null : otherPeriod.reason,
    'ALIGNMENT_DISABLED_PERIOD_NOT_ACTIVATED',
  );

  // Même slug, même période, document réédité : la preuve ne couvre pas ce fichier.
  const otherDocument = resolveAlignmentActivation({
    scpiSlug: 'kyaneos-pierre', period: '2026-T3', pdfSha256: 'b'.repeat(64),
  });
  assert.equal(otherDocument.enabled, false);
  assert.equal(
    otherDocument.enabled ? null : otherDocument.reason,
    'ALIGNMENT_DISABLED_DOCUMENT_NOT_ACTIVATED',
  );
});

test('sans identité de document, aucune activation n’est possible', () => {
  for (const input of [
    { scpiSlug: null, period: '2026-T3', pdfSha256: null },
    { scpiSlug: 'kyaneos-pierre', period: null, pdfSha256: null },
    { scpiSlug: 'kyaneos-pierre', period: '2026-T3', pdfSha256: null },
  ]) {
    assert.equal(resolveAlignmentActivation(input).enabled, false);
  }
});

// ─── 3. Contrôle arithmétique ───────────────────────────────────────────────

test('parts × prix corrobore les quatre colonnes à l’arrondi du millier près', () => {
  const result = reconcilePartsAndPrice({
    parts: ['1 965 867', '1 989 709', '2 022 738', '2 045 350']
      .map((str, index) => ({ period: PERIODS_TEXT[index] ?? '', str })),
    capitalisation: ['440 354 k€', '445 694 k€', '453 093 k€', '458 158 k€']
      .map((str, index) => ({ period: PERIODS_TEXT[index] ?? '', str })),
    price: 224,
  });

  assert.equal(result.ok, true);
  assert.equal(result.rows.length, 4);
  assert.deepEqual(result.rows.map((r) => r.gapEur), [208, 816, 312, 400]);
  for (const r of result.rows) assert.ok(Math.abs(r.gapEur ?? Infinity) <= 1_000);
});

test('un appariement de colonnes erroné est refusé, jamais arrondi', () => {
  const result = reconcilePartsAndPrice({
    parts: ['2 045 350', '1 989 709', '2 022 738', '1 965 867']
      .map((str, index) => ({ period: PERIODS_TEXT[index] ?? '', str })),
    capitalisation: ['440 354 k€', '445 694 k€', '453 093 k€', '458 158 k€']
      .map((str, index) => ({ period: PERIODS_TEXT[index] ?? '', str })),
    price: 224,
  });

  assert.equal(result.ok, false);
  assert.equal(result.reason, 'PART_PRICE_RECONCILIATION_FAILED');
});

test('un prix de part illisible n’autorise aucun calcul', () => {
  const result = reconcilePartsAndPrice({ parts: [{ period: '2026-T3', str: '2 045 350' }], capitalisation: [{ period: '2026-T3', str: '458 158 k€' }], price: null });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'PRICE_UNREADABLE');
});

test('deux séries qui ne couvrent pas les mêmes périodes ne sont pas comparées', () => {
  const items = capitalTable();
  // La ligne de capitalisation perd sa dernière colonne.
  items[0] = (items[0] ?? []).filter((item) => !(item.str === '458 158 k€'));

  const reading = readAlignedCapitalSeries(layoutOf(items), { price: 224 });
  assert.equal('failed' in reading, true);
  assert.equal('failed' in reading ? reading.failed : null, 'CAPITALISATION_SERIES_NOT_ALIGNABLE');
});

// ─── 4. Décision fail-closed ────────────────────────────────────────────────

test('sans tableau de capital, l’alignement n’adopte rien', () => {
  const decision = decideAlignedParts({
    layout: layoutOf([]),
    expectedPeriod: '2026-T3',
    price: 224,
    currentParts: undefined,
  });

  assert.equal(decision.applied, false);
  assert.equal(decision.failure, 'NO_PARTS_SERIES');
  assert.equal(decision.alignedParts, null);
});

test('un tableau incohérent n’adopte rien, même si la colonne attendue existe', () => {
  const decision = decideAlignedParts({
    layout: layoutOf(capitalTable({
      parts: ['2 045 350', '1 989 709', '2 022 738', '1 965 867'],
    })),
    expectedPeriod: '2026-T3',
    price: 224,
    currentParts: undefined,
  });

  assert.equal(decision.applied, false);
  assert.equal(decision.failure, 'RECONCILIATION_FAILED');
  assert.equal(decision.alignedParts, null);
});

test('une période attendue absente du tableau n’est pas rapportée par défaut', () => {
  const decision = decideAlignedParts({
    layout: layoutOf(capitalTable()),
    expectedPeriod: '2026-T4',
    price: 224,
    currentParts: undefined,
  });

  assert.equal(decision.applied, false);
  assert.equal(decision.failure, 'EXPECTED_PERIOD_ABSENT');
});

test('une valeur déjà extraite et identique n’est pas réécrite', () => {
  const decision = decideAlignedParts({
    layout: layoutOf(capitalTable()),
    expectedPeriod: '2026-T3',
    price: 224,
    currentParts: 2_045_350,
  });

  assert.equal(decision.applied, true);
  assert.equal(decision.reason, 'NO_CHANGE_AGREES');
  assert.equal(decision.alignedParts, 2_045_350);
});

test('un désaccord avec une valeur déjà extraite n’est jamais écrasé en silence', () => {
  const decision = decideAlignedParts({
    layout: layoutOf(capitalTable()),
    expectedPeriod: '2026-T3',
    price: 224,
    currentParts: 1_965_867,
  });

  assert.equal(decision.applied, false);
  assert.equal(decision.reason, 'EXTRACTION_CONFLICT');
  assert.equal(decision.alignedParts, 2_045_350);
});

test('une extraction sans nombre de parts reçoit la valeur alignée', () => {
  const decision = decideAlignedParts({
    layout: layoutOf(capitalTable()),
    expectedPeriod: '2026-T3',
    price: 224,
    currentParts: undefined,
  });

  assert.equal(decision.applied, true);
  assert.equal(decision.reason, 'APPLIED');
  assert.equal(decision.alignedParts, 2_045_350);
  assert.equal(decision.alignedCapitalisationEur, 458_158_000);
});

// ─── 5. Application à l’extraction ──────────────────────────────────────────

test('appliquée, la décision ajoute le nombre de parts sans toucher au reste', () => {
  const decision = decideAlignedParts({
    layout: layoutOf(capitalTable()),
    expectedPeriod: '2026-T3',
    price: 224,
    currentParts: undefined,
  });
  const base = extractionWith({ capitalisation: 458_000_000 });
  const applied = applyPartsDecision(base, decision, null);

  assert.equal(applied.chiffres_cles.nombre_parts, 2_045_350);
  assert.equal(applied.chiffres_cles.capitalisation, 458_000_000);
  assert.equal(applied.chiffres_cles.prix_part, 224);
});

test('non appliquée, la décision rend l’extraction d’origine telle quelle', () => {
  const decision = decideAlignedParts({
    layout: layoutOf([]),
    expectedPeriod: '2026-T3',
    price: 224,
    currentParts: undefined,
  });
  const base = extractionWith({ capitalisation: 458_000_000 });
  const applied = applyPartsDecision(base, decision, null);

  assert.equal(applied, base, 'aucune copie ne doit être produite quand rien n’est adopté');
  assert.equal(applied.chiffres_cles.nombre_parts, undefined);
});

// ─── 6. Provenance de la capitalisation ────────────────────────────────────

test('la capitalisation précise du tableau remplace l’encart arrondi, avec provenance', () => {
  const decision = decideAlignedParts({
    layout: layoutOf(capitalTable()),
    expectedPeriod: '2026-T3',
    price: 224,
    currentParts: undefined,
  });
  const provenance = decideCapitalisationProvenance({
    decision,
    currentCapitalisationEur: 458_000_000,
  });

  assert.ok(provenance !== null);
  assert.equal(provenance.valueEur, 458_158_000);
  assert.equal(provenance.cell, '458 158 k€');
  assert.equal(provenance.page, 1);
  assert.equal(provenance.period, '2026-T3');
  assert.equal(provenance.effectiveDate, 'period_end');
  assert.equal(provenance.reconciliationOk, true);
  assert.equal(provenance.previousValueEur, 458_000_000);
  assert.ok((provenance.agreementRatio ?? 1) <= CAPITALISATION_AGREEMENT_RATIO);
});

test('une capitalisation incompatible avec la valeur extraite n’est pas remplacée', () => {
  const decision = decideAlignedParts({
    layout: layoutOf(capitalTable()),
    expectedPeriod: '2026-T3',
    price: 224,
    currentParts: undefined,
  });
  // 300 M€ contre 458,158 M€ : 34 % d'écart, ce n'est pas un arrondi.
  const provenance = decideCapitalisationProvenance({ decision, currentCapitalisationEur: 300_000_000 });

  assert.equal(provenance, null, 'la valeur existante doit être conservée');
});

test('sans décision appliquée, aucune provenance n’est produite', () => {
  const decision = decideAlignedParts({
    layout: layoutOf([]),
    expectedPeriod: '2026-T3',
    price: 224,
    currentParts: undefined,
  });
  assert.equal(decideCapitalisationProvenance({ decision, currentCapitalisationEur: 458_000_000 }), null);
});

// ─── 7. Non-régression : l’extracteur ligne à ligne est intact ──────────────

test('un bulletin sans tableau de colonnes garde exactement son extraction', () => {
  // Format « montant puis libellé », une seule période : la disposition d'une
  // majorité de bulletins, et celle que le nouveau parcours ne doit jamais altérer.
  const text = `
786,9M€
capitalisation
99,6% TOF(1)
250€/part
prix de souscription
225€
valeur de retrait
3 147 773
nombre de parts
217,17€
valeur de réalisation(1)
254,73€
valeur de reconstitution (1)
`;

  const result = extractFromText(text);
  assert.equal(result.chiffres_cles.capitalisation, 786_900_000);
  assert.equal(result.chiffres_cles.prix_part, 250);
  assert.equal(result.chiffres_cles.nombre_parts, 3_147_773);
  assert.equal(result.maximus_indicators.prix_retrait, 225);
  assert.equal(result.valorisation_risque.prix_reconstitution, 254.73);
});

test('un bulletin sans « Nombre de parts » lisible reste sans nombre de parts', () => {
  const result = extractFromText(`
Évolution du capital
4T 20251T 20262T 20263T 2026
  Nombre de parts
1 965 8671 989 709
2 022 7382 045 350
`);

  assert.equal(result.chiffres_cles.nombre_parts, undefined);
});

// ─── 8. Non-régression sur les autres dispositions réelles ──────────────────

test('disposition « montant puis libellé » : la capitalisation du tableau n’écrase pas l’encart', () => {
  // Autre famille de bulletins : le montant précède son libellé, et la
  // capitalisation de l'encart est exprimée en millions.
  const text = `
806 M€
capitalisation
94,5% TOF
250€/part
prix de souscription
225€
valeur de retrait
`;

  const result = extractFromText(text);
  assert.equal(result.chiffres_cles.capitalisation, 806_000_000);
  assert.equal(result.chiffres_cles.prix_part, 250);
  assert.equal(result.chiffres_cles.taux_occupation_financier, 0.945);
});

test('un TD exprimé sur une seule période reste lu tel quel', () => {
  const result = extractFromText(`
Taux de distribution 5,67 %
`);
  assert.ok(Math.abs((result.chiffres_cles.taux_distribution ?? 0) - 0.0567) < 1e-9);
});

test('un bulletin sans aucune série de colonnes ne produit aucune provenance', () => {
  // Le parcours d'alignement est tenté, échoue proprement, et l'extraction
  // rendue est celle de l'extracteur, sans capitalisation « enrichie ».
  const decision = decideAlignedParts({
    layout: layoutOf([row(700, [[55, 'Prix de part 224 €']])]),
    expectedPeriod: '2026-T3',
    price: 224,
    currentParts: undefined,
  });

  assert.equal(decision.applied, false);
  assert.equal(decideCapitalisationProvenance({ decision, currentCapitalisationEur: 458_000_000 }), null);
});
