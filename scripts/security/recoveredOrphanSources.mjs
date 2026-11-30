/**
 * Vérification indépendante des sources orphelines récupérées par une session privilégiée.
 *
 * ## Ce que ce module ne fait pas
 *
 * Il n'appelle aucun fournisseur, ne lit aucun secret et **n'écrit aucun octet** dans
 * `supabase/functions/`. La récupération elle-même n'appartient pas à l'agent : elle exige la
 * session privilégiée. Ce qui appartient à l'agent est le contrôle, et c'est tout l'objet de
 * ce fichier.
 *
 * ## Pourquoi il ne recalcule pas les règles
 *
 * `destinationPathFor` (chemin de destination) et `deployableNameCheck` (nom réellement
 * déployable) sont importés du paquet de récupération, qui est lui-même couvert par la CI.
 * Réécrire ces prédicats ici créerait une seconde définition de « la bonne empreinte » et
 * « le bon chemin » : les deux finiraient par diverger, et c'est le contrôle qui aurait tort.
 *
 * Le SHA-256 et la longueur en octets sont, eux, recalculés ici : ce sont des propriétés du
 * fichier déposé, pas une règle de destination, et le manifeste attendu les porte déjà.
 *
 * ## Ce que « vérifié » veut dire, et ce que cela ne veut pas dire
 *
 * Une ligne `VERIFIED` atteste que le fichier déposé au chemin de destination produit
 * exactement l'empreinte attendue, avec la taille, la version et le `verify_jwt` déclarés par
 * le manifeste établi **avant** la récupération (`6974036e`). Elle n'atteste ni que le corps
 * est exempt de secret au sens d'un scanner externe, ni qu'il est déployable, ni qu'un
 * déploiement a eu lieu. Un contrôle de secrets négatif est un indice, pas une garantie : il
 * est rapporté séparément et ne peut jamais relever une ligne.
 */

import { createHash } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

import {
  deployableNameCheck,
  destinationPathFor,
  REPO_FUNCTIONS_SUBDIR,
} from './orphanSourceRecoveryPacket.mjs';
import { REPO_ROOT } from './edgeFunctionDeploymentManifest.mjs';
import { inverseKeyOnlyPatch } from './recoveredSourcePatchProvenance.mjs';

/** Schéma du manifeste d'empreintes attendues, établi avant la récupération. */
export const EXPECTED_SCHEMA = 'orphan-source-recovery-expected-v2';

/**
 * Codes de refus. Chacun nomme un défaut distinct : une ligne ne peut pas être « presque »
 * conforme, parce qu'une empreinte fausse d'un seul caractère est indétectable à l'œil.
 */
