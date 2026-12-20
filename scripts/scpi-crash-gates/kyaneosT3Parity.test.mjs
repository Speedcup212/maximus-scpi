// Parité entre le paquet de preuve et l'implémentation de production.
//
// Le paquet de ré-extraction lit la géométrie avec sa propre copie de l'algorithme
// (`scripts/scpi-crash-gates/kyaneosT3LayoutText.mjs`), tandis que le parcours
// monté utilise `scpi-ingestion/src/columnSeries.ts`. Deux copies peuvent
// diverger sans que rien ne le signale : la preuve porterait alors sur un
// algorithme que le produit n'exécute pas.
//
// Ce test charge les DEUX modules et vérifie qu'ils prennent les mêmes décisions
// sur des cas identiques. Il ne réécrit aucune des deux implémentations ; il
// rend la divergence bruyante.

import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

import * as proof from './kyaneosT3LayoutText.mjs';
import { parseCountCell as proofParseCountCell, parseMonetaryCell as proofParseMonetaryCell } from './kyaneosT3ReextractionPackage.mjs';
import {
  isNumericCell,
  normalizePeriod,
  parseCountCell,
  parseMonetaryCell,
  readColumnSeries,
  resolveTargetPeriod,
} from '../../scpi-ingestion/src/columnSeries.ts';

function row(y, cells) {
  return cells.map(([x, str]) => ({ x, y, str }));
}

const PERIOD_X = [380, 430, 480, 530];
const PERIODS = ['4T 2025', '1T 2026', '2T 2026', '3T 2026'];

/**
 * Regroupe des fragments en lignes au format attendu par le paquet de preuve
 * (`{ y, fragments, text }`). La production regroupe elle-même ; le paquet lit
 * un `layout` déjà groupé par `readLayout`.
 */
function groupForProof(items) {
  const rows = [];
  for (const item of items) {
    const found = rows.find((candidate) => Math.abs(candidate.y - item.y) <= 2);
    if (found === undefined) rows.push({ y: item.y, fragments: [item] });
    else found.fragments.push(item);
  }
  return rows
    .sort((a, b) => b.y - a.y)
    .map((entry) => {
      const fragments = entry.fragments.slice().sort((a, b) => a.x - b.x);
      return {
        y: entry.y,
        fragments,
        text: fragments.map((fragment) => fragment.str).join(' '),
      };
    });
}

/** Layout au format du paquet de preuve. */
function proofLayout(pages) {
  return { pages: pages.map((items) => groupForProof(items)) };
}

/** Layout au format de la production (pages de lignes). */
function productionLayout(pages) {
  return {
    pages: pages.map((items) => groupForProof(items).map((entry) => ({
      y: entry.y,
      fragments: entry.fragments,
      text: entry.text,
    }))),
  };
}

const PARTS = ['1 965 867', '1 989 709', '2 022 738', '2 045 350'];

test('les deux implémentations normalisent les périodes de la même façon', () => {
  for (const label of ['3T 2026', 'T3 2026', '2026-T3', '4T 2025', 'Cours 224 €', '', 'T9 2026']) {
    assert.equal(proof.normalizePeriod(label), normalizePeriod(label), label);
  }
});

test('les deux implémentations lisent une cellule de valeur de la même façon', () => {
  for (const text of ['2 045 350', '1 965 8671 989 709', '-', '458 158 k€', '']) {
    assert.equal(proof.isNumericCell(text), isNumericCell(text), text);
  }
});

test('les deux implémentations produisent la même série de colonnes', () => {
  const pages = [[
    ...row(690, PERIODS.map((str, index) => [PERIOD_X[index], str])),
    ...row(650, [[198, 'Nombre de parts'], ...PARTS.map((str, index) => [PERIOD_X[index], str])]),
  ]];

  const fromProof = proof.readColumnSeries(proofLayout(pages), {
    label: 'Nombre de parts', isValueCell: proof.isNumericCell,
  });
  const fromProduction = readColumnSeries(productionLayout(pages), {
    label: 'Nombre de parts', isValueCell: isNumericCell,
  });

  assert.deepEqual(
    fromProof.columns.map((c) => [c.period, c.str]),
    fromProduction.columns.map((c) => [c.period, c.str]),
  );
  assert.equal(fromProof.alignable, fromProduction.alignable);
  assert.equal(fromProof.page, fromProduction.page);
});

test('les deux implémentations refusent l’alignement de la même façon', () => {
  const pages = [[
    ...row(690, PERIODS.map((str, index) => [PERIOD_X[index], str])),
    // Dernière cellule très décalée.
    ...row(650, [[198, 'Nombre de parts'], [380, PARTS[0]], [430, PARTS[1]], [480, PARTS[2]], [700, PARTS[3]]]),
  ]];

  const fromProof = proof.readColumnSeries(proofLayout(pages), {
    label: 'Nombre de parts', isValueCell: proof.isNumericCell,
  });
  const fromProduction = readColumnSeries(productionLayout(pages), {
    label: 'Nombre de parts', isValueCell: isNumericCell,
  });

  assert.equal(fromProof.alignable, false);
  assert.equal(fromProduction.alignable, false);
  assert.deepEqual(
    fromProof.unassigned.map((cell) => cell.str),
    fromProduction.unassigned.map((cell) => cell.str),
  );
});

