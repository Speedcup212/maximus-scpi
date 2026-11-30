/**
 * Manifeste machine-vérifiable du lot de migration des clés Supabase.
 *
 * Objet : remplacer un « manifeste en prose » par une source de vérité contrôlable en CI,
 * afin de garantir trois propriétés exigées par le contrôle indépendant du ticket #459 :
 *
 *  1. Périmètre réconcilié — les 16 fonctions du lot initial sont classées exactement une
 *     fois (déployées / restantes / patch clé-seule / lot lead coordonné), et les fonctions
 *     hors périmètre (sources absentes du dépôt, non déployées, non modifiées) sont
 *     explicitement séparées au lieu d'être fondues dans le décompte.
 *  2. Rollback exact — un rollback n'est déclaré « prêt » que si les empreintes du bundle
 *     RÉELLEMENT déployé (version, verify_jwt, entrypoint, dépendances) ont été fournies par
 *     la source de vérité de production. Un `git checkout <ancien commit>` seul ne suffit
 *     pas : il ignore les dérives constatées en production.
 *  3. Preuve par fonction — chaque fonction porte son mécanisme d'authentification, ses
 *     tests positif/négatif attendus et le filtre de log qui prouve SA résolution de clé
 *     (des logs agrégés ne prouvent rien fonction par fonction).
 *
 * Le script ne déploie rien, ne lit aucun secret et n'écrit aucun fichier par défaut :
 * il calcule des empreintes sur les sources du dépôt et valide leur cohérence.
 *
 * Usages :
 *   node scripts/security/edgeFunctionDeploymentManifest.mjs --json
 *       Émet le manifeste complet (JSON) sur stdout.
 *   node scripts/security/edgeFunctionDeploymentManifest.mjs --check
 *       Recalcule les empreintes et échoue (exit 1) si le registre commité ne correspond
 *       plus aux sources du dépôt.
 */
import { createHash, verify as cryptoVerify, createPublicKey } from 'node:crypto';
import { readFileSync, existsSync, realpathSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve, sep } from 'node:path';
import {
  diffRegistryAgainstEvidence,
  verdictBlocksRevocation,
} from './legacyKeyConsumerEvidence.mjs';
import { verifyPatchedSourceProvenance } from './recoveredSourcePatchProvenance.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(HERE, '..', '..');
export const FUNCTIONS_DIR = join(REPO_ROOT, 'supabase', 'functions');
export const LEDGER_PATH = join(HERE, 'edgeFunctionDeploymentManifest.json');

export const MANIFEST_VERSION = 'security-edge-manifest-v5';
export const EVIDENCE_SCHEMA_VERSION = 'security-prod-evidence-v3';
export const ATTESTATION_SCHEMA_VERSION = 'rollback-attestation-v3';
export const TRUST_ANCHOR_SCHEMA_VERSION = 'rollback-verifier-anchor-v1';

/**
 * Projet Supabase de production. Une évidence qui décrit un autre projet ne prouve rien
 * sur celui qu'on migre : le readback porte donc son `projectRef`, comparé à cette valeur.
 */
export const PRODUCTION_PROJECT_REF = 'ygvsddcpohsnaowofuwc';

/**
 * Ancienneté maximale d'un readback fournisseur par rapport à l'instant où le contrôle
 * indépendant l'a vérifié.
 *
 * La fraîcheur est mesurée contre `attestation.verifiedAt`, **jamais contre l'horloge du
 * CI** : une évidence commitée doit rester reproductible, sinon `--check` deviendrait faux
 * avec le temps au lieu de signaler un vrai défaut.
 */
export const MAX_READBACK_AGE_MS = 24 * 60 * 60 * 1000;

/** Sources de readback admises : une lecture fournisseur, jamais une ressaisie manuelle. */
export const READBACK_SOURCES = Object.freeze([
  'supabase-management-api:GET /v1/projects/{ref}/functions/{slug}',
  'supabase-cli:functions download --project-ref {ref}',
]);

/**
 * Source du **contenu** du bundle, distincte de celle des métadonnées.
 *
 * Le contrôle du 26/11 (#459) a établi que `GET /functions/{slug}` ne rend **que des
 * métadonnées** : ni `files`, ni octets. Un readback qui ne nomme pas la lecture des octets
 * ne dit donc pas d'où vient le contenu qu'il prétend avoir identifié.
 */
export const READBACK_BUNDLE_SOURCES = Object.freeze([
  'supabase-management-api:GET /v1/projects/{ref}/functions/{slug}/body',
  'supabase-cli:functions download --project-ref {ref}',
]);

/** État fournisseur d'un déploiement vivant. */
export const READBACK_ACTIVE_STATUS = 'ACTIVE';

/**
 * Ancre de confiance des attestations — **chemin figé dans le dépôt**, jamais pris dans
 * l'environnement.
 *
 * Le contrôle du 25/11 a établi que le chemin hors dépôt n'est pas une frontière de
 * confiance : un opérateur qui écrit l'évidence et l'attestation peut inventer les deux
 * identités et les deux SHA. Seule une **signature vérifiée contre une clé publique épinglée
 * ici** distingue une attestation d'un document forgé. Le fichier ne contient que des clés
 * publiques ; la clé privée ne quitte jamais le poste du vérificateur.
 *
 * Aucune variable d'environnement ne peut redésigner cette ancre : `MAXIMUS_ROLLBACK_
 * EVIDENCE_ROOT` déplace les *documents*, pas la *racine de confiance*.
 */
export const TRUST_ANCHOR_PATH = join(HERE, 'rollbackVerifierTrustAnchor.json');

/**
 * Racine des attestations de vérification indépendante.
 *
 * Ces attestations ne peuvent pas vivre dans le dépôt : ce dépôt est **public** et,
 * surtout, un fichier versionné dans la même PR que l'évidence n'est pas une
 * vérification indépendante. La racine est donc fournie hors dépôt (session
 * interactive / contrôle indépendant) et le module refuse explicitement une racine
 * située dans `REPO_ROOT`.
 */
export const EVIDENCE_ROOT_ENV = 'MAXIMUS_ROLLBACK_EVIDENCE_ROOT';
export const INITIAL_PERIMETER_SIZE = 16;
export const PROD_EVIDENCE_DIR = join(HERE, 'prod-bundles');

/** États d'avancement d'une fonction du périmètre initial. */
export const DEPLOY_STATES = Object.freeze([
  'DEPLOYED',
  'PENDING_DEPLOY',
  'PENDING_KEY_ONLY_PATCH',
  'PENDING_COORDINATED_LOT',
]);

/** Raisons d'exclusion du périmètre initial (jamais du déploiement en général). */
export const EXCLUSION_REASONS = Object.freeze([
  /** Aucune source dans le dépôt : rien à corriger, rien à redéployer depuis ici. */
  'SOURCE_ABSENT_FROM_REPO',
  /**
   * Source **présente** dans le dépôt (récupérée depuis le corps déployé) et identique aux
   * octets de production, mais elle lit encore la clé legacy **directement** : la migration
   * n'a pas eu lieu. C'est un état distinct de `SOURCE_ABSENT_FROM_REPO` — il n'y a plus rien
   * à récupérer, il reste un patch à écrire — et distinct de
   * `SOURCE_REINTEGRATED_PENDING_DEPLOY`, où le patch est déjà écrit.
   */
  'SOURCE_PRESENT_LEGACY_READ_PENDING_MIGRATION',
  /** Source réintégrée au dépôt + patch clé prêt ; prod encore sur le bundle legacy. */
  'SOURCE_REINTEGRATED_PENDING_DEPLOY',
  /** Connexion SQL directe (`SUPABASE_DB_URL`) — hors familles de clés API. */
  'USES_DB_URL_NOT_SERVICE_ROLE',
  'NOT_DEPLOYED_NOT_CALLED',
  'UNCHANGED_BY_MIGRATION',
  'VERIFY_JWT_USER_SESSION',
  /**
   * La production exécute un bundle différent de celui du dépôt, qui lit encore la clé
   * legacy : la source du dépôt ne décrit pas ce qui tourne, donc elle ne prouve rien.
   */
  'PROD_DRIFT_PENDING_DEPLOY',
  /** Mesuré sur les octets déployés : aucune lecture de clé de service. */
  'NO_SERVICE_KEY_READ',
]);

/**
 * Registre. Chaque entrée du périmètre porte son état, son `verify_jwt` constaté en
 * production, sa cible, son authentification interne et ses dépendances locales.
 */
const PERIMETER = [
  {
    name: 'calendly-webhook',
    deployState: 'PENDING_DEPLOY',
    prodVersion: null,
    prodVerifyJwt: false,
    targetVerifyJwt: false,
    auth: 'HMAC-SHA256 Calendly (calendly-webhook-signature)',
    sharedDeps: ['_shared/serviceKey.ts'],
    localDeps: [],
    positiveTest: 'HMAC valide -> 200',
    negativeTest: 'HMAC absent/invalide -> 401',
  },
  {
    name: 'send-simulation-email',
    deployState: 'PENDING_DEPLOY',
    prodVersion: null,
    prodVerifyJwt: false,
    targetVerifyJwt: false,
    auth: 'Contrôles serveur (request_id UUID, <15 min, <=3/24 h)',
    sharedDeps: ['_shared/serviceKey.ts'],
    localDeps: ['logic.ts'],
    positiveTest: 'request_id valide -> 200',
    negativeTest: 'request_id invalide/absent -> 400/429',
  },
  {
    name: 'scpi-release-certification-oidc',
    deployState: 'PENDING_DEPLOY',
    prodVersion: null,
    prodVerifyJwt: false,
    targetVerifyJwt: false,
    auth: 'GitHub OIDC (aud maximus-scpi-release-certification-*)',
    sharedDeps: ['_shared/serviceKey.ts'],
    localDeps: [],
    positiveTest: 'token OIDC valide -> 200',
    negativeTest: 'sans/pseudo token -> 401/403',
  },
  {
    name: 'scpi-corum-document-oidc',
    deployState: 'PENDING_DEPLOY',
    prodVersion: null,
    prodVerifyJwt: false,
    targetVerifyJwt: false,
    auth: 'GitHub OIDC (aud maximus-corum-documents-*)',
    sharedDeps: ['_shared/serviceKey.ts'],
    localDeps: [],
    positiveTest: 'token OIDC valide -> 200',
    negativeTest: 'sans/pseudo token -> 401/403',
  },
  {
    name: 'scpi-bulletin-replay-oidc',
    deployState: 'PENDING_DEPLOY',
    prodVersion: null,
    prodVerifyJwt: false,
    targetVerifyJwt: false,
    auth: 'GitHub OIDC (aud maximus-scpi-bulletin-replay-*)',
    sharedDeps: ['_shared/serviceKey.ts'],
    localDeps: [],
    positiveTest: 'token OIDC valide -> 200',
    negativeTest: 'sans/pseudo token -> 401/403',
  },
  {
    name: 'maximus-agent-audit-oidc',
    deployState: 'PENDING_DEPLOY',
    prodVersion: null,
    prodVerifyJwt: false,
    targetVerifyJwt: false,
    auth: 'GitHub OIDC (aud maximus-parallel-audit-*) + SUPABASE_DB_URL',
    sharedDeps: [],
    localDeps: [],
    inlineKeyResolution: true,
    positiveTest: 'token OIDC valide -> 200',
    negativeTest: 'sans/pseudo token -> 401/403',
  },
  {
    name: 'maximus-scpi-ocr-oidc',
    deployState: 'PENDING_DEPLOY',
    prodVersion: null,
    prodVerifyJwt: false,
    targetVerifyJwt: false,
    auth: 'GitHub OIDC (aud maximus-scpi-ocr-*) + SUPABASE_DB_URL',
    sharedDeps: [],
    localDeps: ['historicalIdentity.mjs'],
    inlineKeyResolution: true,
    positiveTest: 'token OIDC valide -> 200',
    negativeTest: 'sans/pseudo token -> 401/403',
  },
  {
    name: 'scpi-certified-promote',
    deployState: 'PENDING_KEY_ONLY_PATCH',
    prodVersion: 12,
    prodVerifyJwt: false,
    targetVerifyJwt: false,
    auth: 'x-cron-token (SHA-256 comparé à scpi_bulletin_runtime_config)',
    sharedDeps: ['_shared/serviceKey.ts'],
    localDeps: [],
    positiveTest: 'x-cron-token valide -> 200/204',
    negativeTest: 'x-cron-token absent -> 401',
    notes:
      'Patch clé-seule sur le bundle prod v12 : import readServiceKey + remplacement de la '
      + 'résolution. Le code du dépôt porte en plus une garde prix (drift métier) qui ne doit '
      + 'PAS être déployée pendant la migration.',
    deployGuard: 'NEVER_DEPLOY_REPO_ENTRYPOINT_VERBATIM',
    entrypointDrift:
      'Garde prix absente du bundle prod v12 : WITHDRAWAL_MISLABELLED_AS_SUBSCRIPTION, '
      + 'CAPITALISATION_PARTS_MISMATCH, MATERIAL_TOF_QA_REQUIRED, TOF_OUT_OF_RANGE, '
      + 'DEBT_OUT_OF_RANGE, FORBIDDEN_ASPIM_TOF.',
  },
  {
    name: 'scpi-news-watch',
    deployState: 'DEPLOYED',
    prodVersion: 18,
    prodVerifyJwt: false,
    targetVerifyJwt: false,
    auth: 'x-cron-token (SHA-256 comparé à scpi_bulletin_runtime_config)',
    sharedDeps: ['_shared/serviceKey.ts'],
    localDeps: [],
    positiveTest: 'x-cron-token du cron réel -> 200',
    negativeTest: 'x-cron-token absent -> 401',
    notes:
      'Test positif non validé : le 401 observé provenait d\'un test avec le secret Vault '
      + 'dormant, pas du jeton du cron. Preuve de résolution de clé non acquise.',
  },
  {
    name: 'scpi-evidence-certify',
    deployState: 'DEPLOYED',
    prodVersion: 9,
    prodVerifyJwt: false,
    targetVerifyJwt: false,
    auth: 'x-cron-token (SHA-256 comparé à scpi_bulletin_runtime_config)',
    sharedDeps: ['_shared/serviceKey.ts'],
    localDeps: ['matcher.mjs'],
    positiveTest: 'x-cron-token valide + UUID inexistant -> 200 processed=0',
    negativeTest: 'sans jeton -> 401',
    prodDependencyOverrides: {
      'matcher.mjs': {
        sha256: '88c46bc36396a1906db5b5a625f1e336d81036a22101990e527dcc7414623b8c',
        bytes: 13355,
        reason:
          'Bundle v9 conservé avec le matcher de production (drift de 29 caractères vs '
          + 'dépôt) pour ne pas modifier le métier pendant la migration des clés.',
      },
    },
  },
  {
    name: 'scpi-bulletin-watch',
    deployState: 'DEPLOYED',
    prodVersion: 108,
    prodVerifyJwt: false,
    targetVerifyJwt: false,
    auth: 'x-cron-token (SHA-256 comparé à scpi_bulletin_runtime_config)',
    sharedDeps: ['_shared/serviceKey.ts'],
    localDeps: ['sourceProvenance.mjs'],
    positiveTest: 'x-cron-token valide + slug inconnu -> 404 unknown_slug',
    negativeTest: 'sans jeton -> 401',
    prodDependencyOverrides: {
      'sourceProvenance.mjs': {
        sha256: null,
        bytes: null,
        reason:
          'Bundle v108 déployé avec le sourceProvenance.mjs de production ; l\'empreinte '
          + 'de prod n\'a pas encore été fournie, le rollback exact reste donc à compléter.',
      },
    },
  },
  {
    name: 'scpi-source-link-inspect',
    deployState: 'DEPLOYED',
    prodVersion: 12,
    prodVerifyJwt: false,
    targetVerifyJwt: false,
    auth: 'x-cron-token (SHA-256 comparé à scpi_bulletin_runtime_config)',
    sharedDeps: ['_shared/serviceKey.ts'],
    localDeps: [],
    positiveTest: 'x-cron-token valide + paramètres manquants -> 400',
    negativeTest: 'sans jeton -> 401',
  },
  {
    name: 'scpi-annual-safe-extract',
    deployState: 'DEPLOYED',
    prodVersion: 12,
    prodVerifyJwt: false,
    targetVerifyJwt: false,
    auth: 'x-annual-token (SHA-256 comparé à annual_cron_token_sha256)',
    sharedDeps: ['_shared/serviceKey.ts'],
    localDeps: [],
    positiveTest: 'x-annual-token valide + slug invalide -> 400',
    negativeTest: 'sans jeton -> 401',
  },
  {
    name: 'scpi-annual-report-backfill',
    deployState: 'DEPLOYED',
    prodVersion: 11,
    prodVerifyJwt: false,
    targetVerifyJwt: false,
    auth: 'x-annual-token (SHA-256 comparé à annual_cron_token_sha256)',
    sharedDeps: ['_shared/serviceKey.ts'],
    localDeps: [],
    positiveTest: 'x-annual-token valide + slug manquant -> 400',
    negativeTest: 'sans jeton -> 401',
  },
  {
    name: 'send-lead-notification',
    deployState: 'PENDING_COORDINATED_LOT',
    prodVersion: 17,
    prodVerifyJwt: false,
    targetVerifyJwt: false,
    auth: 'requireApiKey (publishable OU secret)',
    sharedDeps: ['_shared/auth.ts'],
    localDeps: [],
    positiveTest: 'apikey publishable -> 200',
    negativeTest: 'apikey absente/inconnue -> 401/503',
    notes:
      'Prod v17 lit encore directement la clé legacy. Bascule uniquement dans le lot '
      + 'coordonné avec le swap anon frontend.',
  },
  {
    name: 'sender-add-contact',
    deployState: 'PENDING_COORDINATED_LOT',
    prodVersion: 7,
    prodVerifyJwt: true,
    targetVerifyJwt: false,
    auth: 'requireApiKey (publishable OU secret)',
    sharedDeps: ['_shared/auth.ts'],
    localDeps: [],
    positiveTest: 'apikey publishable -> 200',
    negativeTest: 'apikey absente/inconnue -> 401/503',
    notes:
      'Prod v7 est verify_jwt=true : une clé publishable (non JWT) y est rejetée. La bascule '
      + 'en verify_jwt=false se fait au même moment que le swap anon, jamais avant.',
  },
];

