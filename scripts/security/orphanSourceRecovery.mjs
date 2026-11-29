/**
 * CLI du paquet de récupération des sources orphelines.
 *
 *   SUPABASE_ACCESS_TOKEN=… node scripts/security/orphanSourceRecovery.mjs \
 *     --report <fichier.json> [--expected <empreintes-attendues.json>]
 *
 * Lecture seule : deux `GET` par fonction (métadonnées, corps du bundle), les mêmes que
 * `collectReadback.mjs`. Aucun déploiement, aucune écriture en base, aucune mutation.
 *
 * ## Ce qui sort sur disque
 *
 * Le rapport ne contient que des noms, versions, configurations, chemins de destination et
 * empreintes. **Aucun octet du source de production** n'est écrit, ni dans le dépôt, ni
 * ailleurs : le corps du bundle est décodé en mémoire, réduit à une empreinte, puis abandonné.
 *
 * ## Pourquoi l'univers est mesuré plutôt que déclaré
 *
 * Deux constats indépendants se recoupent :
 *
 *  - **mesuré** : toute fonction active listée par le fournisseur dont la source est absente du
 *    dépôt, au chemin canonique comme dans l'historique git, et qui lit la clé de service ;
 *  - **déclaré** : le registre `outOfPerimeter`.
 *
 * Le paquet porte la classification mesurée (`blocksRevocation`) et la classification déclarée
 * (`registryReason`), sans fusionner les deux. Une fonction mesurée bloquante mais rangée au
 * registre sous une raison non bloquante est un écart, pas une nuance de rédaction.
 *
 * ## Le doublon de corps est une mesure, pas une supposition
 *
 * Deux fonctions dont le fichier d'entrée a la même empreinte exécutent le même code. Ce
 * constat change la conclusion pour l'une d'elles : une orpheline dont le corps est déjà celui
 * d'une fonction du dépôt n'a pas besoin d'être récupérée, seulement remplacée par un
 * redéploiement de la fonction légitime. Le paquet le dit comme un fait mesuré, et laisse la
 * mutation de production au propriétaire.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import {
  assembleRecoveryPacket,
  buildRecoveryRow,
  deployableNameCheck,
  entrypointExpectation,
  formatRecoveryPacket,
  IDENTITY_CALL_HISTORY_TREATMENTS,
  identityRecordCheck,
} from './orphanSourceRecoveryPacket.mjs';
import { parseMultipartFunctionBody } from './collectReadback.mjs';
import {
  classifyBundleKeyConsumption,
  verdictBlocksRevocation,
} from './legacyKeyConsumerEvidence.mjs';
import {
  buildManifest,
  FUNCTIONS_DIR,
  REPO_ROOT,
  PRODUCTION_PROJECT_REF,
} from './edgeFunctionDeploymentManifest.mjs';

const MANAGEMENT_BASE = 'https://api.supabase.com';

/** Source présente au chemin canonique du dépôt. */
function sourceAtCanonicalPath(name) {
  return existsSync(join(FUNCTIONS_DIR, name, 'index.ts'));
}

/**
 * Source présente **n'importe où** dans l'historique git du dépôt.
 *
 * Une fonction supprimée mais récupérable depuis un ancien commit n'est pas une orpheline au
 * même titre : elle a une provenance. Le contrôle est cher, il n'est donc exécuté que pour les
 * noms dont le chemin canonique est absent.
 *
 * @returns {boolean|null} `null` quand l'historique n'est pas lisible : ce n'est pas une preuve
 *   d'absence, donc la fonction n'est pas rangée en orpheline sur cette seule base.
 */