test('les deux implémentations refusent la même ligne de valeurs hors bornes', () => {
  // Libellé sans valeurs, puis un tableau 80 pt plus bas : la borne verticale
  // est écrite en clair pour que le test reste négatif même si la constante
  // était relâchée dans une seule des deux implémentations.
  const pages = [[
    ...row(690, PERIODS.map((str, index) => [PERIOD_X[index], str])),
    ...row(650, [[198, 'Nombre de parts']]),
    ...row(570, [
      [198, 'Marché des parts'],
      [380, PARTS[0]], [430, PARTS[1]], [480, PARTS[2]], [530, PARTS[3]],
    ]),
  ]];

  const fromProof = proof.readColumnSeries(proofLayout(pages), {
    label: 'Nombre de parts', isValueCell: proof.isNumericCell,
  });
  const fromProduction = readColumnSeries(productionLayout(pages), {
    label: 'Nombre de parts', isValueCell: isNumericCell,
  });

  assert.equal(fromProof, null);
  assert.equal(fromProduction, null);
});

test('les deux implémentations arrêtent la série au libellé suivant', () => {
  const pages = [[
    ...row(690, PERIODS.map((str, index) => [PERIOD_X[index], str])),
    ...row(650, [[198, 'Nombre de parts']]),
    ...row(640, [[198, 'Nombre d’associés']]),
    ...row(630, [
      [380, PARTS[0]], [430, PARTS[1]], [480, PARTS[2]], [530, PARTS[3]],
    ]),
  ]];

  const fromProof = proof.readColumnSeries(proofLayout(pages), {
    label: 'Nombre de parts', isValueCell: proof.isNumericCell,
  });
  const fromProduction = readColumnSeries(productionLayout(pages), {
    label: 'Nombre de parts', isValueCell: isNumericCell,
  });

  assert.equal(fromProof, null);
  assert.equal(fromProduction, null);
});

test('les deux implémentations résolvent la période cible de la même façon', () => {
  const header = [{ period: '2025-T4' }, { period: '2026-T1' }, { period: '2026-T3' }];
  for (const period of ['2026-T3', '3T 2026', '2026-T1', '2026-T4', '2026', '', 'annuel 2026']) {
    assert.deepEqual(proof.resolveTargetPeriod(header, period), resolveTargetPeriod(header, period), period);
  }
  // Doublon d'en-tête : ambigu dans les deux implémentations.
  const duplicated = [{ period: '2026-T3' }, { period: '2026-T3' }];
  assert.deepEqual(
    proof.resolveTargetPeriod(duplicated, '2026-T3'),
    resolveTargetPeriod(duplicated, '2026-T3'),
  );
  assert.equal(resolveTargetPeriod(duplicated, '2026-T3').failed, 'EXPECTED_PERIOD_AMBIGUOUS');
});

test('les deux implémentations lisent les mêmes cellules numériques', () => {
  assert.equal(proofParseCountCell('2 045 350'), parseCountCell('2 045 350'));
  assert.equal(proofParseCountCell('1 965 8671 989 709'), parseCountCell('1 965 8671 989 709'));
  assert.equal(proofParseMonetaryCell('458 158 k€'), parseMonetaryCell('458 158 k€'));
  assert.equal(proofParseMonetaryCell('458 M€'), parseMonetaryCell('458 M€'));
});

test('sur le PDF officiel, le paquet et la production lisent le même nombre de parts', async (t) => {
  const pdfPath = process.env.KYANEOS_T3_PDF ?? '';
  if (pdfPath === '') {
    t.skip('KYANEOS_T3_PDF absent : fournir le bulletin officiel pour exécuter ce test.');
    return;
  }

  const { tsImport } = await import('tsx/esm/api');
  const { readPdfViews } = await tsImport(
    resolve('scpi-ingestion/src/pdfLayout.ts'), import.meta.url,
  );

  const pdfParse = (await import('pdf-parse')).default;
  const buffer = await readFile(pdfPath);
  const observed = createHash('sha256').update(buffer).digest('hex');
  assert.equal(observed, '4def42a528fa1b75372bc132607895169dbc75899c824a55756ddefdff69413c');

  const views = await readPdfViews(buffer, pdfParse);

  const fromProduction = readColumnSeries(views.layout, {
    label: 'Nombre de parts', isValueCell: isNumericCell,
  });
  const fromProof = proof.readColumnSeries(views.layout, {
    label: 'Nombre de parts', isValueCell: proof.isNumericCell,
  });

  assert.equal(fromProduction?.alignable, true);
  assert.equal(fromProof?.alignable, true);
  assert.deepEqual(
    fromProof.columns.map((c) => [c.period, c.str]),
    fromProduction.columns.map((c) => [c.period, c.str]),
  );
  assert.equal(fromProduction.columns.at(-1).str, '2 045 350');
});