const OUT_OF_PERIMETER = [
  {
    name: 'scpi-parallel-backfill-worker',
    reason: 'SOURCE_REINTEGRATED_PENDING_DEPLOY',
    prodVersion: 8,
    keyConsumer: 'readServiceKey (repo) ; prod v8 encore en lecture directe legacy',
    blocksRevocation: true,
    rollbackArtifactSha256: 'cc5649910b6cfe475e8e97f02c12a9ec30d542ee5909c6565d520b4a27a6627d',
    rollbackEzbrSha256: '2d9609af69ff6b012c50cc8c7e7eb0872dee998e5c337371afd1b2cdaa0ca2cc',
  },
  {
    name: 'scpi-parallel-discover-worker',
    reason: 'SOURCE_REINTEGRATED_PENDING_DEPLOY',
    prodVersion: 11,
    keyConsumer: 'readServiceKey (repo) ; prod v11 encore en lecture directe legacy',
    blocksRevocation: true,
    rollbackArtifactSha256: '30e83201faa1e17dbc32106c03a76ff9441e56398a203153e07ea204f063456f',
    rollbackEzbrSha256: 'ac3332d75b84170dab2ba478bf436e2b5b81939cc64b359a53b410d7f4c835f6',
  },
  {
    name: 'scpi-annual-source-discover',
    reason: 'SOURCE_REINTEGRATED_PENDING_DEPLOY',
    prodVersion: 9,
    keyConsumer: 'readServiceKey (repo) ; prod v9 encore en lecture directe legacy',
    blocksRevocation: true,
    rollbackArtifactSha256: 'e889bc7e4238f94615d9fe64094f1c3472c51029758ee82b4378c470a12c20c9',
    rollbackEzbrSha256: 'c6427880c3991d32cedce6db3886500d3e87b42ff53af467d9d2c3fe7c3e99ae',
  },
  {
    name: 'scpi-norma-quarterly-ingest',
    reason: 'SOURCE_REINTEGRATED_PENDING_DEPLOY',
    prodVersion: 11,
    keyConsumer: 'readServiceKey (repo) ; prod v11 encore en lecture directe legacy',
    blocksRevocation: true,
    rollbackArtifactSha256: '583cbadc4e021e5a646762b8b541b21485a72add6d21f7f40aeecc90ffb46038',
    rollbackEzbrSha256: '2d55aa68f13d27a56df82ade45c15a333038071454825656a51fdc4ca67b9cf3',
  },
  {
    name: 'maximus-watchdog-oidc',
    reason: 'USES_DB_URL_NOT_SERVICE_ROLE',
    prodVersion: 7,
    keyConsumer: 'SUPABASE_DB_URL uniquement (OIDC GitHub ; aucune famille de clés API)',
    blocksRevocation: false,
    rollbackArtifactSha256: 'aa2a69fbdcc114c4cb2f6ccebd98b37ae9db0871f105f82765da6b48b9bf00bb',
    rollbackEzbrSha256: '5e4e16c796ec7bc7f3213be2826779c191127c48cb9f4f9f6ef5e99dd669f111',
  },
  {
    name: 'scpi-scoring',
    reason: 'NOT_DEPLOYED_NOT_CALLED',
    prodVersion: null,
    keyConsumer: 'readServiceKey (code prêt, jamais déployé)',
    blocksRevocation: false,
  },
  {
    name: 'maximus-search-agent-oidc',
    reason: 'UNCHANGED_BY_MIGRATION',
    prodVersion: null,
    keyConsumer: 'inchangé par la migration',
    blocksRevocation: false,
  },
  {
    name: 'client-access-admin',
    reason: 'VERIFY_JWT_USER_SESSION',
    prodVersion: null,
    keyConsumer: 'session utilisateur (verify_jwt=true, hors swap anon)',
    blocksRevocation: false,
  },
  {
    name: 'client-surveillance',
    // Constat sur les octets déployés (v7) : `verify_jwt=false` en production, et la source
    // déployée construit un client d'administration avec `SUPABASE_SERVICE_ROLE_KEY` en
    // direct. La version du dépôt (`withSupabase({ auth: "user" })`) est un autre code, non
    // déployé. La classe précédente — « session utilisateur, ne bloque pas » — était donc
    // fausse deux fois : une révocation de la clé legacy casserait la lecture des
    // trajectoires du portefeuille dès le premier appel authentifié.
    reason: 'PROD_DRIFT_PENDING_DEPLOY',
    prodVersion: 7,
    // Constaté côté fournisseur (ACTIVE v7, verify_jwt=false) et consigné ici : sans cette
    // valeur, le diagnostic de drift et le registre ne peuvent pas être confrontés, et une
    // capture fournisseur qui la contredirait passerait inaperçue.
    prodVerifyJwt: false,
    keyConsumer: 'SUPABASE_SERVICE_ROLE_KEY (lecture directe) + SUPABASE_ANON_KEY',
    blocksRevocation: true,
  },
  /**
   * Consommateurs découverts en mesurant les **44** fonctions déployées, et non le seul
   * périmètre de 25 noms : aucun d'eux ne figurait au registre, donc la révocation les
   * aurait cassés sans qu'aucun gate ne s'y oppose. Versions et verdicts constatés sur les
   * octets du fournisseur (deux captures identiques octet pour octet).
   *
   * ## Sources présentes ≠ migration faite
   *
   * Dix de ces consommateurs ont depuis été **récupérés** (`GET …/functions/{slug}/body`,
   * `recovered-orphan-provenance-20261129.json`) et leur source est versionnée, à l'octet
   * près, dans `supabase/functions/<nom>/index.ts`. Leur raison n'est donc plus
   * `SOURCE_ABSENT_FROM_REPO` — il n'y a plus rien à récupérer chez le fournisseur — mais
   * `SOURCE_PRESENT_LEGACY_READ_PENDING_MIGRATION` : la source récupérée **lit encore
   * directement** `SUPABASE_SERVICE_ROLE_KEY`, donc la révocation la casserait toujours.
   *
   * Cette distinction est la correction demandée au contrôle indépendant du 30/11 : un
   * registre qui laisse une source récupérée sous « source absente » propage un état
   * obsolète jusqu'au dossier de clôture, et fait croire à une récupération à refaire.
   * `blocksRevocation` reste **true** : la présence de la source ne débloque rien, elle
   * rend seulement le patch possible sans nouvelle récupération.
   */
  {
    name: 'clever-endpoint',
    reason: 'SOURCE_REINTEGRATED_PENDING_DEPLOY',
    recoveredSource: {
      provenance: 'recovered-orphan-provenance-20261129.json',
      keyReadInSource: 'NAMES_KEY_VIA_SHARED',
      patched: {
        keyName: 'scpi_agents',
        keyForm: 'env_only',
        originalSha256: '1c3620b6667e999a70c72b0c988ea7781c684cd083b8484359bcca573c60399d',
        originalBytes: 4376,
        patchedSha256: '961ade9e3098cd216550c81c5295532214879d409463cc87b92e6d4c99dfd989',
        patchedBytes: 4447,
      },
    },
    prodVersion: 10,
    keyConsumer: 'readServiceKey (repo) ; prod encore en lecture directe legacy',
    blocksRevocation: true,
  },
  {
    name: 'scpi-annual-external-discover',
    reason: 'SOURCE_REINTEGRATED_PENDING_DEPLOY',
    recoveredSource: {
      provenance: 'recovered-orphan-provenance-20261129.json',
      keyReadInSource: 'NAMES_KEY_VIA_SHARED',
      patched: {
        keyName: 'scpi_agents',
        keyForm: 'inline',
        originalSha256: '0524588541db35313b004da5f1d39865cbddf006d57ab76eba6681392ec1167d',
        originalBytes: 5954,
        patchedSha256: '73cd90ca55bef0d8a5fbc10352b1a79c303bd5e47f7a684c79756da7c5df7bf2',
        patchedBytes: 6018,
      },
    },
    prodVersion: 6,
    keyConsumer: 'readServiceKey (repo) ; prod encore en lecture directe legacy',
    blocksRevocation: true,
  },
  {
    name: 'scpi-annual-novaxia-lite',
    reason: 'SOURCE_REINTEGRATED_PENDING_DEPLOY',
    recoveredSource: {
      provenance: 'recovered-orphan-provenance-20261129.json',
      keyReadInSource: 'NAMES_KEY_VIA_SHARED',
      patched: {
        keyName: 'scpi_agents',
        keyForm: 'inline',
        originalSha256: '891acb4025bd87eb7a4e933e4e9bb1dc604fd1544ffe00695b685e0911a4d923',
        originalBytes: 4582,
        patchedSha256: '89dc1111d758870ff6f06d145d62432dd5624ad0317643442236e129915d66fb',
        patchedBytes: 4646,
      },
    },
    prodVersion: 6,
    keyConsumer: 'readServiceKey (repo) ; prod encore en lecture directe legacy',
    blocksRevocation: true,
  },
  {
    name: 'scpi-annual-source-validate',
    reason: 'SOURCE_REINTEGRATED_PENDING_DEPLOY',
    recoveredSource: {
      provenance: 'recovered-orphan-provenance-20261129.json',
      keyReadInSource: 'NAMES_KEY_VIA_SHARED',
      patched: {
        keyName: 'scpi_agents',
        keyForm: 'inline',
        originalSha256: 'cb9cc7fa890ba749a1e18e290f27177105df0c0540fbdee544e59b662a322306',
        originalBytes: 5448,
        patchedSha256: '607abc5732068c180d423961f751f34d1c0e108d4b34b175db30a4b03f454d12',
        patchedBytes: 5512,
      },
    },
    prodVersion: 10,
    keyConsumer: 'readServiceKey (repo) ; prod encore en lecture directe legacy',
    blocksRevocation: true,
  },
  {
    name: 'scpi-backfill-discover-cron',
    reason: 'SOURCE_REINTEGRATED_PENDING_DEPLOY',
    recoveredSource: {
      provenance: 'recovered-orphan-provenance-20261129.json',
      keyReadInSource: 'NAMES_KEY_VIA_SHARED',
      patched: {
        keyName: 'scpi_agents',
        keyForm: 'inline',
        originalSha256: 'aad165db75dfc8f49939a40a0a53c704053c67eaea1e55e23c8cd2fc884082fd',
        originalBytes: 3540,
        patchedSha256: '3d2295d9c860d19c2931ed86a378693712e74eaa1f1d0a7d72725b57fd195d77',
        patchedBytes: 3604,
      },
    },
    prodVersion: 6,
    keyConsumer: 'readServiceKey (repo) ; prod encore en lecture directe legacy',
    blocksRevocation: true,
  },
  {
    name: 'scpi-backfill-extract',
    reason: 'SOURCE_REINTEGRATED_PENDING_DEPLOY',
    recoveredSource: {
      provenance: 'recovered-orphan-provenance-20261129.json',
      keyReadInSource: 'NAMES_KEY_VIA_SHARED',
      patched: {
        keyName: 'scpi_agents',
        keyForm: 'inline',
        originalSha256: '30ea3689fb0e103c0888c600e7366524b34cc7210f64424c8f53a9dfa79e7a75',
        originalBytes: 10682,
        patchedSha256: '12cf4430cb4a95217ce3c6c10f1cbb4ec3bce71418b82db9e4c839c74981b0a3',
        patchedBytes: 10746,
      },
    },
    prodVersion: 6,
    keyConsumer: 'readServiceKey (repo) ; prod encore en lecture directe legacy',
    blocksRevocation: true,
  },
  {
    name: 'scpi-historical-backfill',
    reason: 'SOURCE_REINTEGRATED_PENDING_DEPLOY',
    recoveredSource: {
      provenance: 'recovered-orphan-provenance-20261129.json',
      keyReadInSource: 'NAMES_KEY_VIA_SHARED',
      patched: {
        keyName: 'scpi_agents',
        keyForm: 'dedicated',
        originalSha256: 'f3e5a7953be0b8ff30f643133aad446eeb2886cbeb4f1b3a9c7aae2ffcc558be',
        originalBytes: 17458,
        patchedSha256: '1a7cb00718de53229cc1dfe8948eaced996eb2cde189a22c225765098e2ef5d8',
        patchedBytes: 17523,
      },
    },
    prodVersion: 6,
    keyConsumer: 'readServiceKey (repo) ; prod encore en lecture directe legacy',
    blocksRevocation: true,
  },
  {
    name: 'scpi-product-page-discover',
    reason: 'SOURCE_REINTEGRATED_PENDING_DEPLOY',
    recoveredSource: {
      provenance: 'recovered-orphan-provenance-20261129.json',
      keyReadInSource: 'NAMES_KEY_VIA_SHARED',
      patched: {
        keyName: 'scpi_agents',
        keyForm: 'inline',
        originalSha256: 'f5aab8580ecf3bd88fef17d4410dfdd034137e38d4a7fec63068973abd7f4300',
        originalBytes: 2821,
        patchedSha256: 'eff98f49455c1bbd9ccc8bbc6cbe26708400aba7691b7fd5c6daeb6da9b2ec63',
        patchedBytes: 2885,
      },
    },
    prodVersion: 6,
    keyConsumer: 'readServiceKey (repo) ; prod encore en lecture directe legacy',
    blocksRevocation: true,
  },
  {
    name: 'scpi-quarterly-certify',
    reason: 'SOURCE_REINTEGRATED_PENDING_DEPLOY',
    recoveredSource: {
      provenance: 'recovered-orphan-provenance-20261129.json',
      keyReadInSource: 'NAMES_KEY_VIA_SHARED',
      patched: {
        keyName: 'scpi_agents',
        keyForm: 'inline',
        originalSha256: '3eff058f4be616e0996cba9498720b9139d252e24158c12843270b829793833f',
        originalBytes: 4791,
        patchedSha256: '28cd90dfc982d97aa56245e9c2f6d0b2b14b143e8c51e3d3b5ecf18b72119520',
        patchedBytes: 4855,
      },
    },
    prodVersion: 6,
    keyConsumer: 'readServiceKey (repo) ; prod encore en lecture directe legacy',
    blocksRevocation: true,
  },
  {
    name: 'scpi-strict-tof-repair',
    reason: 'SOURCE_REINTEGRATED_PENDING_DEPLOY',
    recoveredSource: {
      provenance: 'recovered-orphan-provenance-20261129.json',
      keyReadInSource: 'NAMES_KEY_VIA_SHARED',
      patched: {
        keyName: 'scpi_agents',
        keyForm: 'inline',
        originalSha256: '6989b804baf82004389de7fb885c662f1fb421f80f923371edac2dfebb3fec5b',
        originalBytes: 8876,
        patchedSha256: '5c6ee3c7fd8dbb474292d61bee4044d8aecacc62e4f448ec60623a363f153789',
        patchedBytes: 8940,
      },
    },
    prodVersion: 8,
    keyConsumer: 'readServiceKey (repo) ; prod encore en lecture directe legacy',
    blocksRevocation: true,
  },
  {
    // Fonction déployée dont le **nom est du code source collé** (4 386 caractères). Elle
    // duplique le corps de `send-lead-notification` v9, `verify_jwt=true`, et lit la clé
    // legacy en direct. Elle est invisible dans toute liste lue à l'œil : seul un comptage
    // exhaustif la trouve. Ne pas la supprimer sans autorisation — c'est une mutation de
    // production — mais elle interdit la révocation tant qu'elle existe et lit cette clé.
    name: 'send-lead-notificationimport---serve---from--https---deno-land-std-0-224-0-http-server-ts---import---createClient---from--https---esm-sh--supabase-supabase-js-2----const-corsHeaders--------Access-Control-Allow-Origin-----------Access-Control-Allow-Headers--------authorization--x-client-info--apikey--content-type------Access-Control-Allow-Methods----POST--OPTIONS-------serve-async--req---------if--req-method------OPTIONS---------return-new-Response--ok-----headers--corsHeaders------------try-------const-body---await-req-json---catch------------------const-request_id---body--request_id-------if---request_id----------return-new-Response----------JSON-stringify---ok--false--error---request_id-missing--------------------------status--400------------headers-------corsHeaders---Content-Type----application-json------------------------------------const-SUPABASE_URL---Deno-env-get--SUPABASE_URL--------const-SERVICE_ROLE_KEY---Deno-env-get--SUPABASE_SERVICE_ROLE_KEY--------if---SUPABASE_URL-----SERVICE_ROLE_KEY----------throw-new-Error--Missing-SUPABASE_URL-or-SUPABASE_SERVICE_ROLE_KEY---------------const-supabase---createClient-SUPABASE_URL--SERVICE_ROLE_KEY-----------1--Lire-le-lead-en-base-----const---data--lead--error--leadErr-----await-supabase--------from--contact_submissions----------select-----------------------id--------------created_at--------------form_type--------------context_slug--------------page_url--------------email--------------prenom--------------nom--------------telephone--------------utm_source--------------utm_medium--------------utm_campaign--------------gclid--------------answers--------------notified_at-------------join----------------------eq--request_id---request_id---------maybeSingle---------if--leadErr--throw-new-Error-leadErr-message-------if---lead--throw-new-Error--Lead-not-found-for-request_id------------2--Anti-doublon--d-j--notifi-----stop-----if--lead-notified_at----------return-new-Response-JSON-stringify---ok--true--skipped--true---------------headers-------corsHeaders---Content-Type----application-json--------------------------const-ADMIN_EMAIL---Deno-env-get--ADMIN_EMAIL--------const-RESEND_API_KEY---Deno-env-get--RESEND_API_KEY---------if---ADMIN_EMAIL--throw-new-Error--Missing-ADMIN_EMAIL-secret--------if---RESEND_API_KEY--throw-new-Error--Missing-RESEND_API_KEY-secret---------const-fullName------lead-prenom----------lead-nom---------trim---------const-subject----Nouveau-lead-----lead-form_type-----n-a------lead-context_slug-----n-a-----------const-text------------Date----lead-created_at-----------Email----lead-email-----------Nom----fullName-----n-a------------T-l-phone----lead-telephone-----n-a------------Page----lead-page_url-----n-a------------Form----lead-form_type-----n-a------------Context----lead-context_slug-----n-a------------UTM----lead-utm_source------------lead-utm_medium------------lead-utm_campaign-----------------gclid----lead-gclid-----------------Answers----JSON-stringify-lead-answers------------------request_id----request_id----------join---n------------3--Envoi-email-via-Resend-----const-resendResp---await-fetch--https---api-resend-com-emails-----------method---POST---------headers------------Authorization---Bearer---RESEND_API_KEY-------------Content-Type----application-json------------------body--JSON-stringify--------------IMPORTANT--adapte--from--selon-ton-compte-Resend--domaine-v-rifi--recommand-----------from---MaximusSCPI--onboarding-resend-dev------------to---ADMIN_EMAIL-----------subject----------text-------------------------if---resendResp-ok----------const-errText---await-resendResp-text--------------log-d-erreur-en-base-------await-supabase----------from--contact_submissions------------update---notified_error--errText-------------eq--request_id---request_id----------throw-new-Error--Resend-error----errText-------------------4--Marquer-comme-notifi------await-supabase--------from--contact_submissions----------update---notified_at--new-Date---toISOString----notified_error--null-----------eq--request_id---request_id--------return-new-Response-JSON-stringify---ok--true-------------headers-------corsHeaders---Content-Type----application-json-----------------catch--e--------return-new-Response-JSON-stringify---ok--false--error--String-e--------------status--500--------headers-------corsHeaders---Content-Type----application-json--------------------',
    reason: 'PROD_DRIFT_PENDING_DEPLOY',
    prodVersion: 9,
    keyConsumer: 'SUPABASE_SERVICE_ROLE_KEY (lecture directe)',
    blocksRevocation: true,
  },
  {
    name: 'brevo-setup-recovery201',
    reason: 'NO_SERVICE_KEY_READ',
    prodVersion: 14,
    keyConsumer: 'aucune lecture de clé de service (mesuré sur les octets déployés)',
    blocksRevocation: false,
  },
  {
    name: 'client-access-admin',
    reason: 'NO_SERVICE_KEY_READ',
    prodVersion: 6,
    keyConsumer: 'aucune lecture de clé de service (mesuré sur les octets déployés)',
    blocksRevocation: false,
  },
  {
    name: 'maximus-netlify-one-shot',
    reason: 'NO_SERVICE_KEY_READ',
    prodVersion: 10,
    keyConsumer: 'aucune lecture de clé de service (mesuré sur les octets déployés)',
    blocksRevocation: false,
  },
  {
    name: 'scpi-backfill-discover',
    reason: 'NO_SERVICE_KEY_READ',
    prodVersion: 6,
    keyConsumer: 'aucune lecture de clé de service (mesuré sur les octets déployés)',
    blocksRevocation: false,
  },
  {
    name: 'scpi-historical-trigger',
    reason: 'NO_SERVICE_KEY_READ',
    prodVersion: 6,
    keyConsumer: 'aucune lecture de clé de service (mesuré sur les octets déployés)',
    blocksRevocation: false,
  },
  {
    name: 'scpi-pdf-inspect',
    reason: 'NO_SERVICE_KEY_READ',
    prodVersion: 6,
    keyConsumer: 'aucune lecture de clé de service (mesuré sur les octets déployés)',
    blocksRevocation: false,
  },
  {
    name: 'scpi-pdf-text-test',
    reason: 'NO_SERVICE_KEY_READ',
    prodVersion: 22,
    keyConsumer: 'aucune lecture de clé de service (mesuré sur les octets déployés)',
    blocksRevocation: false,
  },
  {
    name: 'scpi-source-audit',
    reason: 'NO_SERVICE_KEY_READ',
    prodVersion: 6,
    keyConsumer: 'aucune lecture de clé de service (mesuré sur les octets déployés)',
    blocksRevocation: false,
  },
  {
    name: 'scpi-trajectory-qa',
    reason: 'NO_SERVICE_KEY_READ',
    prodVersion: 6,
    keyConsumer: 'aucune lecture de clé de service (mesuré sur les octets déployés)',
    blocksRevocation: false,
  },
  {
    name: 'scpi-trajectory-read',
    reason: 'NO_SERVICE_KEY_READ',
    prodVersion: 6,
    keyConsumer: 'aucune lecture de clé de service (mesuré sur les octets déployés)',
    blocksRevocation: false,
  },
];

