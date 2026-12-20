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
import {
  isNumericCell, readColumnSeries, readLayout, resolveTargetPeriod,
} from './kyaneosT3LayoutText.mjs';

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
  // La référence porte la valeur PRÉCISE du tableau (« Évolution du capital »,
  // 458 158 k€), pas l'encart de synthèse arrondi (458 M€, p.1). Le mandat du
  // 29/11 22:09Z exige un contrat unique entre QA et plan d'écriture : la même
  // valeur sert donc de référence de QA et de cible d'écriture. L'encart reste
  // exposé séparément comme témoin de granularité, jamais comme cible.
  capitalisationEur: {
    value: 458_158_000, unit: 'EUR', page: 3, effectiveDate: '2026-09-30',
    period: '2026-T3', label: 'Capitalisation (en prix de souscription)',
  },
});

/**
 * Sémantique temporelle du taux de distribution, mesurée sur le document.
 *
 * Le glossaire (p.7) définit le TD comme « le dividende brut, avant prélèvement
 * libératoire et autre fiscalité payée par le fonds pour le compte de l'associé,
 * versé au titre de l'année n […] par le prix de souscription au 1er janvier de
 * l'année n (Définition ASPIM) ».
 *
 * Deux conséquences que le document impose, et qu'il faut écrire plutôt que
 * supposer :
 *   1. la BASE du TD est annuelle (1er janvier de l'année n), alors que la
 *      période de référence du bulletin est TRIMESTRIELLE. Le TD n'est donc pas
 *      « trimestrialisé » : `tdPeriodicityYearly = true`, et il ne doit jamais
 *      être présenté comme un TD du seul T3 ;
 *   2. publié dans un bulletin T3 2026, la distribution retenue pour le
 *      graphique n'est PAS datée par le document : le millésime est donc
 *      INCONNU. Il reste `null` — le déduire de la période du bulletin serait
 *      une extrapolation, exactement ce que le mandat refuse.
 *
 * Conséquence opérationnelle : `tdPromotionBlocked = true`. Le TD peut être lu
 * et affiché comme valeur publiée, mais il n'est pas promu au rang de donnée
 * certifiée tant que le millésime n'est pas établi par une source qui le
 * nomme. Un TD non daté ne peut pas alimenter un calcul de rendement.
 */
