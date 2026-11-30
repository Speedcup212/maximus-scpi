/**
 * Dossier de clôture sécurité — exploitable, et recalculable.
 *
 * Le mandat #459 du 29/11 23:43Z demande un « dossier de clôture sécurité exploitable :
 * diff isolé, inventaire des consommateurs et preuves de migration par lot, tests négatifs,
 * état des déploiements et rollback vérifiable, opérations restantes attribuées à Cursor ou
 * ChatGPT ».
 *
 * Un dossier écrit à la main ne prouve rien : il cite des chiffres qu'il ne calcule pas, et
 * il périme sans que personne ne le remarque. Ce module produit le dossier **par dérivation**
 * depuis le registre machine (`edgeFunctionDeploymentManifest.json`), les sources du dépôt et
 * le diff de la branche, et il **refuse** de produire un dossier si l'une des cinq propriétés
 * qu'il doit garantir est fausse :
 *
 *   1. `DIFF_ISOLATION`   — le diff ne touche aucune surface protégée (composants, données,
 *                           `public/`, migrations) et se limite aux préfixes de sécurité ;
 *   2. `ATTRIBUTION`      — chaque opération restante est attribuée nommément à Cursor ou
 *                           ChatGPT, et un acteur inconnu est un refus ;
 *   3. `RESIDUAL_READS`   — chaque lecture legacy qui subsiste dans une source est un **repli
 *                           après** la clé nommée, jamais une lecture directe ;
 *   4. `NO_SECRET`        — aucune valeur ressemblant à une clé n'entre dans le dossier ;
 *   5. `NO_REVOCATION_CLAIM` — le dossier ne peut pas revendiquer la révocation tant que des
 *                           bloqueurs existent.
 *
 * Le dossier est un **constat**, jamais une autorisation : il ne fusionne pas, ne déploie pas
 * et ne révoque pas. Il sort en code 1 tant que des bloqueurs subsistent, pour qu'un vert de
 * CI ne puisse pas être lu comme « migration terminée ».
 *
 * Usage :
 *   node scripts/security/securityClosureDossier.mjs --base origin/main
 *   node scripts/security/securityClosureDossier.mjs --check          # propriétés seules
 *   node scripts/security/securityClosureDossier.mjs --json --base <ref>
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  REPO_ROOT,
  FUNCTIONS_DIR,
  buildManifest,
} from './edgeFunctionDeploymentManifest.mjs';

export const DOSSIER_SCHEMA = 'security-closure-dossier-v1';

/**
 * Les deux seuls acteurs qui peuvent porter une opération restante. Un troisième nom n'est pas
 * une typo anodine : c'est une opération dont plus personne ne répond, donc un refus.
 */
export const ACTORS = Object.freeze({
  CURSOR: 'cursor',
  CHATGPT: 'chatgpt',
});

export const ACTOR_LABELS = Object.freeze({
  [ACTORS.CURSOR]: 'Cursor',
  [ACTORS.CHATGPT]: 'ChatGPT',
});

/**
 * Codes de refus. Chacun nomme un défaut distinct, pour être citable tel quel dans un journal
 * de CI sans avoir à relire le dossier.
 */
export const DOSSIER_REFUSAL_CODES = Object.freeze({
  WORK_UNATTRIBUTED: 'DOSSIER_WORK_UNATTRIBUTED',
  ACTOR_UNKNOWN: 'DOSSIER_ATTRIBUTION_ACTOR_UNKNOWN',
  DIFF_OUTSIDE_SCOPE: 'DOSSIER_DIFF_OUTSIDE_SECURITY_SCOPE',
  DIFF_PROTECTED: 'DOSSIER_DIFF_TOUCHES_PROTECTED_SURFACE',
  DIFF_UNAVAILABLE: 'DOSSIER_DIFF_UNAVAILABLE',
  RESIDUAL_NOT_FALLBACK: 'DOSSIER_RESIDUAL_READ_NOT_A_FALLBACK',
  RESIDUAL_UNKNOWN: 'DOSSIER_RESIDUAL_READ_UNKNOWN',
  SECRET_SHAPED: 'DOSSIER_SECRET_SHAPED_VALUE',
  REVOCATION_CLAIM: 'DOSSIER_REVOCATION_CLAIM_WITH_BLOCKERS',
  BLOCKER_DROPPED: 'DOSSIER_BLOCKER_DROPPED',
  MANIFEST_INCONSISTENT: 'DOSSIER_MANIFEST_INCONSISTENT',
});

/**
 * Préfixes autorisés dans un lot de sécurité. Tout le reste est hors périmètre : c'est ce qui
 * empêche un lot « sécurité » de devenir un lot produit sans que personne ne le voie.
 */
export const ALLOWED_DIFF_PREFIXES = Object.freeze([
  'scripts/security/',
  'supabase/functions/',
  'netlify/functions/',
  'src/tests/',
  'scripts/agents/',
  'scripts/scpi-candidates/',
  'plugins/maximus-scpi-native-release/',
  '.github/workflows/',
  'docs/security/',
]);

/**
 * Surfaces dont le mandat interdit toute modification dans ce lot. Les quatre premières
 * protègent les 69/69 PASS_100 et le rendu public ; `supabase/migrations/` protège l'interdit
 * de tout `db push`. Une migration ajoutée ici serait un changement de schéma embarqué dans un
 * lot de clés : refus, jamais un avertissement.
 */
export const PROTECTED_DIFF_PREFIXES = Object.freeze([
  'src/components/',
  'src/data/',
  'src/utils/',
  'public/',
  'supabase/migrations/',
]);

/**
 * Résolution de clé de service partagée par import.
 *
 * Un consommateur n'est pas seulement une source qui lit `Deno.env` : c'est aussi, et surtout,
 * une source qui importe un helper qui le fait. Ne mesurer que les entrypoints fait conclure à
 * tort « ne lit aucune clé » pour 13 fonctions sur 16 — le helper porte la lecture.
 */
