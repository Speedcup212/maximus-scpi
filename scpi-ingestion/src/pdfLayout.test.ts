// Tests de la lecture PDF en une passe.
//
// Deux propriétés sont critiques et testées ici :
//   1. le texte produit est IDENTIQUE à celui du rendu `pdf-parse` par défaut —
//      sinon la sortie de l'extracteur changerait pour tous les bulletins ;
//   2. la géométrie est capturée sans modifier ce texte.
//
// Sur le PDF officiel (KYANEOS_T3_PDF), la preuve porte sur le document réel :
// identité du texte, 9 pages, et 8/8 métriques corroborées. Sans le fichier, ces
// cas sont déclarés SKIPPED — jamais « réussis par défaut ».

import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { readPdfViews, type PdfParser } from './pdfLayout.js';
import { extractFromTextAndLayout, extractWithLayout } from './extractWithLayout.js';
import { extractFromText } from './extractor.js';
import { readLayoutFromPages } from './columnSeries.js';

const pdfPath = process.env.KYANEOS_T3_PDF ?? '';
const hasPdf = pdfPath !== '';

/** Page factice reproduisant la forme d'un `getTextContent()` de pdf.js. */
function fakePage(items: readonly { str: string; x: number; y: number }[]) {
  return {
    getTextContent: async () => ({
      items: items.map((item) => ({
        str: item.str,
        transform: [1, 0, 0, 1, item.x, item.y],
      })),
    }),
  };
}

test('le texte reproduit la concaténation sans séparateur du rendu par défaut', async () => {
  // Deux fragments sur la même ligne de base : pdf-parse les joint SANS espace.
  const pages = [
    fakePage([{ str: 'Nombre de parts', x: 10, y: 100 }]),
    fakePage([
      { str: '1 965 867', x: 300, y: 100 },
      { str: '2 045 350', x: 400, y: 100 },
      { str: 'Évolution du capital', x: 10, y: 200 },
    ]),
  ];

  let call = 0;
  const parse: PdfParser = async (_buffer, options) => {
    const renderer = options?.pagerender;
    assert.ok(renderer !== undefined);
    let text = '';
    for (const page of pages) {
      text += await renderer(page as never);
    }
    call += 1;
    return { text, numpages: pages.length };
  };

  const views = await readPdfViews(Buffer.from('x'), parse);

  assert.equal(call, 1, 'une seule analyse du document');
  // Même ligne de base → aucune séparation, exactement comme pdf-parse ; une
  // nouvelle page en revanche ouvre bien une nouvelle ligne.
  assert.equal(views.text, 'Nombre de parts1 965 8672 045 350\nÉvolution du capital');
  assert.equal(views.pagesCount, 2);
});

test('la géométrie est conservée séparément du texte, sans l’altérer', async () => {
  const page = fakePage([
    { str: 'Nombre de parts', x: 10, y: 100 },
    { str: '1 965 867', x: 300, y: 100 },
    { str: '2 045 350', x: 400, y: 100 },
  ]);
  const parse: PdfParser = async (_buffer, options) => {
    const renderer = options?.pagerender;
    assert.ok(renderer !== undefined);
    const text = await renderer(page as never);
    return { text, numpages: 1 };
  };

  const views = await readPdfViews(Buffer.from('x'), parse);

  assert.equal(views.text, 'Nombre de parts1 965 8672 045 350');
  assert.equal(views.layout.pages.length, 1);
  assert.equal(views.layout.pages[0]?.length, 1);
  assert.deepEqual(
    views.layout.pages[0]?.[0]?.fragments.map((fragment) => fragment.str),
    ['Nombre de parts', '1 965 867', '2 045 350'],
  );
});