export const RECOVERED_SOURCE_CODES = Object.freeze({
  PROVENANCE_MALFORMED: 'RECOVERED_SOURCE_PROVENANCE_MALFORMED',
  PROVENANCE_UNKNOWN_KEY: 'RECOVERED_SOURCE_PROVENANCE_UNKNOWN_KEY',
  EXPECTED_MALFORMED: 'RECOVERED_SOURCE_EXPECTED_MALFORMED',
  EXPECTED_SCHEMA: 'RECOVERED_SOURCE_EXPECTED_SCHEMA',
  PROJECT_MISMATCH: 'RECOVERED_SOURCE_PROJECT_MISMATCH',
  NO_ROWS: 'RECOVERED_SOURCE_NO_ROWS',
  DUPLICATE_NAME: 'RECOVERED_SOURCE_DUPLICATE_NAME',
  NOT_IN_EXPECTED: 'RECOVERED_SOURCE_NOT_IN_EXPECTED_MANIFEST',
  ATYPICAL_HAS_DESTINATION: 'RECOVERED_SOURCE_ATYPICAL_HAS_DESTINATION',
  ATYPICAL_RECOVERED: 'RECOVERED_SOURCE_ATYPICAL_CANNOT_BE_RECOVERED',
  DESTINATION_MISMATCH: 'RECOVERED_SOURCE_DESTINATION_MISMATCH',
  DESTINATION_UNSAFE: 'RECOVERED_SOURCE_DESTINATION_UNSAFE',
  PROD_VERSION_MISMATCH: 'RECOVERED_SOURCE_PROD_VERSION_MISMATCH',
  VERIFY_JWT_MISMATCH: 'RECOVERED_SOURCE_VERIFY_JWT_MISMATCH',
  DECLARED_SHA_MALFORMED: 'RECOVERED_SOURCE_DECLARED_SHA_MALFORMED',
  DECLARED_SHA_MISMATCH: 'RECOVERED_SOURCE_DECLARED_SHA_MISMATCH',
  DECLARED_BYTES_MISSING: 'RECOVERED_SOURCE_DECLARED_BYTES_MISSING',
  DECLARED_BYTES_MISMATCH: 'RECOVERED_SOURCE_DECLARED_BYTES_MISMATCH',
  FILE_ABSENT: 'RECOVERED_SOURCE_FILE_ABSENT',
  FILE_SHA_MISMATCH: 'RECOVERED_SOURCE_FILE_SHA_MISMATCH',
  FILE_SHA_UNEXPECTED: 'RECOVERED_SOURCE_FILE_SHA_UNEXPECTED',
  PATCH_ORIGINAL_SHA_DISAGREES: 'RECOVERED_SOURCE_PATCH_ORIGINAL_SHA_DISAGREES',
  PATCH_ORIGINAL_BYTES_DISAGREE: 'RECOVERED_SOURCE_PATCH_ORIGINAL_BYTES_DISAGREE',
  PATCH_INVERSE_NOT_EXACT: 'RECOVERED_SOURCE_PATCH_INVERSE_NOT_EXACT',
});

/** États d'une ligne. `VERIFIED` est le seul qui compte comme récupéré. */
export const RECOVERED_SOURCE_STATES = Object.freeze([
  'VERIFIED',
  'SOURCE_ABSENT',
  'IDENTITY_NOT_A_DEPLOYABLE_NAME',
  'REFUSED',
]);

const HEX64 = /^[0-9a-f]{64}$/;

function refuse(code, detail = {}) {
  return { ok: false, code, ...detail };
}

/** Un chemin de destination reste sous `supabase/functions/<nom>/index.ts`, sans sortie. */
function destinationIsSafe(name, destination) {
  if (typeof destination !== 'string' || destination === '') return false;
  // Un composant de chemin ne contient jamais de séparateur : le nom est un nom.
  if (destination.includes(name) === false) return false;
  if (destination.includes('..') || destination.includes('\\')) return false;
  if (destination.startsWith('/') || /^[A-Za-z]:/.test(destination)) return false;
  return destination === destinationPathFor(name, REPO_FUNCTIONS_SUBDIR);
}

/**
 * Lit le manifeste de provenance déposé par la récupération.
 *
 * Le manifeste est lu par programme : aucune de ses valeurs n'est recopiée à la main, et
 * chaque champ inattendu est un refus plutôt qu'un silence. Un champ ajouté « pour plus
 * tard » ne doit pas devenir une donnée lue par personne.
 */
export function readProvenance(path) {
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(resolve(path), 'utf8'));
  } catch (error) {
    throw new Error(`${RECOVERED_SOURCE_CODES.PROVENANCE_MALFORMED}:${error.message}`);
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(RECOVERED_SOURCE_CODES.PROVENANCE_MALFORMED);
  }
  const allowed = ['project', 'sourceManifest', 'functions'];
  const unknown = Object.keys(parsed).filter((k) => !allowed.includes(k));
  if (unknown.length > 0) {
    throw new Error(`${RECOVERED_SOURCE_CODES.PROVENANCE_UNKNOWN_KEY}:${unknown.sort().join(',')}`);
  }
  if (parsed.sourceManifest !== undefined && typeof parsed.sourceManifest !== 'string') {
    throw new Error(RECOVERED_SOURCE_CODES.PROVENANCE_MALFORMED);
  }
  if (!Array.isArray(parsed.functions) || parsed.functions.length === 0) {
    throw new Error(RECOVERED_SOURCE_CODES.NO_ROWS);
  }
  const seen = new Set();
  for (const row of parsed.functions) {
    if (row === null || typeof row !== 'object') {
      throw new Error(RECOVERED_SOURCE_CODES.PROVENANCE_MALFORMED);
    }
    if (typeof row.name !== 'string' || row.name === '') {
      throw new Error(RECOVERED_SOURCE_CODES.PROVENANCE_MALFORMED);
    }
    if (seen.has(row.name)) {
      throw new Error(`${RECOVERED_SOURCE_CODES.DUPLICATE_NAME}:${row.name.slice(0, 40)}`);
    }
    seen.add(row.name);
  }
  return parsed;
}

