// Preuve d'extraction Kyaneos Pierre T3 2026 — dossier de preuve concret demandé
// par le mandat #459 du 29/11 19:17Z (« dossier de preuve concret Kyaneos T3 :
// PDF officiel, SHA, pages, QA et résolution registre/file »).
//
// Ce script ne stocke AUCUN extrait du bulletin et ne code en dur AUCUNE valeur
// attendue : le dépôt est public, le bulletin est un document de la société de
// gestion. Il lit un PDF officiel, vérifie son empreinte, applique l'extracteur
// de la chaîne d'ingestion, et compare chaque métrique extraite à une valeur
// relevée à la main sur le document.
//
// Les valeurs attendues viennent d'une lecture humaine du PDF, jamais du code :
// elles sont donc une référence indépendante et non une tautologie du regex.
//
// Usage :
//   node scripts/scpi-crash-gates/kyaneosT3ExtractionProof.mjs --pdf <chemin>
//   node scripts/scpi-crash-gates/kyaneosT3ExtractionProof.mjs --url  <url>
//
// Codes de sortie : 0 preuve établie, 1 preuve non établie, 2 prérequis manquant.

import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

/**
 * État de la ligne de bulletin mesuré en production le 29/11/2026 (lecture
 * publique, rôle `anon`). Reproductible via PostgREST sur `scpi_bulletins`.
 */
export const KYANEOS_T3_BULLETIN_ROW = Object.freeze({
  scpiSlug: 'kyaneos-pierre',
  period: '2026-T3',
  pdfSha256: '4def42a528fa1b75372bc132607895169dbc75899c824a55756ddefdff69413c',
  sourceUrl: 'https://kyaneosam.com/wp-content/uploads/2026/11/SCPI-KP-Bulletin-trimestriel-3T2026.pdf',
  qaStatus: 'auto_partial_review',
  extractionConfidence: 0.3,
  foundAt: '2026-11-28T03:30:53.286+00:00',
});

/**
 * Valeurs du bulletin T3 2026, relevées à la main sur le PDF officiel.
 * `page` renvoie à la pagination imprimée du document (1 → 9).
 *
 * Unités : les pourcentages sont exprimés en décimal [0,1], contrat explicite
 * de `ExtractionResult` (voir `parsePct`). Un TD publié « 4,28 % » vaut donc
 * 0.0428 dans l'extraction.
 */
export const KYANEOS_T3_EXPECTED = Object.freeze({
  prixSouscription: { value: 224, page: 4, label: 'Prix de souscription', unit: 'EUR/part' },
  valeurRealisation: { value: 186.49, page: 4, label: 'Valeur de realisation', unit: 'EUR/part' },
  valeurReconstitution: { value: 225.02, page: 4, label: 'Valeur de reconstitution', unit: 'EUR/part' },
  valeurRetrait: { value: 199.36, page: 4, label: 'Valeur de retrait', unit: 'EUR/part' },
  tof: { value: 0.885, page: 3, label: "Taux d'occupation financier 88,5 %", unit: 'decimal' },
  td: { value: 0.0428, page: 3, label: 'Taux de distribution 4,28 %', unit: 'decimal' },
  // Le bulletin publie deux granularités de la même grandeur : l'encart de
  // synthèse « Capitalisation 458 M€ » (p.1) et le tableau « 458 158 k€ » (p.3).
  // Le parcours raccordé lit la valeur PRÉCISE du tableau, corroborée par
  // 2 045 350 parts × 224 € = 458 158 400 €. La référence porte donc sur le
  // tableau ; l'encart est conservé comme témoin de granularité ci-dessous.
  capitalisationEur: {
    value: 458_158_000, page: 3, label: 'Capitalisation 458 158 k€ (tableau)', unit: 'EUR',
  },
  nombreParts: { value: 2_045_350, page: 3, label: 'Nombre de parts 2026-T3', unit: 'parts' },
});

/**
 * Seconde granularité publiée pour la capitalisation : l'encart de synthèse
 * arrondi au million. Conservé pour vérifier que l'écart avec la valeur précise
 * reste un arrondi (0,03 %) et non un désaccord.
 */
