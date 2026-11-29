// Paquet de ré-extraction Kyaneos Pierre T3 2026 — LECTURE SEULE.
//
// Demandé par #459 (29/11 19:46Z) après le dossier de preuve : « préparer le
// paquet de ré-extraction Kyaneos T3 en lecture seule, sans écriture : SHA PDF,
// pages, coordonnées/alignement indépendant du nombre de parts, capitalisation
// précise et contrôle parts × prix, unités et dates effectives, QA indépendante,
// plan atomique registre/file et readback. »
//
// Ce module ne télécharge rien, n'écrit rien et n'appelle aucune base : il calcule
// un plan. Toute écriture reste l'affaire d'un déploiement Supabase explicitement
// autorisé (ChatGPT, session interactive).
//
// Il ne stocke AUCUN extrait du bulletin : le dépôt est public.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { isNumericCell, readColumnSeries, readLayout } from './kyaneosT3LayoutText.mjs';

/**
 * Valeurs du bulletin T3 2026, relevées à la main sur le PDF officiel.
 *
 * `page` est la pagination imprimée du document. `effectiveDate` est la date que
 * le document ATTACHE à la valeur ; pour le bloc « Valeurs de part » elle est
 * explicitement « au 30/06/2026 », ce qui n'est PAS la fin du trimestre T3.
 * Confondre les deux ferait publier une valeur de juin sous une période T3.
 */
export const KYANEOS_T3_REFERENCE = Object.freeze({
  prixSouscription: {
    value: 224, unit: 'EUR/part', page: 4, effectiveDate: '2026-06-30',
    label: 'Prix de souscription', block: 'Valeurs de part',
  },
  valeurRealisation: {
    value: 186.49, unit: 'EUR/part', page: 4, effectiveDate: '2026-06-30',
    label: 'Valeur de réalisation', block: 'Valeurs de part',
  },
  valeurReconstitution: {
    value: 225.02, unit: 'EUR/part', page: 4, effectiveDate: '2026-06-30',
    label: 'Valeur de reconstitution', block: 'Valeurs de part',
  },
  valeurRetrait: {
    value: 199.36, unit: 'EUR/part', page: 4, effectiveDate: '2026-06-30',
    label: 'Valeur de retrait', block: 'Valeurs de part',
  },
  // Ces trois grandeurs sont celles DU TRIMESTRE : elles sont datées 2026-09-30.
  tof: { value: 0.885, unit: 'decimal', page: 3, effectiveDate: '2026-09-30', label: "Taux d'occupation financier" },
  td: { value: 0.0428, unit: 'decimal', page: 3, effectiveDate: '2026-09-30', label: 'Taux de distribution' },
  nombreParts: {
    value: 2_045_350, unit: 'parts', page: 3, effectiveDate: '2026-09-30',
    period: '2026-T3', label: 'Nombre de parts',
  },
  capitalisationEur: {
    value: 458_000_000, unit: 'EUR', page: 3, effectiveDate: '2026-09-30',
    period: '2026-T3', label: 'Capitalisation (en prix de souscription)',
  },
});

/** Ligne de bulletin publiée : identité du document et état QA observé. */
export const KYANEOS_T3_BULLETIN_ROW = Object.freeze({
  scpiSlug: 'kyaneos-pierre',
  period: '2026-T3',
  pdfSha256: '4def42a528fa1b75372bc132607895169dbc75899c824a55756ddefdff69413c',
  pdfBytes: 1_401_858,
  pdfPages: 9,
  sourceUrl: 'https://kyaneosam.com/wp-content/uploads/2026/11/SCPI-KP-Bulletin-trimestriel-3T2026.pdf',
  qaStatus: 'auto_partial_review',
  extractionConfidence: 0.3,
  foundAt: '2026-11-28T03:30:53.286+00:00',
});

export function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

/**
 * Refuse un document qui n'est pas celui de la ligne de bulletin publiée : une
 * preuve établie sur un autre fichier ne porterait pas sur le document publié.
 */