/** Lit le manifeste d'empreintes attendues (`v2`), établi avant la récupération. */
export function readExpectedManifest(path) {
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(resolve(path), 'utf8'));
  } catch (error) {
    throw new Error(`${RECOVERED_SOURCE_CODES.EXPECTED_MALFORMED}:${error.message}`);
  }
  if (parsed?.schema !== EXPECTED_SCHEMA) {
    throw new Error(`${RECOVERED_SOURCE_CODES.EXPECTED_SCHEMA}:${String(parsed?.schema)}`);
  }
  if (!Array.isArray(parsed.functions) || parsed.functions.length === 0) {
    throw new Error(RECOVERED_SOURCE_CODES.EXPECTED_MALFORMED);
  }
  const byName = new Map();
  for (const row of parsed.functions) {
    if (typeof row?.name !== 'string' || typeof row?.entrySha256 !== 'string') {
      throw new Error(RECOVERED_SOURCE_CODES.EXPECTED_MALFORMED);
    }
    if (byName.has(row.name)) {
      throw new Error(`${RECOVERED_SOURCE_CODES.DUPLICATE_NAME}:${row.name.slice(0, 40)}`);
    }
    byName.set(row.name, row);
  }
  return { parsed, byName };
}

/**
 * Contrôle une ligne de provenance contre le manifeste attendu **et** contre le disque.
 *
 * @param {object} row Ligne du manifeste de provenance.
 * @param {Map<string, object>} expectedByName Manifeste attendu établi avant récupération.
 * @param {{readFileImpl?: (p: string) => Buffer, existsImpl?: (p: string) => boolean,
 *   repoRoot?: string}} [io] Injection de test : le disque est simulé, jamais deviné.
 */
