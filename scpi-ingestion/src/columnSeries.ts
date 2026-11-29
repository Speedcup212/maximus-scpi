/**
 * columnSeries.ts
 *
 * Lecture d'une série de colonnes par la GÉOMÉTRIE du document, et application
 * FAIL-CLOSED de cette série à une extraction existante.
 *
 * Pourquoi ce module existe : le rendu texte par défaut joint les fragments
 * d'une même ligne de base sans séparateur. Sur un tableau « Évolution du
 * capital », les quatre cellules de « Nombre de parts » forment alors
 * `1 965 8671 989 709…` : aucun rattachement période → valeur n'est possible, et
 * l'extracteur refuse légitimement la série. La vue coordonnées rétablit ce
 * rattachement, mais elle CASSE d'autres libellés (TOF, TD, capitalisation) qui
 * ne se lisent correctement que ligne à ligne. Les deux vues coexistent donc :
 * le texte reste celui du flux ligne à ligne, et seule la série de colonnes est
 * lue dans la vue alignée.
 *
 * Trois garanties, chacune testée :
 *   1. l'affectation d'une cellule à une période ne lit AUCUNE valeur — elle ne
 *      dépend que des abscisses, donc elle est indépendante du nombre de parts ;
 *   2. un alignement incomplet n'est jamais « deviné » : la série est déclarée
 *      non alignable et rien n'est publié ;
 *   3. l'application à l'extraction est fail-closed : un désaccord, une
 *      incohérence arithmétique ou un prix illisible laisse l'extraction
 *      INTOUCHÉE. Aucune valeur n'est inventée ni remplacée en silence.
 */

// ─── Constantes géométriques ──────────────────────────────────────────────────

/** Deux fragments sont sur la même ligne de base si leurs ordonnées diffèrent d'au plus 2 pt. */
export const SAME_BASELINE_PT = 2;

/** Écart maximal admis entre l'abscisse d'une cellule et celle de son en-tête de période. */
export const COLUMN_TOLERANCE_PT = 12;

/** La capitalisation publiée est arrondie au millier d'euros (cellules en k€). */
export const CAPITALISATION_ROUNDING_EUR = 1_000;

/**
 * Tolérance d'accord entre une capitalisation déjà extraite (souvent arrondie au
 * million par l'encart de synthèse) et la cellule précise du tableau.
 * 458 M€ vs 458 158 k€ : 0,03 %. Au-delà de 1 %, il s'agit d'un désaccord réel,
 * pas d'un arrondi, et la valeur existante est conservée.
 */
export const CAPITALISATION_AGREEMENT_RATIO = 0.01;

// ─── Types ────────────────────────────────────────────────────────────────────

/** Fragment de texte positionné, tel que fourni par le lecteur PDF. */
export interface LayoutItem {
  readonly str: string;
  readonly x: number;
  readonly y: number;
}

export interface LayoutRow {
  readonly y: number;
  readonly fragments: readonly LayoutItem[];
  readonly text: string;
}

export type LayoutPage = readonly LayoutRow[];

export interface Layout {
  readonly pages: readonly LayoutPage[];
}

export interface ColumnCell {
  readonly period: string;
  readonly str: string;
  readonly x: number;
  readonly headerX: number;
  readonly distance: number;
}

export interface ColumnSeries {
  readonly page: number;
  readonly label: string;
  readonly header: readonly { readonly period: string; readonly x: number }[];
  readonly columns: readonly ColumnCell[];
  readonly unassigned: readonly { readonly str: string; readonly x: number }[];
  readonly alignable: boolean;
}

export interface ReconciliationRow {
  readonly period: string;
  readonly parts: number | null;
  readonly capitalisationPublished: number | null;
  readonly capitalisationComputed: number | null;
  readonly gapEur: number | null;
  readonly withinRounding: boolean;
}

export interface Reconciliation {
  readonly ok: boolean;
  readonly reason: string | null;
  readonly price: number | null;
  readonly toleranceEur: number;
  readonly rows: readonly ReconciliationRow[];
}

export interface AlignedSeriesReading {
  readonly parts: ColumnSeries;
  readonly capitalisation: ColumnSeries;
  readonly reconciliation: Reconciliation;
}

