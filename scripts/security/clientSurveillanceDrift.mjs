/**
 * Diagnostic du drift `client-surveillance` — et refus explicite de patcher un fantôme.
 *
 * ## Le problème que ce module traite
 *
 * Le registre classe `client-surveillance` en `PROD_DRIFT_PENDING_DEPLOY` : production
 * **v7**, `verify_jwt=false`, lisant `SUPABASE_SERVICE_ROLE_KEY` en direct ; et la source du
 * dépôt serait un « autre code, non déployé ». Le contrôle du 30/11 demande le diagnostic et
 * un patch isolé.
 *
 * Le diagnostic, lui, bute sur un fait vérifiable : `supabase/functions/client-surveillance/
 *` n'a **qu'un seul contenu** dans toute l'histoire du dépôt (`fb79ca35`, réécrit en
 * `53791a1f` le 07/10/2026), et ce contenu est celui qu'on lit aujourd'hui. Si les octets
 * déployés divergent, ce n'est donc pas « une version antérieure du dépôt » — il n'en existe
 * aucune. Le bundle de production vient d'ailleurs, et **aucun commit ne peut le restaurer**.
 *
 * Conséquence : produire un « patch isolé » en modifiant la source du dépôt ne migrerait pas
 * la production. Ce serait un patch de rien, qui donnerait en plus une fausse impression de
 * progrès et pousserait à déployer un fichier jamais exercé (le `client-surveillance` du
 * dépôt dépend de `npm:@supabase/server@1`, dont `ctx.supabaseAdmin` n'est pas exercé par les
 * tests). Le module refuse donc, et dit précisément ce qui manque.
 *
 * ## Ce que ce module ne fait pas
 *
 * Aucun appel réseau, aucune lecture de secret, aucune écriture dans `supabase/functions/`.
 * Il compare des faits : ce que le registre déclare, ce que le disque contient, et ce que
 * l'histoire git permet d'affirmer.
 */
import { existsSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

import { FUNCTIONS_DIR, REPO_ROOT, PRODUCTION_PROJECT_REF } from './edgeFunctionDeploymentManifest.mjs';

export const TARGET = 'client-surveillance';

/**
 * Codes de refus. Chacun nomme une impossibilité distincte : « je ne peux pas produire un
 * patch prouvé » n'est pas « le patch est inutile », et confondre les deux ferait passer une
 * lacune de preuve pour une décision.
 */
export const DRIFT_CODES = Object.freeze({
  CAPTURE_ABSENT: 'DRIFT_CAPTURE_ABSENT',
  CAPTURE_INCOMPLETE: 'DRIFT_CAPTURE_INCOMPLETE',
  CAPTURE_WRONG_PROJECT: 'DRIFT_CAPTURE_WRONG_PROJECT',
  CAPTURE_OTHER_FUNCTION: 'DRIFT_CAPTURE_OTHER_FUNCTION',
  NO_LEGACY_READ_IN_DEPLOYED: 'DRIFT_NO_LEGACY_READ_IN_DEPLOYED_BUNDLE',
  REGISTRY_DIVERGES_FROM_CAPTURE: 'DRIFT_REGISTRY_DIVERGES_FROM_DEPLOYED_BUNDLE',
  REPO_SOURCE_NEVER_DEPLOYED: 'DRIFT_REPO_SOURCE_NEVER_MATCHED_ANY_COMMIT',
  PATCH_INAPPLICABLE: 'DRIFT_PATCH_INAPPLICABLE_TO_DEPLOYED_BUNDLE',
});

/**
 * Faits sur la source du dépôt, mesurés — jamais supposés.
 *
 * `commitCount` vaut 1 : c'est ce fait qui rend l'hypothèse « la source du dépôt est une
 * version antérieure » réfutable. Le compter plutôt que l'écrire est le point du module.
 *
 * @param {{cwd?: string, git?: Function}} [io]
 */
export function repoSourceFacts(io = {}) {
  const cwd = io.cwd ?? REPO_ROOT;
  const git = io.git ?? ((args) => execFileSync('git', args, {
    cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  }));
  const entry = join(FUNCTIONS_DIR, TARGET, 'index.ts');
  const present = existsSync(entry);
  let commits = [];
  let gitAvailable = true;
  try {
    const raw = git(['log', '--format=%H', '--follow', '--', `supabase/functions/${TARGET}/index.ts`]);
    commits = raw.split('\n').map((s) => s.trim()).filter(Boolean);
  } catch {
    gitAvailable = false;
  }
  return {
    path: `supabase/functions/${TARGET}/index.ts`,
    present,
    sha256: present ? createHash('sha256').update(readFileSync(entry)).digest('hex') : null,
    commitCount: gitAvailable ? commits.length : null,
    // Un seul contenu dans toute l'histoire : aucune révision antérieure à restaurer.
    historySingleVersion: gitAvailable ? commits.length <= 1 : null,
    gitAvailable,
  };
}

/**
 * Lit une capture fournisseur du bundle déployé, si elle existe.
 *
 * La forme attendue est celle du collecteur (`collectReadback.mjs --capture`) : un corps
 * multipart et son en-tête. Le module ne devine jamais l'identité d'une capture : sans
 * `projectRef`, sans slug ou sans version, il refuse au lieu de supposer.
 *
 * @param {string|null} dir Dossier de capture, ou `null` si aucune n'est fournie.
 * @returns {{ok: boolean, code?: string, detail?: string, bundle?: object}}
 */
export function readDeployedCapture(dir) {
  if (!dir) return { ok: false, code: DRIFT_CODES.CAPTURE_ABSENT, detail: 'aucune capture fournie' };
  if (!existsSync(dir)) {
    return { ok: false, code: DRIFT_CODES.CAPTURE_ABSENT, detail: `dossier introuvable : ${dir}` };
  }
  const indexPath = join(dir, 'captures.json');
  if (!existsSync(indexPath)) {
    return { ok: false, code: DRIFT_CODES.CAPTURE_INCOMPLETE, detail: 'captures.json absent : identité non prouvable' };
  }
  let index;
  try {
    index = JSON.parse(readFileSync(indexPath, 'utf8'));
  } catch {
    return { ok: false, code: DRIFT_CODES.CAPTURE_INCOMPLETE, detail: 'captures.json illisible' };
  }
  const rows = Array.isArray(index?.captures) ? index.captures : [];
  const row = rows.find((c) => c?.slug === TARGET) ?? null;
  if (!row) {
    return { ok: false, code: DRIFT_CODES.CAPTURE_INCOMPLETE, detail: `aucune capture pour ${TARGET}` };
  }
  if (row.projectRef !== PRODUCTION_PROJECT_REF) {
    return { ok: false, code: DRIFT_CODES.CAPTURE_WRONG_PROJECT, detail: String(row.projectRef ?? 'inconnu') };
  }
  if (!Number.isInteger(row.version) || typeof row.verifyJwt !== 'boolean') {
    return { ok: false, code: DRIFT_CODES.CAPTURE_INCOMPLETE, detail: 'version ou verify_jwt non consignés' };
  }
  return {
    ok: true,
    bundle: {
      slug: row.slug,
      projectRef: row.projectRef,
      version: row.version,
      verifyJwt: row.verifyJwt,
      // Le contenu lui-même est nécessaire : sans lui, aucun patch ne peut être *prouvé*
      // applicable. On ne le cherche donc pas ailleurs que dans la capture.
      binaryPath: typeof row.key === 'string' ? join(dir, `${row.key}.bin`) : null,
    },
  };
}

/**
 * Construit le diagnostic complet.
 *
 * @param {object} [options]
 * @param {object} options.registry Entrée du registre pour `TARGET`.
 * @param {string|null} [options.captureDir] Dossier de capture fournisseur.
 * @param {object} [options.io] Injection pour les tests (`repoFacts`, `capture`).
 */
export function buildDriftDiagnosis(options = {}) {
  const registry = options.registry ?? {};
  const repo = options.io?.repoFacts ?? repoSourceFacts();
  const capture = options.io?.capture ?? readDeployedCapture(options.captureDir ?? null);

  const findings = [];
  const blocking = [];

  // 1. Ce que la production fait réellement, et si c'est prouvé.
  if (!capture.ok) {
    blocking.push(capture.code);
    findings.push({
      id: 'DEPLOYED_BUNDLE_UNMEASURED',
      statement: 'le code déployé n\'est pas capturé : rien ne peut être affirmé sur sa lecture de clé',
      code: capture.code,
      detail: capture.detail ?? null,
    });
  } else {
    const b = capture.bundle;
    if (b.version !== registry.prodVersion) {
      blocking.push(DRIFT_CODES.REGISTRY_DIVERGES_FROM_CAPTURE);
      findings.push({
        id: 'REGISTRY_VERSION_DIVERGES',
        statement: `le registre annonce v${registry.prodVersion}, la capture dit v${b.version}`,
        code: DRIFT_CODES.REGISTRY_DIVERGES_FROM_CAPTURE,
      });
    }
    if (b.verifyJwt !== registry.prodVerifyJwt) {
      blocking.push(DRIFT_CODES.REGISTRY_DIVERGES_FROM_CAPTURE);
      findings.push({
        id: 'REGISTRY_VERIFY_JWT_DIVERGES',
        statement: `le registre annonce verify_jwt=${registry.prodVerifyJwt}, la capture dit ${b.verifyJwt}`,
        code: DRIFT_CODES.REGISTRY_DIVERGES_FROM_CAPTURE,
      });
    }
    // Un `verify_jwt=faux` sur une fonction à session utilisateur n'est pas un détail de
    // configuration : c'est ce qui la rend appelable sans JWT. Le diagnostic le nomme, mais
    // il ne peut pas être « corrigé » par un patch clé — c'est une décision de déploiement.
    if (b.verifyJwt === false) {
      findings.push({
        id: 'VERIFY_JWT_DISABLED_IN_PROD',
        statement: 'la production sert verify_jwt=false sur une fonction appelée avec la session '
          + 'utilisateur : la garde d\'authentification ne vient donc que du code interne',
      });
    }
  }

  // 2. Le fait qui décide de la faisabilité du patch.
  if (repo.present && repo.historySingleVersion === true) {
    findings.push({
      id: 'REPO_SOURCE_NEVER_DEPLOYED',
      statement: 'la source du dépôt n\'a qu\'un seul contenu dans toute son histoire : '
        + 'si les octets déployés divergent, aucune révision antérieure ne peut les restaurer '
        + 'et modifier le dépôt ne modifierait pas la production',
      code: DRIFT_CODES.REPO_SOURCE_NEVER_DEPLOYED,
    });
  }

  /**
   * Verdict sur le patch : il n'est produisible que si le **bundle déployé** est disponible.
   * La source du dépôt ne remplace jamais la capture — c'est exactement la confusion qui a
   * fait écrire plus tôt que le patch du dépôt migrerait la production.
   */
  const patchable = capture.ok && typeof capture.bundle.binaryPath === 'string'
    && existsSync(capture.bundle.binaryPath);
  if (!patchable) {
    blocking.push(DRIFT_CODES.PATCH_INAPPLICABLE);
  }

  return {
    schema: 'client-surveillance-drift-diagnosis-v1',
    target: TARGET,
    registry: {
      reason: registry.reason ?? null,
      prodVersion: registry.prodVersion ?? null,
      prodVerifyJwt: registry.prodVerifyJwt ?? null,
      blocksRevocation: registry.blocksRevocation === true,
      keyConsumerDeclared: registry.keyConsumer ?? null,
    },
    repo,
    deployed: capture.ok ? capture.bundle : null,
    findings,
    patch: {
      producible: patchable,
      // La seule façon prouvée : patcher les octets déployés, comme `scpi-certified-promote`.
      method: 'PATCH_DEPLOYED_BUNDLE_BYTES_ONLY',
      wouldBeSource: 'supabase/functions/client-surveillance/index.ts',
      wouldBeUseless: !patchable,
      blockedBy: patchable ? [] : [...new Set(blocking)],
      command: patchable
        ? `node scripts/security/applyKeyOnlyPatch.mjs --source <bundle-déployé/${TARGET}> --out <patché> --diff`
        : null,
    },
    blocking: [...new Set(blocking)],
    /**
     * Ce que ce diagnostic **ne** conclut pas : il ne dit pas que la révocation est sûre, ni
     * que la fonction n'est pas cassée aujourd'hui. Il dit qu'on ne peut pas produire de patch
     * prouvé sans les octets déployés.
     */
    conclusion: patchable
      ? 'bundle déployé disponible : patch clé-seule applicable sur les octets réels'
      : 'aucun patch prouvé possible : les octets déployés sont nécessaires, la source du dépôt ne les remplace pas',
  };
}

/** Rend le diagnostic lisible, sans jamais imprimer de contenu de bundle. */
export function formatDriftDiagnosis(diag) {
  const lines = [];
  lines.push(`Diagnostic du drift — ${diag.target}`);
  lines.push('');
  lines.push(`Registre : ${diag.registry.reason} · prod v${diag.registry.prodVersion}`
    + ` · verify_jwt=${diag.registry.prodVerifyJwt} · bloque la révocation : ${diag.registry.blocksRevocation ? 'oui' : 'non'}`);
  lines.push('');
  lines.push('Source du dépôt (mesurée) :');
  lines.push(`  fichier        : ${diag.repo.path}${diag.repo.present ? '' : ' (absent)'}`);
  lines.push(`  empreinte      : ${diag.repo.sha256 ?? 'non calculable'}`);
  lines.push(`  contenu unique : ${diag.repo.historySingleVersion === null ? 'histoire git indisponible' : diag.repo.historySingleVersion ? 'oui' : 'non'}`);
  lines.push('');
  lines.push('Constats :');
  for (const f of diag.findings) {
    lines.push(`  - [${f.id}] ${f.statement}`);
  }
  if (diag.findings.length === 0) lines.push('  - aucun');
  lines.push('');
  lines.push(`Patch isolé : ${diag.patch.producible ? 'PRODUISIBLE' : 'NON PRODUISIBLE'}`);
  if (!diag.patch.producible) {
    lines.push(`  bloqué par : ${diag.patch.blockedBy.join(', ')}`);
    lines.push('  modifier la source du dépôt ne modifierait pas la production.');
  } else {
    lines.push(`  commande : ${diag.patch.command}`);
  }
  lines.push('');
  lines.push(`Conclusion : ${diag.conclusion}`);
  lines.push('Constat, jamais une autorisation : aucun déploiement, aucune fusion, aucune révocation.');
  return lines.join('\n');
}

function argValue(argv, flag) {
  const i = argv.indexOf(flag);
  return i === -1 ? null : argv[i + 1] ?? null;
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  const { buildManifest } = await import('./edgeFunctionDeploymentManifest.mjs');
  const registry = buildManifest(() => undefined).outOfPerimeter.find((x) => x.name === TARGET) ?? {};
  const diag = buildDriftDiagnosis({
    registry,
    captureDir: argValue(process.argv.slice(2), '--capture'),
  });
  console.log(formatDriftDiagnosis(diag));
  process.exit(diag.patch.producible ? 0 : 1);
}
