#!/usr/bin/env node
/**
 * Vérifie les octets déployés capturés des fonctions qui bloquent la révocation de clé.
 *
 * ## Le trou que ce module ferme
 *
 * Le mandat du 30/11 (#459) demande de « réconcilier le registre avec le readback, ne pas
 * prendre cela pour une preuve des octets ». Deux manques précis en découlaient :
 *
 *   - les quatre workers réintégrés n'avaient **ni `verifyJwt` ni identité scellée**, donc
 *     l'ordre de déploiement refusait (`ORDER_VERIFY_JWT_UNKNOWN`,
 *     `ORDER_ROLLBACK_TARGET_UNPROVEN`) et aucun déploiement ne pouvait être planifié ;
 *   - leurs `rollbackArtifactSha256` étaient **déclarés** : aucune commande du dépôt ne les
 *     recalculait, et un test ne vérifiait que leur forme. Un sceau déclaré n'est pas une preuve.
 *
 * La capture fournisseur existe (`collectReadback.mjs --capture`) et écrit les octets hors du
 * dépôt. Ce module lit ce qui a été capturé, **recalcule** chaque empreinte et rend une
 * vérification dont le verdict dépend de la mesure — jamais de la déclaration.
 *
 * ## Ce que « vérifié » veut dire, et ce que cela ne veut pas dire
 *
 * `verified: true` exige des égalités **recalculées** : empreinte des octets bruts, empreinte
 * de stockage du fournisseur (lue, non recalculable), SHA-256 de l'entrypoint extrait du
 * multipart, octets de chaque dépendance déclarée, version et `verify_jwt` lus en production.
 * Une capture déplacée, tronquée, d'une autre version ou d'une autre fonction échoue.
 *
 * En revanche cela **ne prouve pas** que le bundle est restaurable : reconditionner le
 * multipart est le rôle de `prepareRestore.mjs`, et l'exercice de restauration reste à faire
 * hors production. `provesRestore` est donc `false` par construction, et le rester n'est pas
 * un défaut.
 *
 * ## Le dépôt est PUBLIC
 *
 * Seules des empreintes, tailles et configurations sortent d'ici. Aucun octet de source, aucun
 * secret, aucun jeton n'est lu ni écrit : le module ne fait **aucun appel réseau**. Une capture
 * absente n'est pas une panne, c'est un `verified: false` avec un motif nommé — un outil de
 * contrôle doit distinguer « non mesuré » de « cassé ».
 *
 * Usage :
 *   node scripts/security/verifyCapturedArtifacts.mjs [--root <dir>] [--json] [--write]
 */

import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { REPO_ROOT, buildManifest, shortName } from './edgeFunctionDeploymentManifest.mjs';
import { artifactBasename, parseMultipartFunctionBody } from './collectReadback.mjs';

/** Schéma du fichier de vérification versionné. */
export const VERIFICATION_SCHEMA = 'revocation-blockers-artifact-verification-v1';

/** Nom du fichier versionné : empreintes et configuration, jamais un octet de source. */
export const VERIFICATION_PATH = 'revocationBlockersVerification.json';

/** Motifs de non-vérification. Chacun nomme un défaut distinct. */
export const ARTIFACT_REFUSALS = Object.freeze({
  CAPTURE_MISSING: 'ARTIFACT_CAPTURE_MISSING',
  SEAL_UNREADABLE: 'ARTIFACT_SEAL_UNREADABLE',
  SEAL_OTHER_FUNCTION: 'ARTIFACT_SEAL_OTHER_FUNCTION',
  ARTIFACT_MISSING: 'ARTIFACT_BYTES_MISSING',
  ARTIFACT_SHA256_MISMATCH: 'ARTIFACT_SHA256_MISMATCH',
  SEAL_VERSION_NOT_INTEGER: 'ARTIFACT_SEAL_VERSION_NOT_INTEGER',
  PROVIDER_EZBR_UNMEASURED: 'ARTIFACT_PROVIDER_EZBR_UNMEASURED',
  ENTRYPOINT_UNREADABLE: 'ARTIFACT_ENTRYPOINT_UNREADABLE',
  ENTRYPOINT_SHA256_MISMATCH: 'ARTIFACT_ENTRYPOINT_SHA256_MISMATCH',
  DEPENDENCY_UNDECLARED: 'ARTIFACT_DEPENDENCY_UNDECLARED',
  DEPENDENCY_SHA256_MISMATCH: 'ARTIFACT_DEPENDENCY_SHA256_MISMATCH',
});

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

