/**
 * Constat mécanique des consommateurs de clé, à partir des bundles **réellement déployés**.
 *
 * Objet : le registre de migration classait les consommateurs de la clé legacy d'après une
 * prose et des logs. Mesuré sur les octets du fournisseur (44 fonctions déployées, deux
 * captures identiques octet pour octet), ce classement sous-estimait les bloquants :
 *
 *  - 11 fonctions lisent `SUPABASE_SERVICE_ROLE_KEY` en direct sans figurer nulle part dans
 *    le registre, dont l'univers de contrôle comptait 25 noms pour 44 fonctions déployées ;
 *  - `client-surveillance` était classée « session utilisateur, hors swap anon, ne bloque
 *    pas » alors que sa source déployée construit un client d'administration avec cette clé.
 *
 * Ce module ne devine rien et ne lit aucun secret : il reçoit les modules d'un bundle déjà
 * décodé et rend un constat reproductible. Il ne déploie rien, n'écrit rien et n'ouvre
 * aucune connexion. Le décodage des octets fournisseur vit dans `legacyKeyConsumerAudit.mjs`,
 * qui réutilise le parseur strict de `collectReadback.mjs` : ce module reste pur, sans
 * import circulaire, donc utilisable par le manifeste lui-même.
 */

/**
 * Motifs de consommation. Distincts à dessein : lire la clé en direct n'a pas le même effet
 * sur une révocation que la lire via le helper qui sait basculer sur la nouvelle clé.
 */
