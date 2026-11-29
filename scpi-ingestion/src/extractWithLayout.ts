/**
 * extractWithLayout.ts
 *
 * Point d'entrée unique du parcours d'extraction : un PDF entre, une extraction
 * enrichie et un journal de décision sortent.
 *
 * Le parcours :
 *   1. lit le PDF en une passe (texte historique + géométrie) ;
 *   2. applique l'extracteur ligne à ligne — comportement inchangé ;
 *   3. tente la lecture géométrique de la série de capital et l'applique
 *      FAIL-CLOSED : sans alignement complet et sans concordance parts × prix,
 *      l'extraction reste exactement celle de l'étape 2.
 *
 * `alignment.applied === false` n'est pas une anomalie : c'est le cas normal de
 * tout bulletin dont la série de colonnes n'est pas nécessaire, ou dont le
 * tableau est illisible. Le motif est toujours nommé.
 */

import { extractFromText, type ExtractionResult } from './extractor.js';
import {
  applyPartsDecision,
  decideAlignedParts,
  decideCapitalisationProvenance,
  type AlignedPartsDecision,
  type CapitalisationProvenance,
  type Layout,
} from './columnSeries.js';
import { readPdfViews, type PdfParser } from './pdfLayout.js';

export interface ExtractionAlignment {
  /** Vrai seulement si une valeur alignée a été adoptée. */
  readonly applied: boolean;
  /** Motif lisible, toujours renseigné (`APPLIED`, `NO_PARTS_SERIES`, …). */
  readonly reason: string;
  readonly expectedPeriod: string | null;
  readonly alignedParts: number | null;
  readonly partsFromTextPipeline: number | null;
  readonly partsAgree: boolean | null;
  readonly capitalisationProvenance: CapitalisationProvenance | null;
  readonly reconciliationOk: boolean | null;
  readonly headerPeriods: readonly string[];
}

export interface ExtractionWithLayout {
  readonly extraction: ExtractionResult;
  readonly alignment: ExtractionAlignment;
  readonly pagesCount: number;
  /** Texte du rendu ligne à ligne, conservé pour la détection de période. */
  readonly text: string;
}

const NO_ALIGNMENT: Omit<ExtractionAlignment, 'partsFromTextPipeline'> = {
  applied: false,
  reason: 'ALIGNMENT_NOT_ATTEMPTED',
  expectedPeriod: null,
  alignedParts: null,
  partsAgree: null,
  capitalisationProvenance: null,
  reconciliationOk: null,
  headerPeriods: [],
};

function describeAlignment(
  decision: AlignedPartsDecision,
  provenance: CapitalisationProvenance | null,
  partsFromTextPipeline: number | null,
): ExtractionAlignment {
  return {
    applied: decision.applied,
    reason: decision.reason,
    expectedPeriod: decision.expectedPeriod,
    alignedParts: decision.alignedParts,
    partsFromTextPipeline,
    partsAgree: partsFromTextPipeline === null || decision.alignedParts === null
      ? null
      : partsFromTextPipeline === decision.alignedParts,
    capitalisationProvenance: provenance,
    reconciliationOk: decision.reading === null ? null : decision.reading.reconciliation.ok,
    headerPeriods: decision.reading === null
      ? []
      : decision.reading.parts.columns.map((column) => column.period),
  };
}

/**
 * Variante pour un appelant qui possède DÉJÀ le texte du rendu ligne à ligne
 * (parcours d'ingestion : le texte sert aussi à détecter la période). Évite une
 * seconde analyse du même document et garantit que le texte utilisé pour la
 * détection et celui utilisé pour l'extraction sont identiques.
 */
export function extractFromTextAndLayout(
  text: string,
  layout: Layout,
  period: string | null,
): { readonly extraction: ExtractionResult; readonly alignment: ExtractionAlignment } {
  const base = extractFromText(text);
  const partsFromTextPipeline = base.chiffres_cles.nombre_parts ?? null;

  if (period === null) {
    return {
      extraction: base,
      alignment: { ...NO_ALIGNMENT, partsFromTextPipeline },
    };
  }

  const decision = decideAlignedParts({
    layout,
    expectedPeriod: period,
    price: base.chiffres_cles.prix_part ?? null,
    currentParts: base.chiffres_cles.nombre_parts,
  });

  const provenance = decideCapitalisationProvenance({
    decision,
    currentCapitalisationEur: base.chiffres_cles.capitalisation,
  });

  return {
    extraction: applyPartsDecision(base, decision, provenance),
    alignment: describeAlignment(decision, provenance, partsFromTextPipeline),
  };
}

/**
 * Extrait un bulletin et tente l'alignement géométrique de la série de capital.
 *
 * @param buffer          contenu du PDF
 * @param period          période attendue (`2026-T3`), ou null si inconnue —
 *                        dans ce cas l'alignement n'est pas tenté, faute de
 *                        pouvoir nommer la colonne à adopter.
 * @param parse           parseur `pdf-parse`
 */
export async function extractWithLayout(
  buffer: Buffer,
  period: string | null,
  parse: PdfParser,
): Promise<ExtractionWithLayout> {
  const views = await readPdfViews(buffer, parse);
  const { extraction, alignment } = extractFromTextAndLayout(views.text, views.layout, period);

  return {
    extraction,
    alignment,
    pagesCount: views.pagesCount,
    text: views.text,
  };
}