/**
 * Évidence de production d'une fonction — schéma v2.
 *
 * Trois défauts du schéma v1 sont corrigés ici, sur constat du contrôle indépendant :
 *
 *  1. **Une déclaration cohérente n'est pas une vérification.** En v1, `ready` pouvait
 *     devenir vrai avec des SHA-256 inventés : `validateProdEvidence` ne vérifiait que la
 *     présence des champs et leur cohérence interne. Désormais `ready` exige une
 *     **attestation de vérification indépendante** lue **hors du dépôt**, dont l'empreinte
 *     est recalculée et dont chaque affirmation est recoupée avec l'évidence.
 *  2. **Le bundle restauré n'était pas le bundle de rollback.** En v1, la restauration était
 *     comparée au bundle **déployé** — donc, pour une fonction déjà migrée, on « restaurait »
 *     le bundle post-migration, ce qui ne défait rien. Désormais `rollbackTarget` est
 *     distinct de `observed`, exige `phase: PRE_MIGRATION` et une identité différente pour
 *     une fonction déjà migrée.
 *  3. **Le réalisateur du test pouvait être son propre vérificateur.** L'attestation exige
 *     une identité de vérificateur distincte de l'opérateur (`performedBy`).
 *
 * Aucun de ces champs ne doit contenir de valeur de clé, de jeton ou de contenu de source.
 */
export const PROD_BUNDLE_EVIDENCE_SCHEMA = Object.freeze({
  schemaVersion: EVIDENCE_SCHEMA_VERSION,
  requiredFields: [
    'schemaVersion', 'stage', 'function', 'observed', 'rollbackTarget', 'custody',
    'restoreDrill', 'attestation',
  ],
  /**
   * Readiness pré-déploiement ≠ validation post-déploiement.
   *
   * Pour une fonction **pas encore migrée**, le bundle à sauvegarder *est* celui qui tourne :
   * exiger `observed ≠ rollbackTarget` interdirait toute préparation avant intervention.
   * Le `stage` rend explicite ce que l'évidence prétend prouver, et `validateManifest`
   * refuse un stage incohérent avec l'état réel de la fonction.
   */
  stages: ['PRE_DEPLOY', 'POST_DEPLOY'],
  observedFields: ['version', 'verifyJwt', 'entrypointSha256', 'dependencies', 'bundleSha256', 'readback'],
  /**
   * Readback fournisseur : la seule source qui dise ce que la prod contient *maintenant*.
   *
   * Un `observed` recopié depuis le registre du dépôt ne prouve rien : il compare une
   * croyance à elle-même. Le readback est donc une lecture provider datée, portant le
   * **projet cible** et une empreinte de **configuration** en plus du code — le contrôle
   * du 25/11 a établi qu'une égalité de SHA de code ne prouve pas l'égalité de configuration.
   */
  readbackFields: [
    'source', 'bundleSource', 'fetchedAt', 'projectRef', 'slug', 'status', 'version', 'verifyJwt',
    'providerEntrypointPath', 'entrypointPath', 'entrypointSha256', 'providerEzbrSha256',
    'dependencies', 'bundleSha256', 'configSha256',
  ],
  /** Ce que la configuration couvre, et qui n'est pas du code. */
  readbackConfigFields: ['projectRef', 'slug', 'version', 'verifyJwt', 'entrypointPath'],
  rollbackTargetFields: [
    'phase', 'version', 'verifyJwt', 'entrypointSha256', 'dependencies', 'bundleSha256',
  ],
  dependencyFields: ['path', 'sha256', 'bytes'],
  custodyFields: [
    'artifactRef', 'artifactSha256', 'owner', 'holdsRestorableArtifact',
    'bindsToBundleSha256', 'bindsToFunction', 'bindsToVersion',
  ],
  restoreDrillFields: [
    'performedAt', 'performedBy', 'result', 'destination', 'journalRef', 'journalSha256',
    'restoredEntrypointSha256', 'restoredBundleSha256',
  ],
  attestationFields: [
    'schemaVersion', 'attestationSha256', 'verifier', 'verifierIdentity', 'signature',
  ],
  /** Champ de signature : clé publique épinglée + valeur. La clé privée est hors dépôt. */
  attestationSignatureFields: ['keyId', 'algorithm', 'value'],
  attestationSignatureAlgorithms: ['ed25519'],
  /** Une restauration ne se prouve jamais sur la production elle-même. */
  restoreDestinations: ['staging-non-prod', 'local-replay', 'disposable-project'],
  /**
   * Toutes les destinations ci-dessus ne prouvent pas la même chose.
   *
   * Un `local-replay` reconstruit le bundle **en mémoire** à partir des octets conservés : il
   * prouve que les octets sont lisibles et reconditionnables, mais il ne traverse **aucune**
   * plateforme de déploiement. Il n'exerce donc ni la résolution des dépendances par le
   * fournisseur, ni la pose de `verify_jwt`, ni le démarrage de la fonction. C'est utile, et
   * c'est conservé comme preuve partielle — mais ce n'est pas une restauration exercée.
   *
   * Seules les destinations où le bundle est **réellement déployé** sur un projet hors
   * production autorisé prouvent qu'on saurait revenir en arrière.
   */
  restoreDestinationsProvingRestore: ['staging-non-prod', 'disposable-project'],
  restoreResults: ['PASS', 'FAIL'],
  /** Une fonction déjà migrée ne peut être « restaurée » que vers son bundle d'avant. */
  rollbackPhases: ['PRE_MIGRATION'],
});