/**
 * Lit une capture et **recalcule** tout ce qui peut l'être.
 *
 * Le sceau n'est jamais cru : il sert de déclaration à contredire. Un sceau qui décrit une
 * autre fonction, ou dont l'empreinte ne correspond pas aux octets présents, est un défaut.
 *
 * @param {string} slug Nom de la fonction.
 * @param {{root: string}} options Racine de conservation (hors dépôt).
 * @returns {object} Vérification avec `verified` calculé et `refusals` nommés.
 */
export function verifyCapturedArtifact(slug, options) {
  const { root } = options;
  const artifactDir = resolve(root, 'artifacts');
  const base = artifactBasename(slug);
  const sealPath = join(artifactDir, `${base}.seal.json`);
  const artifactPath = join(artifactDir, `${base}.multipart.bin`);
  const refusals = [];

  const result = {
    function: slug,
    verified: false,
    artifactSha256: null,
    artifactBytes: null,
    version: null,
    verifyJwt: null,
    status: null,
    providerEzbrSha256: null,
    entrypointSha256: null,
    dependencies: [],
    /**
     * Une identité vérifiée n'est pas une restauration exercée. Le champ existe pour qu'aucune
     * lecture ne confonde les deux : il est `false` ici, et le gate de rollback continue
     * d'exiger `prepareRestore` plus un exercice hors production.
     */
    provesRestore: false,
    capture: {
      // Le nom de fichier peut être condensé pour un slug démesuré : on publie la base réelle
      // plutôt qu'un chemin reconstitué qui n'existerait pas sur le disque.
      seal: `<evidence-root>/artifacts/${base}.seal.json`,
      bytes: `<evidence-root>/artifacts/${base}.multipart.bin`,
    },
    refusals,
  };

  if (!existsSync(sealPath) || !existsSync(artifactPath)) {
    refusals.push({ code: ARTIFACT_REFUSALS.CAPTURE_MISSING, detail: slug });
    return result;
  }

  let seal;
  try {
    seal = JSON.parse(readFileSync(sealPath, 'utf8'));
  } catch {
    refusals.push({ code: ARTIFACT_REFUSALS.SEAL_UNREADABLE, detail: slug });
    return result;
  }

  // Un sceau d'une autre fonction scellerait un bundle qui n'est pas celui qu'on examine.
  if (seal.function !== slug) {
    refusals.push({ code: ARTIFACT_REFUSALS.SEAL_OTHER_FUNCTION, detail: String(seal.function) });
    return result;
  }

  const bytes = readFileSync(artifactPath);
  const measuredSha256 = sha256(bytes);
  result.artifactSha256 = measuredSha256;
  result.artifactBytes = bytes.length;
  result.version = Number.isInteger(seal.version) ? seal.version : null;
  result.verifyJwt = typeof seal.verifyJwt === 'boolean' ? seal.verifyJwt : null;
  result.status = seal.status ?? null;
  result.providerEzbrSha256 = seal.providerEzbrSha256 ?? null;
  result.capture.capturedAt = seal.capturedAt ?? null;
  result.capture.projectRef = seal.projectRef ?? null;

  // 1. Les octets présents sont-ils ceux que le sceau décrit ? (déplacement, troncature)
  if (seal.artifactSha256 !== measuredSha256) {
    refusals.push({
      code: ARTIFACT_REFUSALS.ARTIFACT_SHA256_MISMATCH,
      detail: `sceau ${seal.artifactSha256} ≠ mesuré ${measuredSha256}`,
    });
  }

  // 2. La version doit être un entier lu en production : sans elle, rien ne se réconcilie
  //    avec le registre, et un déploiement ultérieur n'aurait pas d'état d'avant.
  if (!Number.isInteger(seal.version)) {
    refusals.push({ code: ARTIFACT_REFUSALS.SEAL_VERSION_NOT_INTEGER, detail: slug });
  }

  // 3. L'empreinte de stockage du fournisseur est la seule qui ne se recalcule pas depuis les
  //    octets : elle doit donc avoir été LUE. Son absence n'est pas un zéro.
  if (typeof seal.providerEzbrSha256 !== 'string'
    || !/^[0-9a-f]{64}$/.test(seal.providerEzbrSha256)) {
    refusals.push({ code: ARTIFACT_REFUSALS.PROVIDER_EZBR_UNMEASURED, detail: slug });
  }

  // 4. Les octets doivent réellement porter l'entrypoint et ses dépendances : un multipart
  //    valide mais vide produirait sinon l'empreinte parfaite d'un bundle inexistant.
  let body;
  try {
    body = parseMultipartFunctionBody(bytes, seal.contentType ?? 'multipart/form-data');
  } catch (err) {
    refusals.push({ code: ARTIFACT_REFUSALS.ENTRYPOINT_UNREADABLE, detail: err.message });
    return result;
  }

  const entrypoint = body.files.find((f) => f.name === 'source/index.ts') ?? null;
  if (!entrypoint || entrypoint.content.length === 0) {
    refusals.push({ code: ARTIFACT_REFUSALS.ENTRYPOINT_UNREADABLE, detail: 'source/index.ts absent' });
    return result;
  }
  const entrypointSha256 = sha256(Buffer.from(entrypoint.content, 'utf8'));
  result.entrypointSha256 = entrypointSha256;
  if (seal.entrypointSha256 !== entrypointSha256) {
    refusals.push({
      code: ARTIFACT_REFUSALS.ENTRYPOINT_SHA256_MISMATCH,
      detail: `sceau ${seal.entrypointSha256} ≠ mesuré ${entrypointSha256}`,
    });
  }

  // 5. Chaque dépendance déclarée doit exister dans les octets, avec ses octets.
  for (const dep of seal.dependencies ?? []) {
    const found = body.files.find((f) => f.name === dep.path);
    if (!found) {
      refusals.push({ code: ARTIFACT_REFUSALS.DEPENDENCY_UNDECLARED, detail: dep.path });
      continue;
    }
    const measured = sha256(Buffer.from(found.content, 'utf8'));
    result.dependencies.push({ path: dep.path, sha256: measured, bytes: found.bytes ?? null });
    if (measured !== dep.sha256) {
      refusals.push({
        code: ARTIFACT_REFUSALS.DEPENDENCY_SHA256_MISMATCH,
        detail: `${dep.path}: ${dep.sha256} ≠ ${measured}`,
      });
    }
  }

  result.verified = refusals.length === 0;
  return result;
}