export const KYANEOS_T3_CAPITALISATION_SUMMARY_CARD = Object.freeze({
  value: 458_000_000,
  page: 1,
  label: 'Capitalisation 458 M€ (encart de synthèse)',
});

/**
 * Défauts constatés avant correction, conservés comme témoins : une preuve qui
 * n'échouerait jamais sur l'ancien code ne prouverait rien.
 */
export const KYANEOS_T3_PRE_FIX_DEFECTS = Object.freeze({
  prixRetrait: 225.02,
  valeurRealisation: 184.42,
  prixReconstitution: 186.49,
});

export function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

/**
 * Compare la sortie de l'extracteur aux valeurs relevées à la main.
 * `extraction` est la valeur retournée par `extractFromText`.
 */
export function compareExtraction(extraction, expected = KYANEOS_T3_EXPECTED) {
  const actual = {
    prixSouscription: extraction?.chiffres_cles?.prix_part ?? null,
    valeurRealisation: extraction?.maximus_indicators?.valeur_realisation ?? null,
    valeurReconstitution: extraction?.valorisation_risque?.prix_reconstitution ?? null,
    valeurRetrait: extraction?.maximus_indicators?.prix_retrait ?? null,
    tof: extraction?.chiffres_cles?.taux_occupation_financier ?? null,
    td: extraction?.chiffres_cles?.taux_distribution ?? null,
    capitalisationEur: extraction?.chiffres_cles?.capitalisation ?? null,
    nombreParts: extraction?.chiffres_cles?.nombre_parts ?? null,
  };

  const checks = Object.entries(expected).map(([key, spec]) => {
    const got = actual[key];
    const ok = typeof got === 'number' && Math.abs(got - spec.value) < 1e-9;
    return {
      metric: key,
      label: spec.label,
      page: spec.page,
      unit: spec.unit,
      expected: spec.value,
      actual: got ?? null,
      status: ok ? 'MATCH' : got === null || got === undefined ? 'ABSENT' : 'MISMATCH',
    };
  });

  // `nombreParts` n'est pas comparable ici : le texte extrait par le parseur perd
  // le séparateur de colonnes (`1 965 8671 989 709`), donc l'extracteur refuse
  // délibérément la valeur au lieu de publier la plus ancienne colonne. Ce n'est
  // pas un échec de la preuve mais un refus documenté, vérifié par un test dédié.
  const partsRefusal = {
    metric: 'nombreParts',
    status: actual.nombreParts === null ? 'REFUSED_UNALIGNABLE_COLUMNS' : 'UNEXPECTED_PUBLISHED',
    actual: actual.nombreParts ?? null,
    why: "le texte du PDF perd le séparateur de colonnes ; l'alignement période/valeur est indémontrable",
  };

  const matched = checks.filter((c) => c.status === 'MATCH').length;
  return {
    schema: 'kyaneos-t3-extraction-proof-v2',
    checks,
    partsRefusal,
    matched,
    total: checks.length,
    complete: matched === checks.length && partsRefusal.status === 'REFUSED_UNALIGNABLE_COLUMNS',
  };
}

/**
 * Compare une extraction obtenue par le parcours RACCORDÉ (série géométrique
 * fail-closed) aux huit grandeurs relevées à la main.
 *
 * Après raccordement, `nombre_parts` n'est plus refusé : il est lu dans la
 * colonne 2026-T3 par géométrie. Une valeur ABSENTE ou fausse redevient donc un
 * échec de plein droit, et non plus un refus documenté.
 */
