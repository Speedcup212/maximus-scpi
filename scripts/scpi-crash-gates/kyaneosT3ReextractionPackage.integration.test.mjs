// Test d'intégration sur le bulletin officiel lui-même.
//
// Les tests unitaires prouvent la logique sur des séries écrites à la main. Ce
// test prouve la même chose sur le PDF publié : sans le fichier, il le déclare
// SKIPPED explicitement — jamais « réussi par défaut ».
//
//   KYANEOS_T3_PDF=/chemin/bulletin.pdf node --test \
//     scripts/scpi-crash-gates/kyaneosT3ReextractionPackage.integration.test.mjs

import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { isNumericCell, readColumnSeries, readLayout } from './kyaneosT3LayoutText.mjs';
import {
  KYANEOS_T3_BULLETIN_ROW,
  assertOfficialDocument,
  buildReextractionPlan,
  independentQa,
} from './kyaneosT3ReextractionPackage.mjs';

const pdfPath = process.env.KYANEOS_T3_PDF ?? '';
const hasDocument = pdfPath !== '';

test('l’alignement des colonnes se lit sur le document, sans téléchargement implicite', async (t) => {
  if (!hasDocument) {
    t.skip('KYANEOS_T3_PDF absent : fournir le bulletin officiel pour exécuter ce test.');
    return;
  }

  const buffer = await readFile(pdfPath);
  const observed = createHash('sha256').update(buffer).digest('hex');
  assert.equal(
    observed,
    KYANEOS_T3_BULLETIN_ROW.pdfSha256,
    'le fichier fourni doit être exactement le document de la ligne de bulletin',
  );
  assertOfficialDocument(observed);

  const layout = await readLayout(buffer);
  assert.equal(layout.pagesCount, KYANEOS_T3_BULLETIN_ROW.pdfPages);

  const parts = readColumnSeries(layout, { label: 'Nombre de parts', isValueCell: isNumericCell });
  assert.ok(parts !== null, 'la série « Nombre de parts » doit être trouvée');
  assert.equal(parts.page, 3);
  assert.equal(parts.alignable, true);
  assert.deepEqual(parts.header.map((cell) => cell.period), ['2025-T4', '2026-T1', '2026-T2', '2026-T3']);
  // Chaque cellule est rattachée à l'en-tête de sa propre colonne, à moins de 3 pt.
  for (const column of parts.columns) {
    assert.ok(column.distance <= 3, `${column.period} a ${column.distance} pt de son en-tete`);
  }
  assert.equal(parts.columns.at(-1).period, '2026-T3');
  assert.equal(parts.columns.at(-1).str, '2 045 350');

  const plan = buildReextractionPlan({
    layout,
    extraction: { chiffres_cles: { prix_part: 224 } },
    extractionConfidence: 0.3,
  });
  assert.equal(plan.alignment.alignedPartsValue, 2_045_350);
  assert.equal(plan.partPriceReconciliation.ok, true);
  // Quatre colonnes, quatre périodes distinctes : aucun doublon d'affectation.
  assert.equal(new Set(plan.partPriceReconciliation.rows.map((row) => row.period)).size, 4);
});

test('la QA refuse la certification quand rien n’est lu', () => {
  const qa = independentQa({
    plan: buildReextractionPlan({ layout: { pages: [] }, extraction: {} }),
    extraction: {},
  });
  assert.equal(qa.certificationAllowed, false);
  assert.equal(qa.matched, 0);
  assert.equal(qa.blockedBy.length, qa.total);
});
