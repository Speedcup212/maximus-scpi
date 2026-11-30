/**
 * Ordre de déploiement des 14 fonctions dépendant de `_shared/serviceKey.ts`.
 *
 * ## Ce que ce module est, et ce qu'il n'est pas
 *
 * Le mandat #459 du 30/11 05:52Z demande de « préparer l'ordre de déploiement des 14
 * fonctions avec dépendance `_shared/serviceKey.ts`, préconditions, versions et rollback
 * exact, sans nouvelle récupération ni déploiement ». C'est un **plan dérivé**, pas une
 * autorisation : ce module n'émet aucun appel réseau, ne déploie rien, ne choisit aucune
 * version et ne décide d'aucun feu vert.
 *
 * Un ordre recopié à la main est une opinion : il périme dès qu'une source bouge, et il ne
 * dit jamais *pourquoi* telle fonction passe avant telle autre — donc personne ne peut
 * contester un ordre faux. Ici l'ordre est **calculé** depuis des faits mesurables :
 *
 *   1. **La forme de lecture de la clé** (`inline` / `env_only` / `dedicated`) vient de la
 *      provenance de récupération, jamais d'une relecture du code.
 *   2. **La garde fail-closed** est mesurée dans la source. `readServiceKey` rend `''` quand
 *      aucune clé n'existe ; sans test explicite, l'appelant construit un client sans clé.
 *      Une fonction sans garde n'est pas « déjà fermée » : elle échoue à l'appel, pas au
 *      démarrage, donc son test négatif **ne peut pas** démontrer le fail-closed. Elle passe
 *      donc **après** celles qui le démontrent : la présence de la clé est déjà établie.
 *   3. **Le rayon d'écriture** est compté dans la source : une fonction qui écrit dans
 *      `scpi_indicator_history`, `scpi_crash_test_status` ou `scpi_indicators` peut faire
 *      varier le compteur 69/69 PASS_100, donc elle passe **après** celles qui n'écrivent pas.
 *   4. **La précondition de rollback** dépend de ce qui est réellement prouvé : les 10
 *      sources récupérées ont une identité pré-migration scellée
 *      (`orphanSourceRecoveryExpected.json`), les 4 workers réintégrés **n'en ont pas**.
 *   5. **`verify_jwt` ne se déduit pas du contenu** : c'est un champ de configuration, et un
 *      déploiement qui l'omet retombe sur la valeur par défaut du fournisseur (`true`), donc
 *      change silencieusement la sécurité de la fonction. Une valeur inconnue bloque.
 *
 * ## Les deux affirmations fausses que ce module rend impossibles
 *
 *   - « les 14 sont dans le même état » — non. Les fondre ferait passer un rollback
 *     inexistant pour un rollback disponible.
 *   - « la dépendance partagée est identique donc le bundle est restaurable » — non.
 *     `_shared/serviceKey.ts` est une dépendance **transitive** : le registre ne porte aucune
 *     empreinte du bundle pré-migration des 4 workers. Un déploiement réussi ne rend donc pas
 *     ces 4 restaurables, et la révocation de la clé legacy resterait impossible.
 *
 * Usage :
 *   node scripts/security/keyMigrationDeployOrder.mjs            # plan lisible
 *   node scripts/security/keyMigrationDeployOrder.mjs --json     # plan machine + paliers
 *   node scripts/security/keyMigrationDeployOrder.mjs --check    # cohérence, code 1 si bloqué
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

import { REPO_ROOT, FUNCTIONS_DIR, buildManifest } from './edgeFunctionDeploymentManifest.mjs';

export const DEPLOY_ORDER_SCHEMA = 'key-migration-deploy-order-v1';

/** Le fournisseur incrémente la version d'exactement 1 à chaque déploiement. */
export const VERSION_INCREMENT = 1;

/** Codes de refus. Chacun nomme un défaut distinct : un ordre « presque bon » n'existe pas. */
export const ORDER_REFUSALS = Object.freeze({
  LEDGER_UNREADABLE: 'ORDER_LEDGER_UNREADABLE',
  SOURCE_ABSENT: 'ORDER_SOURCE_ABSENT',
  SHARED_HELPER_NOT_IMPORTED: 'ORDER_SHARED_HELPER_NOT_IMPORTED',
  PROD_VERSION_UNKNOWN: 'ORDER_PROD_VERSION_UNKNOWN',
  VERIFY_JWT_UNKNOWN: 'ORDER_VERIFY_JWT_UNKNOWN',
  CAPTURED_ARTIFACT_DISAGREES: 'ORDER_CAPTURED_ARTIFACT_DISAGREES_WITH_LEDGER',
  ROLLBACK_TARGET_UNPROVEN: 'ORDER_ROLLBACK_TARGET_UNPROVEN',
  SEALED_IDENTITY_DISAGREES: 'ORDER_SEALED_IDENTITY_DISAGREES_WITH_LEDGER',
  ORDER_NOT_TOTAL: 'ORDER_ORDER_NOT_TOTAL',
  ACTOR_NOT_ASSIGNED: 'ORDER_ACTOR_NOT_ASSIGNED',
});

