/**
 * Provenance d'une source récupérée **après** écriture du patch clé.
 *
 * ## Le problème que ce module résout
 *
 * `orphanSourceRecoveryExpected.json` fige l'empreinte du corps **déployé** au moment de la
 * récupération. C'est ce qui rend la récupération crédible : le fichier du dépôt produit
 * exactement l'empreinte attendue. Mais écrire le patch clé **change ces octets**, et il
 * change même le nombre de lignes (l'import ajouté).
 *
 * Deux échappatoires ont été écartées :
 *
 * 1. **Réécrire l'empreinte attendue** quand le patch est écrit. L'empreinte « établie avant
 *    la récupération » deviendrait alors une empreinte établie après nos propres
 *    modifications : elle ne prouverait plus rien, et le test qui la compare au manifeste de
 *    provenance se contenterait de vérifier que nous sommes d'accord avec nous-mêmes.
 * 2. **Accepter « à peu près »** une ressemblance entre les deux versions. Un patch clé se
 *    reconnaît à une propriété exacte — l'inverse du patch rend les octets d'origine —, pas
 *    à une distance d'édition.
 *
 * ## Ce que ce module prouve, et ce qu'il ne prouve pas
 *
 * Il retire du fichier du dépôt l'unique import `readServiceKey` **et** restaure la
 * résolution legacy à sa place, puis exige que le résultat reproduise, à l'octet près,
 * l'empreinte déclarée par la récupération **et** celle établie avant elle. L'égalité porte
 * donc sur tout le fichier : identité, gardes, corps métier, tout ce qui n'est pas le point
 * de clé.
 *
 * Il ne prouve pas qu'un déploiement a eu lieu, ni que la production exécute ces octets : la
 * production reste sur le bundle legacy jusqu'au déploiement, réservé à la session
 * privilégiée. Le registre conserve donc `blocksRevocation: true`.
 */

import { createHash } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { SERVICE_KEY_IMPORT, PatchError } from './applyKeyOnlyPatch.mjs';

/**
 * Racine du dépôt, résolue depuis ce fichier et **non** importée du registre.
 *
 * Le registre importe déjà ce module pour vérifier ses propres entrées : lui reprendre
 * `REPO_ROOT` fermerait un cycle d'import, et la valeur lue dépendrait alors de l'ordre
 * d'évaluation — un `undefined` silencieux transformerait chaque chemin en `join(undefined, …)`.
 */
const HERE = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(HERE, '..', '..');

/** Codes de refus : chacun nomme un défaut distinct, jamais un « presque conforme ». */
export const PATCH_PROVENANCE_CODES = Object.freeze({
  SOURCE_ABSENT: 'PATCHED_SOURCE_ABSENT',
  IMPORT_MISSING: 'PATCHED_SOURCE_IMPORT_MISSING',
  IMPORT_DUPLICATED: 'PATCHED_SOURCE_IMPORT_DUPLICATED',
  SHARED_IMPORT_NOT_RESOLVED: 'PATCHED_SOURCE_SHARED_IMPORT_NOT_RESOLVED',
  LEGACY_STILL_READ: 'PATCHED_SOURCE_STILL_READS_LEGACY',
  INVERSE_NOT_EXACT: 'PATCHED_SOURCE_INVERSE_NOT_EXACT',
  ORIGINAL_SHA_MISMATCH: 'PATCHED_SOURCE_ORIGINAL_SHA_MISMATCH',
  ORIGINAL_BYTES_MISMATCH: 'PATCHED_SOURCE_ORIGINAL_BYTES_MISMATCH',
  UNEXPECTED_SHA: 'PATCHED_SOURCE_UNEXPECTED_SHA',
});

/**
 * Résolutions d'origine admises à l'inverse du patch.
 *
 * Le corps déployé a été écrit par plusieurs mains : la même résolution legacy y apparaît
 * avec `"` ou `'`, avec `||` ou `??`, avec ou sans espaces, et parfois **sans repli du tout**
 * (`clever-endpoint`, où l'appelant teste `!KEY` juste après). Énumérer ces variantes est la
 * seule façon honnête de ne rien deviner : on ne « reconnaît » pas une forme, on exige que
 * **exactement une** restitution reproduise l'empreinte établie avant la récupération.
 *
 * Une forme non prévue échoue explicitement (`UNEXPECTED_SHA`) au lieu de passer : la liste
 * est finie, la preuve ne l'est pas moins.
 */
const FALLBACK_SPELLINGS = Object.freeze([
  ' || ""', " || ''", ' ?? ""', " ?? ''",
  '||""', "||''", '??""', "??''",
]);

/** Toutes les restitutions possibles, dans un ordre stable (le rapport doit être reproductible). */
function inverseCandidates() {
  const out = [];
  for (const q of ['"', "'"]) {
    out.push({
      kind: 'env_only',
      text: `Deno.env.get(${q}SUPABASE_SERVICE_ROLE_KEY${q})`,
    });
  }
  for (const q of ['"', "'"]) {
    for (const fb of FALLBACK_SPELLINGS) {
      // Une citation simple ne se combine pas avec un repli en guillemets doubles, et
      // inversement : cela produirait des candidats qui n'ont jamais existé.
      if (q === "'" && fb.includes('"')) continue;
      if (q === '"' && fb.includes("'")) continue;
      out.push({
        kind: fb.trimStart().startsWith('|') || fb.trimStart().startsWith('?') ? 'inline' : 'dedicated',
        text: `Deno.env.get(${q}SUPABASE_SERVICE_ROLE_KEY${q})${fb}`,
      });
    }
  }
  return out;
}