export function assertOfficialDocument(observedSha256, expected = KYANEOS_T3_BULLETIN_ROW) {
  if (!/^[0-9a-f]{64}$/.test(String(observedSha256 ?? ''))) {
    throw new Error('DOCUMENT_SHA_UNREADABLE: empreinte du PDF absente ou invalide');
  }
  if (observedSha256 !== expected.pdfSha256) {
    throw new Error(
      `DOCUMENT_NOT_OFFICIAL: empreinte ${observedSha256.slice(0, 12)}... differente de la ligne `
      + `de bulletin ${expected.pdfSha256.slice(0, 12)}... ; la preuve ne porterait pas sur le document publie`,
    );
  }
  return true;
}

/** Convertit « 458 158 k€ » en euros. Rend null plutôt qu'une valeur inventée. */
export function parseMonetaryCell(text) {
  const match = /^\s*(\d[\d\s\u00a0\u202f]*)\s*(k€|M€|€)\s*$/.exec(String(text ?? ''));
  if (match === null) return null;
  const amount = Number(match[1].replace(/[\s\u00a0\u202f]/g, ''));
  if (!Number.isFinite(amount)) return null;
  const multiplier = match[2] === 'k€' ? 1_000 : match[2] === 'M€' ? 1_000_000 : 1;
  return amount * multiplier;
}

/** Convertit « 2 045 350 » en entier, null si la cellule n'est pas un entier. */
export function parseCountCell(text) {
  const match = /^\s*(\d{1,3}(?:[ \u00a0\u202f]\d{3})+|\d{4,})\s*$/.exec(String(text ?? ''));
  if (match === null) return null;
  return Number(match[1].replace(/[\s\u00a0\u202f]/g, ''));
}

/**
 * Contrôle parts × prix sur chaque colonne du tableau « Évolution du capital ».
 *
 * La capitalisation publiée est arrondie au millier d'euros : l'écart accepté
 * vaut donc 1 000 € par colonne, plus la moitié d'un arrondi de part. Un écart
 * supérieur signifie que deux colonnes ont été appariées à tort.
 */
