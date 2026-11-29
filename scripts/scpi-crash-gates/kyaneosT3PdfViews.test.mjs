// Preuves sur le PDF OFFICIEL de la lecture en une passe et du parcours raccordé.
//
// Ce fichier vit à la racine parce qu'il a besoin de `pdf-parse`, déclaré par le
// paquet racine (et non par `scpi-ingestion`, dont le typecheck est isolé et
// volontairement strict sur les dépendances déclarées).
//
// Sans `KYANEOS_T3_PDF`, chaque cas est déclaré SKIPPED — jamais « réussi par
// défaut ». Avec le document, les assertions portent sur le fichier réel dont
// l'empreinte est vérifiée avant tout calcul.

import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

import { readPdfViews } from '../../scpi-ingestion/src/pdfLayout.ts';
import {
  extractFromTextAndLayout,
  extractWithLayout,
} from '../../scpi-ingestion/src/extractWithLayout.ts';
import { extractFromText } from '../../scpi-ingestion/src/extractor.ts';
import { readLayoutFromPages } from '../../scpi-ingestion/src/columnSeries.ts';

const PDF_SHA = '4def42a528fa1b75372bc132607895169dbc75899c824a55756ddefdff69413c';
const pdfPath = process.env.KYANEOS_T3_PDF ?? '';
const hasPdf = pdfPath !== '';

async function loadPdfParse() {
  return (await import('pdf-parse')).default;
}

test('le texte du parcours est identique au rendu par défaut de pdf-parse', async (t) => {
  if (!hasPdf) {
    t.skip('KYANEOS_T3_PDF absent : fournir le bulletin officiel pour exécuter ce test.');
    return;
  }
  const pdfParse = await loadPdfParse();
  const buffer = await readFile(pdfPath);

  const legacy = await pdfParse(buffer);
  const views = await readPdfViews(buffer, pdfParse);

  // Identité OCTET POUR OCTET : sans cela l'extraction de tous les bulletins changerait.
  assert.equal(views.text, legacy.text);
  assert.equal(views.pagesCount, legacy.numpages);
  assert.ok(views.layout.pages.length > 0, 'les coordonnées doivent être capturées');
});

test('sur le PDF officiel, les 8 métriques sont corroborées après raccordement', async (t) => {
  if (!hasPdf) {
    t.skip('KYANEOS_T3_PDF absent : fournir le bulletin officiel pour exécuter ce test.');
    return;
  }
  const pdfParse = await loadPdfParse();
  const buffer = await readFile(pdfPath);
  const observed = createHash('sha256').update(buffer).digest('hex');
  assert.equal(observed, PDF_SHA, 'le fichier fourni doit être le bulletin de la ligne publiée');

  const result = await extractWithLayout(buffer, '2026-T3', pdfParse);
  const c = result.extraction.chiffres_cles;

  assert.equal(result.alignment.applied, true);
  assert.equal(result.alignment.reason, 'APPLIED');
  assert.deepEqual(result.alignment.headerPeriods, ['2025-T4', '2026-T1', '2026-T2', '2026-T3']);
  assert.equal(result.alignment.reconciliationOk, true);

  // 8/8 : les huit grandeurs relevées à la main sur le document.
  assert.equal(c.prix_part, 224);
  assert.equal(result.extraction.maximus_indicators.valeur_realisation, 186.49);
  assert.equal(result.extraction.valorisation_risque.prix_reconstitution, 225.02);
  assert.equal(result.extraction.maximus_indicators.prix_retrait, 199.36);
  assert.equal(c.taux_occupation_financier, 0.885);
  assert.ok(Math.abs((c.taux_distribution ?? 0) - 0.0428) < 1e-9);
  assert.equal(c.nombre_parts, 2_045_350);
  assert.equal(c.capitalisation, 458_158_000);
});

test('la capitalisation adoptée porte sa provenance, pas seulement sa valeur', async (t) => {
  if (!hasPdf) {
    t.skip('KYANEOS_T3_PDF absent : fournir le bulletin officiel pour exécuter ce test.');
    return;
  }
  const pdfParse = await loadPdfParse();
  const result = await extractWithLayout(await readFile(pdfPath), '2026-T3', pdfParse);

  const provenance = result.alignment.capitalisationProvenance;
  assert.ok(provenance !== null);
  assert.equal(provenance.valueEur, 458_158_000);
  assert.equal(provenance.period, '2026-T3');
  assert.equal(provenance.effectiveDate, 'period_end');
  assert.equal(provenance.page, 3);
  // L'encart de synthèse donnait 458 M€ : l'écart est un arrondi (0,03 %).
  assert.equal(provenance.previousValueEur, 458_000_000);
  assert.ok((provenance.agreementRatio ?? 1) < 0.001);
  assert.equal(provenance.reconciliationOk, true);
});

test('une période inconnue du document ne reçoit aucune valeur alignée', async (t) => {
  if (!hasPdf) {
    t.skip('KYANEOS_T3_PDF absent : fournir le bulletin officiel pour exécuter ce test.');
    return;
  }
  const pdfParse = await loadPdfParse();
  const result = await extractWithLayout(await readFile(pdfPath), '2026-T4', pdfParse);

  assert.equal(result.alignment.applied, false);
  assert.equal(result.alignment.reason, 'EXPECTED_PERIOD_ABSENT');
  assert.equal(result.extraction.chiffres_cles.nombre_parts, undefined);
});

test('sans géométrie exploitable, le parcours rend exactement l’extracteur', async (t) => {
  if (!hasPdf) {
    t.skip('KYANEOS_T3_PDF absent : fournir le bulletin officiel pour exécuter ce test.');
    return;
  }
  const pdfParse = await loadPdfParse();
  const text = (await pdfParse(await readFile(pdfPath))).text;
  const legacy = extractFromText(text);
  const { extraction } = extractFromTextAndLayout(text, readLayoutFromPages([]), '2026-T3');

  assert.deepEqual(extraction, legacy, 'aucun champ ne doit changer sans série lisible');
});

test('le nombre de parts raccordé reste cohérent avec la capitalisation et le prix', async (t) => {
  if (!hasPdf) {
    t.skip('KYANEOS_T3_PDF absent : fournir le bulletin officiel pour exécuter ce test.');
    return;
  }
  const pdfParse = await loadPdfParse();
  const { extraction } = await extractWithLayout(await readFile(pdfPath), '2026-T3', pdfParse);
  const c = extraction.chiffres_cles;

  const parts = c.nombre_parts;
  const capitalisation = c.capitalisation;
  const prix = c.prix_part;
  assert.ok(typeof parts === 'number' && typeof capitalisation === 'number' && typeof prix === 'number');

  // Écart de 400 € : la capitalisation publiée est arrondie au millier d'euros.
  assert.ok(Math.abs(parts * prix - capitalisation) <= 1_000);
});