test('sans période nommable, aucun alignement n’est tenté', () => {
  const layout = readLayoutFromPages([]);
  const { extraction, alignment } = extractFromTextAndLayout('prix de souscription 224 €', layout, null);

  assert.equal(alignment.applied, false);
  assert.equal(alignment.reason, 'ALIGNMENT_NOT_ATTEMPTED');
  assert.equal(extraction.chiffres_cles.prix_part, 224);
});

// ─── Preuves sur le document officiel ───────────────────────────────────────

test('le texte du parcours est identique au rendu par défaut de pdf-parse', async (t) => {
  if (!hasPdf) {
    t.skip('KYANEOS_T3_PDF absent : fournir le bulletin officiel pour exécuter ce test.');
    return;
  }
  const pdfParse = (await import('pdf-parse')).default;
  const buffer = await readFile(pdfPath);

  const legacy = await pdfParse(buffer);
  const views = await readPdfViews(buffer, pdfParse as unknown as PdfParser);

  assert.equal(views.text, legacy.text, 'le texte doit être identique octet pour octet');
  assert.equal(views.pagesCount, legacy.numpages);
  assert.ok(views.layout.pages.length > 0, 'les coordonnées doivent être capturées');
});

test('sur le PDF officiel, les 8 métriques sont corroborées après raccordement', async (t) => {
  if (!hasPdf) {
    t.skip('KYANEOS_T3_PDF absent : fournir le bulletin officiel pour exécuter ce test.');
    return;
  }
  const pdfParse = (await import('pdf-parse')).default;
  const buffer = await readFile(pdfPath);
  const observed = createHash('sha256').update(buffer).digest('hex');
  assert.equal(
    observed,
    '4def42a528fa1b75372bc132607895169dbc75899c824a55756ddefdff69413c',
    'le fichier fourni doit être le bulletin de la ligne publiée',
  );

  const result = await extractWithLayout(buffer, '2026-T3', pdfParse as unknown as PdfParser);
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
  const pdfParse = (await import('pdf-parse')).default;
  const result = await extractWithLayout(
    await readFile(pdfPath), '2026-T3', pdfParse as unknown as PdfParser,
  );

  const provenance = result.alignment.capitalisationProvenance;
  assert.ok(provenance !== null);
  assert.equal(provenance.valueEur, 458_158_000);
  assert.equal(provenance.period, '2026-T3');
  assert.equal(provenance.effectiveDate, 'period_end');
  assert.equal(provenance.page, 3);
  // L'encart de synthèse donnait 458 M€ : l'écart est un arrondi, pas un désaccord.
  assert.equal(provenance.previousValueEur, 458_000_000);
  assert.ok((provenance.agreementRatio ?? 1) < 0.001);
});

test('une période inconnue du document ne reçoit aucune valeur alignée', async (t) => {
  if (!hasPdf) {
    t.skip('KYANEOS_T3_PDF absent : fournir le bulletin officiel pour exécuter ce test.');
    return;
  }
  const pdfParse = (await import('pdf-parse')).default;
  const result = await extractWithLayout(
    await readFile(pdfPath), '2026-T4', pdfParse as unknown as PdfParser,
  );

  assert.equal(result.alignment.applied, false);
  assert.equal(result.alignment.reason, 'EXPECTED_PERIOD_ABSENT');
  assert.equal(result.extraction.chiffres_cles.nombre_parts, undefined);
});

test('sans géométrie exploitable, le parcours rend exactement l’extracteur', async (t) => {
  if (!hasPdf) {
    t.skip('KYANEOS_T3_PDF absent : fournir le bulletin officiel pour exécuter ce test.');
    return;
  }
  const pdfParse = (await import('pdf-parse')).default;
  const buffer = await readFile(pdfPath);
  const legacy = extractFromText((await pdfParse(buffer)).text);
  const { extraction } = extractFromTextAndLayout(
    (await pdfParse(buffer)).text, readLayoutFromPages([]), '2026-T3',
  );

  assert.deepEqual(extraction, legacy, 'aucun champ ne doit changer sans série lisible');
});