export const SHARED_SERVICE_KEY_MODULE = '_shared/serviceKey.ts';

/**
 * Lectures legacy tolérées dans l'arbre des sources : uniquement le repli final d'une
 * résolution qui a d'abord essayé la clé nommée. La preuve est **positionnelle** — la clé
 * nommée doit apparaître avant — parce que c'est exactement la propriété qu'on veut : une
 * nouvelle clé absente ne doit pas laisser un endpoint sans credential.
 *
 * Le module partagé est la lecture la plus lourde de conséquences du lot : 13 fonctions en
 * dépendent, donc sa révocation non préparée casserait 13 endpoints d'un coup, pas un.
 */
export const RESIDUAL_LEGACY_READS = Object.freeze([
  {
    function: SHARED_SERVICE_KEY_MODULE,
    reason: 'REPLI_APRES_SUPABASE_SECRET_KEYS',
    note: 'helper partagé : SUPABASE_SECRET_KEYS[name] puis ["default"], puis repli legacy.',
  },
  {
    function: 'maximus-agent-audit-oidc',
    reason: 'REPLI_APRES_SUPABASE_SECRET_KEYS',
    note: 'serviceKey() lit SUPABASE_SECRET_KEYS["scpi_agents"]/["default"] puis replie.',
  },
  {
    function: 'maximus-scpi-ocr-oidc',
    reason: 'REPLI_APRES_SUPABASE_SECRET_KEYS',
    note: 'Résolution inline dans le bloc exécuté en VM, même ordre de repli.',
  },
]);

/** Modes de consommation d'une clé, mesurés et non déclarés. */
export const KEY_CONSUMER_KINDS = Object.freeze({
  NAMED_KEY_VIA_SHARED: 'NAMED_KEY_VIA_SHARED',
  NAMED_KEY_INLINE: 'NAMED_KEY_INLINE',
  GUARD_ONLY: 'GUARD_ONLY',
  NO_KEY_READ: 'NO_KEY_READ',
});