/**
 * Ce que l'attestation externe doit affirmer, et que l'évidence doit recouper.
 *
 * Le contrôle du 25/11 a établi qu'« une égalité de SHA de code seule ne prouve pas
 * l'égalité de configuration » : la signature couvre donc aussi le **projet cible**, la
 * **configuration** observée et l'**identité du readback** qui l'a produite.
 */
export const ATTESTATION_REQUIRED_CLAIMS = Object.freeze([
  'schemaVersion', 'function', 'stage', 'observedBundleSha256', 'rollbackTargetBundleSha256',
  'custodyArtifactSha256', 'custodyArtifactRef', 'restoreJournalSha256',
  'restoredBundleSha256', 'restoreDestination', 'restoreResult',
  'projectRef', 'observedVersion', 'observedVerifyJwt', 'observedConfigSha256',
  'readbackSource', 'readbackFetchedAt',
  'verifier', 'verifierIdentity', 'operator', 'independentOfOperator', 'verifiedAt',
]);

/**
 * Affirmations qu'une attestation doit porter, dérivées de l'évidence.
 *
 * Pourquoi cette fonction existe : le handoff annonçait « les 11 affirmations » alors que
 * `crossCheckAttestation` en exige **22**. Un contrôle indépendant suivant le document
 * signait donc un payload incomplet et le gate répondait onze
 * `MISSING_attestation_claim_*` — après l'exercice de restauration, donc au pire moment.
 *
 * La cause n'était pas la liste elle-même mais son **absence de source unique** : la forme
 * des affirmations n'était écrite qu'en prose dans la documentation, et recopiée à la main
 * dans le test. Elle est désormais produite ici, et le test comme le document en dérivent.
 *
 * Les champs non encore connus valent `null` plutôt que d'être omis : une affirmation
 * absente produit `MISSING_attestation_claim_*`, une affirmation nulle produit
 * `ATTESTATION_CLAIM_MISMATCH_*`. Les deux refusent, mais le second nomme le champ.
 *
 * @param {object} evidence Évidence de production (`security-prod-evidence-v3`).
 * @param {{verifiedAt: string, independentOfOperator?: boolean}} options
 * @returns {object} Affirmations prêtes à être canonisées puis signées.
 */
export function buildAttestationClaims(evidence, options) {
  const ev = evidence ?? {};
  const claims = {
    schemaVersion: ATTESTATION_SCHEMA_VERSION,
    function: ev.function ?? null,
    stage: ev.stage ?? null,
    observedBundleSha256: ev.observed?.bundleSha256 ?? null,
    rollbackTargetBundleSha256: ev.rollbackTarget?.bundleSha256 ?? null,
    custodyArtifactSha256: ev.custody?.artifactSha256 ?? null,
    custodyArtifactRef: ev.custody?.artifactRef ?? null,
    restoreJournalSha256: ev.restoreDrill?.journalSha256 ?? null,
    restoredBundleSha256: ev.restoreDrill?.restoredBundleSha256 ?? null,
    restoreDestination: ev.restoreDrill?.destination ?? null,
    restoreResult: ev.restoreDrill?.result ?? null,
    projectRef: ev.observed?.readback?.projectRef ?? null,
    observedVersion: ev.observed?.version ?? null,
    observedVerifyJwt: ev.observed?.verifyJwt ?? null,
    observedConfigSha256: ev.observed?.readback?.configSha256 ?? null,
    readbackSource: ev.observed?.readback?.source ?? null,
    readbackFetchedAt: ev.observed?.readback?.fetchedAt ?? null,
    verifier: ev.attestation?.verifier ?? null,
    verifierIdentity: ev.attestation?.verifierIdentity ?? null,
    operator: ev.restoreDrill?.performedBy ?? null,
    independentOfOperator: options?.independentOfOperator ?? true,
    verifiedAt: options?.verifiedAt ?? null,
  };
  const missing = ATTESTATION_REQUIRED_CLAIMS.filter((f) => !(f in claims));
  if (missing.length > 0) {
    // Garde de cohérence interne : elle ne peut se déclencher que si la liste des
    // affirmations exigées et leur production divergent, c'est-à-dire dans le défaut même
    // que cette fonction corrige.
    throw new Error(`ATTESTATION_CLAIMS_INCOMPLETE:${missing.join(',')}`);
  }
  return claims;
}

const HEX64 = /^[0-9a-f]{64}$/;

function sha256File(relPath) {
  const abs = join(FUNCTIONS_DIR, relPath);
  if (!existsSync(abs)) return null;
  return createHash('sha256').update(readFileSync(abs)).digest('hex');
}

/**
 * Empreinte canonique d'un bundle : liste triée `chemin + empreinte`.
 *
 * Exportée parce que le collecteur et les tests doivent **recalculer** cette empreinte pour
 * prouver qu'elle correspond au contenu déclaré ; une empreinte recopiée n'est qu'une
 * affirmation.
 */
export function bundleFingerprint(entries) {
  const lines = entries
    .slice()
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    .map((e) => `${e.path}\n${e.sha256 ?? 'MISSING'}\n`)
    .join('');
  return createHash('sha256').update(lines).digest('hex');
}

/**
 * Empreinte de **configuration** d'un bundle déployé, distincte de son empreinte de code.
 *
 * Le contrôle du 25/11 : « une égalité de SHA de code seule ne prouve pas l'égalité de
 * configuration ». Deux bundles au code identique peuvent tourner avec un `verify_jwt`
 * différent, dans un autre projet, sous une autre version : ce sont ces champs — et eux
 * seuls — que `configSha256` lie, pour que la signature les couvre explicitement.
 *
 * @param {{projectRef: string, slug: string, version: number|string, verifyJwt: boolean, entrypointPath?: string}} config
 * @returns {string} SHA-256 hexadécimal canonique.
 */
export function readbackConfigSha256(config) {
  const picked = Object.fromEntries(
    PROD_BUNDLE_EVIDENCE_SCHEMA.readbackConfigFields.map((f) => [f, config?.[f] ?? null]),
  );
  return canonicalJsonSha256(picked);
}

/** Résolution des empreintes de dépôt pour une fonction du périmètre. */
export function resolveRepoFingerprint(fn) {
  const entryPath = `${fn.name}/index.ts`;
  const entrySha = sha256File(entryPath);
  const dependencies = fn.sharedDeps.map((p) => ({ path: p, sha256: sha256File(p) }));
  for (const p of fn.localDeps) {
    dependencies.push({ path: `${fn.name}/${p}`, sha256: sha256File(`${fn.name}/${p}`) });
  }
  const entrypoint = { path: entryPath, sha256: entrySha };
  const missing = [entrypoint, ...dependencies]
    .filter((e) => !e.sha256)
    .map((e) => e.path);
  return {
    entrypoint,
    dependencies,
    bundleSha256: bundleFingerprint([entrypoint, ...dependencies]),
    missing,
  };
}

/** Dépendances locales importées par l'entrypoint (pour détecter un registre incomplet). */
export function declaredImports(entrySource) {
  const specs = new Set();
  const re = /from\s+["'](\.[^"']+)["']/g;
  let m;
  while ((m = re.exec(entrySource)) !== null) specs.add(m[1]);
  const dyn = /import\(\s*["'](\.[^"']+)["']\s*\)/g;
  while ((m = dyn.exec(entrySource)) !== null) specs.add(m[1]);
  return [...specs];
}

function normalizeImport(fnName, spec) {
  if (spec.startsWith('../_shared/')) return spec.replace('../', '');
  if (spec.startsWith('./')) return `${fnName}/${spec.slice(2)}`;
  return spec;
}

/** Évidence de production : un fichier JSON par fonction, sous `prod-bundles/`. */
export function readProdEvidence(name) {
  const p = join(PROD_EVIDENCE_DIR, `${name}.json`);
  if (!existsSync(p)) return undefined;
  try {
    return JSON.parse(readFileSync(p, 'utf8'));
  } catch {
    return undefined;
  }
}

/**
 * Provenance des sources orphelines récupérées, lue **par programme**.
 *
 * Le registre ne peut pas se contenter d'affirmer « la source est revenue » : il doit le
 * prouver contre les mêmes octets que le manifeste de récupération. Ce module relit donc deux
 * artefacts déjà versionnés — `recovered-orphan-provenance-20261129.json` (ce que la session
 * privilégiée a déposé) et `orphanSourceRecoveryExpected.json` (les empreintes établies
 * *avant* la récupération) — et recalcule le SHA-256 du fichier **du dépôt**.
 *
 * Pourquoi ici et pas dans `recoveredOrphanSources.mjs` : ce dernier importe `REPO_ROOT`
 * depuis ce module, donc l'importer en retour créerait un cycle. Les deux prédicats de chemin
 * et de nom déployable viennent donc du paquet de récupération, qui n'importe rien de ce
 * fichier.
 *
 * Ce qui est vérifié, et ce qui ne l'est pas : la provenance atteste que le fichier du dépôt
 * produit l'empreinte attendue **et** qu'elle est celle du corps déployé. Elle n'atteste ni
 * une relecture fournisseur fraîche (un readback daté est une autre preuve), ni la présence
 * de la source dans un commit de `main`, ni qu'un déploiement ait eu lieu. Ces trois
 * affirmations resteraient fausses même avec un SHA correct.
 */
export const RECOVERED_PROVENANCE_PATH = join(HERE, 'recovered-orphan-provenance-20261129.json');
export const RECOVERY_EXPECTED_PATH = join(HERE, 'orphanSourceRecoveryExpected.json');

export function readRecoveredProvenance({
  provenancePath = RECOVERED_PROVENANCE_PATH,
  expectedPath = RECOVERY_EXPECTED_PATH,
} = {}) {
  let provenance;
  let expected;
  try {
    provenance = JSON.parse(readFileSync(provenancePath, 'utf8'));
    expected = JSON.parse(readFileSync(expectedPath, 'utf8'));
  } catch (error) {
    return { entries: new Map(), reason: `PROVENANCE_UNREADABLE:${error.code ?? 'parse'}` };
  }
  const expectedByName = new Map();
  for (const row of expected?.functions ?? []) {
    if (typeof row?.name === 'string' && typeof row?.entrySha256 === 'string') {
      expectedByName.set(row.name, row);
    }
  }
  if (!Array.isArray(provenance?.functions) || expectedByName.size === 0) {
    return { entries: new Map(), reason: 'PROVENANCE_MALFORMED' };
  }
  const entries = new Map();
  for (const row of provenance.functions) {
    if (typeof row?.name !== 'string' || typeof row?.destination !== 'string') continue;
    const expectedSha = expectedByName.get(row.name)?.entrySha256 ?? null;
    const abs = join(REPO_ROOT, row.destination);
    const present = existsSync(abs);
    entries.set(row.name, {
      destination: row.destination,
      declaredSha256: typeof row.entrySha256 === 'string' ? row.entrySha256 : null,
      declaredBytes: Number.isInteger(row.entryBytes) ? row.entryBytes : null,
      expectedSha256: expectedSha,
      prodVersion: row.prodVersion ?? null,
      verifyJwt: row.verifyJwt ?? null,
      projectRef: provenance.project ?? null,
      sourceManifest: provenance.sourceManifest ?? null,
      sourcePresent: present,
      // `destination` est déjà relatif à la racine du dépôt (`supabase/functions/...`) :
      // le hacher via `sha256File` le préfixerait deux fois et rendrait `null`, ce qui
      // ferait passer une provenance fausse pour « non mesurable ».
      measuredSha256: present
        ? createHash('sha256').update(readFileSync(abs)).digest('hex')
        : null,
    });
  }
  return { entries, reason: null };
}

/**
 * Confronte une entrée hors périmètre à sa provenance de récupération.
 *
 * Trois issues seulement, jamais un « à peu près » :
 *  - `null` : la ligne ne revendique aucune récupération, rien à vérifier ici ;
 *  - `[]` : la revendication est prouvée (source présente, SHA des octets déployés, SHA
 *    attendu avant récupération, version et `verify_jwt` tous égaux) ;
 *  - codes : la revendication est fausse ou incomplète, et le registre refuse.
 *
 * @param {object} entry Entrée hors périmètre du registre.
 * @param {{entries: Map<string, object>}} recovery Provenance lue.
 * @returns {string[]|null} Codes d'erreur, vide si conforme, `null` si non revendiqué.
 */
export function verifyRecoveredProvenance(entry, recovery) {
  if (!entry?.recoveredSource) return null;
  const errors = [];
  const rec = recovery?.entries?.get(entry.name);
  if (!rec) return ['RECOVERED_SOURCE_NOT_IN_PROVENANCE'];
  if (rec.projectRef !== PRODUCTION_PROJECT_REF) errors.push('RECOVERED_SOURCE_WRONG_PROJECT');
  if (!rec.sourcePresent) errors.push('RECOVERED_SOURCE_FILE_ABSENT');

  /**
   * Deux preuves distinctes, jamais interchangeables.
   *
   * - **Source non patchée** : les octets du dépôt doivent être le corps déployé, à l'octet
   *   près. On compare directement `measuredSha256` à l'empreinte attendue.
   * - **Source patchée** : les octets ont changé **exprès**, et le nombre de lignes avec eux
   *   (l'import ajouté). Comparer les octets bruts à l'empreinte d'avant récupération est
   *   alors la mauvaise question : elle échouerait toujours, et la seule façon de la faire
   *   passer serait de réécrire l'empreinte attendue — c'est-à-dire de supprimer la preuve.
   *   La question juste est portée par `verifyPatchedSourceProvenance` : retirer le patch
   *   doit rendre exactement ces octets-là.
   *
   * Le trou qu'une exemption naïve ouvrirait est fermé en aval : une entrée qui déclare
   * `patched` sans que l'inverse reproduise l'empreinte est refusée, et une entrée
   * réintégrée sans `patched` est refusée aussi. Aucune des deux branches ne se tait.
   */
  const isPatched = entry.recoveredSource.patched !== undefined;
  // Le manifeste de provenance ne peut pas se contredire : l'empreinte qu'il déclare est
  // celle qu'il attendait, et celle-ci est celle établie **avant** la récupération. Ce
  // contrôle porte sur les deux manifestes entre eux ; il ne dépend donc ni du disque ni du
  // patch, et reste vrai dans les deux états.
  if (!HEX64.test(rec.expectedSha256 ?? '')) errors.push('RECOVERED_SOURCE_EXPECTED_SHA_MISSING');
  else if (HEX64.test(rec.declaredSha256 ?? '') && rec.declaredSha256 !== rec.expectedSha256) {
    errors.push('RECOVERED_SOURCE_DECLARATION_DISAGREES_WITH_EXPECTED');
  }
  if (!isPatched) {
    // Source non patchée : les octets du dépôt **sont** le corps déployé, la comparaison
    // directe est légitime.
    if (HEX64.test(rec.measuredSha256 ?? '') && rec.measuredSha256 !== rec.declaredSha256) {
      errors.push('RECOVERED_SOURCE_FILE_SHA_MISMATCH');
    }
    if (HEX64.test(rec.expectedSha256 ?? '') && rec.measuredSha256 !== rec.expectedSha256) {
      errors.push('RECOVERED_SOURCE_UNEXPECTED_SHA');
    }
  }
  if (rec.prodVersion !== entry.prodVersion) errors.push('RECOVERED_SOURCE_PROD_VERSION_MISMATCH');
  if (typeof entry.recoveredSource.keyReadInSource !== 'string') {
    errors.push('RECOVERED_SOURCE_KEY_READ_UNDECLARED');
  }
  // Une source récupérée n'est jamais un état neutre : soit elle lit encore la clé legacy
  // (migration à faire), soit elle est déjà patchée et relève d'un autre motif. La déclarer
  // « présente » **et** non bloquante laisserait la révocation casser un endpoint.
  if (entry.reason === 'SOURCE_PRESENT_LEGACY_READ_PENDING_MIGRATION'
    && entry.recoveredSource.keyReadInSource !== 'DIRECT_LEGACY') {
    errors.push('RECOVERED_SOURCE_LEGACY_READ_NOT_MEASURED');
  }
  // Et son inverse : un patch clé déclaré sans avoir été écrit laisserait le registre
  // annoncer une migration que les octets du dépôt contredisent.
  if (entry.reason === 'SOURCE_PRESENT_LEGACY_READ_PENDING_MIGRATION'
    && entry.recoveredSource.patched) {
    errors.push('RECOVERED_SOURCE_PATCH_CLAIMED_BUT_LEGACY_STATE');
  }
  if (entry.reason === 'SOURCE_REINTEGRATED_PENDING_DEPLOY'
    && entry.recoveredSource.keyReadInSource !== 'NAMES_KEY_VIA_SHARED') {
    errors.push('RECOVERED_SOURCE_PATCH_READ_NOT_DECLARED');
  }
  if (entry.reason === 'SOURCE_REINTEGRATED_PENDING_DEPLOY' && !entry.recoveredSource.patched) {
    errors.push('RECOVERED_SOURCE_PATCHED_PROVENANCE_MISSING');
  }
  return errors;
}