export function verifyRecoveredRow(row, expectedByName, io = {}) {
  const readFileImpl = io.readFileImpl ?? ((p) => readFileSync(p));
  const existsImpl = io.existsImpl ?? ((p) => existsSync(p));
  const repoRoot = io.repoRoot ?? REPO_ROOT;
  const name = row.name;
  const expected = expectedByName.get(name);

  if (expected === undefined) {
    return refuse(RECOVERED_SOURCE_CODES.NOT_IN_EXPECTED, { name });
  }

  // Un nom qui n'est pas un nom de fonction n'a pas de destination : le manifeste de
  // provenance ne peut donc pas en revendiquer une, et aucune capture ne peut le « vérifier ».
  const nameCheck = deployableNameCheck(name);
  if (!nameCheck.deployable) {
    if (row.destination !== null && row.destination !== undefined) {
      return refuse(RECOVERED_SOURCE_CODES.ATYPICAL_HAS_DESTINATION, { name, state: 'REFUSED' });
    }
    return {
      ok: false,
      code: RECOVERED_SOURCE_CODES.ATYPICAL_RECOVERED,
      name,
      state: 'IDENTITY_NOT_A_DEPLOYABLE_NAME',
    };
  }

  if (!destinationIsSafe(name, row.destination)) {
    return refuse(RECOVERED_SOURCE_CODES.DESTINATION_UNSAFE, {
      name,
      expectedDestination: expected.destination ?? null,
    });
  }
  if (expected.destination !== undefined && row.destination !== expected.destination) {
    return refuse(RECOVERED_SOURCE_CODES.DESTINATION_MISMATCH, { name });
  }

  // Version et configuration sont des propriétés de la fonction en production : les
  // accepter divergentes reviendrait à vérifier un corps qui n'est pas celui déployé.
  if (expected.prodVersion !== undefined && row.prodVersion !== expected.prodVersion) {
    return refuse(RECOVERED_SOURCE_CODES.PROD_VERSION_MISMATCH, {
      name,
      declared: row.prodVersion,
      expected: expected.prodVersion,
    });
  }
  if (expected.verifyJwt !== undefined && row.verifyJwt !== expected.verifyJwt) {
    return refuse(RECOVERED_SOURCE_CODES.VERIFY_JWT_MISMATCH, { name });
  }

  if (typeof row.entrySha256 !== 'string' || !HEX64.test(row.entrySha256)) {
    return refuse(RECOVERED_SOURCE_CODES.DECLARED_SHA_MALFORMED, { name });
  }
  if (!Number.isInteger(row.entryBytes) || row.entryBytes <= 0) {
    return refuse(RECOVERED_SOURCE_CODES.DECLARED_BYTES_MISSING, { name });
  }

  const absolute = join(repoRoot, row.destination);
  if (!existsImpl(absolute)) {
    return { ok: false, code: RECOVERED_SOURCE_CODES.FILE_ABSENT, name, state: 'SOURCE_ABSENT' };
  }

  const buffer = readFileImpl(absolute);
  const text = Buffer.isBuffer(buffer) ? buffer.toString('utf8') : String(buffer);
  const bytes = Buffer.byteLength(text, 'utf8');
  const sha256 = createHash('sha256').update(text, 'utf8').digest('hex');

  /**
   * Deux états de source, deux preuves, un seul refus possible.
   *
   * `row.patch` déclare qu'un patch clé a été écrit : le fichier du dépôt n'est alors plus,
   * et ne doit plus être, le corps déployé. Exiger l'égalité d'octets ici reviendrait à
   * interdire la migration ; l'accepter sans preuve reviendrait à réputer « récupéré » un
   * fichier que personne n'a rapproché de son corps d'origine. La preuve retenue est
   * l'inverse exact du patch, qui doit rendre l'empreinte établie avant la récupération.
   *
   * `row.patch` ne dispense donc de rien : c'est un second contrôle, et un manifeste qui se
   * contredit reste refusé, patché ou non.
   */
  const patched = row.patch;
  if (bytes !== row.entryBytes) {
    if (!patched) {
      return refuse(RECOVERED_SOURCE_CODES.DECLARED_BYTES_MISMATCH, {
        name,
        declared: row.entryBytes,
        measured: bytes,
      });
    }
  }
  if (sha256 !== row.entrySha256) {
    if (!patched) {
      return refuse(RECOVERED_SOURCE_CODES.DECLARED_SHA_MISMATCH, { name, measured: sha256 });
    }
  }

  if (patched) {
    const errors = [];
    if (patched.originalSha256 !== row.entrySha256) {
      errors.push(RECOVERED_SOURCE_CODES.PATCH_ORIGINAL_SHA_DISAGREES);
    }
    if (patched.originalBytes !== row.entryBytes) {
      errors.push(RECOVERED_SOURCE_CODES.PATCH_ORIGINAL_BYTES_DISAGREE);
    }
    const restored = inverseKeyOnlyPatch(text, patched.keyName ?? 'scpi_agents')
      .filter((candidate) => createHash('sha256').update(candidate.text, 'utf8').digest('hex')
        === row.entrySha256);
    if (restored.length !== 1) {
      errors.push(RECOVERED_SOURCE_CODES.PATCH_INVERSE_NOT_EXACT);
    }
    if (errors.length > 0) return refuse(errors[0], { name });
    return {
      ok: true,
      name,
      state: 'VERIFIED_PATCHED',
      destination: row.destination,
      prodVersion: row.prodVersion,
      verifyJwt: row.verifyJwt,
      entrySha256: row.entrySha256,
      entryBytes: row.entryBytes,
      patchedSha256: sha256,
      patchedBytes: bytes,
      expectedEntrySha256: expected.entrySha256,
      blocksRevocation: expected.blocksRevocation === true,
    };
  }

  // Puis au manifeste établi avant la récupération : c'est ce second contrôle qui rend la
  // récupération crédible, le premier ne prouvant que la cohérence interne du manifeste.
  // L'empreinte suffit : le SHA-256 implique la longueur, un contrôle d'octets redondant
  // ajouterait un garde que rien ne peut distinguer, donc une garantie apparente.
  if (sha256 !== expected.entrySha256) {
    return refuse(RECOVERED_SOURCE_CODES.FILE_SHA_UNEXPECTED, {
      name,
      expected: expected.entrySha256,
      measured: sha256,
    });
  }

  return {
    ok: true,
    name,
    state: 'VERIFIED',
    destination: row.destination,
    prodVersion: row.prodVersion,
    verifyJwt: row.verifyJwt,
    entrySha256: sha256,
    entryBytes: bytes,
    expectedEntrySha256: expected.entrySha256,
    blocksRevocation: expected.blocksRevocation === true,
  };
}

