// Reconstruction du texte d'un bulletin AVEC l'alignement des colonnes.
//
// Le rendu par défaut de `pdf-parse` concatène les fragments d'une même ligne de
// base sans séparateur : `1 965 867` et `1 989 709`, posés côte à côte dans deux
// colonnes du tableau « Nombre de parts », deviennent `1 965 8671 989 709`. Un
// lecteur humain ne peut plus rattacher une valeur à sa période, et l'extracteur
// refuse alors légitimement la série.
//
// Rétablir un séparateur partout n'est PAS neutre : d'autres libellés du même
// bulletin (taux de distribution, capitalisation) ne se lisent correctement que
// dans le flux ligne à ligne. Les deux vues sont donc produites et conservées, et
// seule la série de colonnes est lue dans la vue alignée.
import pdfParse from 'pdf-parse/lib/pdf-parse.js';

/** Deux fragments sont sur la même ligne si leurs ordonnées diffèrent de moins de 2 pt. */
const SAME_BASELINE_PT = 2;

/**
 * Concatène deux fragments d'une même ligne. Le PDF n'émet un fragment distinct
 * que lorsqu'il change de position : sans séparateur, deux cellules voisines
 * formeraient un nombre unique. Un espace est donc toujours le bon séparateur.
 */
function joinFragment(accumulated, next) {
  if (accumulated === '') return next.trimStart();
  return `${accumulated.trimEnd()} ${next.trimStart()}`;
}

/**
 * Lit le document et rend, page par page, les lignes de base et leurs fragments
 * positionnés. Aucune valeur n'est interprétée à ce niveau.
 *
 * @returns {Promise<{ pagesCount: number, pages: { y: number, fragments: { str: string, x: number }[], text: string }[][] }>}
 */
export async function readLayout(buffer) {
  /** @type {{ str: string, x: number, y: number }[][]} */
  const collected = [];

  const renderPage = (pageData) => pageData
    .getTextContent({ normalizeWhitespace: false, disableCombineTextItems: false })
    .then((content) => {
      collected.push(content.items
        .filter((it) => typeof it.str === 'string' && it.str.trim() !== '')
        .map((it) => ({
          str: it.str,
          x: Number(it.transform?.[4] ?? 0),
          y: Number(it.transform?.[5] ?? 0),
        })));
      // Ce texte n'est pas consommé : seules les coordonnées sont conservées.
      return '';
    });

  const parsed = await pdfParse(buffer, { pagerender: renderPage });

  const pages = collected.map((items) => {
    const rows = [];
    for (const item of items) {
      const row = rows.find((candidate) => Math.abs(candidate.y - item.y) <= SAME_BASELINE_PT);
      if (row === undefined) rows.push({ y: item.y, fragments: [item] });
      else row.fragments.push(item);
    }
    return rows
      .sort((a, b) => b.y - a.y)
      .map((row) => ({
        y: row.y,
        fragments: row.fragments.sort((a, b) => a.x - b.x),
        text: row.fragments
          .slice()
          .sort((a, b) => a.x - b.x)
          .reduce((acc, fragment) => joinFragment(acc, fragment.str), ''),
      }));
  });

  return { pagesCount: parsed.numpages, pages };
}

/**
 * Vue texte où chaque cellule de tableau reste séparée de sa voisine, et où un
 * saut de page explicite rattache chaque valeur au texte dont elle provient.
 */
export async function buildLayoutText(buffer) {
  const layout = await readLayout(buffer);
  const pages = layout.pages.map((rows) => rows.map((row) => row.text).join('\n'));
  return {
    pages,
    text: pages.map((page, index) => `\n[[PAGE ${index + 1}]]\n${page}`).join('\n'),
    pagesCount: layout.pagesCount,
  };
}

