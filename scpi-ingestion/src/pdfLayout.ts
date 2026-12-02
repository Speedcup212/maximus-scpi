/**
 * pdfLayout.ts
 *
 * Lecture d'un PDF en UNE seule passe, produisant DEUX vues du même document :
 *
 *   - `text`   : exactement le texte du rendu `pdf-parse` par défaut (lignes de
 *                base, fragments d'une même ligne concaténés sans séparateur) ;
 *   - `layout` : les fragments positionnés, page par page, pour la lecture des
 *                séries de colonnes par géométrie.
 *
 * Pourquoi une seule passe : les deux vues doivent décrire le même document. Une
 * seconde analyse pourrait tomber sur un autre fichier ou un autre parseur, et
 * la preuve porterait alors sur un contenu différent de celui qui a alimenté
 * l'extraction.
 *
 * Le rendu texte reproduit à l'identique la boucle de `pdf-parse`
 * (`lib/pdf-parse.js` → `render_page`) : la concaténation sans séparateur et le
 * test `lastY == item.transform[5]` sont conservés tels quels. Toute divergence
 * ferait changer la sortie de l'extracteur pour TOUS les bulletins.
 */

import { readLayoutFromPages, type Layout, type LayoutItem } from './columnSeries.js';

export interface PdfViews {
  /** Texte identique à celui du rendu `pdf-parse` par défaut. */
  readonly text: string;
  /** Fragments positionnés, page par page. */
  readonly layout: Layout;
  readonly pagesCount: number;
}

/**
 * Signature minimale d'un item `getTextContent()` de pdf.js, sans dépendre de
 * ses types internes.
 */
interface TextItemLike {
  readonly str?: unknown;
  readonly transform?: readonly number[];
}

interface PageDataLike {
  getTextContent(options: {
    normalizeWhitespace: boolean;
    disableCombineTextItems: boolean;
  }): Promise<{ readonly items: readonly unknown[] }>;
}

type PageRenderer = (pageData: PageDataLike) => Promise<string>;

export interface PdfParserOptions {
  readonly pagerender: PageRenderer;
  readonly version?: string;
  readonly max?: number;
}

export type PdfParser = (buffer: Buffer, options?: Partial<PdfParserOptions>) => Promise<{
  readonly text: string;
  readonly numpages: number;
}>;

/**
 * Extrait les fragments non vides d'une page, avec leurs coordonnées.
 * `Number(...)` reproduit la coercition faite par les comparaisons de `pdf-parse`.
 */
function collectItems(items: readonly unknown[]): LayoutItem[] {
  const collected: LayoutItem[] = [];
  for (const raw of items) {
    const item = raw as TextItemLike;
    if (typeof item.str !== 'string' || item.str.trim() === '') continue;
    const transform = item.transform;
    collected.push({
      str: item.str,
      x: Number(transform?.[4] ?? 0),
      y: Number(transform?.[5] ?? 0),
    });
  }
  return collected;
}

/**
 * Lit le PDF en une passe et rend les deux vues.
 *
 * @param buffer  contenu du PDF
 * @param parse   le parseur `pdf-parse` (injecté pour rester testable sans PDF)
 */
export async function readPdfViews(buffer: Buffer, parse: PdfParser): Promise<PdfViews> {
  const pagesItems: LayoutItem[][] = [];

  const renderPage: PageRenderer = async (pageData) => {
    const content = await pageData.getTextContent({
      normalizeWhitespace: false,
      disableCombineTextItems: false,
    });

    // Boucle reprise telle quelle de `pdf-parse` : la sortie texte ne doit pas
    // changer d'un caractère. `lastY` est déclaré ICI, dans le rendu d'UNE page,
    // comme dans `render_page` — le conserver d'une page à l'autre insérerait
    // une concaténation entre la dernière ligne d'une page et la première de la
    // suivante.
    let lastY: number | undefined;
    let text = '';
    for (const raw of content.items) {
      const item = raw as TextItemLike;
      const str = typeof item.str === 'string' ? item.str : '';
      const y = Number(item.transform?.[5]);
      if (lastY == y || !lastY) {
        text += str;
      } else {
        text += `\n${str}`;
      }
      lastY = y;
    }

    pagesItems.push(collectItems(content.items));
    return text;
  };

  const parsed = await parse(buffer, { pagerender: renderPage });

  return {
    text: parsed.text,
    layout: readLayoutFromPages(pagesItems),
    pagesCount: parsed.numpages,
  };
}