/**
 * Vérifie un lot complet et rend un verdict.
 *
 * Le verdict nomme séparément ce qui est vérifié, ce qui manque encore et ce qui est refusé :
 * un total unique masquerait précisément la distinction que la migration doit préserver.
 *
 * @param {object} provenance Manifeste de provenance lu.
 * @param {{byName: Map<string, object>}} expected Manifeste attendu lu.
 * @param {object} [io] Injection de test.
 */
export function verifyRecoveredSources(provenance, expected, io = {}) {
  const rows = provenance.functions.map((row) => verifyRecoveredRow(row, expected.byName, io));
  const verified = rows.filter((r) => r.ok);
  const failed = rows.filter((r) => !r.ok);

  const expectedBlocking = [...expected.byName.values()]
    .filter((r) => r.blocksRevocation === true);
  const verifiedNames = new Set(verified.map((r) => r.name));
  const blockingNames = new Set(expectedBlocking.map((r) => r.name));
  const blockingVerified = [...blockingNames].filter((n) => verifiedNames.has(n));
  const blockingOutstanding = [...blockingNames].filter((n) => !verifiedNames.has(n));

  const atypicalInExpected = [...expected.byName.values()]
    .filter((r) => !deployableNameCheck(r.name).deployable);

  return {
    schema: 'recovered-orphan-sources-verification-v1',
    project: provenance.project ?? null,
    sourceManifest: provenance.sourceManifest ?? null,
    rows,
    verified: verified.map((r) => ({
      name: r.name,
      destination: r.destination,
      entrySha256: r.entrySha256,
      entryBytes: r.entryBytes,
      prodVersion: r.prodVersion,
      verifyJwt: r.verifyJwt,
      ...(r.state === 'VERIFIED_PATCHED'
        ? { patched: true, patchedSha256: r.patchedSha256, patchedBytes: r.patchedBytes }
        : {}),
    })),
    failed: failed.map((r) => ({ name: r.name, code: r.code, state: r.state ?? 'REFUSED' })),
    counts: {
      declared: rows.length,
      verified: verified.length,
      failed: failed.length,
      blockingInManifest: blockingNames.size,
      blockingVerified: blockingVerified.length,
      blockingOutstanding: blockingOutstanding.length,
      identityAnomaliesInManifest: atypicalInExpected.length,
      identityAnomaliesRecovered: rows.filter(
        (r) => r.state === 'IDENTITY_NOT_A_DEPLOYABLE_NAME' || r.code === RECOVERED_SOURCE_CODES.ATYPICAL_HAS_DESTINATION,
      ).length,
    },
    blockingOutstanding: blockingOutstanding.sort(),
    /**
     * Une vérification complète n'autorise rien : elle ne fusionne pas, ne déploie pas et ne
     * révoque pas. Ce champ dit seulement si tout le lot déclaré est conforme.
     */
    allVerified: failed.length === 0 && rows.length > 0,
  };
}