export type AlignmentFailureReason =
  | 'NO_PARTS_SERIES'
  | 'NO_CAPITALISATION_SERIES'
  | 'PARTS_SERIES_NOT_ALIGNABLE'
  | 'CAPITALISATION_SERIES_NOT_ALIGNABLE'
  | 'PERIOD_COVERAGE_MISMATCH'
  | 'EXPECTED_PERIOD_ABSENT'
  | 'PARTS_CELL_UNREADABLE'
  | 'CAPITALISATION_CELL_UNREADABLE'
  | 'PRICE_UNREADABLE'
  | 'RECONCILIATION_FAILED';

export interface AlignedPartsDecision {
  readonly applied: boolean;
  readonly reason: string;
  readonly reading: AlignedSeriesReading | null;
  readonly expectedPeriod: string;
  readonly alignedParts: number | null;
  readonly alignedCapitalisationEur: number | null;
  readonly capitalisationProvenance: CapitalisationProvenance | null;
  readonly failure: AlignmentFailureReason | null;
}

export interface CapitalisationProvenance {
  readonly valueEur: number;
  readonly cell: string;
  readonly page: number;
  readonly period: string;
  readonly tableLabel: string;
  readonly effectiveDate: 'period_end';
  readonly reconciliationOk: boolean;
  readonly previousValueEur: number | null;
  readonly agreementRatio: number | null;
}

// ─── Normalisation et lecture géométrique ────────────────────────────────────

/** Normalise « 3T 2026 », « T3 2026 » et « 2026-T3 » vers une même clé `2026-T3`. */
export function normalizePeriod(label: string | null | undefined): string | null {
  const compact = String(label ?? '').replace(/\s+/g, ' ').trim();
  const quarterFirst = /^([1-4])\s*T\s*(20\d{2})$/i.exec(compact);
  if (quarterFirst !== null) return `${quarterFirst[2]}-T${quarterFirst[1]}`;
  const tFirst = /^T\s*([1-4])\s*(20\d{2})$/i.exec(compact);
  if (tFirst !== null) return `${tFirst[2]}-T${tFirst[1]}`;
  const iso = /^(20\d{2})\s*-\s*T\s*([1-4])$/i.exec(compact);
  if (iso !== null) return `${iso[1]}-T${iso[2]}`;
  return null;
}

/**
 * Concatène deux fragments d'une même ligne. Le PDF n'émet un fragment distinct
 * que lorsqu'il change de position : un espace est donc toujours le bon séparateur.
 */
function joinFragment(accumulated: string, next: string): string {
  if (accumulated === '') return next.trimStart();
  return `${accumulated.trimEnd()} ${next.trimStart()}`;
}

/** Regroupe des fragments en lignes de base, ordonnées de haut en bas. */
export function groupRows(items: readonly LayoutItem[]): LayoutRow[] {
  const rows: { y: number; fragments: LayoutItem[] }[] = [];
  for (const item of items) {
    const row = rows.find((candidate) => Math.abs(candidate.y - item.y) <= SAME_BASELINE_PT);
    if (row === undefined) rows.push({ y: item.y, fragments: [item] });
    else row.fragments.push(item);
  }
  return rows
    .sort((a, b) => b.y - a.y)
    .map((row) => {
      const fragments = row.fragments.slice().sort((a, b) => a.x - b.x);
      return {
        y: row.y,
        fragments,
        text: fragments.reduce((acc, fragment) => joinFragment(acc, fragment.str), ''),
      };
    });
}

/** Construit un `Layout` depuis les fragments de chaque page. Aucune valeur n'est interprétée ici. */
export function readLayoutFromPages(pagesItems: readonly (readonly LayoutItem[])[]): Layout {
  return { pages: pagesItems.map((items) => groupRows(items)) };
}

/** Cellule de valeur strictement numérique (montant, part, pourcentage). */
export function isNumericCell(text: string): boolean {
  return /\d/.test(text) && !/[a-zà-ÿ]/i.test(text.replace(/k€|M€|€|%/g, ''));
}

/**
 * Lit une série de colonnes d'un tableau à en-tête de périodes.
 *
 * L'en-tête retenu est la ligne de périodes la plus PROCHE située au-dessus du
 * libellé : un bulletin enchaîne plusieurs tableaux par page, et prendre le
 * dernier en-tête de la page rattacherait la ligne au tableau suivant.
 */
