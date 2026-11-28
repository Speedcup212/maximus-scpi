/**
 * Paquet de récupération des sources orphelines : ce qui doit revenir dans le dépôt, où, et
 * sous quelle empreinte vérifiable.
 *
 * ## Le problème que ce module résout
 *
 * Des fonctions déployées en production lisent `SUPABASE_SERVICE_ROLE_KEY` en direct et
 * n'existent dans **aucun** commit : `git log --all -- supabase/functions/<nom>/` ne rend
 * aucune entrée. Elles ne peuvent donc être ni corrigées, ni testées, ni redéployées depuis
 * le dépôt, ce qui bloque la révocation de la clé legacy aussi sûrement qu'une erreur de code.
 *
 * Le propriétaire a demandé « la liste exacte des 11 fonctions sans source, chemins de
 * destination et empreintes attendues pour récupération ciblée via session privilégiée ».
 *
 * ## Pourquoi 11 n'est pas 20
 *
 * L'univers mesuré compte **20** fonctions actives sans source au dépôt, mais seules **11**
 * bloquent la révocation : les 9 autres ont été mesurées sans aucune lecture de clé de
 * service. Compter les 20 comme un seul nombre ferait soit sous-estimer le travail de
 * récupération, soit surestimer le blocage. Ce paquet porte donc `blocksRevocation` sur
 * chaque ligne et rend les deux totaux séparément.
 *
 * ## Ce que ce module refuse de faire
 *
 * Il n'ouvre aucune connexion, ne lit aucun secret et n'écrit aucun fichier : il ne peut donc
 * pas être la source d'une « preuve » auto-déclarée. Les empreintes qu'il valide doivent venir
 * de l'extérieur (capture fournisseur déjà obtenue). Une empreinte annoncée sans capture est
 * signalée comme non mesurée, jamais présumée exacte.
 *
 * ## Pourquoi l'empreinte porte sur le contenu, pas sur les octets multipart
 *
 * Les octets du corps fournisseur contiennent une frontière `multipart` qui est une constante
 * du fournisseur (`----WebKitFormBoundary…`) : elle est stable entre deux lectures, mais elle
 * n'est pas une propriété du code. Une empreinte d'octets bruts changerait donc pour une raison
 * sans rapport avec le source. L'identité publiée ici est l'empreinte **du fichier**
 * (`source/index.ts`), seule forme qu'une restauration peut comparer à un fichier du dépôt.
 */
import { createHash } from 'node:crypto';

/**
 * Racine de destination dans le dépôt.
 *
 * La structure du dépôt est `<racine>/<slug>/index.ts` : un bundle à plat `source/index.ts`
 * se dépose donc exactement là, sans sous-dossier intermédiaire ni fichier de configuration
 * supplémentaire. Choisir un autre chemin rendrait la source récupérée non déployable par le
 * flux existant, ce qui annulerait l'intérêt de la récupération.
 */
export const REPO_FUNCTIONS_SUBDIR = 'supabase/functions';

/** Nom du fichier d'entrée dans un bundle fournisseur à plat, forme observée sur les 20. */
export const FLAT_BUNDLE_ENTRYPOINT = 'source/index.ts';

/**
 * Longueur au-delà de laquelle un nom de fonction n'est plus un nom mais du code collé.
 *
 * Le nom le plus long observé fait 4 386 caractères et reproduit un corps de fonction entier.
 * Le seuil sert uniquement à **formater** : le paquet ne tronque jamais la valeur qu'il
 * transporte, il choisit seulement de ne pas l'imprimer en clair pour un lecteur humain.
 */
export const IMPLAUSIBLE_NAME_LENGTH = 200;

/**
 * États de récupération. Aucun n'est converti en « fait » par confort.
 */
export const RECOVERY_STATES = Object.freeze([
  /** La source est dans le dépôt : rien à récupérer. */
  'SOURCE_PRESENT_IN_REPO',
  /** Source absente, capture fournisseur fournie et conforme à son empreinte attendue. */
  'RECOVERABLE_FROM_PROVIDER_CAPTURE',
  /** Source absente, aucune capture : la ligne reste une demande, pas une preuve. */
  'AWAITING_PROVIDER_CAPTURE',
  /** Source absente et le fournisseur ne rend ni bundle ni empreinte exploitable. */
  'CAPTURE_UNAVAILABLE',
]);

/** Un état qui interdit de considérer la récupération comme acquise. */
export function stateBlocksRecovery(state) {
  return state !== 'SOURCE_PRESENT_IN_REPO' && state !== 'RECOVERABLE_FROM_PROVIDER_CAPTURE';
}