/** Empreinte SHA-256 canonique d'un objet JSON (clés triées) : elle lie le contenu. */
export function canonicalJsonSha256(value) {
  const canon = (v) => {
    if (Array.isArray(v)) return v.map(canon);
    if (v && typeof v === 'object') {
      return Object.fromEntries(
        Object.keys(v).sort().map((k) => [k, canon(v[k])]),
      );
    }
    return v;
  };
  return createHash('sha256').update(JSON.stringify(canon(value))).digest('hex');
}

/**
 * Résolution réelle (liens symboliques suivis) d'un chemin qui peut ne pas exister encore.
 *
 * `path.resolve` ne fait que normaliser : `../` et un lien symbolique restent invisibles.
 * On remonte donc au premier ancêtre existant, on le résout avec `realpath`, puis on
 * recompose. Un dossier absent ne peut pas être un lien vers le dépôt, mais un ancêtre
 * existant peut l'être — c'est précisément ce cas que v1 laissait passer.
 */
function realpathBestEffort(p, depth = 0) {
  const abs = resolve(p);
  try {
    return realpathSync(abs);
  } catch {
    if (depth > 40) return abs;
    const parent = dirname(abs);
    if (parent === abs) return abs;
    return join(realpathBestEffort(parent, depth + 1), abs.slice(parent.length + 1));
  }
}

function resolveRepoRoot() {
  return realpathBestEffort(REPO_ROOT);
}

/** Un chemin réellement situé dans le dépôt, liens symboliques résolus. */
export function resolvesInsideRepo(p) {
  if (typeof p !== 'string' || p.trim() === '') return false;
  const real = realpathBestEffort(p);
  const root = resolveRepoRoot();
  return real === root || real.startsWith(root + sep);
}

/**
 * Lit un document JSON hors dépôt en vérifiant que sa lecture ne traverse pas le dépôt.
 * @returns {{value: object|null, reason: string|null}}
 */
function readJsonOutsideRepo(p) {
  if (resolvesInsideRepo(p)) return { value: null, reason: 'EVIDENCE_DOCUMENT_INSIDE_REPO' };
  let raw;
  try {
    raw = readFileSync(p, 'utf8');
  } catch {
    return { value: null, reason: 'DOCUMENT_UNREADABLE' };
  }
  try {
    return { value: JSON.parse(raw), reason: null };
  } catch {
    return { value: null, reason: 'DOCUMENT_UNREADABLE' };
  }
}

/**
 * Charge l'ancre de confiance **épinglée dans le dépôt**.
 *
 * Aucune variable d'environnement ne peut la redésigner : c'est la racine de confiance, pas
 * un document. Elle ne contient que des clés publiques et des noms d'identités autorisés.
 */
export function readTrustAnchor(path = TRUST_ANCHOR_PATH) {
  if (!existsSync(path)) return { anchor: null, reason: 'TRUST_ANCHOR_MISSING' };
  try {
    const anchor = JSON.parse(readFileSync(path, 'utf8'));
    if (anchor?.schemaVersion !== TRUST_ANCHOR_SCHEMA_VERSION) {
      return { anchor: null, reason: 'TRUST_ANCHOR_BAD_SCHEMA' };
    }
    if (!Array.isArray(anchor.verifiers) || anchor.verifiers.length === 0) {
      return { anchor: null, reason: 'TRUST_ANCHOR_NO_VERIFIER' };
    }
    return { anchor, reason: null };
  } catch {
    return { anchor: null, reason: 'TRUST_ANCHOR_UNREADABLE' };
  }
}

/** Identité de vérification autorisée par l'ancre (clé publique épinglée). */
export function trustedVerifier(anchor, verifierIdentity) {
  if (!anchor || !verifierIdentity) return null;
  return anchor.verifiers.find((v) => v.identity === verifierIdentity) ?? null;
}

/**
 * Vérifie la signature d'une attestation contre la clé publique épinglée.
 *
 * Le message signé est l'empreinte canonique des affirmations, exactement celle que
 * `crossCheckAttestation` recalcule : signer et vérifier portent donc sur le même octet.
 * Une clé privée qui fuit ne suffit pas à forger : l'identité doit aussi figurer dans
 * l'ancre, et les revocations y sont datées.
 *
 * @param {object} attestation Attestation revendiquée.
 * @param {object|null} anchor Ancre de confiance lue.
 * @returns {string[]} Codes d'erreur (vide = signature valide).
 */
export function verifyAttestationSignature(attestation, anchor) {
  if (!anchor) return ['TRUST_ANCHOR_MISSING'];
  const sig = attestation?.signature;
  if (!sig || typeof sig !== 'object') return ['ATTESTATION_UNSIGNED'];
  const { attestationSignatureFields, attestationSignatureAlgorithms } = PROD_BUNDLE_EVIDENCE_SCHEMA;
  const missing = attestationSignatureFields.filter((f) => typeof sig[f] !== 'string' || sig[f] === '');
  if (missing.length > 0) return missing.map((f) => `MISSING_attestation_signature_${f}`);
  if (!attestationSignatureAlgorithms.includes(sig.algorithm)) {
    return ['UNSUPPORTED_attestation_signature_algorithm'];
  }
  const verifier = trustedVerifier(anchor, attestation.verifierIdentity);
  if (!verifier) return ['ATTESTATION_VERIFIER_NOT_TRUSTED'];
  if (verifier.revokedKeyIds?.includes(sig.keyId) || anchor.revokedKeyIds?.includes(sig.keyId)) {
    return ['ATTESTATION_KEY_REVOKED'];
  }
  // Identité autorisée mais clé publique non encore publiée : rien n'est vérifiable, donc
  // rien n'est prêt. C'est l'état normal avant que le contrôle indépendant provisionne sa clé.
  if (typeof verifier.publicKeyPem !== 'string' || verifier.publicKeyPem.trim() === ''
    || typeof verifier.keyId !== 'string' || verifier.keyId.trim() === '') {
    return ['ANCHOR_KEY_NOT_PROVISIONED'];
  }
  if (verifier.keyId !== sig.keyId) return ['ATTESTATION_KEY_NOT_ANCHORED'];

  const payload = canonicalJsonSha256(
    Object.fromEntries(
      Object.entries(attestation).filter(([k]) => k !== 'signature' && k !== 'attestationSha256'),
    ),
  );
  try {
    const key = createPublicKey({ key: verifier.publicKeyPem, format: 'pem' });
    const ok = cryptoVerify(null, Buffer.from(payload, 'utf8'), key, Buffer.from(sig.value, 'base64'));
    return ok ? [] : ['ATTESTATION_SIGNATURE_INVALID'];
  } catch {
    return ['ATTESTATION_SIGNATURE_UNVERIFIABLE'];
  }
}

/**
 * Charge une attestation de vérification indépendante.
 *
 * Elle est cherchée **hors du dépôt** (`MAXIMUS_ROLLBACK_EVIDENCE_ROOT`), et chaque chemin
 * intermédiaire est résolu réellement : un dossier absent créé sous un lien symbolique vers
 * le dépôt était accepté en v2 (`resolve` seul). Le module ne la fabrique jamais : absente
 * ou forgée, la vérification échoue et `ready` reste faux.
 *
 * @param {string} name Nom de la fonction.
 * @param {{root?: string|null}} [options]
 * @returns {{attestation: object|null, source: string, reason: string|null}}
 */
export function readAttestation(name, options = {}) {
  const root = options.root !== undefined ? options.root : (process.env[EVIDENCE_ROOT_ENV] ?? null);
  if (!root) {
    return { attestation: null, source: 'NONE', reason: 'EVIDENCE_ROOT_UNSET' };
  }
  if (resolvesInsideRepo(root)) {
    return { attestation: null, source: root, reason: 'EVIDENCE_ROOT_INSIDE_REPO' };
  }
  const dir = join(root, 'attestations');
  if (resolvesInsideRepo(dir)) {
    return { attestation: null, source: dir, reason: 'ATTESTATION_DIR_INSIDE_REPO' };
  }
  const p = join(dir, `${name}.json`);
  if (resolvesInsideRepo(p)) {
    return { attestation: null, source: p, reason: 'ATTESTATION_INSIDE_REPO' };
  }
  if (!existsSync(p)) {
    return { attestation: null, source: p, reason: 'ATTESTATION_MISSING' };
  }
  if (!statSync(p).isFile()) {
    return { attestation: null, source: p, reason: 'ATTESTATION_NOT_A_FILE' };
  }
  const { value, reason } = readJsonOutsideRepo(p);
  if (!value) return { attestation: null, source: p, reason: reason ?? 'ATTESTATION_UNREADABLE' };
  return { attestation: value, source: p, reason: null };
}

/**
 * Confronte l'évidence déclarée à une attestation externe **signée**.
 *
 * Une attestation auto-déclarée est un document, pas une vérification : le v2 recalculait
 * une empreinte non signée, donc un opérateur écrivant les deux fichiers pouvait inventer
 * les deux identités et les deux SHA. Le v3 exige en plus une **signature vérifiée contre la
 * clé publique épinglée** de l'ancre de confiance, et un `stage` identique de part et d'autre.
 *
 * @param {object} evidence Évidence de production.
 * @param {object|null} attestation Attestation externe (ou null).
 * @param {object|null} [anchor] Ancre de confiance épinglée (lue si omise).
 * @returns {string[]} Codes d'erreur (vide = recoupement et signature validés).
 */
export function crossCheckAttestation(evidence, attestation, anchor = readTrustAnchor().anchor) {
  if (!attestation || typeof attestation !== 'object') return ['ATTESTATION_MISSING'];
  const errors = [];
  const { attestationFields, requiredFields, stages } = PROD_BUNDLE_EVIDENCE_SCHEMA;

  for (const f of attestationFields) {
    if (!(f in attestation)) errors.push(`MISSING_attestation_${f}`);
  }
  for (const f of ATTESTATION_REQUIRED_CLAIMS) {
    if (!(f in attestation)) errors.push(`MISSING_attestation_claim_${f}`);
  }
  if (attestation.schemaVersion !== ATTESTATION_SCHEMA_VERSION) {
    errors.push('BAD_attestation_schemaVersion');
  }
  if (errors.length > 0) return errors;

  // Le déclarant ne peut pas être son propre vérificateur.
  if (attestation.independentOfOperator !== true) errors.push('ATTESTATION_NOT_INDEPENDENT');
  if (attestation.verifierIdentity === evidence.restoreDrill.performedBy) {
    errors.push('ATTESTATION_VERIFIER_IS_OPERATOR');
  }

  // La signature porte sur les affirmations : sans elle, tout le reste est déclaratif.
  errors.push(...verifyAttestationSignature(attestation, anchor));

  // L'empreinte déclarée doit correspondre au contenu réel des affirmations (sans signature).
  if (typeof attestation.attestationSha256 !== 'string' || !HEX64.test(attestation.attestationSha256)) {
    errors.push('BAD_attestation_attestationSha256');
  } else {
    const claims = Object.fromEntries(
      Object.entries(attestation).filter(([k]) => k !== 'signature' && k !== 'attestationSha256'),
    );
    if (canonicalJsonSha256(claims) !== attestation.attestationSha256) {
      errors.push('ATTESTATION_SHA256_MISMATCH');
    }
  }

  // Recoupement champ par champ : l'attestation doit confirmer l'évidence, pas la doubler.
  // Les affirmations portent aussi l'identité COMPLÈTE du bundle : projet cible, version,
  // verify_jwt, empreinte de configuration et readback qui les a constatés. Une signature
  // qui ne couvrirait que le SHA de code laisserait changer la configuration sans la voir.
  const expect = {
    function: evidence.function,
    stage: evidence.stage,
    observedBundleSha256: evidence.observed?.bundleSha256,
    rollbackTargetBundleSha256: evidence.rollbackTarget?.bundleSha256,
    custodyArtifactSha256: evidence.custody?.artifactSha256,
    custodyArtifactRef: evidence.custody?.artifactRef,
    restoreJournalSha256: evidence.restoreDrill?.journalSha256,
    restoredBundleSha256: evidence.restoreDrill?.restoredBundleSha256,
    restoreDestination: evidence.restoreDrill?.destination,
    restoreResult: evidence.restoreDrill?.result,
    projectRef: evidence.observed?.readback?.projectRef,
    observedVersion: evidence.observed?.version,
    observedVerifyJwt: evidence.observed?.verifyJwt,
    observedConfigSha256: evidence.observed?.readback?.configSha256,
    readbackSource: evidence.observed?.readback?.source,
    readbackFetchedAt: evidence.observed?.readback?.fetchedAt,
    operator: evidence.restoreDrill?.performedBy,
    verifier: evidence.attestation?.verifier,
  };
  for (const [claim, want] of Object.entries(expect)) {
    if (attestation[claim] !== want) errors.push(`ATTESTATION_CLAIM_MISMATCH_${claim}`);
  }
  if (!stages.includes(attestation.stage)) errors.push('BAD_attestation_stage');
  if (typeof attestation.verifiedAt !== 'string' || Number.isNaN(Date.parse(attestation.verifiedAt))) {
    errors.push('BAD_attestation_verifiedAt');
  }
  if (requiredFields.length === 0) errors.push('SCHEMA_EMPTY');
  return errors;
}