export function readColumnSeries(
  layout: Layout,
  options: {
    readonly label: string;
    readonly isValueCell?: (text: string) => boolean;
    readonly page?: number | null;
  },
): ColumnSeries | null {
  const { label, isValueCell = () => true, page = null } = options;
  const labelNeedle = label.toLowerCase();
  const candidatePages = page === null || page === undefined
    ? layout.pages.map((_, index) => index)
    : [page - 1];

  for (const pageIndex of candidatePages) {
    const rows = layout.pages[pageIndex];
    if (rows === undefined) continue;

    const labelRow = rows.find((row) => row.text.toLowerCase().includes(labelNeedle));
    if (labelRow === undefined) continue;

    const headerRow = rows
      .filter((row) => row.y >= labelRow.y)
      .map((row) => ({
        y: row.y,
        cells: row.fragments
          .map((fragment) => ({ period: normalizePeriod(fragment.str), x: fragment.x }))
          .filter((cell): cell is { period: string; x: number } => cell.period !== null),
      }))
      .filter((candidate) => candidate.cells.length >= 2)
      .sort((a, b) => a.y - b.y)[0];
    if (headerRow === undefined) continue;
    const header = headerRow.cells;

    const labelX = labelRow.fragments[0]?.x ?? 0;
    const valueRow = rows
      .filter((row) => row.y <= labelRow.y + 1)
      .find((row) => row.fragments.some((fragment) => isValueCell(fragment.str) && fragment.x > labelX));
    if (valueRow === undefined) continue;

    const columns: ColumnCell[] = [];
    const unassigned: { str: string; x: number }[] = [];
    for (const fragment of valueRow.fragments) {
      if (!isValueCell(fragment.str)) continue;
      const nearest = header
        .map((cell) => ({ cell, distance: Math.abs(cell.x - fragment.x) }))
        .sort((a, b) => a.distance - b.distance)[0];
      if (nearest === undefined || nearest.distance > COLUMN_TOLERANCE_PT) {
        unassigned.push({ str: fragment.str, x: fragment.x });
        continue;
      }
      columns.push({
        period: nearest.cell.period,
        str: fragment.str.trim(),
        x: fragment.x,
        headerX: nearest.cell.x,
        distance: nearest.distance,
      });
    }

    return {
      page: pageIndex + 1,
      label,
      header: header.map((cell) => ({ period: cell.period, x: cell.x })),
      columns,
      unassigned,
      alignable:
        columns.length === header.length
        && unassigned.length === 0
        && new Set(columns.map((column) => column.period)).size === header.length,
    };
  }
  return null;
}

// ─── Lecture des cellules ────────────────────────────────────────────────────

const THIN_SPACES = /[\s\u00a0\u202f]/g;

/** Convertit « 458 158 k€ » en euros. Rend null plutôt qu'une valeur inventée. */
export function parseMonetaryCell(text: string | null | undefined): number | null {
  const match = /^\s*(\d[\d\s\u00a0\u202f]*)\s*(k€|M€|€)\s*$/.exec(String(text ?? ''));
  if (match === null) return null;
  const digits = match[1];
  const unit = match[2];
  if (digits === undefined || unit === undefined) return null;
  const amount = Number(digits.replace(THIN_SPACES, ''));
  if (!Number.isFinite(amount)) return null;
  const multiplier = unit === 'k€' ? 1_000 : unit === 'M€' ? 1_000_000 : 1;
  return amount * multiplier;
}

/**
 * Convertit « 2 045 350 » en entier. Une chaîne de colonnes concaténées
 * (`1 965 8671 989 709`) est refusée : elle ne forme pas un entier.
 */
export function parseCountCell(text: string | null | undefined): number | null {
  const match = /^\s*(\d{1,3}(?:[ \u00a0\u202f]\d{3})+|\d{4,})\s*$/.exec(String(text ?? ''));
  if (match === null) return null;
  const digits = match[1];
  if (digits === undefined) return null;
  return Number(digits.replace(THIN_SPACES, ''));
}

// ─── Contrôle arithmétique ───────────────────────────────────────────────────

/**
 * Contrôle parts × prix sur chaque colonne. Une erreur d'appariement de colonnes
 * produit des écarts de plusieurs millions d'euros : le contrôle refuse au lieu
 * d'arrondir.
 */