function sha256Hex(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/**
 * Calcule le chemin de destination d'une fonction dans le dépôt.
 *
 * @param {string} slug Nom de la fonction déployée.
 * @param {string} [subdir] Racine des fonctions dans le dépôt.
 * @returns {string} Chemin relatif, séparateur `/`.
 */
export function destinationPathFor(slug, subdir = REPO_FUNCTIONS_SUBDIR) {
  if (typeof slug !== 'string' || slug.trim() === '') {
    throw new Error('ORPHAN_RECOVERY_WITHOUT_SLUG');
  }
  // Un nom de fonction est un segment de chemin : un `/` ou un `..` y écrirait hors du
  // dossier prévu. Le nom réel le plus long observé fait 4 386 caractères, il reste un seul
  // segment ; c'est l'absence de séparateur qui doit être contrôlée, pas la longueur.
  if (slug.includes('/') || slug.includes('\\') || slug === '.' || slug === '..') {
    throw new Error(`ORPHAN_RECOVERY_SLUG_NOT_A_SEGMENT:${slug.slice(0, 40)}`);
  }
  return `${subdir}/${slug}/index.ts`;
}

/**
 * Empreinte recalculée du fichier d'entrée d'un bundle à plat.
 *
 * @param {{name: string, content: string}[]} files Fichiers décodés d'une capture.
 * @param {string} [entrypoint] Nom exact du fichier d'entrée dans la capture.
 * @returns {{present: boolean, sha256: string|null, bytes: number|null, reason: string|null}}
 */
export function entrypointExpectation(files, entrypoint = FLAT_BUNDLE_ENTRYPOINT) {
  if (!Array.isArray(files) || files.length === 0) {
    return { present: false, sha256: null, bytes: null, reason: 'BUNDLE_WITHOUT_FILES' };
  }
  const matches = files.filter((f) => f?.name === entrypoint);
  if (matches.length === 0) {
    return { present: false, sha256: null, bytes: null, reason: 'ENTRYPOINT_NOT_IN_BUNDLE' };
  }
  // Deux fichiers de même nom rendraient l'empreinte ambiguë : refuser plutôt que choisir.
  if (matches.length > 1) {
    return { present: false, sha256: null, bytes: null, reason: 'ENTRYPOINT_AMBIGUOUS' };
  }
  const file = matches[0];
  if (typeof file.content !== 'string' || file.content === '') {
    return { present: false, sha256: null, bytes: null, reason: 'ENTRYPOINT_CONTENT_EMPTY' };
  }
  return {
    present: true,
    sha256: sha256Hex(file.content),
    bytes: Buffer.byteLength(file.content, 'utf8'),
    reason: null,
  };
}

/**
 * Compare une empreinte annoncée à celle recalculée depuis la capture.
 *
 * Le but est de détecter une retranscription : le nom de la fonction rogue a déjà été
 * recopié à la main avec un caractère faux sur 4 386. Une empreinte recopiée souffre du même
 * défaut ; ce contrôle est la seule façon de le voir avant d'écrire quoi que ce soit.
 *
 * @param {{sha256: string|null}|null} announced Empreinte attendue, telle que déclarée.
 * @param {{present: boolean, sha256: string|null}} measured Constat recalculé.
 * @returns {{agrees: boolean, code: string|null}}
 */
export function compareAnnouncedFingerprint(announced, measured) {
  if (!measured?.present || typeof measured.sha256 !== 'string') {
    return { agrees: false, code: 'FINGERPRINT_NOT_MEASURED' };
  }
  const expected = announced?.sha256;
  if (typeof expected !== 'string' || expected.trim() === '') {
    return { agrees: false, code: 'FINGERPRINT_NOT_ANNOUNCED' };
  }
  if (!/^[0-9a-f]{64}$/.test(expected)) {
    return { agrees: false, code: 'FINGERPRINT_MALFORMED' };
  }
  return expected === measured.sha256
    ? { agrees: true, code: null }
    : { agrees: false, code: 'FINGERPRINT_MISMATCH' };
}

/**
 * Construit une ligne de paquet pour une fonction.
 *
 * @param {object} params
 * @param {string} params.name Nom déployé.
 * @param {number|null} [params.prodVersion] Version déployée, si connue.
 * @param {boolean|null} [params.verifyJwt] Configuration `verify_jwt` déployée, si connue.
 * @param {string|null} [params.projectRef] Projet du déploiement.
 * @param {boolean} params.sourceInRepo La source existe-t-elle dans le dépôt ?
 * @param {boolean|null} [params.blocksRevocation] Lecture de clé mesurée comme bloquante.
 * @param {string|null} [params.registryReason] Raison d'exclusion, si la fonction est déclarée.
 * @param {string|null} [params.duplicateOf] Nom d'une fonction **du dépôt** au corps identique.
 * @param {string|null} [params.duplicateOrphanOf] Nom d'une autre orpheline au corps identique.
 * @param {{entrySha256: string|null, files: object[]}|null} [params.capture]
 *   Capture déjà décodée et identifiée, ou `null` si elle n'a pas été obtenue.
 * @param {string} [params.subdir] Racine des fonctions dans le dépôt.
 * @returns {object} Ligne de paquet, sans aucun contenu de source.
 */
export function buildRecoveryRow({
  name,
  prodVersion = null,
  verifyJwt = null,
  projectRef = null,
  sourceInRepo,
  blocksRevocation = null,
  registryReason = null,
  duplicateOf = null,
  duplicateOrphanOf = null,
  capture = null,
  subdir = REPO_FUNCTIONS_SUBDIR,
}) {
  const destination = destinationPathFor(name, subdir);

  if (sourceInRepo) {
    return {
      name,
      state: 'SOURCE_PRESENT_IN_REPO',
      prodVersion,
      verifyJwt,
      projectRef,
      blocksRevocation,
      registryReason,
      duplicateOf,
      duplicateOrphanOf,
      destination: null,
      expectedEntrypoint: null,
      measuredEntrypoint: null,
      fingerprintAgrees: null,
      blockingReason: null,
    };
  }

  if (capture === null) {
    return {
      name,
      state: 'AWAITING_PROVIDER_CAPTURE',
      prodVersion,
      verifyJwt,
      projectRef,
      blocksRevocation,
      registryReason,
      duplicateOf,
      duplicateOrphanOf,
      destination,
      expectedEntrypoint: FLAT_BUNDLE_ENTRYPOINT,
      measuredEntrypoint: null,
      fingerprintAgrees: null,
      blockingReason: 'AUCUNE_CAPTURE_FOURNISSEUR',
    };
  }

  const expectation = entrypointExpectation(capture.files);
  if (!expectation.present) {
    return {
      name,
      state: 'CAPTURE_UNAVAILABLE',
      prodVersion,
      verifyJwt,
      projectRef,
      blocksRevocation,
      registryReason,
      duplicateOf,
      duplicateOrphanOf,
      destination,
      expectedEntrypoint: FLAT_BUNDLE_ENTRYPOINT,
      measuredEntrypoint: null,
      fingerprintAgrees: null,
      blockingReason: expectation.reason,
    };
  }

  const comparison = compareAnnouncedFingerprint(
    { sha256: capture.entrySha256 ?? null },
    expectation,
  );
  return {
    name,
    state: comparison.agrees ? 'RECOVERABLE_FROM_PROVIDER_CAPTURE' : 'AWAITING_PROVIDER_CAPTURE',
    prodVersion,
    verifyJwt,
    projectRef,
    blocksRevocation,
    registryReason,
    duplicateOf,
    duplicateOrphanOf,
    destination,
    expectedEntrypoint: FLAT_BUNDLE_ENTRYPOINT,
    measuredEntrypoint: { sha256: expectation.sha256, bytes: expectation.bytes },
    fingerprintAgrees: comparison.agrees,
    blockingReason: comparison.code,
  };
}

/**
 * Assemble le paquet complet et son verdict.
 *
 * @param {object[]} rows Lignes produites par `buildRecoveryRow`.
 * @returns {{schema: string, total: number, counts: object, blocking: object,
 *   rows: object[], allRecoverable: boolean}}
 */
export function assembleRecoveryPacket(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const counts = {};
  for (const state of RECOVERY_STATES) counts[state] = 0;
  for (const row of list) {
    if (!(row.state in counts)) throw new Error(`ORPHAN_RECOVERY_UNKNOWN_STATE:${row.state}`);
    counts[row.state] += 1;
  }
  const names = list.map((r) => r.name);
  if (new Set(names).size !== names.length) throw new Error('ORPHAN_RECOVERY_DUPLICATE_NAME');

  const blockingRows = list.filter((r) => r.blocksRevocation === true);
  const blocking = {
    // Une lecture de clé non mesurée n'est pas une absence de dépendance : elle est comptée
    // à part, jamais fondue dans les non-bloquantes.
    measured: list.filter((r) => r.blocksRevocation !== null).length,
    unmeasured: list.filter((r) => r.blocksRevocation === null).map((r) => r.name).sort(),
    count: blockingRows.length,
    names: blockingRows.map((r) => r.name).sort(),
    // Un blocage peut être levé sans récupération quand le corps est déjà celui d'une autre
    // fonction du dépôt : le code existe alors sous un autre nom, et rien n'est perdu.
    coveredByDuplicate: blockingRows
      .filter((r) => typeof r.duplicateOf === 'string' && r.duplicateOf !== '')
      .map((r) => r.name)
      .sort(),
  };
  blocking.needingRecovery = blocking.count - blocking.coveredByDuplicate.length;

  return {
    schema: 'orphan-source-recovery-packet-v2',
    total: list.length,
    counts,
    blocking,
    rows: [...list].sort((a, b) => a.name.localeCompare(b.name)),
    // `allRecoverable` est le seul feu vert de ce document, et il ne dit **rien** de la
    // sécurité : il dit que chaque source absente est disponible et vérifiée.
    allRecoverable: list.length > 0 && list.every((r) => !stateBlocksRecovery(r.state)),
  };
}

/**
 * Nom lisible pour un lecteur humain : un nom de 4 386 caractères n'est pas imprimable.
 *
 * Le paquet transporte toujours le nom **exact** ; seule cette vue l'abrège. Une version
 * tronquée sans marque distinctive se recopierait comme si elle était complète, d'où le
 * rappel explicite de ne pas la retranscrire.
 */
export function displayName(name) {
  if (typeof name !== 'string') return String(name);
  if (name.length <= IMPLAUSIBLE_NAME_LENGTH) return name;
  return `<nom de ${name.length} caractères — ne pas recopier, lire par programme>`;
}

/**
 * Rend le paquet lisible : une ligne par fonction, sans aucun contenu de source.
 *
 * Aucune valeur d'environnement, aucun jeton, aucun corps de module ne peut sortir d'ici :
 * les seuls champs imprimés sont ceux construits par `buildRecoveryRow`.
 *
 * @param {object} packet Paquet assemblé.
 * @returns {string}
 */
export function formatRecoveryPacket(packet) {
  const { blocking } = packet;
  const lines = [
    `Paquet de récupération des sources orphelines — ${packet.total} fonction(s) sans source`,
    `  dont bloquantes pour la révocation : ${blocking.count}`
      + ` (à récupérer : ${blocking.needingRecovery}`
      + ` · couvertes par un doublon du dépôt : ${blocking.coveredByDuplicate.length})`,
    `  lectures non mesurées            : ${blocking.unmeasured.length}`,
    `  récupérables / en attente / indisponibles / déjà au dépôt :`
      + ` ${packet.counts.RECOVERABLE_FROM_PROVIDER_CAPTURE}`
      + ` / ${packet.counts.AWAITING_PROVIDER_CAPTURE}`
      + ` / ${packet.counts.CAPTURE_UNAVAILABLE}`
      + ` / ${packet.counts.SOURCE_PRESENT_IN_REPO}`,
    '',
  ];

  // Les bloquantes d'abord : c'est l'ordre de travail, pas l'ordre alphabétique.
  const ordered = [
    ...packet.rows.filter((r) => r.blocksRevocation === true),
    ...packet.rows.filter((r) => r.blocksRevocation !== true),
  ];
  for (const row of ordered) {
    lines.push(`${displayName(row.name)}`);
    lines.push(`  état          : ${row.state}`
      + ` · bloque la révocation : ${row.blocksRevocation === true ? 'oui'
        : row.blocksRevocation === null ? 'non mesuré' : 'non'}`);
    lines.push(`  production    : v${row.prodVersion ?? '?'}`
      + ` verify_jwt=${row.verifyJwt ?? '?'} projet=${row.projectRef ?? '?'}`
      + ` registre=${row.registryReason ?? 'ABSENT'}`);
    if (row.destination) lines.push(`  destination   : ${displayName(row.destination)}`);
    if (row.duplicateOf) {
      lines.push(`  doublon dépôt : ${row.duplicateOf} (corps identique, redéploiement suffit)`);
    }
    if (row.duplicateOrphanOf) {
      lines.push(`  doublon orph. : ${displayName(row.duplicateOrphanOf)}`
        + ' (corps identique, une seule capture suffit)');
    }
    if (row.measuredEntrypoint) {
      lines.push(`  entrée        : ${row.expectedEntrypoint}`
        + ` (${row.measuredEntrypoint.bytes} octets, sha256 ${row.measuredEntrypoint.sha256})`);
    }
    if (row.blockingReason) lines.push(`  blocage       : ${row.blockingReason}`);
    lines.push('');
  }
  lines.push(packet.allRecoverable
    ? 'Verdict : toutes les sources absentes sont disponibles et vérifiées.'
    : 'Verdict : au moins une source absente reste non instruite.');
  return lines.join('\n');
}