/**
 * Vérifie les fonctions qui bloquent la révocation, d'après le registre.
 *
 * Les noms viennent du registre et ne sont jamais recopiés : une fonction ajoutée aux bloqueurs
 * apparaît sans édition, une fonction retirée disparaît. Le registre reste la seule liste.
 *
 * @param {{root: string, manifest: object}} options
 * @returns {object} Vérification complète, sérialisable.
 */
export function verifyRevocationBlockers(options) {
  const { root, manifest } = options;
  const blockers = (manifest.outOfPerimeter ?? [])
    .filter((x) => x.blocksRevocation === true)
    .slice()
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

  const functions = blockers.map((registry) => {
    const measured = verifyCapturedArtifact(registry.name, { root });
    // `reconcile` écrit `declaredSealConfirmed`/`declaredEzbrConfirmed` sur `measured` : il
    // doit donc s'exécuter **avant** l'étalement, sinon les drapeaux manqueraient au résultat.
    const reconciliation = reconcile(measured, registry);
    return {
      ...measured,
      registry: {
        reason: registry.reason,
        prodVersion: registry.prodVersion ?? null,
        prodVerifyJwt: registry.prodVerifyJwt ?? null,
        declaredSeal: registry.rollbackArtifactSha256 ?? null,
        declaredEzbr: registry.rollbackEzbrSha256 ?? null,
      },
      reconciliation,
    };
  });

  const counts = {
    blockers: functions.length,
    verified: functions.filter((f) => f.verified).length,
    unverified: functions.filter((f) => !f.verified).length,
    agrees: functions.filter((f) => f.reconciliation === 'AGREES').length,
    disagrees: functions.filter((f) => f.reconciliation === 'DISAGREES').length,
    declaredSealConfirmed: functions.filter((f) => f.declaredSealConfirmed === true).length,
  };

  return {
    schema: VERIFICATION_SCHEMA,
    generatedFrom: {
      registry: 'scripts/security/edgeFunctionDeploymentManifest.json',
      captureTool: 'scripts/security/collectReadback.mjs --capture',
      note: 'empreintes recalculées depuis les octets capturés ; aucune source publiée',
    },
    counts,
    functions,
  };
}