/**
 * Acteurs. Le déploiement Supabase appartient à ChatGPT en session interactive : Cursor
 * prépare et vérifie, ChatGPT exécute. Un troisième acteur serait une étape sans responsable.
 */
export const STEP_ACTORS = Object.freeze({ CURSOR: 'cursor', CHATGPT: 'chatgpt' });

/** Le seul acteur qui déploie. Constante nommée pour qu'un test puisse la viser. */
export const DEPLOY_ACTOR = STEP_ACTORS.CHATGPT;

/** Marqueurs d'une garde fail-closed, mesurés dans la source.
 *
 * La garde est une propriété de la **fonction**, pas du helper partagé : c'est l'appelant qui
 * décide de refuser de servir sans clé. `readServiceKey` ne lève jamais.
 */
export const KEY_GUARD_PATTERNS = Object.freeze([
  /if\s*\(\s*!base\s*\|\|\s*!key\s*\)/,
  /if\s*\(\s*!key\s*\)/,
  /if\s*\(\s*!\s*[A-Z][A-Z0-9_]*\s*\)/,
]);

/**
 * Import du helper partagé, mesuré dans la source.
 *
 * On ne lit **pas** `dependencies` du registre : les entrées hors périmètre n'en portent
 * aucune (le registre ne fige que les versions de production pour elles), donc s'en servir
 * comme critère d'appartenance au lot produirait quatorze faux refus.
 */