/**
 * Valide le bloc `readback` : la lecture fournisseur qui atteste ce que la production
 * contient réellement, dans le bon projet, à l'instant daté.
 *
 * Trois défauts sont refusés ici, tous relevés par le contrôle indépendant du 25/11 :
 *
 *  1. **Comparer le registre à lui-même.** Sans readback, `observed.version` /
 *     `observed.verifyJwt` recopiaient le registre statique du dépôt : le gate ne comparait
 *     qu'une croyance à elle-même (`commonProof` recoupait `fn.prodVersion`).
 *  2. **Oublier le projet cible.** Une évidence décrivant un autre projet que celui qu'on
 *     migre ne prouve rien sur la migration réelle (`READBACK_WRONG_PROJECT`).
 *  3. **Prendre l'égalité du code pour l'égalité de configuration.** `configSha256` lie
 *     version, `verify_jwt`, slug, projet et chemin d'entrypoint ; une empreinte
 *     recalculée qui ne correspond pas au contenu déclaré est refusée.
 *
 * @param {object} observed Bloc `observed` de l'évidence.
 * @param {string} evidenceFunction Nom de fonction déclaré par l'évidence.
 * @returns {string[]} Codes d'erreur (vide = readback exploitable).
 */
export function validateReadback(observed, evidenceFunction) {
  const errors = [];
  const rb = observed?.readback;
  if (!rb || typeof rb !== 'object') return ['MISSING_observed_readback'];

  for (const f of PROD_BUNDLE_EVIDENCE_SCHEMA.readbackFields) {
    if (!(f in rb)) errors.push(`MISSING_readback_${f}`);
  }
  if (errors.length > 0) return errors;

  if (!READBACK_SOURCES.some((s) => typeof rb.source === 'string' && rb.source.startsWith(s.split('{')[0].trim()))) {
    errors.push('READBACK_SOURCE_NOT_PROVIDER');
  }
  // Le contenu vient d'une lecture séparée : sans elle, le readback ne dit pas d'où
  // proviennent les octets dont il publie l'empreinte.
  if (!READBACK_BUNDLE_SOURCES.some(
    (s) => typeof rb.bundleSource === 'string' && rb.bundleSource.startsWith(s.split('{')[0].trim()),
  )) {
    errors.push('READBACK_BUNDLE_SOURCE_NOT_PROVIDER');
  }
  if (rb.status !== READBACK_ACTIVE_STATUS) errors.push('READBACK_STATUS_NOT_ACTIVE');
  if (typeof rb.providerEntrypointPath !== 'string' || rb.providerEntrypointPath === '') {
    errors.push('READBACK_WITHOUT_PROVIDER_ENTRYPOINT');
  }
  // Le chemin canonique doit être celui du registre pour ce slug : un chemin d'une autre
  // fonction rendrait l'identité incomparable au dépôt.
  if (rb.entrypointPath !== `${evidenceFunction}/index.ts`) {
    errors.push('READBACK_ENTRYPOINT_PATH_NOT_REGISTRY_SHAPE');
  }
  if (!HEX64.test(rb.providerEzbrSha256 ?? '')) errors.push('BAD_readback_providerEzbrSha256');
  if (typeof rb.fetchedAt !== 'string' || Number.isNaN(Date.parse(rb.fetchedAt))) {
    errors.push('BAD_readback_fetchedAt');
  }
  if (rb.projectRef !== PRODUCTION_PROJECT_REF) errors.push('READBACK_WRONG_PROJECT');
  if (rb.slug !== evidenceFunction) errors.push('READBACK_OTHER_FUNCTION');
  if (!Number.isInteger(rb.version) || rb.version <= 0) errors.push('BAD_readback_version');
  if (typeof rb.verifyJwt !== 'boolean') errors.push('BAD_readback_verifyJwt');
  for (const [key, code] of [
    ['entrypointSha256', 'BAD_readback_entrypointSha256'],
    ['bundleSha256', 'BAD_readback_bundleSha256'],
    ['configSha256', 'BAD_readback_configSha256'],
  ]) {
    if (!HEX64.test(rb[key])) errors.push(code);
  }
  checkDependencies(rb.dependencies, errors, 'readback');

  // L'empreinte de bundle doit être **recalculable** depuis l'entrypoint et les dépendances
  // déclarés. Sans ce recalcul, `bundleSha256` resterait une valeur déclarée : une empreinte
  // recopiée ne prouve pas le contenu qu'elle prétend résumer.
  if (HEX64.test(rb.entrypointSha256 ?? '')
    && HEX64.test(rb.bundleSha256 ?? '')
    && Array.isArray(rb.dependencies)
    && rb.dependencies.every((d) => typeof d?.path === 'string' && HEX64.test(d?.sha256 ?? ''))) {
    const recomputedBundle = bundleFingerprint([
      { path: `${evidenceFunction}/index.ts`, sha256: rb.entrypointSha256 },
      ...rb.dependencies.map((d) => ({ path: d.path, sha256: d.sha256 })),
    ]);
    if (recomputedBundle !== rb.bundleSha256) errors.push('READBACK_BUNDLE_SHA256_MISMATCH');
  }

  // Le readback n'est pas un commentaire : il doit décrire le MÊME objet que `observed`.
  // Sans cette égalité, on pourrait lire la prod d'un côté et déclarer autre chose de l'autre.
  for (const field of ['version', 'verifyJwt', 'entrypointSha256', 'bundleSha256']) {
    if (field in observed && rb[field] !== observed[field]) {
      errors.push(`READBACK_DISAGREES_WITH_OBSERVED_${field}`);
    }
  }

  // L'empreinte de configuration doit correspondre aux champs qu'elle prétend couvrir.
  if (HEX64.test(rb.configSha256 ?? '')) {
    const recomputed = readbackConfigSha256({
      projectRef: rb.projectRef,
      slug: rb.slug,
      version: rb.version,
      verifyJwt: rb.verifyJwt,
      entrypointPath: rb.entrypointPath ?? null,
    });
    if (recomputed !== rb.configSha256) errors.push('READBACK_CONFIG_SHA256_MISMATCH');
  }
  return errors;
}

/**
 * Vérifie la forme de l'évidence de production (aucune valeur de clé n'y figure) et,
 * surtout, que l'évidence prouve une **restauration possible d'un bundle de rollback
 * distinct** — et non seulement l'identité du bundle actuellement déployé.
 *
 * Le contrôle de forme ne suffit jamais à ouvrir un rollback : la vérification
 * indépendante est faite séparément par `crossCheckAttestation`.
 */
export function validateProdEvidence(evidence) {
  const errors = [];
  const { observedFields, rollbackTargetFields, custodyFields, restoreDrillFields, stages } =
    PROD_BUNDLE_EVIDENCE_SCHEMA;
  if (!evidence || typeof evidence !== 'object') return ['NOT_AN_OBJECT'];
  for (const field of PROD_BUNDLE_EVIDENCE_SCHEMA.requiredFields) {
    if (!(field in evidence)) errors.push(`MISSING_${field}`);
  }
  if ('schemaVersion' in evidence && evidence.schemaVersion !== PROD_BUNDLE_EVIDENCE_SCHEMA.schemaVersion) {
    errors.push('BAD_schemaVersion');
  }
  if ('stage' in evidence && !stages.includes(evidence.stage)) errors.push('BAD_stage');

  const hexField = (obj, key, code) => {
    if (!(key in obj)) return;
    if (!HEX64.test(obj[key])) errors.push(code);
  };

  if ('observed' in evidence) {
    const o = evidence.observed;
    if (!o || typeof o !== 'object') {
      errors.push('BAD_observed');
    } else {
      for (const f of observedFields) if (!(f in o)) errors.push(`MISSING_observed_${f}`);
      hexField(o, 'entrypointSha256', 'BAD_observed_entrypointSha256');
      hexField(o, 'bundleSha256', 'BAD_observed_bundleSha256');
      checkDependencies(o.dependencies, errors, 'observed');
      // L'identité observée ne vaut que si un readback fournisseur la confirme.
      errors.push(...validateReadback(o, evidence.function));
    }
  }

  if ('rollbackTarget' in evidence) {
    const t = evidence.rollbackTarget;
    if (!t || typeof t !== 'object') {
      errors.push('BAD_rollbackTarget');
    } else {
      for (const f of rollbackTargetFields) if (!(f in t)) errors.push(`MISSING_rollbackTarget_${f}`);
      hexField(t, 'entrypointSha256', 'BAD_rollbackTarget_entrypointSha256');
      hexField(t, 'bundleSha256', 'BAD_rollbackTarget_bundleSha256');
      checkDependencies(t.dependencies, errors, 'rollbackTarget');
      if ('phase' in t && !PROD_BUNDLE_EVIDENCE_SCHEMA.rollbackPhases.includes(t.phase)) {
        errors.push('ROLLBACK_TARGET_NOT_PRE_MIGRATION');
      }
    }
  }

  // La cible de rollback doit être un bundle réellement distinct de ce qui est déployé.
  //
  // Distinction séparée par stage : AVANT intervention, la sauvegarde à restaurer *est* le
  // bundle observé (rollback = revenir à l'état courant), et l'exiger distinct interdirait
  // toute préparation. APRÈS migration, une cible identique au bundle déployé ne défait rien
  // et reste refusée. Le sens inverse — un PRE_DEPLOY prétendant avoir déjà migré — est
  // refusé par `validateManifest`, qui connaît l'état réel de chaque fonction.
  if (evidence.observed && evidence.rollbackTarget) {
    const same = evidence.observed.bundleSha256 === evidence.rollbackTarget.bundleSha256;
    if (same && evidence.stage === 'POST_DEPLOY') {
      errors.push('ROLLBACK_TARGET_EQUALS_OBSERVED_BUNDLE');
    }
    if (!same && evidence.stage === 'PRE_DEPLOY' && evidence.rollbackTarget.phase === 'PRE_MIGRATION'
      && evidence.observed.bundleSha256 && evidence.rollbackTarget.bundleSha256) {
      errors.push('ROLLBACK_TARGET_DIFFERS_BEFORE_DEPLOY');
    }
  }

  // Garde de l'artefact : sans artefact conservé et lié, aucune restauration n'est possible.
  if ('custody' in evidence) {
    const c = evidence.custody;
    if (!c || typeof c !== 'object') {
      errors.push('BAD_custody');
    } else {
      for (const f of custodyFields) if (!(f in c)) errors.push(`MISSING_custody_${f}`);
      hexField(c, 'artifactSha256', 'BAD_custody_artifactSha256');
      if ('holdsRestorableArtifact' in c && c.holdsRestorableArtifact !== true) {
        errors.push('CUSTODY_NOT_RESTORABLE');
      }
      if ('artifactRef' in c && (typeof c.artifactRef !== 'string' || c.artifactRef.trim() === '')) {
        errors.push('BAD_custody_artifactRef');
      }
      // La garde doit désigner CETTE fonction dans CETTE version, pas un artefact générique.
      if ('bindsToFunction' in c && c.bindsToFunction !== evidence.function) {
        errors.push('CUSTODY_BINDS_OTHER_FUNCTION');
      }
      if ('bindsToVersion' in c && evidence.rollbackTarget
        && c.bindsToVersion !== evidence.rollbackTarget.version) {
        errors.push('CUSTODY_BINDS_OTHER_VERSION');
      }
      if ('bindsToBundleSha256' in c && evidence.rollbackTarget
        && c.bindsToBundleSha256 !== evidence.rollbackTarget.bundleSha256) {
        errors.push('CUSTODY_BINDS_OTHER_BUNDLE');
      }
    }
  }

  // Restauration réellement effectuée, hors production, reproduisant le bundle de rollback.
  if ('restoreDrill' in evidence) {
    const r = evidence.restoreDrill;
    if (!r || typeof r !== 'object') {
      errors.push('BAD_restoreDrill');
    } else {
      for (const f of restoreDrillFields) if (!(f in r)) errors.push(`MISSING_restoreDrill_${f}`);
      if (!PROD_BUNDLE_EVIDENCE_SCHEMA.restoreDestinations.includes(r.destination)) {
        errors.push('RESTORE_DRILL_ON_PRODUCTION');
      }
      if (!PROD_BUNDLE_EVIDENCE_SCHEMA.restoreResults.includes(r.result)) {
        errors.push('BAD_restoreDrill_result');
      }
      if ('journalRef' in r && (typeof r.journalRef !== 'string' || r.journalRef.trim() === '')) {
        errors.push('BAD_restoreDrill_journalRef');
      }
      if ('journalRef' in r && typeof r.journalRef === 'string' && resolvesInsideRepo(r.journalRef)) {
        errors.push('RESTORE_JOURNAL_INSIDE_REPO');
      }
      hexField(r, 'journalSha256', 'BAD_restoreDrill_journalSha256');
      const target = evidence.rollbackTarget;
      if (target && 'restoredEntrypointSha256' in r
        && r.restoredEntrypointSha256 !== target.entrypointSha256) {
        errors.push('RESTORE_DRILL_ENTRYPOINT_MISMATCH');
      }
      if (target && 'restoredBundleSha256' in r
        && r.restoredBundleSha256 !== target.bundleSha256) {
        errors.push('RESTORE_DRILL_BUNDLE_MISMATCH');
      }
    }
  }
  return errors;
}

function checkDependencies(deps, errors, scope) {
  if (Array.isArray(deps)) {
    for (const d of deps) {
      for (const f of PROD_BUNDLE_EVIDENCE_SCHEMA.dependencyFields) {
        if (!(f in d)) errors.push(`MISSING_${scope}_dependency_${f}`);
      }
      if ('sha256' in d && !HEX64.test(d.sha256)) errors.push(`BAD_${scope}_dependency_sha256`);
    }
  } else if (deps !== undefined) {
    errors.push(`BAD_${scope}_dependencies`);
  }
}

/**
 * Construit le manifeste complet à partir des sources du dépôt.
 * @param {(name: string) => object|undefined} [prodEvidence] Lecteur d'évidence de prod par nom.
 * @param {(name: string) => {attestation: object|null, source: string, reason: string|null}} [attestationReader]
 * @param {object|null} [trustAnchor] Ancre de confiance épinglée (lue depuis le dépôt si omise).
 */