export const KEY_CONSUMPTION_PATTERNS = Object.freeze({
  /** Lecture directe de la clé legacy : casse à la révocation. */
  directLegacy: /Deno\.env\.get\(\s*['"]SUPABASE_SERVICE_ROLE_KEY['"]/g,
  /** Lecture de la clé anonyme legacy (à basculer sur la clé publishable). */
  directAnon: /Deno\.env\.get\(\s*['"]SUPABASE_ANON_KEY['"]/g,
  /** Connexion SQL directe : hors familles de clés API. */
  directDbUrl: /Deno\.env\.get\(\s*['"]SUPABASE_DB_URL['"]/g,
  /** Helper qui privilégie la nouvelle clé et ne retombe qu'ensuite sur la legacy. */
  guardedHelper: /readServiceKey|SUPABASE_SECRET_KEYS/g,
});

/** Verdicts. Aucun `UNKNOWN` n'est converti en valeur rassurante. */
export const CONSUMPTION_VERDICTS = Object.freeze([
  'DIRECT_LEGACY',
  'GUARDED',
  'DB_URL_ONLY',
  'NO_KEY_READ',
  'UNKNOWN',
]);

function countMatches(text, pattern) {
  // Les motifs sont globaux et partagés : `lastIndex` doit repartir de zéro à chaque appel.
  pattern.lastIndex = 0;
  let n = 0;
  while (pattern.exec(text) !== null) n += 1;
  pattern.lastIndex = 0;
  return n;
}

/**
 * Constat pour un bundle, à partir de ses modules `{ name, content }`.
 *
 * Le verdict ne dépend que des textes reçus : un module absent de la capture n'est jamais
 * supposé conforme, et une capture vide rend `UNKNOWN`.
 */
export function classifyBundleKeyConsumption(modules) {
  if (!Array.isArray(modules) || modules.length === 0) {
    return {
      verdict: 'UNKNOWN',
      directLegacy: 0,
      directAnon: 0,
      directDbUrl: 0,
      guardedHelper: 0,
      files: [],
      reason: 'NO_MODULE_CAPTURED',
    };
  }

  const perFile = [];
  const totals = { directLegacy: 0, directAnon: 0, directDbUrl: 0, guardedHelper: 0 };

  for (const mod of modules) {
    const text = typeof mod?.content === 'string' ? mod.content : '';
    const counts = {
      name: mod?.name ?? null,
      directLegacy: countMatches(text, KEY_CONSUMPTION_PATTERNS.directLegacy),
      directAnon: countMatches(text, KEY_CONSUMPTION_PATTERNS.directAnon),
      directDbUrl: countMatches(text, KEY_CONSUMPTION_PATTERNS.directDbUrl),
      guardedHelper: countMatches(text, KEY_CONSUMPTION_PATTERNS.guardedHelper),
    };
    for (const k of ['directLegacy', 'directAnon', 'directDbUrl', 'guardedHelper']) {
      totals[k] += counts[k];
    }
    if (counts.directLegacy || counts.directAnon || counts.directDbUrl || counts.guardedHelper) {
      perFile.push(counts);
    }
  }

  let verdict;
  if (totals.directLegacy > 0) {
    // Une lecture directe suffit à casser la fonction à la révocation, quelle que soit la
    // présence par ailleurs du helper : le chemin réellement exécuté lit la clé legacy.
    verdict = 'DIRECT_LEGACY';
  } else if (totals.guardedHelper > 0) {
    verdict = 'GUARDED';
  } else if (totals.directDbUrl > 0) {
    verdict = 'DB_URL_ONLY';
  } else {
    verdict = 'NO_KEY_READ';
  }

  return { verdict, ...totals, files: perFile, reason: null };
}

/**
 * Le registre bloque-t-il la révocation pour ce verdict ?
 *
 * Seuls `NO_KEY_READ` et `DB_URL_ONLY` peuvent ne pas bloquer. `UNKNOWN` bloque : une
 * capture manquante n'est pas une preuve d'absence de dépendance.
 */
export function verdictBlocksRevocation(verdict) {
  return verdict !== 'NO_KEY_READ' && verdict !== 'DB_URL_ONLY';
}

/**
 * Compare le registre déclaré au constat mesuré.
 *
 * Les deux registres n'ont pas le même sens et ne se contrôlent pas de la même façon :
 *
 *  - `perimeter` est une **liste de travail**. Une fonction qui n'y est pas encore
 *    `DEPLOYED` est déjà comptée comme bloquante par `revocationAllowed` (qui exige que
 *    toutes soient déployées) ; la signaler comme « sous-estimée » serait un faux positif.
 *  - `outOfPerimeter` porte une **décision d'exclusion** et un `blocksRevocation` affirmé
 *    en prose. C'est cette affirmation qu'il faut confronter aux octets déployés.
 *
 * Une fonction mesurée absente des deux registres est une divergence : c'est précisément la
 * classe de défaut qui laissait la révocation possible sur un univers sous-estimé.
 */
export function diffRegistryAgainstEvidence(registry, evidence) {
  const divergences = [];
  const perimeter = new Map((registry.functions ?? []).map((f) => [f.name, f]));
  const excluded = new Map((registry.outOfPerimeter ?? []).map((f) => [f.name, f]));

  for (const obs of evidence) {
    const inPerimeter = perimeter.get(obs.name);
    const inExclusions = excluded.get(obs.name);

    if (!inPerimeter && !inExclusions) {
      divergences.push({
        code: 'LIVE_FUNCTION_NOT_IN_REGISTRY',
        name: obs.name,
        detail: `consommation mesurée : ${obs.verdict}`,
        blocksRevocation: verdictBlocksRevocation(obs.verdict),
      });
      continue;
    }

    // Une fonction du périmètre est suivie par son `deployState` : rien à redire ici tant
    // qu'elle n'est pas déclarée déployée sans l'être.
    if (inPerimeter) continue;

    if (verdictBlocksRevocation(obs.verdict) && !inExclusions.blocksRevocation) {
      divergences.push({
        code: 'REVOCATION_GATE_UNDERSTATES_CONSUMER',
        name: obs.name,
        detail: `verdict mesuré ${obs.verdict}, exclu comme non bloquant (${inExclusions.reason})`,
        blocksRevocation: true,
      });
    }
  }

  const measured = new Set(evidence.map((o) => o.name));
  for (const [name, entry] of excluded) {
    if (measured.has(name)) continue;
    // Une fonction jamais déployée n'a pas de bundle à capturer : son absence de capture
    // n'est pas un défaut. Toute autre exclusion sans capture reste une lacune de preuve.
    if (entry.reason === 'NOT_DEPLOYED_NOT_CALLED') continue;
    divergences.push({
      code: 'REGISTERED_FUNCTION_NOT_CAPTURED',
      name,
      detail: 'aucune capture fournie pour cette exclusion du registre',
      blocksRevocation: Boolean(entry.blocksRevocation),
    });
  }

  return divergences;
}

/**
 * Sépare les consommateurs bloquants : ceux dont la source est au dépôt (patchable et
 * redéployable depuis le dépôt) et ceux dont la source n'y est pas, qui exigent une
 * récupération depuis le fournisseur avant toute migration.
 */
export function partitionByRepoPresence(evidence, sourceExists) {
  const inRepo = [];
  const absent = [];
  for (const obs of evidence) {
    if (!verdictBlocksRevocation(obs.verdict)) continue;
    (sourceExists(obs.name) ? inRepo : absent).push(obs.name);
  }
  return { patchableFromRepo: inRepo.sort(), sourceAbsent: absent.sort() };
}