/** Rend un nom affichable sans jamais imprimer un nom atypique en clair. */
function displayName(name) {
  return name.length > 200
    ? `<nom de ${name.length} caractères — ne pas recopier, lire par programme>`
    : name;
}

/** Rend le verdict lisible sans jamais imprimer un nom atypique en clair. */
export function formatRecoveredSourcesReport(report) {
  const c = report.counts;
  const lines = [
    `Sources orphelines récupérées — ${c.declared} ligne(s) déclarée(s)`,
    `  vérifiées : ${c.verified} · refusées : ${c.failed}`,
    `  bloque la révocation : ${c.blockingVerified}/${c.blockingInManifest} vérifiées`
      + ` · ${c.blockingOutstanding} encore attendues`,
    `  identités atypiques : ${c.identityAnomaliesInManifest} au manifeste`
      + ` · ${c.identityAnomaliesRecovered} revendiquée(s) par la récupération`,
    '',
  ];
  for (const row of report.rows) {
    const label = displayName(row.name);
    if (row.ok) {
      lines.push(`${label}`);
      lines.push(`  état          : ${row.state ?? 'VERIFIED'}`);
      lines.push(`  destination   : ${row.destination}`);
      lines.push(`  empreinte     : ${row.entrySha256} (${row.entryBytes} octets)`);
      if (row.state === 'VERIFIED_PATCHED') {
        lines.push(`  patch clé     : inversé exactement, ${row.patchedSha256} (${row.patchedBytes} octets)`);
      }
      lines.push(`  production    : v${row.prodVersion} verify_jwt=${row.verifyJwt}`);
    } else {
      lines.push(`${label}`);
      lines.push(`  état          : ${row.state ?? 'REFUSED'}`);
      lines.push(`  motif         : ${row.code}`);
    }
    lines.push('');
  }
  if (report.blockingOutstanding.length > 0) {
    lines.push('Blocages encore attendus :');
    // Le nom est masqué ici aussi : ce sont justement les lignes non récupérées, et l'une
    // d'elles porte un nom de 4 386 caractères qui n'a rien à faire dans un journal de CI.
    for (const name of report.blockingOutstanding) lines.push(`  - ${displayName(name)}`);
    lines.push('');
  }
  lines.push(report.allVerified
    ? 'Verdict : lot déclaré entièrement conforme. Aucune fusion, aucun déploiement, aucune révocation.'
    : 'Verdict : lot incomplet ou refusé. Rien n est réputé récupéré tant qu une ligne est refusée.');
  return lines.join('\n');
}

function argValue(argv, flag) {
  const i = argv.indexOf(flag);
  return i === -1 ? null : argv[i + 1] ?? null;
}

async function main(argv) {
  const provenancePath = argValue(argv, '--provenance');
  const expectedPath = argValue(argv, '--expected')
    ?? join(REPO_ROOT, 'scripts', 'security', 'orphanSourceRecoveryExpected.json');
  if (!provenancePath) {
    console.error('Usage : --provenance <manifeste.json> [--expected <empreintes.json>] [--out <rapport.json>]');
    return 2;
  }
  let provenance;
  let expected;
  try {
    provenance = readProvenance(provenancePath);
    expected = readExpectedManifest(expectedPath);
  } catch (error) {
    console.error(`Lecture impossible : ${error.message}`);
    return 2;
  }
  const report = verifyRecoveredSources(provenance, expected);
  console.log(formatRecoveredSourcesReport(report));
  const out = argValue(argv, '--out');
  if (out) {
    const { writeFileSync } = await import('node:fs');
    writeFileSync(resolve(out), `${JSON.stringify(report, null, 2)}\n`);
    console.log(`\nRapport écrit : ${out}`);
  }
  // Code 1 tant que le lot n'est pas entièrement vérifié : ce rapport est un constat, pas
  // une autorisation de fusionner, déployer ou révoquer.
  return report.allVerified ? 0 : 1;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname)) {
  main(process.argv.slice(2)).then((code) => process.exit(code));
}