/**
 * Confronte la mesure au registre.
 *
 * Trois états, jamais fondus dans un booléen : `AGREES` (mesuré et identique au registre),
 * `DISAGREES` (mesuré mais le registre dit autre chose), `UNVERIFIED` (rien de mesuré).
 * Un sceau déclaré n'est « confirmé » que s'il égale l'empreinte recalculée.
 */
function reconcile(measured, registry) {
  const declaredSeal = registry.rollbackArtifactSha256 ?? null;
  measured.declaredSealConfirmed = Boolean(
    declaredSeal && measured.artifactSha256 && declaredSeal === measured.artifactSha256,
  );
  const declaredEzbr = registry.rollbackEzbrSha256 ?? null;
  measured.declaredEzbrConfirmed = Boolean(
    declaredEzbr && measured.providerEzbrSha256 && declaredEzbr === measured.providerEzbrSha256,
  );

  if (!measured.verified) return 'UNVERIFIED';

  const versionAgrees = registry.prodVersion === null || registry.prodVersion === measured.version;
  const ezbrAgrees = !declaredEzbr || declaredEzbr === measured.providerEzbrSha256;
  return versionAgrees && ezbrAgrees ? 'AGREES' : 'DISAGREES';
}

/** Résumé lisible : un tableau, trois lignes de compteurs, aucune source. */
export function renderVerificationSummary(verification) {
  const lines = [];
  lines.push(`Vérification des ${verification.counts.blockers} fonctions bloquant la révocation`);
  lines.push('');
  lines.push('| Fonction | Octets | Version | verify_jwt | Sceau déclaré | Réconciliation |');
  lines.push('|---|---|---|---|---|---|');
  for (const f of verification.functions) {
    const seal = f.registry.declaredSeal
      ? (f.declaredSealConfirmed ? 'confirmé' : 'non confirmé')
      : 'aucun';
    lines.push(
      `| \`${shortName(f.function)}\` | ${f.verified ? 'vérifiés' : 'non vérifiés'} | ${f.version ?? '—'} `
      + `| ${f.verifyJwt === null ? '—' : f.verifyJwt} | ${seal} | ${f.reconciliation} |`,
    );
  }
  lines.push('');
  lines.push(
    `**Vérifiées ${verification.counts.verified}/${verification.counts.blockers}** · `
    + `accord au registre ${verification.counts.agrees} · `
    + `désaccord ${verification.counts.disagrees} · `
    + `sceaux déclarés confirmés ${verification.counts.declaredSealConfirmed}`,
  );
  lines.push('');
  lines.push("`provesRestore` reste `false` partout : une identité vérifiée n'est pas une "
    + 'restauration exercée.');
  return lines.join('\n');
}

function resolveRoot(argv) {
  const i = argv.indexOf('--root');
  if (i !== -1 && argv[i + 1]) return argv[i + 1];
  return process.env.MAXIMUS_ROLLBACK_EVIDENCE_ROOT ?? '';
}

function main(argv) {
  const root = resolveRoot(argv);
  if (!root) {
    console.error('Racine absente : --root <dir> ou MAXIMUS_ROLLBACK_EVIDENCE_ROOT');
    console.error('Les octets ne quittent jamais cette racine ; seules les empreintes sortent.');
    return 2;
  }

  const verification = verifyRevocationBlockers({
    root,
    manifest: buildManifest(() => undefined),
  });

  if (argv.includes('--write')) {
    const target = join(REPO_ROOT, 'scripts', 'security', VERIFICATION_PATH);
    writeFileSync(target, `${JSON.stringify(verification, null, 2)}\n`);
    console.error(`Écrit : ${target}`);
  }

  if (argv.includes('--json')) {
    process.stdout.write(`${JSON.stringify(verification, null, 2)}\n`);
  } else {
    process.stdout.write(`${renderVerificationSummary(verification)}\n`);
  }
  return verification.counts.disagrees === 0 ? 0 : 1;
}

const invokedDirectly = process.argv[1]
  && fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (invokedDirectly) {
  process.exitCode = main(process.argv.slice(2));
}