export const KYANEOS_T3_TD_SEMANTICS = Object.freeze({
  metric: 'taux_distribution',
  value: 0.0428,
  publishedAs: '4,28 %',
  page: 3,
  // Le bulletin est un bulletin TRIMESTRIEL…
  bulletinPeriodicity: 'trimestrielle',
  bulletinPeriod: '2026-T3',
  bulletinPeriodEnd: '2026-09-30',
  // …mais la définition du TD est ANNUELLE et sa base est le 1er janvier.
  tdPeriodicityYearly: true,
  tdBase: 'prix de souscription au 1er janvier de l année n',
  // Le millésime de la distribution retenue pour le graphique n'est PAS nommé
  // par le document : il reste inconnu plutôt que déduit du trimestre publié.
  tdReferenceYear: null,
  tdReferenceYearStatus: 'INCONNU_NON_NOMME_PAR_LE_DOCUMENT',
  definitionSource: 'glossaire du bulletin, page 7 (définition ASPIM)',
  // Un TD annuel publié dans un bulletin trimestriel ne doit pas être estampillé
  // comme un TD du trimestre seul.
  conflationWithQuarter: false,
  verifiedAgainstGlossary: true,
  // Blocage explicite de promotion : un millésime inconnu interdit de traiter
  // ce TD comme une donnée de rendement certifiée.
  tdPromotionBlocked: true,
  tdPromotionBlockedBy: 'TD_REFERENCE_YEAR_UNKNOWN',
  caveat: "le document n'explicite pas le millésime de la distribution retenue pour ce graphique ; la base annuelle est en revanche définie noir sur blanc",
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

  // Colonne cible : exactement la période du bulletin, jamais « la dernière lue ».
  // Un refus (période absente, dupliquée, non trimestrielle) laisse la valeur
  // nulle et le motif nommé — il n'existe aucun repli vers une autre colonne.
  const targetPeriod = partsSeries === null
    ? { failed: 'NO_PARTS_SERIES' }
    : resolveTargetPeriod(partsSeries.header, KYANEOS_T3_BULLETIN_ROW.period);
  const targetColumn = 'period' in targetPeriod
    ? partsSeries?.columns.find((column) => column.period === targetPeriod.period) ?? null
    : null;
  const alignedParts = targetColumn?.str ?? null;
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
    schema: 'kyaneos-t3-reextraction-plan-v3',
    readOnly: true,
    bulletin: KYANEOS_T3_BULLETIN_ROW,
    document: { sha256: KYANEOS_T3_BULLETIN_ROW.pdfSha256, pages: KYANEOS_T3_BULLETIN_ROW.pdfPages },
    alignment: layoutAlignment,
    // Colonne cible : la période du bulletin, jamais « la dernière colonne lue ».
    // `alignable` porte déjà la condition de complétude ; la cible est nommée
    // séparément pour qu'aucun consommateur ne puisse dériver vers `columns.at(-1)`.
    targetPeriod: {
      period: KYANEOS_T3_BULLETIN_ROW.period,
      resolvedFrom: 'période de la ligne de bulletin',
      selectionRule: 'colonne dont l en-tête normalisé égale la période du bulletin',
      defaultToLastColumn: false,
      refuseIfPeriodAbsent: true,
      refuseIfPeriodAmbiguous: true,
      refuseIfNotQuarterly: true,
      resolved: 'period' in targetPeriod,
      blockedBy: 'period' in targetPeriod ? null : targetPeriod.failed,
      cell: alignedParts,
      value: alignedPartsValue,
    },
    partPriceReconciliation: reconciliation,
    metrics,
    tdSemantics: KYANEOS_T3_TD_SEMANTICS,
    // Capitalisation PRÉCISE du tableau, avec sa provenance. `KYANEOS_T3_REFERENCE`
    // porte désormais la MÊME valeur : QA et plan d'écriture partagent un contrat
    // unique, comme exigé le 29/11 22:09Z. L'encart de synthèse arrondi (458 M€)
    // reste exposé à côté, comme témoin de granularité, jamais comme cible.
    capitalisationProvenance: {
      preciseValueEur: KYANEOS_T3_REFERENCE.capitalisationEur.value,
      publishedCell: '458 158 k€',
      page: 3,
      period: '2026-T3',
      tableLabel: 'Évolution du capital',
      effectiveDate: '2026-09-30',
      corroboratedBy: 'parts × prix de souscription (2 045 350 × 224 € = 458 158 400 €)',
      gapVsComputedEur: 400,
      roundingOfPublishedCell: 'au millier d euros',
      summaryCardValueEur: 458_000_000,
      summaryCardPage: 1,
      agreementRatio: Number(((458_158_000 - 458_000_000) / 458_158_000).toFixed(6)),
    },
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
    schema: 'kyaneos-t3-independent-qa-v2',
    checks,
    matched: checks.filter((check) => check.status === 'MATCH').length,
    total: checks.length,
    // La QA mesure l'extraction ; elle ne certifie jamais la PUBLICATION.
    certificationAllowed: false,
    blockedBy: checks
      .filter((check) => check.status !== 'MATCH')
      .map((check) => `${check.key}:${check.status}`),
    // Blocage distinct de ceux de l'extraction : même à 8/8, un TD sans
    // millésime nommé ne peut pas être promu comme donnée de rendement.
    promotionBlockedBy: KYANEOS_T3_TD_SEMANTICS.tdPromotionBlocked
      ? [KYANEOS_T3_TD_SEMANTICS.tdPromotionBlockedBy]
      : [],
  };
}

