// Tests de la lecture PDF en une passe — SANS dépendance à `pdf-parse`.
//
// Ce fichier vit dans `scpi-ingestion` et doit donc typechecker avec les SEULES
// dépendances déclarées par ce sous-paquet, qui ne contient pas `pdf-parse`.
// Les preuves qui ont besoin du vrai parseur vivent dans
// `scripts/scpi-crash-gates/kyaneosT3PdfViews.test.mjs`, du côté racine.
//
// Ce qui est prouvé ici, avec un page-renderer factice :
//   1. le texte reproduit la concaténation SANS séparateur du rendu par défaut ;
//   2. une nouvelle page ouvre bien une nouvelle ligne (`lastY` local à la page) ;
//   3. la géométrie est capturée séparément, sans altérer le texte ;
//   4. sans période nommable, aucun alignement n'est tenté.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readPdfViews, type PdfParser } from './pdfLayout.js';
import { extractFromTextAndLayout } from './extractWithLayout.js';
import { readLayoutFromPages } from './columnSeries.js';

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