/** Motifs de valeur secrète : un dossier de sécurité ne doit jamais en contenir une. */
const SECRET_PATTERNS = Object.freeze([
  { code: 'JWT', re: /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/ },
  { code: 'SUPABASE_SECRET', re: /\bsb_secret_[A-Za-z0-9_-]{8,}/ },
  { code: 'SUPABASE_PUBLISHABLE', re: /\bsb_publishable_[A-Za-z0-9_-]{8,}/ },
  { code: 'PAT', re: /\bsbp_[A-Za-z0-9]{16,}/ },
  { code: 'BEARER_LITERAL', re: /Bearer\s+[A-Za-z0-9._-]{20,}/ },
  { code: 'PRIVATE_KEY', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
]);

const HEX64 = /^[0-9a-f]{64}$/;

function refuse(code, detail = {}) {
  return { ok: false, code, ...detail };
}

/** Rend un nom affichable sans imprimer un nom atypique de plusieurs milliers de caractères. */
export function displayName(name) {
  if (typeof name !== 'string') return '<nom invalide>';
  return name.length > 200
    ? `<nom de ${name.length} caractères — lu par programme, jamais recopié>`
    : name;
}

/**
 * Lit les fichiers modifiés entre `base` et `HEAD`.
 *
 * Un échec de lecture n'est pas un diff vide : un lot non mesurable ne peut pas déclarer son
 * isolation, donc c'est un refus explicite. La profondeur de clone (`fetch-depth: 1`) est la
 * cause la plus fréquente, et elle doit être dite plutôt que contournée.
 */
export function readChangedFiles({ base, cwd = REPO_ROOT, exec = execFileSync } = {}) {
  if (!base) return refuse(DOSSIER_REFUSAL_CODES.DIFF_UNAVAILABLE, { detail: 'NO_BASE_REF' });
  let raw;
  try {
    raw = exec('git', ['diff', '--name-only', `${base}...HEAD`], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (error) {
    return refuse(DOSSIER_REFUSAL_CODES.DIFF_UNAVAILABLE, { detail: String(error?.message ?? error) });
  }
  const files = raw.split('\n').map((s) => s.trim()).filter(Boolean);
  return { ok: true, base, files };
}

function prefixOf(path, prefixes) {
  return prefixes.find((p) => path.startsWith(p)) ?? null;
}

/**
 * Classe chaque fichier du diff et refuse s'il sort du périmètre de sécurité.
 *
 * @param {string[]} files
 * @returns {{ok: boolean, code?: string, classified?: object[], outside?: string[], protected?: string[]}}
 */
export function classifyDiff(files) {
  const classified = [];
  const outside = [];
  const protectedHits = [];
  for (const path of files) {
    // Une surface protégée est testée en premier : `src/components/` ne doit pas pouvoir
    // entrer par une règle plus permissive ajoutée un jour au-dessus.
    if (prefixOf(path, PROTECTED_DIFF_PREFIXES)) {
      protectedHits.push(path);
      continue;
    }
    const prefix = prefixOf(path, ALLOWED_DIFF_PREFIXES);
    if (!prefix) {
      outside.push(path);
      continue;
    }
    classified.push({ path, area: prefix });
  }
  if (protectedHits.length > 0) {
    return refuse(DOSSIER_REFUSAL_CODES.DIFF_PROTECTED, { protected: protectedHits.sort() });
  }
  if (outside.length > 0) {
    return refuse(DOSSIER_REFUSAL_CODES.DIFF_OUTSIDE_SCOPE, { outside: outside.sort() });
  }
  return { ok: true, classified, outside: [], protected: [] };
}

/**
 * Vérifie qu'une lecture legacy d'une source est bien un repli.
 *
 * La règle est positionnelle et volontairement stricte : `SUPABASE_SECRET_KEYS` doit être lu
 * **avant** `SUPABASE_SERVICE_ROLE_KEY`. Une lecture directe — même commentée comme
 * « transitoire » — laisserait un endpoint sans credential le jour où la clé nommée manque,
 * et c'est précisément ce que la migration doit empêcher.
 *
 * @param {string} source Contenu de la source.
 * @returns {{ok: boolean, code?: string, detail?: string, hasNamedKey: boolean}}
 */
export function residualReadIsFallback(source) {
  const namedAt = source.indexOf('SUPABASE_SECRET_KEYS');
  const legacyAt = source.indexOf('SUPABASE_SERVICE_ROLE_KEY');
  if (legacyAt === -1) return { ok: true, hasNamedKey: namedAt !== -1, residual: false };
  if (namedAt === -1) {
    return {
      ok: false,
      code: DOSSIER_REFUSAL_CODES.RESIDUAL_NOT_FALLBACK,
      detail: 'LEGACY_READ_WITHOUT_NAMED_KEY',
      hasNamedKey: false,
      residual: true,
    };
  }
  if (namedAt > legacyAt) {
    return {
      ok: false,
      code: DOSSIER_REFUSAL_CODES.RESIDUAL_NOT_FALLBACK,
      detail: 'LEGACY_READ_BEFORE_NAMED_KEY',
      hasNamedKey: true,
      residual: true,
    };
  }
  return { ok: true, hasNamedKey: true, residual: true };
}

/**
 * Inventaire des consommateurs de clé, mesuré de façon transitive.
 *
 * Une fonction « consomme » une clé de trois façons possibles, et les trois sont distinctes :
 *  - elle importe le helper partagé qui lit la clé nommée (`NAMED_KEY_VIA_SHARED`) ;
 *  - elle lit la clé nommée dans sa propre source (`NAMED_KEY_INLINE`) ;
 *  - elle n'utilise qu'une garde `apikey` (`_shared/auth.ts`), sans jamais résoudre de clé de
 *    service (`GUARD_ONLY`) : c'est un consommateur de *clé API*, pas de clé de service, et
 *    confondre les deux ferait croire à une dépendance qui n'existe pas.
 *
 * Une source qui lit la clé legacy sans que ce soit un repli arrête le dossier : c'est un
 * consommateur réel que la révocation casserait, et il n'est pas dans l'inventaire que
 * prétend fournir le dossier.
 *
 * @param {string[]} names Fonctions du périmètre.
 * @param {object} [io] Injection de lecture de fichiers pour les tests.
 */
export function inventoryConsumers(names, io = {}) {
  const readFile = io.readFile ?? ((p) => readFileSync(p, 'utf8'));
  const inRepo = [];
  const residual = [];
  const unknown = [];

  // Le module partagé est mesuré une fois : sa lecture conditionne 13 fonctions.
  let sharedReadsNamedKey = false;
  let sharedHasResidual = false;
  try {
    const shared = readFile(join(FUNCTIONS_DIR, SHARED_SERVICE_KEY_MODULE));
    const verdict = residualReadIsFallback(shared);
    if (!verdict.ok) {
      return refuse(DOSSIER_REFUSAL_CODES.RESIDUAL_NOT_FALLBACK, {
        function: SHARED_SERVICE_KEY_MODULE,
        detail: verdict.detail,
      });
    }
    sharedReadsNamedKey = verdict.hasNamedKey;
    sharedHasResidual = Boolean(verdict.residual);
  } catch {
    // Le module partagé absent n'invalide pas l'inventaire : il retire seulement la
    // consommation transitive, que le test de cohérence ci-dessous signalera.
    sharedReadsNamedKey = false;
  }

  for (const name of names) {
    let source;
    try {
      source = readFile(join(FUNCTIONS_DIR, name, 'index.ts'));
    } catch {
      unknown.push({ name, detail: 'SOURCE_ABSENT_FROM_REPO' });
      continue;
    }

    const verdict = residualReadIsFallback(source);
    if (!verdict.ok) {
      return refuse(DOSSIER_REFUSAL_CODES.RESIDUAL_NOT_FALLBACK, {
        function: name,
        detail: verdict.detail,
      });
    }
    const declared = RESIDUAL_LEGACY_READS.find((r) => r.function === name) ?? null;

    const importsShared = source.includes(SHARED_SERVICE_KEY_MODULE);
    const usesGuard = /_shared\/auth\.ts/.test(source);
    let kind;
    if (importsShared) kind = KEY_CONSUMER_KINDS.NAMED_KEY_VIA_SHARED;
    else if (verdict.hasNamedKey) kind = KEY_CONSUMER_KINDS.NAMED_KEY_INLINE;
    else if (usesGuard) kind = KEY_CONSUMER_KINDS.GUARD_ONLY;
    else kind = KEY_CONSUMER_KINDS.NO_KEY_READ;
    // Une lecture legacy inline dans une source doit être déclarée ET être un repli.
    if (verdict.residual) {
      if (!declared) {
        return refuse(DOSSIER_REFUSAL_CODES.RESIDUAL_UNKNOWN, { function: name });
      }
      residual.push({
        name,
        reason: declared.reason,
        note: declared.note,
        provenFallback: true,
      });
    }

    inRepo.push({
      name,
      kind,
      readsNamedKey: kind === KEY_CONSUMER_KINDS.NAMED_KEY_VIA_SHARED
        ? sharedReadsNamedKey
        : verdict.hasNamedKey,
      importsSharedServiceKey: importsShared,
      hasLegacyFallback: Boolean(verdict.residual)
        || (importsShared && sharedHasResidual),
    });
  }

  // Le module partagé est une lecture en soi : il reste dans l'inventaire même s'il n'est
  // importé par personne, parce que sa présence est ce qui rend le repli possible.
  if (sharedHasResidual) {
    const declaredShared = RESIDUAL_LEGACY_READS.find((r) => r.function === SHARED_SERVICE_KEY_MODULE);
    if (!declaredShared) {
      return refuse(DOSSIER_REFUSAL_CODES.RESIDUAL_UNKNOWN, { function: SHARED_SERVICE_KEY_MODULE });
    }
    residual.push({
      name: SHARED_SERVICE_KEY_MODULE,
      reason: declaredShared.reason,
      note: declaredShared.note,
      provenFallback: true,
    });
  }

  // Toute lecture legacy déclarée doit exister pour de vrai : une déclaration qui survit à la
  // suppression du code ferait croire à une protection qui n'est plus là.
  const measuredResidualNames = new Set(residual.map((r) => r.name));
  const declaredButNotResidual = RESIDUAL_LEGACY_READS
    .map((r) => r.function)
    .filter((n) => n === SHARED_SERVICE_KEY_MODULE || names.includes(n))
    .filter((n) => !measuredResidualNames.has(n));
  if (declaredButNotResidual.length > 0) {
    return refuse(DOSSIER_REFUSAL_CODES.MANIFEST_INCONSISTENT, {
      detail: 'DECLARED_RESIDUAL_ABSENT',
      functions: declaredButNotResidual,
    });
  }

  return { ok: true, inRepo, residual, unknown };
}

/**
 * Preuves de migration par lot, dérivées des états du registre.
 *
 * Un lot n'est « prouvé » que si toutes les fonctions qu'il contient ont un état explicite.
 * Il n'y a ici aucun compteur inventé : chaque nombre est un `filter().length` sur le registre.
 */
export function migrationBatches(manifest) {
  const fns = manifest.functions;
  const by = (state) => fns.filter((f) => f.deployState === state);
  return {
    deliveredInRepo: [
      { batch: 'edge-functions-named-key', state: 'CODE_PRESENT', count: by('DEPLOYED').length + by('PENDING_DEPLOY').length + by('PENDING_KEY_ONLY_PATCH').length + by('PENDING_COORDINATED_LOT').length },
      { batch: 'netlify-key-source', state: 'CODE_PRESENT', count: null, note: 'mesuré par le diff, pas par le registre des Edge Functions' },
      { batch: 'ingest-hmac-separation', state: 'CODE_PRESENT_NOT_DEPLOYED', count: null, note: 'INGEST_HMAC_SECRET préparé, non déployé (voir runbook §7.1)' },
      { batch: 'frontend-publishable-apikey', state: 'CODE_PRESENT', count: null },
    ],
    pendingDeploy: by('PENDING_DEPLOY').map((f) => ({ name: displayName(f.name), prodVersion: f.prodVersion })),
    pendingKeyOnlyPatch: by('PENDING_KEY_ONLY_PATCH').map((f) => ({ name: displayName(f.name), prodVersion: f.prodVersion })),
    pendingCoordinatedLot: by('PENDING_COORDINATED_LOT').map((f) => ({ name: displayName(f.name), prodVersion: f.prodVersion })),
  };
}

/**
 * Opérations restantes, chacune attribuée.
 *
 * Les attributions sont **dérivées de l'état**, pas déclarées à côté : un déploiement
 * Supabase est toujours `chatgpt` (mandat : « Déploiements Supabase = ChatGPT en session
 * interactive uniquement »), une correction de code ou une preuve est toujours `cursor`.
 * Elles restent modifiables par `overrides` pour le jour où le mandat change, mais un acteur
 * inconnu est un refus, jamais une valeur par défaut silencieuse.
 */
export function remainingOperations(manifest, consumers, overrides = {}) {
  const ops = [];
  const add = (id, label, actor, detail) => {
    ops.push({
      id,
      label,
      actor: overrides[id] ?? actor,
      detail,
    });
  };

  for (const f of manifest.functions) {
    if (f.deployState === 'PENDING_DEPLOY') {
      add(`deploy:${f.name}`, `Déployer ${displayName(f.name)}`, ACTORS.CHATGPT, 'Edge Function Supabase, session interactive');
    }
    if (f.deployState === 'PENDING_KEY_ONLY_PATCH') {
      add(`patch:${f.name}`, `Appliquer le patch clé-seule sur ${displayName(f.name)}`, ACTORS.CHATGPT, 'bundle prod sauvegardé puis patché, drift métier exclu');
    }
    if (f.deployState === 'PENDING_COORDINATED_LOT') {
      add(`deploy-lot:${f.name}`, `Déployer ${displayName(f.name)} (lot coordonné)`, ACTORS.CHATGPT, 'vérifier_jwt et garde apikey basculés ensemble');
    }
  }

  for (const entry of manifest.outOfPerimeter ?? []) {
    if (entry.blocksRevocation !== true) continue;
    if (entry.reason === 'SOURCE_ABSENT_FROM_REPO') {
      add(
        `reinstate:${entry.name}`,
        `Réintégrer la source absente de ${displayName(entry.name)}`,
        ACTORS.CHATGPT,
        'lecture privilégiée du bundle prod nécessaire : rien ne peut être recréé depuis le dépôt',
      );
    } else if (entry.reason === 'SOURCE_REINTEGRATED_PENDING_DEPLOY') {
      add(
        `deploy-orphan:${entry.name}`,
        `Déployer ${displayName(entry.name)} réintégrée`,
        ACTORS.CHATGPT,
        'source vérifiée dans le dépôt, version prod encore en lecture legacy',
      );
    } else if (entry.reason === 'SOURCE_PRESENT_LEGACY_READ_PENDING_MIGRATION') {
      // Deux opérations distinctes, et c'est le point : la source est **là**, mais elle lit
      // encore la clé legacy. Il n'y a plus rien à récupérer chez le fournisseur ; il reste
      // un patch à écrire (Cursor) puis à déployer (ChatGPT). Les fondre en une ligne
      // « déployer » laisserait croire qu'un déploiement suffit à migrer.
      add(
        `patch-orphan:${entry.name}`,
        `Écrire le patch clé nommée de ${displayName(entry.name)}`,
        ACTORS.CURSOR,
        'source récupérée et vérifiée à l\'octet près : la lecture directe de SUPABASE_SERVICE_ROLE_KEY est à remplacer',
      );
      add(
        `deploy-orphan:${entry.name}`,
        `Déployer ${displayName(entry.name)} après patch clé`,
        ACTORS.CHATGPT,
        'déploiement Supabase en session interactive, bundle prod sauvegardé au préalable',
      );
    } else if (entry.reason === 'PROD_DRIFT_PENDING_DEPLOY') {
      add(
        `drift:${entry.name}`,
        `Réconcilier le drift de ${displayName(entry.name)}`,
        ACTORS.CURSOR,
        'source du dépôt et octets déployés diffèrent : diagnostic à faire, déploiement ensuite côté ChatGPT',
      );
    }
  }

  if (consumers?.residual?.length > 0) {
    add(
      'remove-legacy-fallback',
      'Retirer le repli legacy des deux fonctions OIDC',
      ACTORS.CURSOR,
      'possible seulement APRÈS confirmation que la clé nommée est la source effective en prod',
    );
  }

  add('rollback-evidence', 'Produire l\'évidence de rollback par fonction (readback fournisseur + attestation signée)', ACTORS.CHATGPT, 'capture fournisseur et contrôle indépendant ; aucune capture synthétique ne vaut');
  add('restore-drill', 'Exercer une restauration sur projet jetable dédié', ACTORS.CHATGPT, 'coût et conditions à arbitrer par le propriétaire ; aucun projet CGP, aucune production');
  add('revoke-legacy-keys', 'Révoquer anon et service_role puis faire pivoter le JWT secret', ACTORS.CHATGPT, 'dernier, seulement quand rollbackReady = 16/16 et revocationAllowed = true');

  return ops;
}

/**
 * Refuse toute opération dont l'acteur n'est pas nommé.
 *
 * @param {object[]} ops
 * @returns {{ok: boolean, code?: string, unattributed?: string[], unknownActor?: string[]}}
 */
export function assertAttribution(ops) {
  const known = new Set(Object.values(ACTORS));
  const unattributed = ops.filter((o) => !o.actor).map((o) => o.id);
  const unknownActor = ops.filter((o) => o.actor && !known.has(o.actor)).map((o) => o.id);
  if (unattributed.length > 0) {
    return refuse(DOSSIER_REFUSAL_CODES.WORK_UNATTRIBUTED, { unattributed });
  }
  if (unknownActor.length > 0) {
    return refuse(DOSSIER_REFUSAL_CODES.ACTOR_UNKNOWN, { unknownActor });
  }
  return { ok: true };
}

/** Cherche une valeur secrète dans un texte. Ne dit jamais laquelle : seulement le motif. */
export function findSecretShaped(text) {
  const hits = [];
  for (const { code, re } of SECRET_PATTERNS) {
    if (re.test(text)) hits.push(code);
  }
  return hits;
}

/** Compte les fonctions hors périmètre par motif de blocage, bloquantes et non bloquantes. */
export function outOfPerimeterByReason(manifest) {
  const counts = {};
  for (const entry of manifest.outOfPerimeter ?? []) {
    const key = entry.reason ?? 'UNKNOWN_REASON';
    counts[key] = counts[key] ?? { blocking: 0, nonBlocking: 0 };
    if (entry.blocksRevocation === true) counts[key].blocking += 1;
    else counts[key].nonBlocking += 1;
  }
  return counts;
}

/**
 * Construit le dossier complet.
 *
 * @param {object} options
 * @param {object} [options.manifest] Registre machine (calculé si omis).
 * @param {string[]|null} [options.changedFiles] Fichiers du diff ; `null` = non mesuré.
 * @param {{ok: boolean, code?: string}} [options.diff] Résultat brut de `readChangedFiles`.
 * @param {object} [options.io] Injection de lecture de fichiers pour les tests.
 * @param {Record<string,string>} [options.actorOverrides]
 */
export function buildClosureDossier(options = {}) {
  const manifest = options.manifest ?? buildManifest(() => undefined);
  const refusals = [];

  // 1. Diff isolé.
  let diff;
  if (options.diff && options.diff.ok === false) {
    return { ok: false, code: options.diff.code, detail: options.diff.detail ?? null };
  }
  const files = options.changedFiles
    ?? (options.diff?.ok ? options.diff.files : null);
  if (files === null || files === undefined) {
    diff = { measured: false, base: options.diff?.base ?? null, counts: null };
  } else {
    const classification = classifyDiff(files);
    if (!classification.ok) return classification;
    const areas = {};
    for (const c of classification.classified) areas[c.area] = (areas[c.area] ?? 0) + 1;
    diff = {
      measured: true,
      base: options.diff?.base ?? null,
      counts: { files: classification.classified.length, areas },
      files: classification.classified.map((c) => c.path).sort(),
      protectedSurfacesTouched: [],
    };
  }

  // 2. Inventaire des consommateurs.
  const names = manifest.functions.map((f) => f.name);
  const consumers = inventoryConsumers(names, options.io);
  if (!consumers.ok) return consumers;

  // 3. Opérations restantes, attribuées.
  const ops = remainingOperations(manifest, consumers, options.actorOverrides ?? {});
  const attribution = assertAttribution(ops);
  if (!attribution.ok) return attribution;

  // 4. Cohérence des bloqueurs : aucun ne doit être perdu en route.
  //
  // Le motif `USES_DB_URL_NOT_SERVICE_ROLE` ne bloque plus la révocation : il n'apparaît donc
  // jamais dans les opérations, et l'exempter ici est correct. `NO_SERVICE_KEY_READ` non plus,
  // par définition. Tout autre motif bloquant doit avoir produit au moins une opération.
  const blocking = (manifest.outOfPerimeter ?? []).filter((f) => f.blocksRevocation === true);
  const covered = new Set(
    ops.filter((o) => o.id.includes(':')).map((o) => o.id.split(/:(.+)/)[1]),
  );
  const NON_OPERATION_REASONS = new Set(['USES_DB_URL_NOT_SERVICE_ROLE', 'NO_SERVICE_KEY_READ']);
  const dropped = blocking
    .filter((b) => !NON_OPERATION_REASONS.has(b.reason))
    .filter((b) => !covered.has(b.name))
    .map((b) => displayName(b.name));
  if (dropped.length > 0) {
    return refuse(DOSSIER_REFUSAL_CODES.BLOCKER_DROPPED, { dropped });
  }

  const counts = {
    perimeter: manifest.counts.initialPerimeter,
    deployed: manifest.counts.deployed,
    pendingDeploy: manifest.counts.pendingDeploy,
    pendingKeyOnlyPatch: manifest.counts.pendingKeyOnlyPatch,
    pendingCoordinatedLot: manifest.counts.pendingCoordinatedLot,
    revocationBlockers: manifest.counts.revocationBlockers,
    rollbackReady: manifest.counts.rollbackReady,
    revocationAllowed: manifest.revocationAllowed === true,
    remainingOperations: ops.length,
  };

  // 5. Aucune revendication de révocation avec des bloqueurs.
  if (counts.revocationAllowed && counts.revocationBlockers !== 0) {
    return refuse(DOSSIER_REFUSAL_CODES.REVOCATION_CLAIM, {
      revocationBlockers: counts.revocationBlockers,
    });
  }

  const dossier = {
    schema: DOSSIER_SCHEMA,
    scope: 'security-key-migration-closure',
    diff,
    consumers: {
      inRepo: consumers.inRepo.map((c) => ({ ...c, name: displayName(c.name) })),
      residualLegacyReads: consumers.residual.map((r) => ({ ...r, name: displayName(r.name) })),
      // Mesuré : parmi les 16 du périmètre, combien n'ont aucune source dans le dépôt.
      // C'est zéro aujourd'hui, et l'écrire zéro est le point : le déficit de source est
      // entièrement hors périmètre, pas dedans.
      perimeterSourcesAbsentFromRepo: consumers.unknown.map((u) => ({ ...u, name: displayName(u.name) })),
      // Déclaratif : le registre affirme que ces fonctions hors périmètre lisent la clé
      // legacy sans source récupérable. Deux provenances distinctes, jamais additionnées
      // sous un même nom — c'est ainsi qu'un dossier enjolive un chiffre sans le vouloir.
      outOfPerimeterByReason: outOfPerimeterByReason(manifest),
    },
    migration: migrationBatches(manifest),
    /**
     * Trois états de source, **jamais additionnés**. Le contrôle du 30/11 a relevé qu'un
     * registre laissait « source absente » sur dix sources pourtant versionnées : le dossier
     * dérivé propageait donc un état obsolète et faisait croire à une récupération à refaire.
     */
    sourceStates: {
      counts: manifest.counts.outOfPerimeterBySourceState ?? null,
      recoveredButUnproven: manifest.counts.recoveredButUnproven ?? null,
      recovered: (manifest.outOfPerimeter ?? [])
        .filter((x) => x.recoveredSource)
        .map((x) => ({
          name: displayName(x.name),
          reason: x.reason,
          provenance: x.recoveredSource.provenance ?? null,
          keyReadInSource: x.recoveredSource.keyReadInSource ?? null,
          prodVersion: x.prodVersion,
          blocksRevocation: x.blocksRevocation === true,
        })),
    },
    counts,
    operations: ops,
    ownership: {
      [ACTORS.CURSOR]: ops.filter((o) => o.actor === ACTORS.CURSOR).map((o) => o.id),
      [ACTORS.CHATGPT]: ops.filter((o) => o.actor === ACTORS.CHATGPT).map((o) => o.id),
    },
    verdict: {
      // Le verdict ne peut pas être « clos » tant qu'un bloqueur existe : c'est la seule
      // lecture autorisée de ce fichier.
      state: counts.revocationBlockers === 0 ? 'CLOSED' : 'OPEN_BLOCKERS',
      revocationAllowed: counts.revocationAllowed,
      reasons: counts.revocationBlockers === 0
        ? []
        : ['REVOCATION_BLOCKERS_PRESENT', 'ROLLBACK_NOT_READY'],
    },
  };

  const serialized = JSON.stringify(dossier);
  const secretHits = findSecretShaped(serialized);
  if (secretHits.length > 0) {
    return refuse(DOSSIER_REFUSAL_CODES.SECRET_SHAPED, { patterns: secretHits });
  }

  return { ok: true, dossier };
}

/** Rend le dossier en markdown, sans jamais imprimer un nom atypique en clair. */
export function formatClosureDossier(dossier) {
  const c = dossier.counts;
  const lines = [];
  lines.push('# Dossier de clôture sécurité — migration des clés Supabase');
  lines.push('');
  lines.push(`Schéma : \`${dossier.schema}\` — produit par \`scripts/security/securityClosureDossier.mjs\`.`);
  lines.push('Constat, **jamais** une autorisation : aucun déploiement, aucune fusion, aucune révocation.');
  lines.push('');
  lines.push('## 1. Verdict');
  lines.push('');
  lines.push(`- État : **${dossier.verdict.state}**`);
  lines.push(`- Révocation autorisée : **${dossier.verdict.revocationAllowed}** (${c.revocationBlockers} bloqueur(s))`);
  lines.push(`- Rollback prêt : **${c.rollbackReady}/${c.perimeter}**`);
  lines.push(`- Périmètre : ${c.deployed} déployée(s) + ${c.pendingDeploy} restante(s) + ${c.pendingKeyOnlyPatch} patch clé-seule + ${c.pendingCoordinatedLot} lot coordonné = ${c.perimeter}`);
  lines.push('');
  if (dossier.verdict.reasons.length > 0) {
    lines.push(`Motifs : ${dossier.verdict.reasons.join(', ')}`);
    lines.push('');
  }

  lines.push('## 2. Diff isolé');
  lines.push('');
  if (!dossier.diff.measured) {
    lines.push('**Non mesuré** dans ce contexte (aucune référence de base fournie).');
  } else {
    lines.push(`Base : \`${dossier.diff.base}\` — ${dossier.diff.counts.files} fichier(s).`);
    lines.push('');
    for (const [area, n] of Object.entries(dossier.diff.counts.areas).sort()) {
      lines.push(`- \`${area}\` : ${n}`);
    }
    lines.push('');
    lines.push(`Surfaces protégées touchées : ${dossier.diff.protectedSurfacesTouched.length === 0 ? '**aucune**' : dossier.diff.protectedSurfacesTouched.join(', ')}`);
    lines.push('');
    if (dossier.diff.files.length > 0) {
      lines.push('<details><summary>Fichiers</summary>');
      lines.push('');
      for (const f of dossier.diff.files) lines.push(`- \`${f}\``);
      lines.push('');
      lines.push('</details>');
    }
  }
  lines.push('');

  lines.push('## 3. Consommateurs de clé');
  lines.push('');
  lines.push(`Sources dans le dépôt : ${dossier.consumers.inRepo.length}.`);
  lines.push('');
  lines.push('| Fonction | Mode | Clé nommée | Repli legacy |');
  lines.push('|---|---|---|---|');
  for (const f of dossier.consumers.inRepo) {
    lines.push(`| \`${f.name}\` | ${f.kind} | ${f.readsNamedKey ? 'oui' : '**non**'} | ${f.hasLegacyFallback ? 'oui (repli prouvé)' : 'non'} |`);
  }
  lines.push('');
  const guardOnly = dossier.consumers.inRepo.filter((f) => f.kind === KEY_CONSUMER_KINDS.GUARD_ONLY);
  if (guardOnly.length > 0) {
    lines.push(`\`GUARD_ONLY\` = la fonction n'utilise qu'une garde \`apikey\` (\`_shared/auth.ts\`) : elle ne `
      + `résout aucune clé de service. Les confondre avec des consommateurs de clé de service ferait `
      + `croire à une dépendance qui n'existe pas (${guardOnly.map((f) => `\`${f.name}\``).join(', ')}).`);
    lines.push('');
  }
  if (dossier.consumers.residualLegacyReads.length > 0) {
    lines.push('Lectures legacy subsistantes, chacune **prouvée repli** (la clé nommée est lue avant) :');
    lines.push('');
    for (const r of dossier.consumers.residualLegacyReads) {
      lines.push(`- \`${r.name}\` — ${r.reason} : ${r.note}`);
    }
    lines.push('');
  }
  if (dossier.consumers.perimeterSourcesAbsentFromRepo.length > 0) {
    lines.push(`Sources absentes du dépôt **dans le périmètre** : ${dossier.consumers.perimeterSourcesAbsentFromRepo.length} (voir §5, elles bloquent la révocation).`);
    lines.push('');
  }
  const reasons = Object.entries(dossier.consumers.outOfPerimeterByReason).sort();
  if (reasons.length > 0) {
    lines.push('Hors périmètre, par motif (registre) :');
    lines.push('');
    lines.push('| Motif | Bloquantes | Non bloquantes |');
    lines.push('|---|---|---|');
    for (const [reason, c] of reasons) {
      lines.push(`| \`${reason}\` | ${c.blocking} | ${c.nonBlocking} |`);
    }
    lines.push('');
    lines.push('Les deux familles ne s additionnent pas : le périmètre est mesuré sur les sources, le hors-périmètre est déclaré par le registre. Un total unique mélangerait une mesure et une déclaration.');
    lines.push('');
  }

  // Trois états de source, séparés. Une source récupérée mais non migrée n'est ni « absente »
  // ni « migrée » : la fondre dans l'un des deux ferait soit refaire une récupération inutile,
  // soit croire la révocation possible.
  const ss = dossier.sourceStates;
  if (ss && ss.counts) {
    lines.push('### 3.1. État des sources hors périmètre (trois états, jamais additionnés)');
    lines.push('');
    lines.push('| État | Nombre | Ce que cela veut dire |');
    lines.push('|---|---|---|');
    lines.push(`| Sources absentes du dépôt | ${ss.counts.absent} | récupération fournisseur requise, rien n'est patchable ici |`);
    lines.push(`| Sources présentes, lecture legacy | ${ss.counts.presentLegacy} | versionnées à l octet près, **patch clé à écrire** puis à déployer |`);
    lines.push(`| Sources présentes et patchées | ${ss.counts.reintegrated} | patch écrit, déploiement ChatGPT restant |`);
    lines.push('');
    lines.push(`Récupérations revendiquées dont la provenance ne se vérifie pas : **${ss.recoveredButUnproven}**`
      + ' (doit être zéro ; le générateur refuse le dossier dans le cas contraire).');
    lines.push('');
    if (ss.recovered.length > 0) {
      lines.push('| Source récupérée | Version prod | Lecture mesurée | Bloque la révocation |');
      lines.push('|---|---|---|---|');
      for (const r of ss.recovered) {
        lines.push(`| \`${r.name}\` | v${r.prodVersion} | \`${r.keyReadInSource}\` | ${r.blocksRevocation ? '**oui**' : 'non'} |`);
      }
      lines.push('');
      lines.push('Une source récupérée n est **pas** une source migrée : ces lignes restent bloquantes tant que le patch clé n est pas déployé et prouvé.');
      lines.push('');
    }
  }

  lines.push('## 4. Preuves de migration par lot');
  lines.push('');
  lines.push('| Lot | État |');
  lines.push('|---|---|');
  for (const b of dossier.migration.deliveredInRepo) {
    lines.push(`| ${b.batch} | ${b.state} |`);
  }
  lines.push('');
  lines.push(`- Restant à déployer : ${dossier.migration.pendingDeploy.map((f) => `\`${f.name}\``).join(', ') || 'aucune'}`);
  lines.push(`- Patch clé-seule : ${dossier.migration.pendingKeyOnlyPatch.map((f) => `\`${f.name}\` v${f.prodVersion}`).join(', ') || 'aucun'}`);
  lines.push(`- Lot coordonné : ${dossier.migration.pendingCoordinatedLot.map((f) => `\`${f.name}\``).join(', ') || 'aucun'}`);
  lines.push('');

  lines.push('## 5. Opérations restantes, attribuées');
  lines.push('');
  lines.push('| Acteur | Opération | Détail |');
  lines.push('|---|---|---|');
  for (const o of dossier.operations) {
    lines.push(`| ${ACTOR_LABELS[o.actor]} | ${o.label} | ${o.detail} |`);
  }
  lines.push('');
  lines.push(`Total : ${dossier.ownership[ACTORS.CURSOR].length} côté Cursor, ${dossier.ownership[ACTORS.CHATGPT].length} côté ChatGPT.`);
  lines.push('');
  lines.push('Aucune opération sans acteur : le générateur refuse le dossier si une seule ligne n est pas attribuée.');
  lines.push('');
  return lines.join('\n');
}

/** Vérifie les propriétés seules, sans exiger de diff. Utilisé par `--check`. */
export function validateClosureDossier(options = {}) {
  const built = buildClosureDossier({ ...options, changedFiles: options.changedFiles ?? null });
  if (!built.ok) return built;
  const c = built.dossier.counts;
  const errors = [];
  if (c.revocationAllowed && c.revocationBlockers !== 0) errors.push('REVOCATION_CLAIM_WITH_BLOCKERS');
  if (built.dossier.operations.some((o) => !o.actor)) errors.push('UNATTRIBUTED_OPERATION');
  if (findSecretShaped(JSON.stringify(built.dossier)).length > 0) errors.push('SECRET_SHAPED_VALUE');
  return errors.length === 0
    ? { ok: true, dossier: built.dossier }
    : refuse(errors[0], { errors });
}

function argValue(argv, flag) {
  const i = argv.indexOf(flag);
  return i === -1 ? null : argv[i + 1] ?? null;
}

function main(argv) {
  const base = argValue(argv, '--base');
  const checkOnly = argv.includes('--check');
  const wantJson = argv.includes('--json');
  const out = argValue(argv, '--out');

  const diff = base ? readChangedFiles({ base }) : null;
  if (diff && diff.ok === false) {
    console.error(`${diff.code}: ${diff.detail ?? ''}`);
    console.error('Indice : le clone est probablement en profondeur 1 ; récupérer la référence de base.');
    return 2;
  }

  const built = buildClosureDossier({ diff: diff ?? undefined, changedFiles: diff?.ok ? diff.files : null });
  if (!built.ok) {
    console.error(`${built.code}${built.detail ? `: ${built.detail}` : ''}`);
    if (built.unattributed) console.error(`opérations sans acteur : ${built.unattributed.join(', ')}`);
    if (built.outside) console.error(`hors périmètre : ${built.outside.join(', ')}`);
    if (built.protected) console.error(`surfaces protégées : ${built.protected.join(', ')}`);
    if (built.dropped) console.error(`bloqueurs perdus : ${built.dropped.join(', ')}`);
    return 1;
  }

  const dossier = built.dossier;
  if (checkOnly) {
    console.log(`Dossier conforme : ${dossier.counts.revocationBlockers} bloqueur(s), `
      + `${dossier.operations.length} opération(s) attribuée(s), `
      + `verdict ${dossier.verdict.state} (revocationAllowed=${dossier.counts.revocationAllowed}).`);
    console.log(`Lectures legacy résiduelles prouvées repli : ${dossier.consumers.residualLegacyReads.length}.`);
    if (dossier.diff.measured) {
      console.log(`Diff isolé : ${dossier.diff.counts.files} fichier(s), aucune surface protégée touchée.`);
    }
    return 0;
  }

  if (wantJson) {
    const text = `${JSON.stringify(dossier, null, 2)}\n`;
    if (out) {
      // Écriture explicite seulement : un dossier de sécurité ne se dépose pas tout seul
      // dans le dépôt, sinon il redevient un document que personne ne recalcule.
      writeFileSync(resolve(out), text);
      console.log(`Dossier JSON écrit : ${out}`);
      return dossier.verdict.state === 'CLOSED' ? 0 : 1;
    }
    process.stdout.write(text);
    return dossier.verdict.state === 'CLOSED' ? 0 : 1;
  }

  const md = formatClosureDossier(dossier);
  console.log(md);
  if (out) {
    writeFileSync(resolve(out), `${md}\n`);
    console.log(`\nDossier écrit : ${out}`);
  }
  // Code 1 tant que des bloqueurs existent : le vert de CI ne doit pas se lire « terminé ».
  return dossier.verdict.state === 'CLOSED' ? 0 : 1;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  process.exit(main(process.argv.slice(2)));
}