export function reconcilePartsAndPrice(input: {
  readonly parts: readonly { readonly period: string; readonly str: string }[];
  readonly capitalisation: readonly { readonly period: string; readonly str: string }[];
  readonly price: number | null;
  readonly toleranceEur?: number;
}): Reconciliation {
  const { parts, capitalisation, price, toleranceEur = CAPITALISATION_ROUNDING_EUR } = input;
  if (parts.length !== capitalisation.length || parts.length === 0) {
    return { ok: false, reason: 'SERIES_LENGTH_MISMATCH', price, toleranceEur, rows: [] };
  }
  if (price === null || !Number.isFinite(price) || price <= 0) {
    return { ok: false, reason: 'PRICE_UNREADABLE', price, toleranceEur, rows: [] };
  }
  const rows: ReconciliationRow[] = parts.map((partCell, index) => {
    const capitalCell = capitalisation[index];
    const partsValue = parseCountCell(partCell.str);
    const capitalValue = capitalCell === undefined ? null : parseMonetaryCell(capitalCell.str);
    const computed = partsValue === null ? null : partsValue * price;
    const gap = computed === null || capitalValue === null ? null : computed - capitalValue;
    return {
      period: partCell.period,
      parts: partsValue,
      capitalisationPublished: capitalValue,
      capitalisationComputed: computed,
      gapEur: gap,
      withinRounding: gap !== null && Math.abs(gap) <= toleranceEur,
    };
  });
  const ok = rows.every((row) => row.withinRounding);
  return { ok, reason: ok ? null : 'PART_PRICE_RECONCILIATION_FAILED', price, toleranceEur, rows };
}

/**
 * Lit les deux séries de capital et exige qu'elles couvrent EXACTEMENT les mêmes
 * périodes. Une couverture différente signifie que les deux lignes ne
 * proviennent pas du même tableau : les comparer n'aurait aucun sens.
 */
export function readAlignedCapitalSeries(
  layout: Layout,
  options: {
    readonly price: number | null;
    readonly partsLabel?: string;
    readonly capitalisationLabel?: string;
    readonly page?: number | null;
  },
): AlignedSeriesReading | { readonly failed: AlignmentFailureReason } {
  const {
    price,
    partsLabel = 'Nombre de parts',
    capitalisationLabel = 'Capitalisation (en prix de souscription)',
    page = null,
  } = options;

  const parts = readColumnSeries(layout, { label: partsLabel, isValueCell: isNumericCell, page });
  if (parts === null) return { failed: 'NO_PARTS_SERIES' };
  const capitalisation = readColumnSeries(layout, {
    label: capitalisationLabel, isValueCell: isNumericCell, page,
  });
  if (capitalisation === null) return { failed: 'NO_CAPITALISATION_SERIES' };
  if (!parts.alignable) return { failed: 'PARTS_SERIES_NOT_ALIGNABLE' };
  if (!capitalisation.alignable) return { failed: 'CAPITALISATION_SERIES_NOT_ALIGNABLE' };

  const partsPeriods = parts.columns.map((column) => column.period).join(',');
  const capitalPeriods = capitalisation.columns.map((column) => column.period).join(',');
  if (partsPeriods !== capitalPeriods) return { failed: 'PERIOD_COVERAGE_MISMATCH' };

  const reconciliation = reconcilePartsAndPrice({
    parts: parts.columns,
    capitalisation: capitalisation.columns,
    price,
  });
  if (!reconciliation.ok) return { failed: 'RECONCILIATION_FAILED' };

  return { parts, capitalisation, reconciliation };
}

// ─── Application fail-closed à une extraction ───────────────────────────────

function noChange(
  reason: string,
  expectedPeriod: string,
  failure: AlignmentFailureReason | null,
  reading: AlignedSeriesReading | null = null,
): AlignedPartsDecision {
  return {
    applied: false,
    reason,
    reading,
    expectedPeriod,
    alignedParts: null,
    alignedCapitalisationEur: null,
    capitalisationProvenance: null,
    failure,
  };
}

/**
 * Décide si la série alignée peut enrichir l'extraction, et le cas échéant
 * quelle valeur adopter. Ne modifie jamais l'extraction reçue.
 *
 * Fail-closed : dès qu'une précondition manque, la décision est `applied: false`
 * et l'extraction reste ce qu'elle était. Un désaccord entre la valeur déjà
 * extraite et la valeur alignée est signalé, jamais arbitré en silence.
 */