export function buildManifest(
  prodEvidence = readProdEvidence,
  attestationReader = readAttestation,
  trustAnchor = readTrustAnchor().anchor,
  keyConsumerEvidence = () => null,
) {
  const functions = PERIMETER.map((fn) => {
    const repo = resolveRepoFingerprint(fn);
    const entrySource = sha256File(`${fn.name}/index.ts`)
      ? readFileSync(join(FUNCTIONS_DIR, fn.name, 'index.ts'), 'utf8')
      : '';
    const declared = declaredImports(entrySource)
      .map((s) => normalizeImport(fn.name, s))
      .filter((p) => !p.endsWith('.ts') || p.startsWith('_shared/') || p.includes('/'));
    const known = new Set([
      ...fn.sharedDeps,
      ...fn.localDeps.map((p) => `${fn.name}/${p}`),
    ]);
    const undeclaredImports = declared.filter((p) => !known.has(p));

    const evidence = prodEvidence(fn.name) ?? null;
    const evidenceErrors = evidence ? validateProdEvidence(evidence) : ['EVIDENCE_MISSING'];
    const attestation = evidence ? attestationReader(fn.name) : { attestation: null, source: 'NONE', reason: 'EVIDENCE_MISSING' };
    const attestationErrors = evidence
      ? (attestation.attestation
        ? crossCheckAttestation(evidence, attestation.attestation, trustAnchor)
        : [attestation.reason ?? 'ATTESTATION_MISSING'])
      : ['EVIDENCE_MISSING'];
    const overrides = fn.prodDependencyOverrides ?? {};
    const overridesComplete = Object.values(overrides).every(
      (o) => typeof o.sha256 === 'string' && o.sha256.length === 64,
    );
    // Un rollback n'est restaurable que si l'évidence démontre la garde d'un artefact ET
    // une restauration testée, toutes deux confirmées par une attestation **signée**.
    const custodyRestorable = evidence?.custody?.holdsRestorableArtifact === true;
    const drillPassed = evidence?.restoreDrill?.result === 'PASS';
    // Un rejeu local reconstruit le bundle sans traverser la plateforme de déploiement : il
    // prouve la lisibilité des octets, pas qu'une restauration soit possible. Le compter
    // comme équivalent rendrait `rollbackReady` atteignable sans aucun environnement
    // fournisseur — exactement ce que l'arbitrage du 26/11 exclut.
    const drillDestination = evidence?.restoreDrill?.destination ?? null;
    const drillProvesRestore = PROD_BUNDLE_EVIDENCE_SCHEMA
      .restoreDestinationsProvingRestore.includes(drillDestination);
    const signatureVerified = Boolean(
      evidence && attestation.attestation
      && verifyAttestationSignature(attestation.attestation, trustAnchor).length === 0,
    );

    // État réel de la fonction, confronté au `stage` que l'évidence revendique : une
    // évidence PRE_DEPLOY sur une fonction déjà migrée prétendrait que rien n'a changé.
    const expectedStage = fn.deployState === 'DEPLOYED' ? 'POST_DEPLOY' : 'PRE_DEPLOY';
    const stageMatchesDeployState = evidence ? evidence.stage === expectedStage : false;
    const targetsDistinct = Boolean(
      evidence?.observed?.bundleSha256
      && evidence.observed.bundleSha256 !== evidence.rollbackTarget?.bundleSha256,
    );

    // Le readback est la seule pièce qui dise ce que la prod contient *maintenant*. Il doit
    // se recouper avec le registre (une lecture qui contredit le registre n'est pas
    // exploitable), être postérieur au constat qu'il soutient et assez récent pour que le
    // contrôle indépendant l'ait vu, et lier la configuration que la signature couvre.
    //
    // La fraîcheur se mesure contre le `verifiedAt` de l'**attestation signée**, jamais
    // contre `evidence.attestation` (un stub déclaratif) ni contre l'horloge du CI : une
    // évidence commitée doit rester reproductible, sinon `--check` deviendrait faux avec le
    // temps au lieu de signaler un défaut réel.
    const readback = evidence?.observed?.readback ?? null;
    // Le readback doit confirmer le registre. Pour une fonction pas encore déployée, le
    // registre ne connaît aucune version (`prodVersion: null`) et aucun readback ne peut
    // exister : la readiness reste donc hors d'atteinte, ce qui est l'état correct — on ne
    // prépare pas la restauration d'un bundle qui n'a jamais tourné.
    const readbackMatchesRegistry = Boolean(readback
      && readback.version === fn.prodVersion
      && readback.verifyJwt === fn.prodVerifyJwt
      && readback.slug === fn.name
      && readback.projectRef === PRODUCTION_PROJECT_REF);
    const verifiedAtMs = Date.parse(attestation.attestation?.verifiedAt ?? '');
    const readbackMs = Date.parse(readback?.fetchedAt ?? '');
    const readbackFresh = Boolean(
      Number.isFinite(readbackMs)
      && Number.isFinite(verifiedAtMs)
      && readbackMs <= verifiedAtMs
      && verifiedAtMs - readbackMs <= MAX_READBACK_AGE_MS,
    );
    const readbackConfigBound = Boolean(
      readback && HEX64.test(readback.configSha256 ?? '')
      && readback.configSha256 === readbackConfigSha256({
        projectRef: readback.projectRef,
        slug: readback.slug,
        version: readback.version,
        verifyJwt: readback.verifyJwt,
        entrypointPath: readback.entrypointPath ?? null,
      }),
    );

    const commonProof = evidence
      && evidenceErrors.length === 0
      && attestationErrors.length === 0
      && signatureVerified
      && stageMatchesDeployState
      // L'identité vient du **readback fournisseur**, pas du registre du dépôt : comparer
      // `observed` au registre statique reviendrait à confronter une croyance à elle-même.
      && evidence.observed.version === fn.prodVersion
      && evidence.observed.verifyJwt === fn.prodVerifyJwt
      && readbackMatchesRegistry
      && readbackFresh
      && readbackConfigBound
      && overridesComplete
      && custodyRestorable
      && drillPassed
      // La destination doit réellement exercer un déploiement hors production.
      && drillProvesRestore;

    // Readiness AVANT intervention : le bundle sauvegardé est celui qui tourne, la
    // restauration prouve seulement qu'on saurait revenir à l'état courant.
    const preDeployReady = Boolean(commonProof && evidence.stage === 'PRE_DEPLOY' && !targetsDistinct);
    // Validation APRÈS migration : la cible restaurée doit être distincte de ce qui tourne.
    const postDeployReady = Boolean(commonProof && evidence.stage === 'POST_DEPLOY' && targetsDistinct);
    const rollbackReady = fn.deployState === 'DEPLOYED' ? postDeployReady : preDeployReady;

    return {
      name: fn.name,
      deployState: fn.deployState,
      prodVersion: fn.prodVersion,
      prodVerifyJwt: fn.prodVerifyJwt,
      targetVerifyJwt: fn.targetVerifyJwt,
      auth: fn.auth,
      inlineKeyResolution: Boolean(fn.inlineKeyResolution),
      deployGuard: fn.deployGuard ?? null,
      tests: { positive: fn.positiveTest, negative: fn.negativeTest },
      repo,
      entrypointDrift: fn.entrypointDrift ?? null,
      repoDrift: Object.entries(overrides).map(([path, o]) => ({
        path,
        prodSha256: o.sha256,
        repoSha256:
          repo.dependencies.find((d) => d.path.endsWith(path))?.sha256 ?? null,
        prodBytes: o.bytes,
        reason: o.reason,
      })),
      undeclaredImports,
      rollback: {
        strategy: 'RESTORE_CUSTODIED_PROD_BUNDLE',
        prodEvidencePresent: Boolean(evidence),
        stageDeclared: evidence?.stage ?? null,
        stageExpected: expectedStage,
        stageMatchesDeployState,
        prodVersionSeen: evidence?.observed?.version ?? null,
        prodVerifyJwtSeen: evidence?.observed?.verifyJwt ?? null,
        prodEntrypointSha256: evidence?.observed?.entrypointSha256 ?? null,
        prodBundleSha256: evidence?.observed?.bundleSha256 ?? null,
        readback: {
          present: Boolean(evidence?.observed?.readback),
          source: evidence?.observed?.readback?.source ?? null,
          fetchedAt: evidence?.observed?.readback?.fetchedAt ?? null,
          projectRef: evidence?.observed?.readback?.projectRef ?? null,
          version: evidence?.observed?.readback?.version ?? null,
          verifyJwt: evidence?.observed?.readback?.verifyJwt ?? null,
          bundleSha256: evidence?.observed?.readback?.bundleSha256 ?? null,
          configSha256: evidence?.observed?.readback?.configSha256 ?? null,
          matchesRegistry: readbackMatchesRegistry,
          fresh: readbackFresh,
          configBound: readbackConfigBound,
        },
        evidenceErrors,
        attestationErrors,
        attestationSource: attestation.source,
        // Identité constatée ≠ sauvegarde. Ces preuves sont exigées séparément, et pour une
        // fonction déjà migrée la cible restaurée doit être le bundle d'AVANT migration.
        custodyProof: {
          artifactRef: evidence?.custody?.artifactRef ?? null,
          artifactSha256: evidence?.custody?.artifactSha256 ?? null,
          holdsRestorableArtifact: evidence?.custody?.holdsRestorableArtifact === true,
          bindsToBundleSha256: evidence?.custody?.bindsToBundleSha256 ?? null,
        },
        rollbackTarget: {
          phase: evidence?.rollbackTarget?.phase ?? null,
          version: evidence?.rollbackTarget?.version ?? null,
          bundleSha256: evidence?.rollbackTarget?.bundleSha256 ?? null,
          equalsObserved: Boolean(
            evidence?.observed?.bundleSha256
            && evidence.observed.bundleSha256 === evidence.rollbackTarget?.bundleSha256,
          ),
        },
        restoreDrill: {
          performedAt: evidence?.restoreDrill?.performedAt ?? null,
          performedBy: evidence?.restoreDrill?.performedBy ?? null,
          destination: evidence?.restoreDrill?.destination ?? null,
          result: evidence?.restoreDrill?.result ?? null,
          // Un PASS local-replay est une preuve partielle : le bundle a été reconstruit,
          // pas déployé. Ce champ dit lequel des deux, pour qu'aucun lecteur ne confonde.
          provesRestore: drillProvesRestore,
          journalSha256: evidence?.restoreDrill?.journalSha256 ?? null,
        },
        independentlyVerified: attestationErrors.length === 0,
        signatureVerified,
        verifier: attestation.attestation?.verifier ?? null,
        verifierKeyId: attestation.attestation?.signature?.keyId ?? null,
        fingerprintsOnly: !evidence?.custody && !evidence?.restoreDrill,
        preDeployReady,
        postDeployReady,
        ready: rollbackReady,
        blockingReason: rollbackReady
          ? null
          : evidenceErrors.length > 0
            ? evidenceErrors[0]
            : attestationErrors.length > 0
              ? attestationErrors[0]
              : !signatureVerified
                ? 'ATTESTATION_SIGNATURE_NOT_VERIFIED'
                : !stageMatchesDeployState
                  ? 'EVIDENCE_STAGE_MISMATCH'
                  : !readback
                    ? 'MISSING_observed_readback'
                    : !readbackMatchesRegistry
                      ? 'READBACK_DISAGREES_WITH_REGISTRY'
                      : !readbackConfigBound
                        ? 'READBACK_CONFIG_NOT_BOUND'
                        : !readbackFresh
                          ? 'READBACK_STALE_OR_AFTER_VERIFICATION'
                          : !overridesComplete
                            ? 'PROD_DEPENDENCY_FINGERPRINT_MISSING'
                            : !custodyRestorable
                              ? 'CUSTODY_NOT_RESTORABLE'
                              : !drillPassed
                                ? 'RESTORE_DRILL_NOT_PASSED'
                                // Un PASS obtenu par rejeu local n'exerce aucun déploiement.
                                : !drillProvesRestore
                                  ? 'RESTORE_DRILL_NOT_ON_DEPLOYED_ENVIRONMENT'
                                  : fn.deployState === 'DEPLOYED' && !targetsDistinct
                                  ? 'ROLLBACK_TARGET_EQUALS_OBSERVED_BUNDLE'
                                  : 'PROD_BUNDLE_EVIDENCE_INCONSISTENT',
      },
      notes: fn.notes ?? null,
    };
  });

  // Couverture mesurée du registre : chaque entrée n'est classée que si une capture des
  // octets déployés a été fournie. Une absence de capture n'est jamais une conformité —
  // c'est exactement ainsi que 11 consommateurs directs ont pu rester invisibles.
  const capturedEvidence = keyConsumerEvidence?.() ?? null;
  const recoveredProvenance = readRecoveredProvenance();
  const keyConsumerCoverage = (() => {
    const declared = [...PERIMETER, ...OUT_OF_PERIMETER];
    if (!Array.isArray(capturedEvidence)) {
      return { measured: 0, unmeasured: declared.length, divergences: null };
    }
    const divergences = diffRegistryAgainstEvidence(
      { functions: PERIMETER, outOfPerimeter: OUT_OF_PERIMETER },
      capturedEvidence,
    );
    const measured = declared.filter((d) => capturedEvidence.some((e) => e.name === d.name)).length;
    return {
      measured,
      unmeasured: declared.length - measured,
      divergences: divergences.length,
    };
  })();

  const counts = {
    initialPerimeter: PERIMETER.length,
    deployed: functions.filter((f) => f.deployState === 'DEPLOYED').length,
    pendingDeploy: functions.filter((f) => f.deployState === 'PENDING_DEPLOY').length,
    pendingKeyOnlyPatch: functions.filter((f) => f.deployState === 'PENDING_KEY_ONLY_PATCH').length,
    pendingCoordinatedLot: functions.filter((f) => f.deployState === 'PENDING_COORDINATED_LOT').length,
    outOfPerimeter: OUT_OF_PERIMETER.length,
    revocationBlockers: OUT_OF_PERIMETER.filter((f) => f.blocksRevocation).length,
    /**
     * Trois états de source, jamais additionnés sous un même nom :
     *  - `absent`           : rien dans le dépôt, récupération fournisseur requise ;
     *  - `presentLegacy`    : source versionnée à l'octet près, lit encore la clé legacy ;
     *  - `reintegrated`     : source versionnée **et** patch clé déjà écrit.
     * Une quatrième ligne — `recoveredButUnproven` — compte les récupérations revendiquées
     * dont la provenance ne se vérifie pas. Elle doit rester à zéro.
     */
    outOfPerimeterBySourceState: {
      absent: OUT_OF_PERIMETER.filter((f) => f.reason === 'SOURCE_ABSENT_FROM_REPO').length,
      presentLegacy: OUT_OF_PERIMETER
        .filter((f) => f.reason === 'SOURCE_PRESENT_LEGACY_READ_PENDING_MIGRATION').length,
      reintegrated: OUT_OF_PERIMETER
        .filter((f) => f.reason === 'SOURCE_REINTEGRATED_PENDING_DEPLOY').length,
    },
    recoveredButUnproven: OUT_OF_PERIMETER
      .map((f) => verifyRecoveredProvenance(f, recoveredProvenance))
      .filter((codes) => Array.isArray(codes) && codes.length > 0).length,
    // Deux readiness distinctes : préparer le rollback d'une fonction non encore migrée
    // n'autorise rien, et valider une fonction migrée est le seul état qui compte ensuite.
    preDeployReady: functions.filter((f) => f.rollback.preDeployReady).length,
    postDeployReady: functions.filter((f) => f.rollback.postDeployReady).length,
    rollbackReady: functions.filter((f) => f.rollback.ready).length,
    // Couverture mesurée : une entrée du registre n'est classée que sur les octets
    // réellement déployés. `undefined` (aucune capture fournie) ne vaut pas « conforme ».
    keyConsumerMeasured: keyConsumerCoverage.measured,
    keyConsumerUnmeasured: keyConsumerCoverage.unmeasured,
    keyConsumerDivergences: keyConsumerCoverage.divergences,
  };

  return {
    version: MANIFEST_VERSION,
    generatedFrom: 'supabase/functions (empreintes calculées sur les sources du dépôt)',
    trustAnchor: {
      path: 'scripts/security/rollbackVerifierTrustAnchor.json',
      present: Boolean(trustAnchor),
      verifierIdentities: (trustAnchor?.verifiers ?? []).map((v) => v.identity),
    },
    counts,
    functions,
    // Copie défensive : `OUT_OF_PERIMETER` est une constante de module, et un consommateur
    // qui muterait le résultat (test, outil de diagnostic) corromprait le registre pour tout
    // le reste du processus. Le registre est une source de vérité, pas un état mutable.
    outOfPerimeter: OUT_OF_PERIMETER.map((x) => ({
      ...x,
      ...(x.recoveredSource ? { recoveredSource: { ...x.recoveredSource } } : {}),
    })),
    revocationAllowed: counts.revocationBlockers === 0
      && keyConsumerCoverage.unmeasured === 0
      && keyConsumerCoverage.divergences === 0
      && functions.every((f) => f.deployState === 'DEPLOYED')
      && functions.every((f) => f.rollback.ready),
  };
}