/**
 * Plan d'écriture atomique, en étapes ordonnées et vérifiables. Jamais exécuté ici.
 *
 * Corrigé après la revue du 29/11 21:04Z, qui relevait deux manques réels :
 *   - aucune étape explicite de RÉSOLUTION registre/file ;
 *   - un rollback limité à `extraction_json` alors que les indicateurs changent.
 *
 * Le plan nomme donc les quatre familles de lignes qu'un lot touche réellement —
 * bulletin, indicateurs, registre de source, file de backfill — capture leurs
 * valeurs AVANT écriture, et exige leur restauration. Il ne force aucun statut :
 * Kyaneos ne devient PASS que par une vérification indépendante ultérieure.
 */
export function atomicWritePlan() {
  const slug = KYANEOS_T3_BULLETIN_ROW.scpiSlug;
  const period = KYANEOS_T3_BULLETIN_ROW.period;

  return {
    schema: 'kyaneos-t3-atomic-write-plan-v3',
    executable: false,
    requires: 'déploiement Supabase explicite (session ChatGPT), transaction unique',
    target: { scpiSlug: slug, period },
    // La ligne de file est identifiée par sa clé complète, pas par un motif :
    // une ré-extraction ne doit ni créer de ligne ni en toucher une autre.
    queueRowKey: { scpi_slug: slug, source_period: period, source_kind: 'bulletin' },

    /**
     * Lignes réellement touchées par un lot. Chaque entrée porte la clé de
     * lecture ET les colonnes à photographier avant écriture, faute de quoi une
     * restauration serait incomplète.
     */
    touchedRows: [
      {
        table: 'public.scpi_bulletins',
        filter: { scpi_slug: slug, period },
        snapshotColumns: ['id', 'pdf_sha256', 'extraction_json', 'qa_status', 'extraction_confidence'],
      },
      {
        table: 'public.scpi_indicators',
        filter: { scpi_slug: slug },
        snapshotColumns: ['*'],
      },
      {
        table: 'public.scpi_indicator_history',
        filter: { scpi_slug: slug, period },
        snapshotColumns: ['*'],
      },
      {
        table: 'public.scpi_source_registry',
        filter: { scpi_slug: slug },
        snapshotColumns: ['verification_status', 'confidence_level', 'last_document_period', 'last_error', 'error_count'],
      },
      {
        table: 'public.scpi_backfill_queue',
        filter: { scpi_slug: slug, source_period: period, source_kind: 'bulletin' },
        snapshotColumns: ['status', 'verification_status', 'last_error'],
      },
    ],

    /**
     * Résolution registre/file AVANT écriture. Une ligne absente ou ambiguë est
     * une précondition non satisfaite, pas un cas à créer d'office : la file
     * n'a pas à être alimentée par une ré-extraction.
     *
     * Chaque étape consigne `existedBefore`. Sans ce booléen, un rollback ne
     * saurait pas distinguer « restaurer une ligne mise à jour » de « supprimer
     * une ligne que le lot a créée » : c'est exactement l'angle mort que le
     * mandat du 29/11 22:09Z demande de fermer.
     */
    resolveBeforeWrite: [
      {
        step: 'RESOLVE_REGISTRY_ROW',
        table: 'public.scpi_source_registry',
        filter: { scpi_slug: slug },
        expect: 'exactement 1 ligne',
        abortOn: '0 ligne (source non enregistrée) ou plus de 1 ligne (ambiguïté à trancher)',
        capture: ['verification_status', 'confidence_level', 'last_document_period', 'last_error', 'error_count'],
        captureExistence: true,
      },
      {
        step: 'RESOLVE_BULLETIN_ROW',
        table: 'public.scpi_bulletins',
        filter: { scpi_slug: slug, period },
        expect: 'exactement 1 ligne (le document publié existe déjà)',
        abortOn: '0 ligne (rien à ré-extraire) ou plus de 1 ligne',
        capture: ['id', 'pdf_sha256', 'extraction_json', 'qa_status', 'extraction_confidence'],
        captureExistence: true,
      },
      {
        step: 'RESOLVE_QUEUE_ROW',
        table: 'public.scpi_backfill_queue',
        filter: { scpi_slug: slug, source_period: period, source_kind: 'bulletin' },
        expect: 'au plus 1 ligne (clé unique scpi_slug/source_period/source_kind)',
        abortOn: 'plus de 1 ligne',
        capture: ['status', 'verification_status', 'last_error'],
        captureExistence: true,
        note: "aucune création : l'absence de ligne de file n'est pas un blocage d'écriture, elle est consignée (existedBefore=false)",
      },
      {
        step: 'RESOLVE_INDICATORS_AND_HISTORY_ROWS',
        table: 'public.scpi_indicators, public.scpi_indicator_history',
        filter: { scpi_slug: slug, period },
        expect: '0 ou 1 ligne par table (la première ré-extraction crée la ligne de période)',
        abortOn: 'plus de 1 ligne par table',
        capture: ['*'],
        captureExistence: true,
        note: 'une ligne absente AVANT le lot doit être SUPPRIMÉE au rollback, pas restaurée à vide',
      },
    ],

    preconditions: [
      { check: 'PDF_SHA_UNCHANGED', expect: KYANEOS_T3_BULLETIN_ROW.pdfSha256 },
      { check: 'DOCUMENT_READBACK_AVAILABLE', expect: 'le PDF est lisible au chemin publié avant toute écriture' },
      { check: 'ALIGNED_SERIES_COMPLETE', expect: 'série alignable ET contrôle parts×prix OK' },
      { check: 'TARGET_PERIOD_EXACT', expect: 'colonne adoptée = 2026-T3 ; aucune adoption de la dernière colonne' },
      { check: 'INDEPENDENT_QA_COMPLETE', expect: 'aucune métrique ABSENT ni MISMATCH' },
      { check: 'EFFECTIVE_DATES_DISTINCT', expect: '2026-06-30 (valeurs de part) distinct de 2026-09-30 (trimestre)' },
      { check: 'TD_SEMANTICS_DECLARED', expect: 'base temporelle du taux de distribution explicite (voir tdSemantics)' },
      { check: 'TD_PROMOTION_BLOCKED', expect: 'millésime du TD inconnu ⇒ TD non promu (tdSemantics.tdPromotionBlocked)' },
      { check: 'PREVIOUS_VALUES_CAPTURED', expect: 'snapshot de toutes les lignes touchées, existence comprise' },
    ],

    steps: [
      {
        step: 1,
        action: 'SNAPSHOT_TOUCHED_ROWS',
        target: 'les cinq entrées de touchedRows',
        expect: 'valeurs AVANT écriture conservées hors transaction, avec empreinte de chaque ligne',
        abortOn: 'toute ligne non photographiée',
      },
      {
        step: 2,
        action: 'READ_PUBLIC_ROW',
        target: 'public.scpi_bulletins',
        filter: { scpi_slug: slug, period },
        expect: { pdf_sha256: KYANEOS_T3_BULLETIN_ROW.pdfSha256 },
        abortOn: 'empreinte différente ou ligne absente',
      },
      {
        step: 3,
        action: 'RESOLVE_REGISTRY_AND_QUEUE',
        target: 'public.scpi_source_registry, public.scpi_backfill_queue',
        expect: 'voir resolveBeforeWrite',
        abortOn: 'registre absent/ambigu ou file ambiguë',
      },
      {
        step: 4,
        action: 'ARCHIVE_PREVIOUS_EXTRACTION',
        target: 'scpi_bulletins.extraction_json',
        note: "conserver la sortie d'avant correction sous une clé versionnée (extraction_json.previous[<run_id>]), jamais l'écraser sans trace",
      },
      {
        step: 5,
        action: 'UPSERT_BULLETIN',
        target: 'public.scpi_bulletins',
        conflictKey: 'unique(scpi_slug, period)',
        expect: "aucun nouveau pdf_sha256 : le document n'est pas modifié, seule son extraction change",
        abortOn: 'violation de uq_pdf_sha256',
      },
      {
        step: 6,
        action: 'UPSERT_INDICATORS',
        target: 'public.scpi_indicators puis public.scpi_indicator_history',
        period,
        abortOn: 'toute métrique non confirmée par la QA indépendante',
        note: "transaction unique : une métrique refusée annule le lot, aucune écriture partielle. Aucun statut de certification n'est forcé ici.",
      },
      {
        step: 7,
        action: 'UPDATE_REGISTRY',
        target: 'public.scpi_source_registry',
        expect: 'last_document_period=2026-T3 ; verification_status inchangé sauf décision explicite',
        abortOn: 'tentative de promotion automatique du statut',
      },
      {
        step: 8,
        action: 'UPDATE_QUEUE_IF_PRESENT',
        target: 'public.scpi_backfill_queue',
        expect: 'ligne existante seulement ; statut cohérent avec la QA, aucune ligne créée',
      },
      {
        step: 9,
        action: 'READBACK',
        target: 'les cinq entrées de touchedRows',
        expect: 'valeurs lues = valeurs écrites, période 2026-T3, dates effectives distinctes, registre et file relus',
      },
      {
        step: 10,
        action: 'STRICT_COUNTER_READBACK',
        target: 'gate strict (69 PASS_100)',
        expect: "aucune régression du compteur ; Kyaneos ne devient PASS qu'après vérification indépendante",
      },
    ],

    rollback: {
      trigger: 'toute erreur, tout readback non conforme, ou toute régression du compteur',
      scope: 'TOUTES les lignes photographiées à l\'étape 1, pas seulement extraction_json',
      // Une ligne INEXISTANTE avant le lot ne se « restaure » pas : elle doit
      // être SUPPRIMÉE. Sans cette distinction, un rollback laisserait en place
      // une ligne de `scpi_indicator_history` créée par la ré-extraction, et le
      // gate strict compterait une période qui n'existait pas avant.
      restoreRule: 'si existedBefore = true → réécrire les colonnes du snapshot ; si existedBefore = false → SUPPRIMER la ligne créée',
      restores: [
        {
          table: 'public.scpi_bulletins',
          columns: ['extraction_json', 'qa_status', 'extraction_confidence'],
          rule: 'valeurs du snapshot, pdf_sha256 jamais modifié',
          onMissingBefore: 'impossible : RESOLVE_BULLETIN_ROW exige la ligne avant le lot (abort)',
        },
        {
          table: 'public.scpi_indicators',
          columns: ['*'],
          rule: 'réécriture intégrale de la ligne photographiée',
          onMissingBefore: 'DELETE de la ligne créée par le lot (scpi_slug, sans période : une seule ligne par SCPI)',
        },
        {
          table: 'public.scpi_indicator_history',
          columns: ['*'],
          rule: 'suppression de la ligne créée OU restauration de la ligne mise à jour',
          onMissingBefore: 'DELETE WHERE scpi_slug=? AND period=? — la ligne n\'existait pas avant le lot',
        },
        {
          table: 'public.scpi_source_registry',
          columns: ['verification_status', 'confidence_level', 'last_document_period', 'last_error', 'error_count'],
          rule: 'valeurs du snapshot',
          onMissingBefore: 'impossible : RESOLVE_REGISTRY_ROW exige exactement 1 ligne (abort)',
        },
        {
          table: 'public.scpi_backfill_queue',
          columns: ['status', 'verification_status', 'last_error'],
          rule: 'valeurs du snapshot ; ligne créée par erreur supprimée',
          onMissingBefore: 'aucune action attendue (le lot ne crée jamais de ligne de file) ; toute ligne apparue est une anomalie à supprimer',
        },
      ],
      invariant: "l'empreinte du document ne change jamais : le PDF n'est pas modifié",
      verification: 'après restauration, readback identique au snapshot, ligne par ligne, existence comprise',
    },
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