function sourceAnywhereInHistory(name) {
  try {
    const out = execFileSync(
      'git',
      ['log', '--all', '--format=%H', '--', `supabase/functions/${name}/*`],
      { cwd: REPO_ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
    );
    return out.trim() !== '';
  } catch {
    return null;
  }
}

async function fetchJson(url, token) {
  const res = await fetch(url, {
    method: 'GET',
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
  });
  if (!res.ok) throw new Error(`ORPHAN_RECOVERY_METADATA_HTTP_${res.status}`);
  return res.json();
}

/**
 * Lit le bundle d'une fonction et n'en retient que les modules décodés.
 *
 * Le corps multipart n'est jamais écrit : il ne sert qu'à l'empreinte et à la classification.
 */
async function fetchBundle(slug, token, projectRef) {
  const url = `${MANAGEMENT_BASE}/v1/projects/${projectRef}/functions/${encodeURIComponent(slug)}/body`;
  const res = await fetch(url, {
    method: 'GET',
    headers: { Authorization: `Bearer ${token}`, Accept: 'multipart/form-data' },
  });
  if (!res.ok) throw new Error(`ORPHAN_RECOVERY_BODY_HTTP_${res.status}`);
  const contentType = res.headers?.get?.('content-type') ?? '';
  if (!String(contentType).toLowerCase().startsWith('multipart/form-data')) {
    throw new Error('ORPHAN_RECOVERY_BODY_NOT_MULTIPART');
  }
  const raw = Buffer.from(await res.arrayBuffer());
  const body = parseMultipartFunctionBody(raw, contentType);
  // Le nombre de modules annoncé doit correspondre aux fichiers reçus : un corps tronqué
  // produirait sinon une empreinte parfaite d'un bundle incomplet.
  const announced = Number.isInteger(body.metadata?.module_count)
    ? body.metadata.module_count
    : null;
  if (announced !== null && announced !== body.files.length) {
    throw new Error('ORPHAN_RECOVERY_MODULE_COUNT_MISMATCH');
  }
  return body.files;
}

/**
 * Détermine l'univers des orphelines et assemble le paquet.
 *
 * @param {object} options
 * @param {string} options.token Jeton de gestion (lecture seule).
 * @param {string} [options.projectRef] Projet à interroger.
 * @param {Map<string, string>} [options.expected] Empreintes attendues par nom.
 * @param {Map<string, string>} [options.identityRefs] sha256 de nom atypique → nom exact.
 * @param {(slug: string) => Promise<object[]>} [options.fetchBundleImpl] Injection de test.
 * @param {(name: string) => boolean} [options.sourceInRepoImpl] Injection de test.
 * @param {(name: string) => boolean|null} [options.historyImpl] Injection de test.
 * @param {object[]} [options.live] Liste fournisseur déjà obtenue (injection de test).
 * @returns {Promise<{packet: object, registryGaps: object[], absentFromRegistry: string[]}>}
 */
export async function buildRecoveryReport({
  token,
  projectRef = PRODUCTION_PROJECT_REF,
  expected = new Map(),
  identityRefs = new Map(),
  fetchBundleImpl = null,
  sourceInRepoImpl = sourceAtCanonicalPath,
  historyImpl = sourceAnywhereInHistory,
  live = null,
}) {
  if (typeof token !== 'string' || token.trim() === '') {
    throw new Error('SUPABASE_ACCESS_TOKEN_MISSING');
  }

  const functions = live ?? await fetchJson(
    `${MANAGEMENT_BASE}/v1/projects/${projectRef}/functions`,
    token,
  );
  if (!Array.isArray(functions)) throw new Error('ORPHAN_RECOVERY_LIST_NOT_AN_ARRAY');

  const manifest = buildManifest(() => undefined);
  const declared = new Map(manifest.outOfPerimeter.map((x) => [x.name, x]));
  const fetchOne = fetchBundleImpl ?? ((slug) => fetchBundle(slug, token, projectRef));

  // Première passe : constat de chaque fonction active sans source.
  const observed = [];
  const registryGaps = [];
  const absentFromRegistry = [];

  for (const fn of functions) {
    const name = fn?.slug;
    if (typeof name !== 'string' || name === '') continue;
    if (fn.status !== 'ACTIVE') continue;
    if (sourceInRepoImpl(name) === true) continue;
    // `true` : la source est dans un commit. Ce n'est pas une orpheline mais une
    // réintégration en attente, que le registre suit déjà par son `deployState`.
    if (historyImpl(name) === true) continue;

    const entry = declared.get(name);
    if (entry === undefined) absentFromRegistry.push(name);

    let files;
    try {
      files = await fetchOne(name);
    } catch {
      files = null;
    }

    // Une capture absente reste `null` : elle ne devient pas « aucune lecture de clé ».
    const classification = files === null
      ? null
      : classifyBundleKeyConsumption(files);
    // Le jugement vient du module de constat, pas d'une seconde règle écrite ici : deux
    // définitions du même blocage finiraient par diverger. `UNKNOWN` y bloque déjà, ce qui
    // est le comportement voulu pour un bundle illisible.
    const blocks = classification === null
      ? null
      : verdictBlocksRevocation(classification.verdict);

    if (entry !== undefined && blocks === true && entry.blocksRevocation !== true) {
      registryGaps.push({ name, measured: classification.verdict, declared: entry.reason });
    }

    observed.push({ fn, name, files, blocks, registryReason: entry?.reason ?? null });
  }

  // Seconde passe : empreintes et doublons. Deux entrées de même empreinte exécutent le même
  // code ; c'est un fait sur les octets, pas une déduction sur les noms.
  const byFingerprint = new Map();
  for (const obs of observed) {
    if (obs.files === null) continue;
    const expectation = entrypointExpectation(obs.files);
    if (!expectation.present) continue;
    const group = byFingerprint.get(expectation.sha256) ?? [];
    group.push(obs.name);
    byFingerprint.set(expectation.sha256, group);
  }

  const rows = observed.map((obs) => {
    const expectation = obs.files === null
      ? null
      : entrypointExpectation(obs.files);
    const sameBody = expectation?.present
      ? (byFingerprint.get(expectation.sha256) ?? []).filter((n) => n !== obs.name)
      : [];
    // Un doublon du **dépôt** est ce qui permet de renoncer à la récupération : le code
    // existant est alors déployable sous son nom légitime. Un doublon d'une **autre
    // orpheline** ne le permet pas, mais il signifie qu'une seule capture suffit pour deux.
    const repoDuplicate = sameBody.find((n) => sourceInRepoImpl(n) === true) ?? null;
    const orphanDuplicate = repoDuplicate === null && sameBody.length > 0
      ? [...sameBody].sort()[0]
      : null;

    // Une orpheline dont le nom n'est pas un nom de fonction est citée comme **doublon**
    // par son identité, jamais par une copie de son nom : c'est elle qui porte l'anomalie,
    // pas la fonction légitime dont le corps coïncide.
    const duplicateOrphanIsCitable = orphanDuplicate !== null
      && deployableNameCheck(orphanDuplicate).deployable;
    const duplicateOrphanOf = duplicateOrphanIsCitable ? orphanDuplicate : null;
    const duplicateOrphanRef = orphanDuplicate !== null && !duplicateOrphanIsCitable
      ? {
        selector: 'IDENTITY_NOT_A_DEPLOYABLE_NAME',
        nameSha256: createHash('sha256').update(orphanDuplicate, 'utf8').digest('hex'),
      }
      : null;

    // Le traitement de l'historique d'appels vient du manifeste, jamais d'une valeur
    // inventée ici : une décision absente doit rester visible comme absente.
    const ownNameSha = !deployableNameCheck(obs.name).deployable
      ? createHash('sha256').update(obs.name, 'utf8').digest('hex')
      : null;
    const callHistory = ownNameSha !== null
      ? (identityRefs.get(ownNameSha)?.callHistory ?? null)
      : null;

    return buildRecoveryRow({
      name: obs.name,
      prodVersion: Number.isInteger(obs.fn.version) ? obs.fn.version : null,
      verifyJwt: typeof obs.fn.verify_jwt === 'boolean' ? obs.fn.verify_jwt : null,
      projectRef,
      sourceInRepo: false,
      blocksRevocation: obs.blocks,
      registryReason: obs.registryReason,
      duplicateOf: repoDuplicate,
      // Le nom exact n'est conservé que s'il est citable ; sinon la référence suffit.
      duplicateOrphanOf,
      duplicateOrphanRef,
      callHistory,
      capture: obs.files === null
        ? null
        : { files: obs.files, entrySha256: expected.get(obs.name) ?? null },
    });
  });

  // Toute référence d'identité doit correspondre à une orpheline réellement observée, et à
  // l'empreinte déclarée au manifeste : une référence orpheline est un constat manquant.
  const observedBySha = new Map(
    observed
      .filter((o) => !deployableNameCheck(o.name).deployable)
      .map((o) => [createHash('sha256').update(o.name, 'utf8').digest('hex'), o.name]),
  );
  const unresolvedIdentityRefs = [...identityRefs.entries()]
    .filter(([sha]) => !observedBySha.has(sha))
    .map(([sha, ref]) => ({ nameSha256: sha, declaredLength: ref.name.length }));

  return {
    packet: assembleRecoveryPacket(rows),
    registryGaps,
    absentFromRegistry,
    unresolvedIdentityRefs,
  };
}

/**
 * Lit le manifeste d'empreintes attendues.
 *
 * Le manifeste est lu par **programme** : aucune de ses valeurs n'est recopiée à la main.
 * C'est la raison d'être du schéma v2. Le nom le plus long observé fait 4 386 caractères et
 * un seul de ses caractères est faux quand on le recopie ; une empreinte attendue recopiée
 * de la même façon serait indétectable. Les références croisées entre orphelines passent
 * donc par `nameSha256`, jamais par une copie du nom.
 *
 * @param {string} [path] Chemin du manifeste.
 * @returns {{fingerprints: Map<string, string>, refs: Map<string, object>}}
 *   `fingerprints` : nom → sha256 de `source/index.ts`.
 *   `refs` : sha256 d'un nom atypique → `{ name, callHistory }`, pour résoudre
 *   `duplicateOrphanRef` et porter le traitement séparé de l'historique d'appels.
 */
export function readExpected(path) {
  const empty = { fingerprints: new Map(), refs: new Map() };
  if (!path) return empty;
  const parsed = JSON.parse(readFileSync(resolve(path), 'utf8'));
  const rows = Array.isArray(parsed?.functions) ? parsed.functions : null;
  if (rows === null) throw new Error('ORPHAN_RECOVERY_EXPECTED_MALFORMED');
  const fingerprints = new Map();
  const refs = new Map();
  for (const row of rows) {
    if (typeof row?.name !== 'string' || typeof row?.entrySha256 !== 'string') {
      throw new Error('ORPHAN_RECOVERY_EXPECTED_ROW_MALFORMED');
    }
    if (fingerprints.has(row.name)) {
      throw new Error(`ORPHAN_RECOVERY_EXPECTED_DUPLICATE:${row.name.slice(0, 40)}`);
    }
    fingerprints.set(row.name, row.entrySha256);

    const check = deployableNameCheck(row.name);

    // Une identité atypique déclare l'empreinte de son propre nom et sa longueur en octets :
    // c'est ce qui permet de la citer sans la recopier, et de vérifier que la référence n'a
    // pas été altérée. Le contrôle est **inconditionnel** sur une ligne atypique — une
    // simple présence conditionnelle laissait passer une ligne sans identité, et un SHA
    // déclaré sans être recalculé ne prouvait rien.
    if (!check.deployable) {
      const identity = identityRecordCheck(row.name, row);
      if (!identity.ok) throw new Error(`${identity.code}:${row.name.length}`);
      const { nameSha256 } = row;
      if (refs.has(nameSha256)) throw new Error('ORPHAN_RECOVERY_IDENTITY_SHA_DUPLICATE');
      refs.set(nameSha256, { name: row.name, callHistory: row.callHistory ?? null });
    } else if (row.nameSha256 !== undefined && row.nameSha256 !== null) {
      // Une ligne déployable ne porte pas d'identité hachée : l'accepter laisserait croire
      // qu'elle est citée par référence alors que son nom est écrit en clair.
      throw new Error(`ORPHAN_RECOVERY_DEPLOYABLE_ROW_HAS_IDENTITY:${row.name.slice(0, 40)}`);
    }

    // Une ligne atypique n'a pas de destination : le manifeste doit le dire, pas l'omettre.
    if (!check.deployable) {
      if (row.destination !== null) {
        throw new Error(`ORPHAN_RECOVERY_ATYPICAL_ROW_HAS_DESTINATION:${row.name.length}`);
      }
      if (typeof row.destinationRefusal !== 'string' || row.destinationRefusal !== check.code) {
        throw new Error(`ORPHAN_RECOVERY_ATYPICAL_ROW_REFUSAL_MISMATCH:${row.name.length}`);
      }
      // Le traitement séparé de l'historique d'appels est une décision, pas un champ
      // décoratif : sans elle, la ligne serait lue comme une simple source à récupérer.
      if (!IDENTITY_CALL_HISTORY_TREATMENTS.includes(row.callHistory)) {
        throw new Error(`ORPHAN_RECOVERY_ATYPICAL_ROW_CALL_HISTORY_MISSING:${row.name.length}`);
      }
    }
  }
  return { fingerprints, refs };
}

function argValue(argv, flag) {
  const i = argv.indexOf(flag);
  return i === -1 ? null : argv[i + 1] ?? null;
}

async function main(argv) {
  const out = argValue(argv, '--report');
  if (!out) {
    console.error('Usage : --report <fichier.json> [--expected <empreintes.json>]');
    return 2;
  }
  let expected;
  try {
    expected = readExpected(argValue(argv, '--expected'));
  } catch (error) {
    console.error(`Empreintes attendues illisibles : ${error.message}`);
    return 2;
  }

  let report;
  try {
    report = await buildRecoveryReport({
      token: process.env.SUPABASE_ACCESS_TOKEN ?? '',
      expected: expected.fingerprints,
      identityRefs: expected.refs,
    });
  } catch (error) {
    console.error(`Paquet impossible : ${error.message}`);
    return 1;
  }

  writeFileSync(resolve(out), `${JSON.stringify(report, null, 2)}\n`);
  console.log(formatRecoveryPacket(report.packet));
  if (report.registryGaps.length > 0) {
    console.log(`\nÉcarts de registre — mesurées bloquantes, déclarées non bloquantes :`);
    for (const gap of report.registryGaps) {
      console.log(`  - ${gap.measured} mesuré, déclaré ${gap.declared}`);
    }
  }
  if (report.absentFromRegistry.length > 0) {
    console.log(`\nAbsentes de tout registre : ${report.absentFromRegistry.length}`);
  }
  if (report.unresolvedIdentityRefs.length > 0) {
    console.log(`\nRéférences d'identité non résolues : ${report.unresolvedIdentityRefs.length}`);
  }
  // Code de sortie 1 tant qu'une source bloquante n'est pas instruite : ce paquet est un
  // état de fait, pas une autorisation de déployer ou de révoquer. Une identité atypique
  // n'est jamais « instruite » par ce paquet : elle demande une décision, pas une capture.
  const pending = report.packet.blocking.names.filter((n) => {
    const row = report.packet.rows.find((r) => r.name === n);
    return row !== undefined && row.state !== 'RECOVERABLE_FROM_PROVIDER_CAPTURE'
      && row.duplicateOf === null;
  });
  return pending.length === 0 ? 0 : 1;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname)) {
  main(process.argv.slice(2)).then((code) => process.exit(code));
}