export function compareWiredExtraction(extraction, expected = KYANEOS_T3_EXPECTED) {
  const actual = {
    prixSouscription: extraction?.chiffres_cles?.prix_part ?? null,
    valeurRealisation: extraction?.maximus_indicators?.valeur_realisation ?? null,
    valeurReconstitution: extraction?.valorisation_risque?.prix_reconstitution ?? null,
    valeurRetrait: extraction?.maximus_indicators?.prix_retrait ?? null,
    tof: extraction?.chiffres_cles?.taux_occupation_financier ?? null,
    td: extraction?.chiffres_cles?.taux_distribution ?? null,
    capitalisationEur: extraction?.chiffres_cles?.capitalisation ?? null,
    nombreParts: extraction?.chiffres_cles?.nombre_parts ?? null,
  };

  const checks = Object.entries(expected).map(([key, spec]) => {
    const got = actual[key];
    const ok = typeof got === 'number' && Math.abs(got - spec.value) < 1e-9;
    return {
      metric: key,
      label: spec.label,
      page: spec.page,
      unit: spec.unit,
      expected: spec.value,
      actual: got ?? null,
      status: ok ? 'MATCH' : got === null || got === undefined ? 'ABSENT' : 'MISMATCH',
    };
  });

  const matched = checks.filter((check) => check.status === 'MATCH').length;
  return {
    schema: 'kyaneos-t3-extraction-proof-v2',
    mode: 'wired-extension-pipeline',
    checks,
    matched,
    total: checks.length,
    complete: matched === checks.length,
    blockedBy: checks
      .filter((check) => check.status !== 'MATCH')
      .map((check) => `${check.metric}:${check.status}`),
  };
}

/**
 * Vérifie qu'une extraction est bien celle du document officiel : l'empreinte
 * du PDF lu doit être celle de la ligne de bulletin en production, sinon les
 * métriques ne prouvent rien sur le document publié.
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

async function main(argv) {
  const here = dirname(fileURLToPath(import.meta.url));
  const repoRoot = resolve(here, '../..');

  const flag = (name) => {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 ? argv[i + 1] : null;
  };

  let buffer;
  const pdfPath = flag('pdf');
  const url = flag('url');
  if (pdfPath) {
    buffer = await readFile(pdfPath);
  } else if (url) {
    const res = await fetch(url, {
      headers: { 'user-agent': 'Mozilla/5.0 (compatible; MaximusSCPI-evidence/1.0)' },
    });
    if (!res.ok) {
      console.error(`TELECHARGEMENT_REFUSE: HTTP ${res.status}. Le serveur de l'editeur exige un agent navigateur.`);
      return 2;
    }
    buffer = Buffer.from(await res.arrayBuffer());
  } else {
    console.error('PREREQUIS_MANQUANT: fournir --pdf <chemin> ou --url <url du bulletin officiel>.');
    return 2;
  }

  const observedSha = sha256(buffer);
  assertOfficialDocument(observedSha);

  const pdfParse = (await import('pdf-parse')).default;
  const { tsImport } = await import('tsx/esm/api');
  const { extractWithLayout } = await tsImport(
    resolve(repoRoot, 'scpi-ingestion/src/extractWithLayout.ts'), import.meta.url,
  );

  // Deux mesures, sur le MÊME document :
  //   - `preFix` : l'extracteur ligne à ligne seul, qui montre le refus d'origine ;
  //   - `wired`  : le parcours monté, série géométrique fail-closed incluse.
  const parsed = await pdfParse(buffer);
  const { extractFromText } = await tsImport(
    resolve(repoRoot, 'scpi-ingestion/src/extractor.ts'), import.meta.url,
  );
  const preFix = compareExtraction(extractFromText(parsed.text));

  // Identité du document fournie : le raccordement n'agit que sur le triplet
  // (slug, période, empreinte) déclaré. Sans elle, aucune valeur n'est adoptée.
  const wiredRun = await extractWithLayout(buffer, KYANEOS_T3_BULLETIN_ROW.period, pdfParse, {
    scpiSlug: KYANEOS_T3_BULLETIN_ROW.scpiSlug,
    pdfSha256: KYANEOS_T3_BULLETIN_ROW.pdfSha256,
  });
  const result = compareWiredExtraction(wiredRun.extraction);

  console.log(JSON.stringify({
    document: {
      sha256: observedSha,
      official: true,
      pages: parsed.numpages,
      chars: parsed.text.length,
    },
    bulletinRow: KYANEOS_T3_BULLETIN_ROW,
    preFixDefects: KYANEOS_T3_PRE_FIX_DEFECTS,
    preFixExtraction: preFix,
    alignment: wiredRun.alignment,
    extraction: result,
  }, null, 2));

  return result.complete ? 0 : 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main(process.argv.slice(2))
    .then((code) => process.exit(code))
    .catch((err) => {
      console.error(err.message ?? err);
      process.exit(1);
    });
}