export const SHARED_HELPER_IMPORT_PATTERN =
  /from\s+['"]\.\.\/_shared\/serviceKey\.ts['"]/;

/** Motifs de rejet effectif, lus tels quels dans la source. */
export const KEY_GUARD_REJECTION_PATTERNS = Object.freeze([
  /runtime config missing/,
  /Missing SUPABASE_URL/,
  /throw new Error\(['"]Missing/,
]);

/**
 * Tables dont l'écriture peut faire varier le compteur 69/69 PASS_100.
 *
 * Ce ne sont pas des tables « sensibles » : ce sont celles que le crash test strict lit pour
 * décider d'un PASS_100. Une fonction qui y écrit pendant un lot peut donc déplacer un
 * verdict de non-régression indépendamment de la clé.
 */
export const NON_REGRESSION_COUNTER_TABLES = Object.freeze([
  'scpi_indicator_history',
  'scpi_crash_test_status',
  'scpi_indicators',
]);

/** Mesure le rayon d'écriture d'une source : tables publiques, RPC, verbes mutants. */
export function measureWriteSurface(source) {
  const tables = new Set();
  for (const m of source.matchAll(/\.from\(\s*['"]([a-z_][a-z0-9_]*)['"]\s*\)/g)) tables.add(m[1]);

  const written = new Set();
  // Les deux formes coexistent dans le dépôt : `.from(t).update(` (chaînée) et
  // `.from(t)` puis `.update(` plus loin (variable intermédiaire, souvent une ligne dense).
  // Une lecture ne retarde pas un déploiement ; une écriture si, donc on exige le verbe.
  for (const m of source.matchAll(/\.from\(\s*['"]([a-z_][a-z0-9_]*)['"]\s*\)/g)) {
    const window = source.slice(m.index, m.index + 400);
    if (/\.(insert|update|upsert|delete)\s*\(/.test(window)) written.add(m[1]);
  }

  const rpcs = new Set();
  for (const m of source.matchAll(/\.rpc\(\s*['"]([a-z_][a-z0-9_]*)['"]/g)) rpcs.add(m[1]);

  return {
    tablesRead: [...tables].sort(),
    tablesWritten: [...written].sort(),
    rpcs: [...rpcs].sort(),
    touchesNonRegressionCounters: [...tables].some((t) =>
      NON_REGRESSION_COUNTER_TABLES.includes(t),
    ),
  };
}

/** Mesure la garde fail-closed d'une source. */
export function measureKeyGuard(source) {
  const hasExplicitGuard = KEY_GUARD_PATTERNS.some((re) => re.test(source));
  const rejectsWithoutKey = KEY_GUARD_REJECTION_PATTERNS.some((re) => re.test(source));
  return {
    hasExplicitGuard,
    rejectsWithoutKey,
    failClosed: hasExplicitGuard && rejectsWithoutKey,
  };
}

/**
 * Construit le plan. Pur : aucune écriture, aucun réseau, aucune exception.
 *
 * Les refus sont accumulés plutôt que levés, pour qu'un contrôle produise la liste COMPLÈTE
 * des défauts en une passe au lieu du premier.
 */
export function buildDeployOrder(options = {}) {
  const {
    manifest,
    functionsDir = FUNCTIONS_DIR,
    repoRoot = REPO_ROOT,
    sealedIdentityPath = join(repoRoot, 'scripts', 'security', 'orphanSourceRecoveryExpected.json'),
    /**
     * Vérification des octets capturés (`verifyCapturedArtifacts.mjs --write`). Optionnelle :
     * sans elle, l'ordre retombe sur les deux sources historiques — et refuse les quatre
     * workers, ce qui est l'état correct tant qu'aucune capture n'a été vérifiée.
     */
    artifactVerification = null,
  } = options;

  if (!manifest) {
    return {
      schema: DEPLOY_ORDER_SCHEMA,
      refusals: [{ code: ORDER_REFUSALS.LEDGER_UNREADABLE }],
      steps: [],
      counts: emptyCounts(),
    };
  }

  const refusals = [];
  const sealedByName = new Map();
  for (const fn of readSealedIdentities(sealedIdentityPath).functions ?? []) {
    sealedByName.set(fn.name, fn);
  }

  // La vérification est indexée par nom, et seule une entrée `verified` est exploitable. Une
  // entrée non vérifiée reste présente pour que l'étape nomme ses refus au lieu de disparaître.
  const capturedByName = new Map();
  for (const v of artifactVerification?.functions ?? []) {
    if (v && typeof v.function === 'string') capturedByName.set(v.function, v);
  }

  // L'origine est CONSERVÉE, jamais recalculée après coup : c'est elle qui détermine si une
  // identité pré-migration est censée exister, donc si le rollback est prouvable.
  const candidates = [];
  for (const fn of manifest.functions ?? []) {
    if ((fn.dependencies ?? []).some((d) => d.path === '_shared/serviceKey.ts')) {
      candidates.push({ entry: fn, origin: 'INITIAL_PERIMETER' });
    }
  }
  for (const fn of manifest.outOfPerimeter ?? []) {
    if (fn.reason === 'SOURCE_REINTEGRATED_PENDING_DEPLOY') {
      candidates.push({ entry: fn, origin: 'OUT_OF_PERIMETER_REINTEGRATED' });
    }
  }

  const steps = [];
  for (const { entry, origin } of candidates.sort((a, b) =>
    a.entry.name < b.entry.name ? -1 : a.entry.name > b.entry.name ? 1 : 0,
  )) {
    const name = entry.name;
    const sourcePath = join(functionsDir, name, 'index.ts');

    let source;
    try {
      source = readFileSync(sourcePath, 'utf8');
    } catch {
      refusals.push({ code: ORDER_REFUSALS.SOURCE_ABSENT, function: name });
      continue;
    }

    // L'appartenance au lot se mesure sur la source, seule mesure disponible pour les deux
    // origines. Un registre muet n'est pas une preuve d'absence de dépendance.
    if (!SHARED_HELPER_IMPORT_PATTERN.test(source)) {
      refusals.push({ code: ORDER_REFUSALS.SHARED_HELPER_NOT_IMPORTED, function: name });
    }
    if (!Number.isInteger(entry.prodVersion) || entry.prodVersion <= 0) {
      refusals.push({ code: ORDER_REFUSALS.PROD_VERSION_UNKNOWN, function: name });
    }

    const patch = entry.recoveredSource?.patched ?? null;
    const sealed = sealedByName.get(name) ?? null;
    /**
     * Troisième source d'identité : les **octets déployés capturés**.
     *
     * Les quatre workers réintégrés n'ont ni identité scellée ni `verifyJwt` au registre. Sans
     * cette source, l'ordre refuse (`ORDER_VERIFY_JWT_UNKNOWN`, `ORDER_ROLLBACK_TARGET_UNPROVEN`)
     * et aucun déploiement ne peut être planifié, alors que la capture fournisseur, elle, existe.
     *
     * L'ordre ne recopie pas la vérification : il exige `verified: true`, c'est-à-dire une
     * empreinte **recalculée** depuis les octets et un `verify_jwt` **lu** en production. Un
     * sceau déclaré au registre ne suffit pas — c'était précisément le défaut corrigé.
     */
    const captured = capturedByName.get(name) ?? null;
    const capturedVerified = captured?.verified === true;
    const verifyJwt = capturedVerified && typeof captured.verifyJwt === 'boolean'
      ? captured.verifyJwt
      : sealed?.verifyJwt ?? patch?.verifyJwt ?? null;

    // `verify_jwt` inconnu de toutes les sources : un déploiement retomberait sur le défaut du
    // fournisseur. On refuse au lieu de supposer.
    if (typeof verifyJwt !== 'boolean') {
      refusals.push({ code: ORDER_REFUSALS.VERIFY_JWT_UNKNOWN, function: name });
    }

    // Une capture qui décrit une autre version que le registre ne prouve pas l'état d'avant :
    // elle désignerait un bundle qui n'est pas celui que le déploiement remplacera.
    if (capturedVerified && Number.isInteger(entry.prodVersion)
      && captured.version !== entry.prodVersion) {
      refusals.push({ code: ORDER_REFUSALS.CAPTURED_ARTIFACT_DISAGREES, function: name });
    }

    // Une identité scellée qui décrit une autre version que le registre ne prouve rien :
    // elle désignerait un bundle qui n'est pas celui d'avant ce déploiement.
    if (sealed && Number.isInteger(entry.prodVersion) && sealed.prodVersion !== entry.prodVersion) {
      refusals.push({ code: ORDER_REFUSALS.SEALED_IDENTITY_DISAGREES, function: name });
    }

    steps.push({
      function: name,
      origin,
      prodVersionBefore: entry.prodVersion ?? null,
      expectedVersionAfter: Number.isInteger(entry.prodVersion)
        ? entry.prodVersion + VERSION_INCREMENT
        : null,
      verifyJwt,
      sourceEntrypointSha256: patch?.patchedSha256 ?? entry.repo?.entrypoint?.sha256 ?? null,
      keyRead: {
        form: patch?.keyForm ?? (entry.recoveredSource ? 'unknown' : 'shared_helper_only'),
        keyName: patch?.keyName ?? 'scpi_agents',
        legacyReadStillPresentInSource: patch ? false : null,
      },
      guard: measureKeyGuard(source),
      writeSurface: measureWriteSurface(source),
      rollback: {
        /**
         * Une cible de rollback est prouvée par une identité scellée **ou** par un artefact
         * dont les octets ont été capturés et vérifiés. Le sceau déclaré au registre ne
         * compte toujours pas : il a été promu en preuve uniquement par la vérification.
         */
        targetProven: Boolean(sealed) || capturedVerified,
        captured: captured
          ? {
              verified: capturedVerified,
              artifactSha256: captured.artifactSha256 ?? null,
              artifactBytes: captured.artifactBytes ?? null,
              version: captured.version ?? null,
              verifyJwt: captured.verifyJwt ?? null,
              entrypointSha256: captured.entrypointSha256 ?? null,
              provesRestore: captured.provesRestore === true,
              refusals: captured.refusals ?? [],
            }
          : null,
        identity: sealed
          ? {
              source: 'orphanSourceRecoveryExpected.json',
              entrySha256: sealed.entrySha256,
              entryBytes: sealed.entryBytes,
              prodVersion: sealed.prodVersion,
              verifyJwt: sealed.verifyJwt,
            }
          : null,
        /**
         * Sceau DÉCLARÉ au registre. Il n'est **jamais** compté comme preuve : il ne devient
         * une preuve que si la vérification des octets capturés le confirme, feuille par
         * feuille. `verified` reflète donc la mesure, pas la déclaration.
         */
        declaredSeal: entry.rollbackArtifactSha256
          ? {
              rollbackArtifactSha256: entry.rollbackArtifactSha256,
              rollbackEzbrSha256: entry.rollbackEzbrSha256 ?? null,
              verified: captured?.declaredSealConfirmed === true,
              note: captured?.declaredSealConfirmed === true
                ? 'sceau déclaré confirmé par recalcul sur les octets capturés'
                : 'sceau déclaré au registre, non confirmé par recalcul : aucune preuve de rollback',
            }
          : null,
        reason: sealed
          ? 'identité pré-migration scellée : le rollback redéploie ces octets exacts'
          : capturedVerified
            ? 'octets déployés capturés et vérifiés : le rollback redéploie ces octets (restauration non exercée)'
            : 'AUCUNE identité prouvée : capturer les octets déployés AVANT le déploiement, sinon ils sont perdus',
      },
      actor: DEPLOY_ACTOR,
    });
  }

  for (const step of steps) {
    if (!Object.values(STEP_ACTORS).includes(step.actor)) {
      refusals.push({ code: ORDER_REFUSALS.ACTOR_NOT_ASSIGNED, function: step.function });
    }
    if (!step.rollback.targetProven) {
      refusals.push({ code: ORDER_REFUSALS.ROLLBACK_TARGET_UNPROVEN, function: step.function });
    }
  }

  const ordered = rankSteps(steps);
  if (!isTotal(ordered)) refusals.push({ code: ORDER_REFUSALS.ORDER_NOT_TOTAL });

  return {
    schema: DEPLOY_ORDER_SCHEMA,
    generatedFrom: {
      ledger: 'edgeFunctionDeploymentManifest.json',
      ledgerVersion: manifest.version ?? null,
      sealedIdentity: 'orphanSourceRecoveryExpected.json',
      sharedDependency: '_shared/serviceKey.ts',
    },
    deployActor: DEPLOY_ACTOR,
    counts: summarize(ordered, refusals),
    steps: ordered,
    refusals,
  };
}

/**
 * Rang d'une étape — la règle, explicite et totale.
 *
 * L'ordre ne hiérarchise pas l'importance : il minimise ce qui peut bouger pendant le lot.
 *
 *   1. **Garde fail-closed démontrable** d'abord : son test négatif (POST sans clé → refus
 *      nommé) peut être exercé, et le succès prouve du même coup que la clé nommée est
 *      résolue. Les fonctions sans garde passent **après**, une fois cette preuve acquise.
 *   2. **Écritures** ensuite : une fonction en lecture seule ne peut pas déplacer un compteur.
 *   3. **Compteurs de non-régression** en dernier, après le contrôle 69/69 du palier précédent.
 *
 * Le nom départage les ex æquo : un ordre non total ne serait pas reproductible.
 */
export function rankSteps(steps) {
  const rank = (s) => {
    let r = 0;
    if (!s.guard.failClosed) r += 100;
    if (s.writeSurface.tablesWritten.length > 0) r += 10;
    if (s.writeSurface.touchesNonRegressionCounters) r += 5;
    return r;
  };
  return [...steps].sort((a, b) => {
    const d = rank(a) - rank(b);
    if (d !== 0) return d;
    return a.function < b.function ? -1 : a.function > b.function ? 1 : 0;
  });
}

/**
 * Paliers de déploiement : un palier n'est franchi qu'après un contrôle de non-régression.
 *
 * Le découpage n'est pas décoratif. Le 69/69 se lit après chaque palier ; si un palier
 * contenait une fonction capable de déplacer le compteur avec une autre qui ne le peut pas,
 * une régression ne serait attribuable à aucune des deux.
 */
export function buildStages(order) {
  const stages = [];
  let current = null;
  for (const step of order.steps) {
    const key = [
      step.guard.failClosed ? 'GUARDED' : 'UNGUARDED',
      step.writeSurface.touchesNonRegressionCounters ? 'COUNTER_WRITE' : 'NO_COUNTER_WRITE',
    ].join('/');
    if (!current || current.key !== key) {
      current = { key, steps: [] };
      stages.push(current);
    }
    current.steps.push(step.function);
  }
  return stages.map((s, i) => ({
    stage: i + 1,
    key: s.key,
    functions: s.steps,
    gateAfter:
      'SQL strict public.scpi_crash_test_strict_v2 : strict_pass=69 et strict_fail=0 avant le palier suivant',
  }));
}

/**
 * Libellé exact de l'état de garde — **trois** états, pas deux.
 *
 * Fusionner « aucun test » et « test sans rejet » enjolive un défaut distinct : le second
 * *ressemble* à une garde (le test est là, il est visible en revue) mais laisse la fonction
 * continuer avec une clé vide. Une revue qui lit « pas de garde » ne le cherche pas.
 */
export function guardLabel(guard) {
  if (guard.failClosed) return 'fail-closed';
  if (guard.hasExplicitGuard) return 'test sans rejet';
  return 'sans garde';
}

function summarize(steps, refusals) {  return {
    functions: steps.length,
    rollbackTargetProven: steps.filter((s) => s.rollback.targetProven).length,
    rollbackTargetUnproven: steps.filter((s) => !s.rollback.targetProven).length,
    failClosed: steps.filter((s) => s.guard.failClosed).length,
    withoutExplicitGuard: steps.filter((s) => !s.guard.hasExplicitGuard).length,
    /**
     * Troisième état, distinct : le test existe mais aucun chemin ne rejette la requête.
     * Il n'est ni « gardé » ni « sans garde », et le fondre dans l'un des deux est un défaut.
     */
    guardExpressionWithoutRejection: steps.filter(
      (s) => s.guard.hasExplicitGuard && !s.guard.rejectsWithoutKey,
    ).length,
    writingAnyTable: steps.filter((s) => s.writeSurface.tablesWritten.length > 0).length,
    touchingNonRegressionCounters: steps.filter(
      (s) => s.writeSurface.touchesNonRegressionCounters,
    ).length,
    refusals: refusals.length,
  };
}

function emptyCounts() {
  return {
    functions: 0,
    rollbackTargetProven: 0,
    rollbackTargetUnproven: 0,
    failClosed: 0,
    withoutExplicitGuard: 0,
    writingAnyTable: 0,
    touchingNonRegressionCounters: 0,
    refusals: 1,
  };
}

function isTotal(steps) {
  return new Set(steps.map((s) => s.function)).size === steps.length;
}

function readSealedIdentities(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return { functions: [] };
  }
}

/* --------------------------------------------------- document opérationnel */

/**
 * Rend le plan en Markdown — **dérivé**, jamais rédigé.
 *
 * Le document est produit depuis le plan calculé, donc il ne peut pas annoncer un ordre, une
 * version ou un état de rollback que le registre contredit. Chaque ligne de tableau est une
 * mesure ; aucune n'est recopiée d'une prose antérieure.
 */
export function renderDeployOrderMarkdown(order) {
  const stages = buildStages(order);
  const lines = [];

  lines.push('# Ordre de déploiement — 14 fonctions dépendant de `_shared/serviceKey.ts`');
  lines.push('');
  lines.push(
    '> Document **dérivé** par `scripts/security/keyMigrationDeployOrder.mjs`. Ne pas le modifier',
  );
  lines.push(
    '> à la main : régénérer avec `node scripts/security/keyMigrationDeployOrder.mjs --write`.',
  );
  lines.push('');
  lines.push(
    'Ce document est un **plan**, jamais une autorisation. Aucun déploiement, aucune fusion,',
  );
  lines.push(
    'aucune révocation et aucun `db push` n\'en découlent. Le déploiement Supabase appartient à',
  );
  lines.push('ChatGPT, en session interactive.');
  lines.push('');

  lines.push('## Verdict');
  lines.push('');
  lines.push(`| Mesure | Valeur |`);
  lines.push(`|---|---|`);
  lines.push(`| Fonctions du lot | ${order.counts.functions} |`);
  lines.push(`| Rollback prouvé (identité pré-migration scellée) | ${order.counts.rollbackTargetProven} |`);
  lines.push(`| **Rollback non prouvé** | **${order.counts.rollbackTargetUnproven}** |`);
  lines.push(`| Garde fail-closed démontrable | ${order.counts.failClosed} |`);
  lines.push(`| Sans aucune expression de garde | ${order.counts.withoutExplicitGuard} |`);
  lines.push(
    `| Garde présente mais **sans chemin de rejet** | ${order.counts.guardExpressionWithoutRejection} |`,
  );
  lines.push(`| Écrit dans les compteurs de non-régression | ${order.counts.touchingNonRegressionCounters} |`);
  lines.push('');
  lines.push(
    order.counts.rollbackTargetUnproven > 0
      ? `**Le lot n'est pas déployable en l'état.** ${order.counts.rollbackTargetUnproven} fonction(s) ` +
          'n\'ont aucune identité pré-migration scellée : les déployer détruirait le seul bundle ' +
          'auquel revenir, puisque le fournisseur n\'offre aucun rollback par version `rollbackReady = 0/16`.'
      : 'Toutes les fonctions du lot ont une identité pré-migration scellée.',
  );
  lines.push('');

  lines.push('## Ordre');
  lines.push('');
  lines.push('| # | Fonction | Version | `verify_jwt` | Garde | Écritures | Rollback |');
  lines.push('|---|---|---|---|---|---|---|');
  for (const [i, s] of order.steps.entries()) {
    const writes = s.writeSurface.tablesWritten.length === 0
      ? 'lecture seule'
      : `${s.writeSurface.tablesWritten.join(', ')}${s.writeSurface.touchesNonRegressionCounters ? ' **(compteurs)**' : ''}`;
    const rollback = s.rollback.targetProven
      ? 'identité scellée'
      : '**non prouvé**';
    lines.push(
      `| ${i + 1} | \`${s.function}\` | ${s.prodVersionBefore} → ${s.expectedVersionAfter} | ` +
        `${s.verifyJwt} | ${guardLabel(s.guard)} | ${writes} | ${rollback} |`,
    );
  }
  lines.push('');

  lines.push('### Règle d\'ordre');
  lines.push('');
  lines.push('1. Garde fail-closed démontrable d\'abord : son test négatif (POST sans clé → refus');
  lines.push('   nommé) est exécutable, et son succès prouve du même coup que `scpi_agents` résout.');
  lines.push('2. Puis les fonctions en lecture seule, qui ne peuvent pas déplacer un compteur.');
  lines.push('3. Enfin celles qui écrivent dans les compteurs de non-régression, après le contrôle');
  lines.push('   69/69 du palier précédent.');
  lines.push('');
  lines.push('Le nom départage les ex æquo, pour que l\'ordre soit reproductible.');
  lines.push('');

  lines.push('## Paliers et contrôles');
  lines.push('');
  for (const st of stages) {
    lines.push(`### Palier ${st.stage} — \`${st.key}\``);
    lines.push('');
    for (const f of st.functions) lines.push(`- \`${f}\``);
    lines.push('');
    lines.push(`Contrôle après le palier : ${st.gateAfter}.`);
    lines.push('');
  }

  lines.push('## Préconditions par fonction');
  lines.push('');
  lines.push(
    'Chaque précondition est mesurée, pas supposée. Une précondition fausse n\'est pas un',
  );
  lines.push('avertissement : c\'est un refus.');
  lines.push('');
  for (const s of order.steps) {
    lines.push(`### \`${s.function}\``);
    lines.push('');
    lines.push(`- Origine : \`${s.origin}\``);
    lines.push(`- Version prod constatée : **${s.prodVersionBefore}** ; attendue après : **${s.expectedVersionAfter}**`);
    lines.push(
      `- \`verify_jwt\` : **${s.verifyJwt ?? 'inconnu — refus'}** ` +
        '(champ de configuration : l\'omettre retombe sur le défaut fournisseur `true`)',
    );
    lines.push(
      `- Lecture de la clé : \`${s.keyRead.form}\`, nom demandé \`${s.keyRead.keyName}\``,
    );
    lines.push(
      `- Garde fail-closed : ${guardLabel(s.guard)}` +
        (s.guard.failClosed
          ? ''
          : ' — `readServiceKey` rend `\'\'`, donc la fonction échoue à l\'appel, pas au démarrage' +
            (s.guard.hasExplicitGuard
              ? ' ; le test existe mais **aucun chemin ne rejette** la requête'
              : '')),
    );
    lines.push(
      `- Écritures : ${s.writeSurface.tablesWritten.length === 0 ? 'aucune' : s.writeSurface.tablesWritten.map((t) => `\`${t}\``).join(', ')}` +
        (s.writeSurface.rpcs.length ? ` ; RPC ${s.writeSurface.rpcs.map((r) => `\`${r}\``).join(', ')}` : ''),
    );
    if (s.rollback.identity) {
      lines.push(
        `- Rollback : identité pré-migration scellée — \`${s.rollback.identity.entrySha256}\`, ` +
          `${s.rollback.identity.entryBytes} octets, v${s.rollback.identity.prodVersion}`,
      );
    } else if (s.rollback.targetProven && s.rollback.captured?.verified) {
      // Les octets déployés ont été capturés et **recalculés** : l'identité est prouvée, mais
      // elle vient du fournisseur et non d'un sceau antérieur. Le dire évite de faire croire à
      // une restauration exercée, qui n'a pas eu lieu.
      lines.push(
        `- Rollback : octets déployés **capturés et vérifiés** — \`${s.rollback.captured.artifactSha256}\`, ` +
          `${s.rollback.captured.artifactBytes} octets, v${s.rollback.captured.version}`,
      );
      lines.push('  - Restauration **non exercée** : `provesRestore = false` ; '
        + 'le reconditionnement et l\'exercice hors production restent à faire.');
    } else {
      lines.push(`- Rollback : **non prouvé**. ${s.rollback.reason}`);
      if (s.rollback.declaredSeal) {
        lines.push(
          `  - Sceau **déclaré** au registre : \`${s.rollback.declaredSeal.rollbackArtifactSha256}\` — ` +
            (s.rollback.declaredSeal.verified
              ? 'confirmé par recalcul sur les octets capturés.'
              : 'non recalculé par le dépôt, donc non compté comme preuve.'),
        );
      }
    }
    lines.push('');
  }

  lines.push('## Refus bloquants');
  lines.push('');
  if (order.refusals.length === 0) {
    lines.push('Aucun.');
  } else {
    lines.push('| Code | Fonction |');
    lines.push('|---|---|');
    for (const r of order.refusals) {
      lines.push(`| \`${r.code}\` | ${r.function ? `\`${r.function}\`` : '—'} |`);
    }
  }
  lines.push('');

  lines.push('## Ce que ce plan ne fait pas');
  lines.push('');
  lines.push('- il ne déploie rien, n\'appelle aucune API et ne lit aucune clé ;');
  lines.push('- il ne déclare aucun succès : `--check` sort en **code 1** tant qu\'un refus subsiste ;');
  lines.push('- il ne remplace ni le readback fournisseur (`collectReadback.mjs`) ni l\'attestation');
  lines.push('  indépendante signée exigée par `prod-bundles/README.md` ;');
  lines.push('- il n\'autorise aucune révocation : `revocationAllowed` reste `false`.');
  lines.push('');
  return lines.join('\n');
}

/* ------------------------------------------------------------------ CLI */

/**
 * Charge la vérification des octets capturés si elle existe.
 *
 * Absente → `null`, et l'ordre refuse les fonctions sans identité scellée : c'est l'état
 * correct quand aucune capture n'a été vérifiée. Présente mais illisible → une erreur, jamais
 * un repli silencieux sur les déclarations : un fichier corrompu doit être visible, sinon une
 * falsification redeviendrait indétectable.
 *
 * Exporté pour que le rendu du document et le CLI partent des **mêmes** entrées : un test qui
 * régénère sans la vérification comparerait deux plans différents.
 *
 * @param {string} repoRoot Racine du dépôt.
 * @returns {{verification: object|null, error: string|null}}
 */
export function loadArtifactVerification(repoRoot) {
  const path = join(repoRoot, 'scripts', 'security', 'revocationBlockersVerification.json');
  if (!existsSync(path)) return { verification: null, error: null };
  try {
    return { verification: JSON.parse(readFileSync(path, 'utf8')), error: null };
  } catch (err) {
    return { verification: null, error: err.message };
  }
}

function main(argv) {
  let manifest;
  try {
    manifest = buildManifest();
  } catch {
    console.error(ORDER_REFUSALS.LEDGER_UNREADABLE);
    return 1;
  }

  const { verification, error } = loadArtifactVerification(REPO_ROOT);
  if (error) {
    console.error(`Vérification des octets capturés illisible : ${error}`);
    return 1;
  }

  const order = buildDeployOrder({ manifest, artifactVerification: verification });
  const stages = buildStages(order);

  if (argv.includes('--write')) {
    const target = join(REPO_ROOT, 'docs', 'security', 'ORDRE_DEPLOIEMENT_14_FONCTIONS.md');
    writeFileSync(target, renderDeployOrderMarkdown(order), 'utf8');
    console.log(`Écrit : ${target}`);
    return order.refusals.length > 0 ? 1 : 0;
  }

  if (argv.includes('--check')) {
    if (order.refusals.length > 0) {
      for (const r of order.refusals) {
        console.error(`${r.code}${r.function ? ` ${r.function}` : ''}`);
      }
      console.error(
        `${order.counts.rollbackTargetUnproven} fonction(s) sans identité pré-migration scellée : ` +
          'les déployer ne serait pas restaurable.',
      );
      return 1;
    }
    console.log('Ordre de déploiement cohérent et total.');
    return 0;
  }

  if (argv.includes('--json')) {
    console.log(JSON.stringify({ ...order, stages }, null, 2));
    return order.refusals.length > 0 ? 1 : 0;
  }

  console.log(`Ordre de déploiement — ${order.counts.functions} fonctions sur _shared/serviceKey.ts`);
  console.log(`Acteur de déploiement : ${DEPLOY_ACTOR} (session interactive). Cursor prépare seulement.`);
  console.log('');
  const rows = order.steps.map((s, i) => [
    String(i + 1),
    s.function,
    `${s.prodVersionBefore} -> ${s.expectedVersionAfter}`,
    String(s.verifyJwt),
    guardLabel(s.guard),
    s.writeSurface.tablesWritten.length === 0
      ? 'lecture seule'
      : `${s.writeSurface.tablesWritten.length} table(s)${s.writeSurface.touchesNonRegressionCounters ? ' [compteurs]' : ''}`,
    s.rollback.targetProven ? 'identité scellée' : 'NON PROUVÉ',
  ]);
  console.log(['#', 'fonction', 'version', 'jwt', 'garde', 'écritures', 'rollback'].join('\t'));
  for (const r of rows) console.log(r.join('\t'));

  console.log('');
  console.log('Paliers :');
  for (const st of stages) {
    console.log(`  ${st.stage}. ${st.key} — ${st.functions.join(', ')}`);
  }
  console.log('');
  console.log(`Compteurs : ${JSON.stringify(order.counts)}`);
  if (order.refusals.length > 0) {
    console.log('');
    console.log('Refus (bloquants) :');
    for (const r of order.refusals) console.log(`  ${r.code} ${r.function ?? ''}`.trimEnd());
    return 1;
  }
  return 0;
}

if (process.argv[1] && process.argv[1].endsWith('keyMigrationDeployOrder.mjs')) {
  process.exitCode = main(process.argv.slice(2));
}