/** Normalise « 3T 2026 », « T3 2026 » et « 2026-T3 » vers une même clé `2026-T3`. */
export function normalizePeriod(label) {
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
 * Lit une série de colonnes d'un tableau à en-tête de périodes.
 *
 * L'alignement est obtenu par la géométrie du document, pas par l'ordre de
 * lecture : chaque en-tête de période fournit une abscisse, et chaque cellule de
 * la ligne porte la sienne. Une cellule est rattachée à l'en-tête dont l'abscisse
 * est la plus proche, à condition de rester sous la tolérance `COLUMN_TOLERANCE_PT`.
 * Au-delà, la série est déclarée non alignable plutôt que devinée.
 *
 * @param {{ pages: { y: number, fragments: { str: string, x: number }[], text: string }[][] }} layout
 * @param {object} options
 * @param {string} options.label  libellé de la ligne de valeurs (ex. « Nombre de parts »)
 * @param {(text: string) => boolean} [options.isValueCell] filtre des cellules de valeur
 * @param {number} [options.page] page 1-based attendue, sinon la première qui contient
 *   l'en-tête et le libellé sur la même page
 */
export const COLUMN_TOLERANCE_PT = 12;

/**
 * Bornes de la ligne de valeurs — MIROIR de `scpi-ingestion/src/columnSeries.ts`.
 *
 * Le paquet de preuve garde sa propre copie de l'algorithme pour rester
 * exécutable sans transpileur, mais il doit prendre les MÊMES décisions : le
 * test de parité `kyaneosT3Parity.test.mjs` compare les deux sur des cas réels
 * et sur les cas de refus. Toute divergence (borne différente, garde absente)
 * y devient bruyante.
 */
export const MAX_VALUE_ROW_OFFSET_PT = 24;
export const LABEL_COLUMN_TOLERANCE_X_PT = 4;

/**
 * Résout la période cible d'une série, ou refuse de la résoudre.
 * Miroir de `resolveTargetPeriod` : période exacte ou refus nommé, jamais la
 * dernière colonne par défaut, jamais une période annuelle ou de rattrapage.
 */
export function resolveTargetPeriod(header, expectedPeriod) {
  const wanted = normalizePeriod(expectedPeriod ?? null);
  if (wanted === null) return { failed: 'EXPECTED_PERIOD_NOT_QUARTERLY' };
  const matches = header.filter((cell) => cell.period === wanted);
  if (matches.length === 0) return { failed: 'EXPECTED_PERIOD_ABSENT' };
  if (matches.length > 1) return { failed: 'EXPECTED_PERIOD_AMBIGUOUS' };
  return { period: wanted };
}

function startsInLabelColumn(row, labelX) {
  const first = row.fragments[0];
  if (first === undefined) return false;
  return first.x <= labelX + LABEL_COLUMN_TOLERANCE_X_PT;
}

/**
 * Ligne de valeurs d'un libellé, bornée verticalement et arrêtée au libellé
 * suivant. Miroir exact de `findValueRow` côté production.
 */
function findValueRow(rows, labelY, labelX, isValueCell) {
  const below = rows
    .filter((row) => row.y <= labelY + 1 && labelY - row.y <= MAX_VALUE_ROW_OFFSET_PT)
    .sort((a, b) => b.y - a.y);

  for (const row of below) {
    const hasValue = row.fragments.some(
      (fragment) => isValueCell(fragment.str) && fragment.x > labelX + LABEL_COLUMN_TOLERANCE_X_PT,
    );
    if (hasValue) return row;
    if (row.y < labelY && startsInLabelColumn(row, labelX)) return undefined;
  }
  return undefined;
}

export function readColumnSeries(layout, { label, isValueCell = () => true, page = null }) {
  const labelNeedle = label.toLowerCase();
  const candidatePages = page === null ? layout.pages.map((_, i) => i) : [page - 1];

  for (const pageIndex of candidatePages) {
    const rows = layout.pages[pageIndex];
    if (rows === undefined) continue;

    const labelRow = rows.find((row) => row.text.toLowerCase().includes(labelNeedle));
    if (labelRow === undefined) continue;

    // Un bulletin enchaîne plusieurs tableaux par page. L'en-tête d'une série est
    // donc la ligne de périodes la plus PROCHE située au-dessus du libellé, jamais
    // le dernier en-tête de la page (qui appartient au tableau suivant).
    const headerRow = rows
      .filter((row) => row.y >= labelRow.y)
      .map((row) => ({
        y: row.y,
        cells: row.fragments
          .map((fragment) => ({ ...fragment, period: normalizePeriod(fragment.str) }))
          .filter((fragment) => fragment.period !== null),
      }))
      .filter((candidate) => candidate.cells.length >= 2)
      .sort((a, b) => a.y - b.y)[0];
    if (headerRow === undefined) continue;
    const header = headerRow.cells;

    // Les valeurs suivent le libellé, bornées verticalement et arrêtées au
    // libellé suivant (voir `findValueRow`, miroir de la production).
    const valueRow = findValueRow(rows, labelRow.y, labelRow.fragments[0]?.x ?? 0, isValueCell);
    if (valueRow === undefined) continue;

    const columns = [];
    const unassigned = [];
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
        && new Set(columns.map((c) => c.period)).size === header.length,
    };
  }
  return null;
}

/** Cellule de valeur strictement numérique (montant, part, pourcentage). */
export function isNumericCell(text) {
  return /\d/.test(text) && !/[a-zà-ÿ]/i.test(text.replace(/k€|M€|€|%/g, ''));
}