export function reconcilePartsAndPrice({ parts, capitalisation, price, toleranceEur = 1_000 }) {
  if (!Array.isArray(parts) || !Array.isArray(capitalisation) || parts.length !== capitalisation.length) {
    return { ok: false, reason: 'SERIES_LENGTH_MISMATCH', rows: [] };
  }
  if (!Number.isFinite(price) || price <= 0) {
    return { ok: false, reason: 'PRICE_UNREADABLE', rows: [] };
  }
  const rows = parts.map((partCell, index) => {
    const partsValue = parseCountCell(partCell.str);
    const capitalValue = parseMonetaryCell(capitalisation[index].str);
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
  const ok = rows.length > 0 && rows.every((row) => row.withinRounding);
  return { ok, reason: ok ? null : 'PART_PRICE_RECONCILIATION_FAILED', price, toleranceEur, rows };
}

/**
 * Construit le plan de ré-extraction. Rendu en données pures : il peut être
 * comparé, testé et relu sans rien exécuter.
 */
export function buildReextractionPlan({ layout, extraction, extractionConfidence }) {
  const partsSeries = readColumnSeries(layout, { label: 'Nombre de parts', isValueCell: isNumericCell });
  const capitalSeries = readColumnSeries(layout, {
    label: 'Capitalisation (en prix de souscription)', isValueCell: isNumericCell,
  });

  const price = extraction?.chiffres_cles?.prix_part ?? null;
  const reconciliation = partsSeries !== null && capitalSeries !== null
    ? reconcilePartsAndPrice({
      parts: partsSeries.columns,
      capitalisation: capitalSeries.columns,
      price,
    })
    : { ok: false, reason: 'SERIES_UNREADABLE', rows: [] };

  const currentParts = extraction?.chiffres_cles?.nombre_parts ?? null;
  const alignedParts = partsSeries?.columns.find((column) => column.period === '2026-T3')?.str ?? null;
  const alignedPartsValue = alignedParts === null ? null : parseCountCell(alignedParts);

  // La vue ligne à ligne perd le séparateur de colonnes : elle ne peut pas
  // produire de nombre de parts aligné. L'écart entre les deux lectures est
  // donc attendu, et il est conservé comme mesure, pas masqué.
  const layoutAlignment = {
    currentExtractionProducesParts: currentParts !== null,
    alignmentIndependentOfPartsCount: partsSeries?.alignable === true,
    alignedPartsCell: alignedParts,
    alignedPartsValue,
    headerPeriods: partsSeries?.header.map((cell) => cell.period) ?? [],
    columns: partsSeries?.columns.map((column) => ({
      period: column.period,
      value: column.str,
      headerX: Number(column.headerX.toFixed(2)),
      valueX: Number(column.x.toFixed(2)),
      offsetPt: Number(column.distance.toFixed(2)),
    })) ?? [],
    // Un alignement obtenu par la géométrie ne dépend pas du nombre de parts :
    // aucune des décisions ci-dessus ne lit une valeur pour choisir une colonne.
    dependsOnValueMagnitude: false,
  };

  const metrics = Object.entries(KYANEOS_T3_REFERENCE).map(([key, spec]) => ({
    key,
    label: spec.label,
    unit: spec.unit,
    page: spec.page,
    effectiveDate: spec.effectiveDate,
    ...(spec.period ? { period: spec.period } : {}),
    expected: spec.value,
  }));

  const priceValueDates = metrics
    .filter((metric) => metric.effectiveDate !== '2026-09-30')
    .map((metric) => metric.effectiveDate);

  return {
    schema: 'kyaneos-t3-reextraction-plan-v1',
    readOnly: true,
    bulletin: KYANEOS_T3_BULLETIN_ROW,
    document: { sha256: KYANEOS_T3_BULLETIN_ROW.pdfSha256, pages: KYANEOS_T3_BULLETIN_ROW.pdfPages },
    alignment: layoutAlignment,
    partPriceReconciliation: reconciliation,
    metrics,
    effectiveDates: {
      // Distinct explicite : la date du bloc « Valeurs de part » n'est pas la
      // fin de la période du bulletin. Les deux doivent être publiées telles quelles.
      partsBlockEffectiveDate: '2026-06-30',
      bulletinPeriod: '2026-T3',
      bulletinPeriodEnd: '2026-09-30',
      distinctDates: priceValueDates,
      conflated: new Set(priceValueDates).size === 1 && priceValueDates.length > 0
        ? false
        : priceValueDates.some((date) => date === '2026-09-30'),
    },
    confidence: {
      current: extractionConfidence ?? null,
      // Le score actuel (0.30) est celui du document AVANT la correction de
      // l'extracteur : il n'est pas une évaluation du nouveau parcours.
      measuredOn: 'pre-fix extractor',
    },
  };
}

/** QA indépendante : chaque métrique reçoit un verdict explicite, jamais un défaut. */
export function independentQa({ plan, extraction }) {
  const actual = {
    prixSouscription: extraction?.chiffres_cles?.prix_part ?? null,
    valeurRealisation: extraction?.maximus_indicators?.valeur_realisation ?? null,
    valeurReconstitution: extraction?.valorisation_risque?.prix_reconstitution ?? null,
    valeurRetrait: extraction?.maximus_indicators?.prix_retrait ?? null,
    tof: extraction?.chiffres_cles?.taux_occupation_financier ?? null,
    td: extraction?.chiffres_cles?.taux_distribution ?? null,
    nombreParts: extraction?.chiffres_cles?.nombre_parts ?? null,
    capitalisationEur: extraction?.chiffres_cles?.capitalisation ?? null,
  };

  const checks = plan.metrics.map((metric) => {
    const got = actual[metric.key];
    const matches = typeof got === 'number' && Math.abs(got - metric.expected) < 1e-6;
    return {
      key: metric.key,
      page: metric.page,
      unit: metric.unit,
      effectiveDate: metric.effectiveDate,
      expected: metric.expected,
      actual: got ?? null,
      status: matches ? 'MATCH' : got === null || got === undefined ? 'ABSENT' : 'MISMATCH',
    };
  });

  const parts = checks.find((check) => check.key === 'nombreParts');
  if (parts !== undefined && parts.status === 'MATCH') {
    parts.basis = 'colonnes alignées par géométrie (en-tête de période au-dessus du libellé)';
  }

  return {
    schema: 'kyaneos-t3-independent-qa-v1',
    checks,
    matched: checks.filter((check) => check.status === 'MATCH').length,
    total: checks.length,
    // Un 7/7 partiel ne vaut pas certification : la QA nomme ce qui bloque.
    certificationAllowed: false,
    blockedBy: checks
      .filter((check) => check.status !== 'MATCH')
      .map((check) => `${check.key}:${check.status}`),
  };
}

/** Plan d'écriture atomique, en étapes ordonnées et vérifiables. Jamais exécuté ici. */
export function atomicWritePlan() {
  return {
    schema: 'kyaneos-t3-atomic-write-plan-v1',
    executable: false,
    requires: 'déploiement Supabase explicite (session ChatGPT)',
    steps: [
      {
        step: 1,
        action: 'READ_PUBLIC_ROW',
        target: 'public.scpi_bulletins',
        filter: 'scpi_slug=kyaneos-pierre, period=2026-T3',
        expect: { pdf_sha256: KYANEOS_T3_BULLETIN_ROW.pdfSha256 },
        abortOn: 'empreinte différente ou ligne absente',
      },
      {
        step: 2,
        action: 'ARCHIVE_PREVIOUS_EXTRACTION',
        target: 'scpi_bulletins.extraction_json',
        note: "conserver la sortie d'avant correction sous une clé versionnée, jamais l'écraser sans trace",
      },
      {
        step: 3,
        action: 'UPSERT_BULLETIN',
        target: 'public.scpi_bulletins',
        conflictKey: 'unique(scpi_slug, period)',
        expect: 'aucun nouveau pdf_sha256 : le document n\'est pas modifié, seule son extraction change',
        abortOn: 'violation de uq_pdf_sha256',
      },
      {
        step: 4,
        action: 'UPSERT_INDICATORS',
        target: 'public.scpi_indicators / scpi_indicator_history',
        period: '2026-T3',
        abortOn: 'toute métrique non confirmée par la QA indépendante',
        note: 'transaction unique : une métrique refusée annule le lot, aucune écriture partielle',
      },
      {
        step: 5,
        action: 'READBACK',
        target: 'mêmes tables, mêmes filtres',
        expect: 'valeurs lues = valeurs écrites, période 2026-T3, dates effectives distinctes',
      },
      {
        step: 6,
        action: 'STRICT_COUNTER_READBACK',
        target: 'gate strict',
        expect: 'aucune régression du compteur ; Kyaneos ne devient PASS qu\'après vérification indépendante',
      },
    ],
    rollback: 'restaurer extraction_json archivé à l\'étape 2 ; l\'empreinte du document ne change jamais',
  };
}

async function main(argv) {
  const here = dirname(fileURLToPath(import.meta.url));
  const repoRoot = resolve(here, '../..');
  const flag = (name) => {
    const index = argv.indexOf(`--${name}`);
    return index >= 0 ? argv[index + 1] : null;
  };

  const pdfPath = flag('pdf');
  if (!pdfPath) {
    console.error('PREREQUIS_MANQUANT: fournir --pdf <chemin du bulletin officiel> (aucun téléchargement ici).');
    return 2;
  }

  const buffer = await readFile(pdfPath);
  const observed = sha256(buffer);
  assertOfficialDocument(observed);

  const layout = await readLayout(buffer);
  const { tsImport } = await import('tsx/esm/api');
  const { extractFromText } = await tsImport(resolve(repoRoot, 'scpi-ingestion/src/extractor.ts'), import.meta.url);

  const pdfParse = (await import('pdf-parse')).default;
  const parsed = await pdfParse(buffer);
  const extraction = extractFromText(parsed.text);

  const plan = buildReextractionPlan({
    layout,
    extraction,
    extractionConfidence: KYANEOS_T3_BULLETIN_ROW.extractionConfidence,
  });
  const qa = independentQa({ plan, extraction });

  console.log(JSON.stringify({ plan, qa, writePlan: atomicWritePlan() }, null, 2));
  return qa.certificationAllowed ? 0 : 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main(process.argv.slice(2))
    .then((code) => process.exit(code))
    .catch((error) => {
      console.error(error.message ?? error);
      process.exit(1);
    });
}