const INVERSE_CANDIDATES = Object.freeze(inverseCandidates());

/**
 * Inverse le patch sur un texte, en ne retirant que l'import exact et en restaurant la
 * résolution legacy. Rend une copie par restitution admise ; l'appelant décide laquelle est
 * la bonne en comparant les empreintes, jamais en choisissant la première.
 *
 * @param {string} text Contenu du fichier du dépôt (patché).
 * @param {string} name Nom de clé utilisé par le patch.
 * @returns {{kind: string, text: string}[]}
 */
export function inverseKeyOnlyPatch(text, name = 'scpi_agents') {
  const lines = text.split('\n');
  const importPositions = lines
    .map((l, i) => (l === SERVICE_KEY_IMPORT ? i : -1))
    .filter((i) => i >= 0);
  if (importPositions.length === 0) {
    throw new PatchError(PATCH_PROVENANCE_CODES.IMPORT_MISSING, 'import readServiceKey absent');
  }
  if (importPositions.length > 1) {
    throw new PatchError(
      PATCH_PROVENANCE_CODES.IMPORT_DUPLICATED,
      `${importPositions.length} imports identiques`,
    );
  }
  const withoutImport = lines.filter((_, i) => i !== importPositions[0]);

  const sharedPattern = new RegExp(
    `readServiceKey\\(\\(k\\)\\s*=>\\s*Deno\\.env\\.get\\(k\\)\\s*,\\s*"${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"\\)`,
  );
  const hits = withoutImport.filter((l) => sharedPattern.test(l)).length;
  if (hits === 0) {
    throw new PatchError(
      PATCH_PROVENANCE_CODES.SHARED_IMPORT_NOT_RESOLVED,
      'aucune résolution readServiceKey pour ce nom : le fichier n est pas le résultat de ce patch',
    );
  }
  if (hits > 1) {
    throw new PatchError(
      PATCH_PROVENANCE_CODES.INVERSE_NOT_EXACT,
      `${hits} résolutions readServiceKey : l inverse n est plus une transformation locale`,
    );
  }

  const joined = withoutImport.join('\n');
  return INVERSE_CANDIDATES.map((candidate) => ({
    kind: candidate.kind,
    text: joined.replace(sharedPattern, candidate.text),
  }));
}

function sha256Of(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/**
 * Vérifie qu'un fichier du dépôt est **exactement** le corps récupéré plus le patch clé.
 *
 * @param {object} entry Entrée du registre portant `recoveredSource.patched`.
 * @param {{entries: Map<string, object>}} recovery Provenance lue (`readRecoveredProvenance`).
 * @param {{readFileImpl?: (p: string) => Buffer, existsImpl?: (p: string) => boolean,
 *   repoRoot?: string}} [io] Injection de test : le disque n'est jamais deviné.
 * @returns {string[]} Codes d'erreur, vide si conforme.
 */
export function verifyPatchedSourceProvenance(entry, recovery, io = {}) {
  const readFileImpl = io.readFileImpl ?? ((p) => readFileSync(p));
  const existsImpl = io.existsImpl ?? ((p) => existsSync(p));
  const repoRoot = io.repoRoot ?? REPO_ROOT;

  const patched = entry?.recoveredSource?.patched;
  if (!patched) return [];

  const errors = [];
  const rec = recovery?.entries?.get(entry.name);
  if (!rec) return [PATCH_PROVENANCE_CODES.ORIGINAL_SHA_MISMATCH];

  if (typeof patched.originalSha256 !== 'string' || patched.originalSha256 !== rec.expectedSha256) {
    errors.push(PATCH_PROVENANCE_CODES.ORIGINAL_SHA_MISMATCH);
  }
  if (patched.originalBytes !== rec.declaredBytes) {
    errors.push(PATCH_PROVENANCE_CODES.ORIGINAL_BYTES_MISMATCH);
  }

  const abs = join(repoRoot, rec.destination);
  if (!existsImpl(abs)) return [...errors, PATCH_PROVENANCE_CODES.SOURCE_ABSENT];

  const buffer = readFileImpl(abs);
  const text = Buffer.isBuffer(buffer) ? buffer.toString('utf8') : String(buffer);

  // Le fichier patché ne doit plus lire la clé legacy que dans un message d'erreur.
  const codeOnly = text.split('\n').filter((l) => !/^\s*(\/\/|\*)/.test(l));
  const liveLegacyReads = codeOnly.filter(
    (l) => /Deno\.env\.get\(\s*["']SUPABASE_SERVICE_ROLE_KEY["']\s*\)/.test(l),
  );
  if (liveLegacyReads.length > 0) {
    errors.push(PATCH_PROVENANCE_CODES.LEGACY_STILL_READ);
  }

  let inverse;
  try {
    inverse = inverseKeyOnlyPatch(text, patched.keyName ?? 'scpi_agents');
  } catch (error) {
    return [...errors, error.code ?? PATCH_PROVENANCE_CODES.INVERSE_NOT_EXACT];
  }

  const matches = inverse.filter(({ text: restored }) => sha256Of(restored) === rec.expectedSha256);
  if (matches.length === 0) {
    // On rapporte les empreintes observées : un refus muet ne se diagnostique pas.
    return [...errors, PATCH_PROVENANCE_CODES.UNEXPECTED_SHA];
  }
  if (matches.length > 1) {
    return [...errors, PATCH_PROVENANCE_CODES.INVERSE_NOT_EXACT];
  }
  return errors;
}