export function decideAlignedParts(input: {
  readonly layout: Layout;
  readonly expectedPeriod: string;
  readonly price: number | null;
  readonly currentParts: number | null | undefined;
}): AlignedPartsDecision {
  const { layout, expectedPeriod, price, currentParts } = input;

  const reading = readAlignedCapitalSeries(layout, { price });
  if ('failed' in reading) return noChange(reading.failed, expectedPeriod, reading.failed);

  const partsColumn = reading.parts.columns.find((column) => column.period === expectedPeriod);
  if (partsColumn === undefined) {
    return noChange('EXPECTED_PERIOD_ABSENT', expectedPeriod, 'EXPECTED_PERIOD_ABSENT', reading);
  }
  const alignedParts = parseCountCell(partsColumn.str);
  if (alignedParts === null) {
    return noChange('PARTS_CELL_UNREADABLE', expectedPeriod, 'PARTS_CELL_UNREADABLE', reading);
  }

  // Un désaccord avec une valeur déjà publiée n'est pas corrigé ici : il exige
  // une décision tracée, pas un remplacement silencieux.
  if (typeof currentParts === 'number' && currentParts !== alignedParts) {
    return {
      ...noChange('EXTRACTION_CONFLICT', expectedPeriod, null, reading),
      alignedParts,
    };
  }

  const capitalColumn = reading.capitalisation.columns.find((column) => column.period === expectedPeriod);
  const alignedCapitalisationEur = capitalColumn === undefined
    ? null
    : parseMonetaryCell(capitalColumn.str);

  return {
    applied: true,
    reason: typeof currentParts === 'number' ? 'NO_CHANGE_AGREES' : 'APPLIED',
    reading,
    expectedPeriod,
    alignedParts,
    alignedCapitalisationEur,
    capitalisationProvenance: null,
    failure: null,
  };
}

/**
 * Provenance de la capitalisation précise du tableau, avec sa date effective.
 *
 * La cellule du tableau (« 458 158 k€ ») est plus précise que l'encart de
 * synthèse (« 458 M€ ») utilisé par défaut. On ne l'adopte que si elle est
 * arithmétiquement corroborée par parts × prix ET cohérente avec la valeur déjà
 * extraite à mieux que 1 %. Sinon la valeur existante est conservée telle quelle.
 */
export function decideCapitalisationProvenance(input: {
  readonly decision: AlignedPartsDecision;
  readonly currentCapitalisationEur: number | null | undefined;
  readonly tableLabel?: string;
}): CapitalisationProvenance | null {
  const { decision, currentCapitalisationEur, tableLabel = 'Évolution du capital' } = input;
  const reading = decision.reading;
  if (!decision.applied || reading === null) return null;
  const value = decision.alignedCapitalisationEur;
  if (value === null) return null;

  const previous = typeof currentCapitalisationEur === 'number' ? currentCapitalisationEur : null;
  const agreementRatio = previous === null || previous === 0
    ? null
    : Math.abs(previous - value) / value;
  const agrees = agreementRatio === null || agreementRatio <= CAPITALISATION_AGREEMENT_RATIO;
  if (!agrees) return null;

  const column = reading.capitalisation.columns.find((c) => c.period === decision.expectedPeriod);
  return {
    valueEur: value,
    cell: column === undefined ? '' : column.str,
    page: reading.capitalisation.page,
    period: decision.expectedPeriod,
    tableLabel,
    // La période du tableau est celle du bulletin : fin de trimestre, jamais la
    // date du bloc « Valeurs de part » qui peut être antérieure.
    effectiveDate: 'period_end',
    reconciliationOk: reading.reconciliation.ok,
    previousValueEur: previous,
    agreementRatio,
  };
}

/**
 * Applique la décision à un objet d'extraction en préservant son contrat.
 * Retourne l'extraction d'origine (même référence) quand rien n'est adopté.
 */
export function applyPartsDecision<T extends { chiffres_cles: { nombre_parts?: number; capitalisation?: number } }>(
  extraction: T,
  decision: AlignedPartsDecision,
  provenance: CapitalisationProvenance | null,
): T {
  if (!decision.applied || decision.alignedParts === null) return extraction;

  const chiffresCles = { ...extraction.chiffres_cles };
  chiffresCles.nombre_parts = decision.alignedParts;
  if (provenance !== null) chiffresCles.capitalisation = provenance.valueEur;

  return { ...extraction, chiffres_cles: chiffresCles };
}