/**
 * Rend un nom citable dans un code de violation, sans imprimer un nom atypique de plusieurs
 * milliers de caractères : un journal de CI n'est pas un dépotoir.
 */
function displayForViolation(name) {
  if (typeof name !== 'string') return '<nom invalide>';
  return name.length > 200 ? `<nom de ${name.length} caractères>` : name;
}

/**
 * Rend un nom affichable sans imprimer un nom atypique de plusieurs milliers de caractères.
 */
export function shortName(name) {
  return displayForViolation(name);
}

/** Invariants bloquants. Retourne la liste des violations (vide = conforme). */
export function validateManifest(manifest, recovery = readRecoveredProvenance()) {
  const violations = [];
  const v = (code, detail) => violations.push({ code, detail });
  const recoveredProvenance = recovery;

  if (manifest.version !== MANIFEST_VERSION) v('VERSION_UNKNOWN', manifest.version);

  const names = manifest.functions.map((f) => f.name);
  if (new Set(names).size !== names.length) v('DUPLICATE_FUNCTION', 'registre');
  if (manifest.counts.initialPerimeter !== INITIAL_PERIMETER_SIZE) {
    v('PERIMETER_SIZE', String(manifest.counts.initialPerimeter));
  }
  const sum = manifest.counts.deployed
    + manifest.counts.pendingDeploy
    + manifest.counts.pendingKeyOnlyPatch
    + manifest.counts.pendingCoordinatedLot;
  if (sum !== manifest.counts.initialPerimeter) {
    v('PERIMETER_SUM_MISMATCH', `${sum} != ${manifest.counts.initialPerimeter}`);
  }
  const stateSum = manifest.functions.reduce((acc, f) => acc + 1, 0);
  if (stateSum !== manifest.counts.initialPerimeter) v('STATE_TOTAL_MISMATCH', String(stateSum));

  for (const f of manifest.functions) {
    if (!DEPLOY_STATES.includes(f.deployState)) v('UNKNOWN_STATE', `${f.name}:${f.deployState}`);
    if (f.repo.missing.length > 0) v('SOURCE_MISSING', `${f.name}:${f.repo.missing.join(',')}`);
    if (f.undeclaredImports.length > 0) {
      v('UNDECLARED_DEPENDENCY', `${f.name}:${f.undeclaredImports.join(',')}`);
    }
    if (f.deployState !== 'DEPLOYED' && f.rollback.ready) {
      v('ROLLBACK_READY_BEFORE_DEPLOY', f.name);
    }
    // Défense en profondeur : même si l'évidence passait la validation de forme, un
    // rollback ne peut pas être `ready` sans garde d'artefact, restauration testée,
    // cible pré-migration distincte, vérification **signée** et stage cohérent.
    if (f.rollback.ready) {
      if (!f.rollback.custodyProof?.holdsRestorableArtifact) {
        v('ROLLBACK_READY_WITHOUT_CUSTODY', f.name);
      }
      if (f.rollback.restoreDrill?.result !== 'PASS') {
        v('ROLLBACK_READY_WITHOUT_RESTORE_DRILL', f.name);
      }
      // Un PASS de rejeu local ne prouve pas qu'on saurait redéployer : le gate ne doit pas
      // s'ouvrir sans une restauration exercée sur un environnement de déploiement.
      if (f.rollback.restoreDrill?.provesRestore !== true) {
        v('ROLLBACK_READY_WITHOUT_EXERCISED_RESTORE', f.name);
      }
      if (!f.rollback.independentlyVerified) {
        v('ROLLBACK_READY_WITHOUT_INDEPENDENT_VERIFICATION', f.name);
      }
      // Une empreinte recalculée n'est pas une signature : sans ancre de confiance,
      // l'opérateur qui écrit les deux documents reste son propre vérificateur.
      if (!f.rollback.signatureVerified) {
        v('ROLLBACK_READY_WITHOUT_SIGNATURE', f.name);
      }
      if (!f.rollback.stageMatchesDeployState) {
        v('ROLLBACK_READY_WITH_STAGE_MISMATCH', f.name);
      }
      // Une identité comparée au registre du dépôt ne prouve rien sur la production :
      // sans readback fournisseur frais et lié à la configuration, rien n'est prêt.
      if (!f.rollback.readback?.present) {
        v('ROLLBACK_READY_WITHOUT_PROVIDER_READBACK', f.name);
      }
      if (!f.rollback.readback?.matchesRegistry) {
        v('ROLLBACK_READY_WITH_READBACK_REGISTRY_MISMATCH', f.name);
      }
      if (!f.rollback.readback?.fresh) {
        v('ROLLBACK_READY_WITH_STALE_READBACK', f.name);
      }
      if (!f.rollback.readback?.configBound) {
        v('ROLLBACK_READY_WITHOUT_CONFIG_BINDING', f.name);
      }
      // Une fonction déjà migrée ne peut pas désigner son propre bundle comme cible.
      if (f.deployState === 'DEPLOYED' && f.rollback.rollbackTarget?.equalsObserved) {
        v('ROLLBACK_READY_TARGET_IS_DEPLOYED_BUNDLE', f.name);
      }
      if (!f.rollback.rollbackTarget?.bundleSha256
        || f.rollback.custodyProof?.bindsToBundleSha256 !== f.rollback.rollbackTarget.bundleSha256) {
        v('ROLLBACK_READY_WITHOUT_CUSTODY_BINDING', f.name);
      }
    }
    // Readiness pré-déploiement réservée aux fonctions pas encore migrées ; validation
    // post-déploiement réservée aux fonctions déjà migrées.
    if (f.rollback.preDeployReady && f.deployState === 'DEPLOYED') {
      v('PRE_DEPLOY_READY_ON_DEPLOYED_FUNCTION', f.name);
    }
    if (f.rollback.postDeployReady && f.deployState !== 'DEPLOYED') {
      v('POST_DEPLOY_READY_ON_UNDEPLOYED_FUNCTION', f.name);
    }
    if (f.deployGuard === 'NEVER_DEPLOY_REPO_ENTRYPOINT_VERBATIM'
      && !f.repoDrift.length && !f.entrypointDrift) {
      v('PROTECTED_FUNCTION_WITHOUT_DRIFT_RECORD', f.name);
    }
  }

  for (const x of manifest.outOfPerimeter) {
    if (!EXCLUSION_REASONS.includes(x.reason)) v('UNKNOWN_EXCLUSION_REASON', `${x.name}:${x.reason}`);
    if (manifest.functions.some((f) => f.name === x.name)) {
      v('FUNCTION_IN_BOTH_SCOPES', x.name);
    }
    if (x.reason === 'SOURCE_ABSENT_FROM_REPO' && !x.blocksRevocation) {
      v('ORPHAN_WITHOUT_REVOCATION_BLOCK', x.name);
    }
    if (x.reason === 'SOURCE_PRESENT_LEGACY_READ_PENDING_MIGRATION' && !x.blocksRevocation) {
      v('PRESENT_LEGACY_READ_WITHOUT_REVOCATION_BLOCK', x.name);
    }
    if (x.reason === 'SOURCE_REINTEGRATED_PENDING_DEPLOY' && !x.blocksRevocation) {
      v('REINTEGRATED_PENDING_WITHOUT_REVOCATION_BLOCK', x.name);
    }
    // Une source récupérée doit être prouvée par sa provenance, pas affirmée : le SHA des
    // octets du dépôt est recalculé et comparé aux deux manifestes de récupération.
    for (const code of verifyRecoveredProvenance(x, recoveredProvenance) ?? []) {
      v(code, displayForViolation(x.name));
    }
    // Après écriture du patch clé, les octets ne sont plus ceux du corps déployé : la preuve
    // porte alors sur l'**inverse exact** du patch, qui doit rendre l'empreinte établie avant
    // la récupération. Une déclaration sans cet inverse est refusée.
    for (const code of verifyPatchedSourceProvenance(x, recoveredProvenance)) {
      v(code, displayForViolation(x.name));
    }
    // Le sens inverse compte autant : une ligne qui n'annonce aucune récupération alors que
    // ses octets sont versionnés laisserait exactement l'état obsolète que le contrôle du
    // 30/11 a relevé (registre « source absente » + fichier présent).
    if (!x.recoveredSource && recoveredProvenance?.entries?.has(x.name)
      && recoveredProvenance.entries.get(x.name).sourcePresent) {
      v('RECOVERED_SOURCE_NOT_REGISTERED', x.name);
    }
  }

  if (manifest.revocationAllowed) {
    if (manifest.counts.revocationBlockers !== 0) v('REVOCATION_WITH_BLOCKERS', 'compteur');
    if (manifest.counts.rollbackReady !== manifest.counts.initialPerimeter) {
      v('REVOCATION_WITHOUT_ROLLBACK', 'rollback incomplet');
    }
  }
  return violations;
}

/** Empreintes attendues du registre commité (sans les champs volatils). */
export function ledgerSnapshot(manifest) {
  return {
    version: manifest.version,
    counts: manifest.counts,
    functions: manifest.functions.map((f) => ({
      name: f.name,
      deployState: f.deployState,
      prodVersion: f.prodVersion,
      entrypointSha256: f.repo.entrypoint.sha256,
      dependencies: f.repo.dependencies.map((d) => ({ path: d.path, sha256: d.sha256 })),
      bundleSha256: f.repo.bundleSha256,
      rollbackReady: f.rollback.ready,
    })),
    outOfPerimeter: manifest.outOfPerimeter.map((x) => ({
      name: x.name,
      reason: x.reason,
      // La version d'une orpheline était absente du registre commité : `--check` ne pouvait
      // donc jamais détecter qu'elle avait divergé de la production (v11 annoncé, v8 réel).
      prodVersion: x.prodVersion,
      // `verify_jwt` constaté en production, quand il l'a été. Sans lui, un diagnostic de
      // drift ne peut pas être confronté au registre : une capture divergente passerait
      // silencieusement. `null` veut dire « non consigné », jamais « false ».
      prodVerifyJwt: x.prodVerifyJwt ?? null,
      blocksRevocation: x.blocksRevocation,
      // Une source récupérée n'est pas une source encore absente. Enregistrer cette
      // distinction dans le registre commité est ce qui empêche le dossier dérivé de
      // propager un état obsolète : `--check` compare ce snapshot.
      recoveredSource: x.recoveredSource
        ? {
          provenance: x.recoveredSource.provenance,
          keyReadInSource: x.recoveredSource.keyReadInSource,
          // L'empreinte du fichier **patché** est enregistrée : sans elle, `--check` ne
          // verrait pas qu'une source réintégrée a été modifiée hors patch clé, alors que
          // `blocksRevocation` reste true et que la migration repose sur ces octets.
          patchedSha256: x.recoveredSource.patched?.patchedSha256 ?? null,
        }
        : null,
    })),
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const mode = process.argv[2];
  const manifest = buildManifest();
  const violations = validateManifest(manifest);

  if (mode === '--check') {
    if (violations.length > 0) {
      console.error('Manifeste non conforme :');
      for (const x of violations) console.error(` - ${x.code}: ${x.detail}`);
      process.exit(1);
    }
    const expected = ledgerSnapshot(manifest);
    if (!existsSync(LEDGER_PATH)) {
      console.error(`Registre absent : ${LEDGER_PATH}`);
      process.exit(1);
    }
    const committed = JSON.parse(readFileSync(LEDGER_PATH, 'utf8'));
    if (JSON.stringify(committed) !== JSON.stringify(expected)) {
      console.error('Dérive : le registre commité ne correspond plus aux sources du dépôt.');
      console.error('Régénérer avec : node scripts/security/edgeFunctionDeploymentManifest.mjs --json > '
        + 'scripts/security/edgeFunctionDeploymentManifest.json');
      process.exit(1);
    }
    console.log('Manifeste conforme : périmètre et empreintes cohérents.');
    console.log(`Ancre de confiance : ${manifest.trustAnchor.present ? 'présente' : 'absente'} — `
      + `vérificateurs déclarés : ${manifest.trustAnchor.verifierIdentities.join(', ') || 'aucun'}.`);
    console.log(`Rollback : pré-déploiement ${manifest.counts.preDeployReady}/${manifest.counts.initialPerimeter}, `
      + `post-déploiement ${manifest.counts.postDeployReady}/${manifest.counts.initialPerimeter}, `
      + `ready ${manifest.counts.rollbackReady}/${manifest.counts.initialPerimeter} `
      + `(revocationAllowed=${manifest.revocationAllowed}).`);
    process.exit(0);
  }

  if (mode === '--json') {
    process.stdout.write(`${JSON.stringify(ledgerSnapshot(manifest), null, 2)}\n`);
    process.exit(violations.length > 0 ? 1 : 0);
  }

  /**
   * Émet les affirmations exactes à signer, pour une fonction donnée.
   *
   * Sans ce mode, le contrôle indépendant devait reconstituer les 22 champs à la main depuis
   * une prose — et se trompait (cf. `buildAttestationClaims`). Il lit désormais l'évidence
   * réelle et reçoit l'objet exact que `crossCheckAttestation` recalculera.
   *
   * L'évidence est lue **hors dépôt** : une attestation dont les affirmations viennent d'un
   * fichier versionné ne prouverait rien de plus que ce fichier.
   */
  if (mode === '--attestation-claims') {
    const name = process.argv[3];
    const evidencePath = process.argv[4];
    if (!name || !evidencePath) {
      console.error('Usage : node scripts/security/edgeFunctionDeploymentManifest.mjs '
        + '--attestation-claims <fonction> <chemin-évidence-hors-dépôt>');
      process.exit(2);
    }
    if (resolvesInsideRepo(evidencePath)) {
      console.error('EVIDENCE_DOCUMENT_INSIDE_REPO: l\'évidence lue doit être hors du dépôt.');
      process.exit(1);
    }
    let evidence;
    try {
      evidence = JSON.parse(readFileSync(evidencePath, 'utf8'));
    } catch {
      console.error('DOCUMENT_UNREADABLE: évidence illisible ou non JSON.');
      process.exit(1);
    }
    if (evidence?.function !== name) {
      console.error(`EVIDENCE_OTHER_FUNCTION: l'évidence décrit « ${evidence?.function} », pas « ${name} ».`);
      process.exit(1);
    }
    const claims = buildAttestationClaims(evidence, {
      verifiedAt: process.argv[5] ?? new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
    });
    process.stdout.write(`${JSON.stringify({
      function: name,
      claimCount: ATTESTATION_REQUIRED_CLAIMS.length,
      claims,
      attestationSha256: canonicalJsonSha256(claims),
      signingInstruction: 'Signer canonicalJsonSha256(claims) tel quel (UTF-8) avec ed25519 ; '
        + 'recopier claims et attestationSha256 dans l\'attestation avec la signature.',
    }, null, 2)}\n`);
    process.exit(0);
  }

  console.log(JSON.stringify({ counts: manifest.counts, violations }, null, 2));
  process.exit(violations.length > 0 ? 1 : 0);
}
