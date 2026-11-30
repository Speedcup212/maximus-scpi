/**
 * Tests de l'ordre de déploiement — chaque garde est éprouvée par une mutation.
 *
 * Un test qui lit la constante qu'il vérifie est vacant. Ici les gardes sont exercées sur des
 * entrées SYNTHÉTIQUES construites par le test, et chaque garde a son test négatif : si on la
 * retire du module, le test correspondant doit tomber.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';

import {
  DEPLOY_ACTOR,
  NON_REGRESSION_COUNTER_TABLES,
  ORDER_REFUSALS,
  STEP_ACTORS,
  VERSION_INCREMENT,
  buildDeployOrder,
  buildStages,
  guardLabel,
  loadArtifactVerification,
  measureKeyGuard,
  measureWriteSurface,
  rankSteps,
  renderDeployOrderMarkdown,
} from './keyMigrationDeployOrder.mjs';
import { buildManifest } from './edgeFunctionDeploymentManifest.mjs';

const SHARED = '_shared/serviceKey.ts';

/** Fabrique une arborescence minimale : un dossier de fonctions + une identité scellée. */
function fixture({ sources, perimeter = [], outOfPerimeter = [], sealed = [] }) {
  const root = mkdtempSync(join(tmpdir(), 'deploy-order-'));
  const functionsDir = join(root, 'supabase', 'functions');
  for (const [name, body] of Object.entries(sources)) {
    mkdirSync(join(functionsDir, name), { recursive: true });
    writeFileSync(join(functionsDir, name, 'index.ts'), body);
  }
  const sealedPath = join(root, 'sealed.json');
  writeFileSync(sealedPath, JSON.stringify({ functions: sealed }));
  return {
    functionsDir,
    sealedIdentityPath: sealedPath,
    manifest: {
      version: 'test-manifest',
      functions: perimeter,
      outOfPerimeter,
    },
  };
}

function perimeterEntry(name, prodVersion = 3) {
  return {
    name,
    deployState: 'PENDING_DEPLOY',
    prodVersion,
    dependencies: [{ path: SHARED, sha256: 'a'.repeat(64) }],
  };
}

function outEntry(name, prodVersion = 5, extra = {}) {
  return { name, reason: 'SOURCE_REINTEGRATED_PENDING_DEPLOY', prodVersion, ...extra };
}

function sealedEntry(name, prodVersion = 5) {
  return { name, prodVersion, verifyJwt: false, entrySha256: 'b'.repeat(64), entryBytes: 100 };
}

const GUARDED_SOURCE = `
  import { readServiceKey } from "../_shared/serviceKey.ts";
  const base = Deno.env.get("SUPABASE_URL") || "";
  const key = readServiceKey((k) => Deno.env.get(k), "scpi_agents");
  if(!base||!key) return Response.json({error:"runtime config missing"},{status:500});
  const db = createClient(base, key);
`;

const UNGUARDED_SOURCE = `
  import { readServiceKey } from "../_shared/serviceKey.ts";
  const base = Deno.env.get("SUPABASE_URL") || "";
  const key = readServiceKey((k) => Deno.env.get(k), "scpi_agents");
  const db = createClient(base, key);
  db.from("scpi_indicator_history").insert({});
`;

/* ------------------------------------------------------- mesure des gardes */

test('une garde explicite suivie d\'un rejet est fail-closed', () => {
  const g = measureKeyGuard(GUARDED_SOURCE);
  assert.equal(g.hasExplicitGuard, true);
  assert.equal(g.rejectsWithoutKey, true);
  assert.equal(g.failClosed, true);
});

test('une clé lue sans test explicite n\'est PAS fail-closed', () => {
  const g = measureKeyGuard(UNGUARDED_SOURCE);
  assert.equal(g.hasExplicitGuard, false);
  assert.equal(g.failClosed, false);
});

test('mutation : un test de garde sans rejet effectif n\'est pas fail-closed', () => {
  // Le test de `key` seul ne suffit pas : sans chemin de rejet, la fonction continue et
  // échoue plus loin sur une erreur opaque. C'est exactement la distinction à préserver.
  const source = `if(!key) console.warn("missing"); const db = createClient(base, key);`;
  const g = measureKeyGuard(source);
  assert.equal(g.hasExplicitGuard, true);
  assert.equal(g.rejectsWithoutKey, false);
  assert.equal(g.failClosed, false);
});

test('trois états de garde, jamais deux', () => {
  // « test sans rejet » est un défaut distinct de « sans garde » : le fondre dans l'un des
  // deux fait disparaître une garde qui *ressemble* à une protection en revue de code.
  assert.equal(guardLabel(measureKeyGuard(GUARDED_SOURCE)), 'fail-closed');
  assert.equal(
    guardLabel(measureKeyGuard(`if(!key) console.warn("x"); const db = createClient(base, key);`)),
    'test sans rejet',
  );
  assert.equal(guardLabel(measureKeyGuard(UNGUARDED_SOURCE)), 'sans garde');
});

test('le rapport compte le troisième état séparément', () => {
  const fx = fixture({
    sources: {
      guarded: GUARDED_SOURCE,
      warnonly: `import { readServiceKey } from "../_shared/serviceKey.ts"; if(!key) console.warn("x"); db.from("t").insert({});`,
      none: UNGUARDED_SOURCE,
    },
    perimeter: [perimeterEntry('guarded'), perimeterEntry('warnonly'), perimeterEntry('none')],
    sealed: [sealedEntry('guarded'), sealedEntry('warnonly'), sealedEntry('none')],
  });
  const counts = buildDeployOrder(fx).counts;
  assert.equal(counts.failClosed, 1);
  assert.equal(counts.withoutExplicitGuard, 1);
  assert.equal(counts.guardExpressionWithoutRejection, 1);
  assert.equal(
    counts.failClosed + counts.withoutExplicitGuard + counts.guardExpressionWithoutRejection,
    3,
    'les trois états doivent partitionner le lot',
  );
});

/* ---------------------------------------------------- mesure des écritures */

test('mesure les écritures chaînées et par variable intermédiaire', () => {
  const chained = measureWriteSurface(`
    db.from("scpi_indicator_history").insert({});
    db.from("scpi_bulletins").upsert({});
  `);
  assert.deepEqual(chained.tablesWritten, ['scpi_bulletins', 'scpi_indicator_history']);

  // Forme réelle du dépôt : `.from(...)` puis `.update(` plus loin.
  const split = measureWriteSurface(`
    await db.from("scpi_backfill_queue").update({status:"qa_review"}).eq("id", job.id);
  `);
  assert.deepEqual(split.tablesWritten, ['scpi_backfill_queue']);
});

test('une lecture n\'est pas une écriture', () => {
  const w = measureWriteSurface(`
    const { data } = await db.from("scpi_annual_reports").select("id").eq("slug", "x");
  `);
  assert.deepEqual(w.tablesRead, ['scpi_annual_reports']);
  assert.deepEqual(w.tablesWritten, []);
});

test('les compteurs de non-régression sont détectés, y compris en lecture', () => {
  for (const table of NON_REGRESSION_COUNTER_TABLES) {
    const w = measureWriteSurface(`db.from("${table}").select("*");`);
    assert.equal(w.touchesNonRegressionCounters, true, `${table} doit être reconnue`);
  }
  const quiet = measureWriteSurface(`db.from("contact_submissions").select("*");`);
  assert.equal(quiet.touchesNonRegressionCounters, false);
});

/* ------------------------------------------------------------- plan complet */

test('le plan est total, versionné et attribué à ChatGPT', () => {
  const fx = fixture({
    sources: { alpha: GUARDED_SOURCE, beta: GUARDED_SOURCE },
    perimeter: [perimeterEntry('alpha', 4), perimeterEntry('beta', 8)],
    sealed: [sealedEntry('alpha', 4), sealedEntry('beta', 8)],
  });
  const plan = buildDeployOrder(fx);

  assert.deepEqual(plan.refusals, []);
  assert.equal(plan.deployActor, STEP_ACTORS.CHATGPT);
  assert.equal(plan.counts.functions, 2);
  for (const step of plan.steps) {
    assert.equal(step.actor, DEPLOY_ACTOR);
    assert.equal(step.expectedVersionAfter, step.prodVersionBefore + VERSION_INCREMENT);
  }
});

test('le plan est reproductible : deux appels donnent le même ordre', () => {
  const fx = fixture({
    sources: { zeta: GUARDED_SOURCE, alpha: GUARDED_SOURCE, mu: UNGUARDED_SOURCE },
    perimeter: [perimeterEntry('zeta'), perimeterEntry('alpha')],
    outOfPerimeter: [outEntry('mu')],
    sealed: [sealedEntry('zeta'), sealedEntry('alpha'), sealedEntry('mu')],
  });
  const a = buildDeployOrder(fx).steps.map((s) => s.function);
  const b = buildDeployOrder(fx).steps.map((s) => s.function);
  assert.deepEqual(a, b);
});

test('une fonction gardée passe avant une fonction non gardée', () => {
  const steps = rankSteps([
    { function: 'z-unguarded', guard: { failClosed: false }, writeSurface: { tablesWritten: [], touchesNonRegressionCounters: false } },
    { function: 'a-guarded', guard: { failClosed: true }, writeSurface: { tablesWritten: [], touchesNonRegressionCounters: false } },
  ]);
  assert.deepEqual(steps.map((s) => s.function), ['a-guarded', 'z-unguarded']);
});

test('à garde égale, la lecture seule passe avant l\'écriture, et l\'écriture de compteur en dernier', () => {
  const base = { guard: { failClosed: true } };
  const steps = rankSteps([
    { ...base, function: 'c-counter', writeSurface: { tablesWritten: ['scpi_indicator_history'], touchesNonRegressionCounters: true } },
    { ...base, function: 'b-writes', writeSurface: { tablesWritten: ['contact_submissions'], touchesNonRegressionCounters: false } },
    { ...base, function: 'a-reads', writeSurface: { tablesWritten: [], touchesNonRegressionCounters: false } },
  ]);
  assert.deepEqual(steps.map((s) => s.function), ['a-reads', 'b-writes', 'c-counter']);
});

/* ------------------------------------------------------- refus et mutations */

test('refuse une source absente du dépôt', () => {
  const fx = fixture({
    sources: {},
    perimeter: [perimeterEntry('ghost')],
    sealed: [sealedEntry('ghost')],
  });
  const plan = buildDeployOrder(fx);
  assert.ok(plan.refusals.some((r) => r.code === ORDER_REFUSALS.SOURCE_ABSENT && r.function === 'ghost'));
});

test('mutation : refuse une source qui n\'importe pas le helper partagé', () => {
  const fx = fixture({
    sources: { alpha: `const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");` },
    perimeter: [perimeterEntry('alpha')],
    sealed: [sealedEntry('alpha')],
  });
  const plan = buildDeployOrder(fx);
  assert.ok(plan.refusals.some((r) => r.code === ORDER_REFUSALS.SHARED_HELPER_NOT_IMPORTED));
});

test('mutation : refuse un verify_jwt inconnu au lieu de supposer le défaut fournisseur', () => {
  const fx = fixture({
    sources: { alpha: GUARDED_SOURCE },
    outOfPerimeter: [outEntry('alpha')],
    sealed: [],
  });
  const plan = buildDeployOrder(fx);
  assert.ok(plan.refusals.some((r) => r.code === ORDER_REFUSALS.VERIFY_JWT_UNKNOWN && r.function === 'alpha'));
});

test('mutation : refuse un rollback dont l\'identité pré-migration n\'est pas scellée', () => {
  const fx = fixture({
    sources: { alpha: GUARDED_SOURCE },
    outOfPerimeter: [outEntry('alpha', 9, { verifyJwt: false })],
    sealed: [],
  });
  const plan = buildDeployOrder(fx);
  const refusal = plan.refusals.find(
    (r) => r.code === ORDER_REFUSALS.ROLLBACK_TARGET_UNPROVEN && r.function === 'alpha',
  );
  assert.ok(refusal, 'un déploiement non restaurable doit être refusé');
  assert.equal(plan.steps[0].rollback.targetProven, false);
});

test('mutation : refuse une identité scellée qui décrit une autre version', () => {
  const fx = fixture({
    sources: { alpha: GUARDED_SOURCE },
    perimeter: [perimeterEntry('alpha', 7)],
    sealed: [sealedEntry('alpha', 5)],
  });
  const plan = buildDeployOrder(fx);
  assert.ok(plan.refusals.some((r) => r.code === ORDER_REFUSALS.SEALED_IDENTITY_DISAGREES));
});

test('mutation : refuse une version de production inconnue', () => {
  const fx = fixture({
    sources: { alpha: GUARDED_SOURCE },
    perimeter: [{ name: 'alpha', prodVersion: null, dependencies: [{ path: SHARED }] }],
    sealed: [],
  });
  const plan = buildDeployOrder(fx);
  assert.ok(plan.refusals.some((r) => r.code === ORDER_REFUSALS.PROD_VERSION_UNKNOWN));
});

test('un sceau déclaré n\'est jamais compté comme preuve de rollback', () => {
  const fx = fixture({
    sources: { alpha: GUARDED_SOURCE },
    outOfPerimeter: [
      outEntry('alpha', 5, { verifyJwt: false, rollbackArtifactSha256: 'c'.repeat(64) }),
    ],
    sealed: [],
  });
  const plan = buildDeployOrder(fx);
  const step = plan.steps[0];
  assert.equal(step.rollback.targetProven, false, 'déclaré ne vaut pas prouvé');
  assert.equal(step.rollback.declaredSeal.verified, false);
  assert.ok(plan.refusals.some((r) => r.code === ORDER_REFUSALS.ROLLBACK_TARGET_UNPROVEN));
});

test('manifeste illisible : refus nommé, jamais une exception', () => {
  const plan = buildDeployOrder({ manifest: null });
  assert.deepEqual(plan.refusals.map((r) => r.code), [ORDER_REFUSALS.LEDGER_UNREADABLE]);
  assert.deepEqual(plan.steps, []);
});

/* ----------------------------------------------------------------- paliers */

test('les paliers séparent gardé/non gardé et écriture de compteur', () => {
  const fx = fixture({
    sources: { guarded: GUARDED_SOURCE, unguarded: UNGUARDED_SOURCE, counter: `${GUARDED_SOURCE}\n db.from("scpi_crash_test_status").update({});` },
    perimeter: [perimeterEntry('guarded'), perimeterEntry('counter')],
    outOfPerimeter: [outEntry('unguarded', 5, { verifyJwt: false })],
    sealed: [sealedEntry('guarded'), sealedEntry('counter'), sealedEntry('unguarded', 5)],
  });
  const stages = buildStages(buildDeployOrder(fx));
  assert.equal(stages[0].key, 'GUARDED/NO_COUNTER_WRITE');
  assert.ok(stages[0].functions.includes('guarded'));
  const counterStage = stages.find((s) => s.functions.includes('counter'));
  assert.equal(counterStage.key, 'GUARDED/COUNTER_WRITE');
  const unguardedStage = stages.find((s) => s.functions.includes('unguarded'));
  assert.equal(unguardedStage.key, 'UNGUARDED/COUNTER_WRITE');
  for (const s of stages) assert.match(s.gateAfter, /strict_pass=69/);
});

/* ------------------------------------------------ mesure sur le vrai dépôt */

test('sur le dépôt réel : 14 fonctions, dont 10 avec identité scellée', () => {
  const plan = buildDeployOrder({ manifest: buildManifest() });
  assert.equal(plan.counts.functions, 14, 'le lot doit couvrir exactement 14 fonctions');
  assert.equal(plan.counts.rollbackTargetProven, 10);
  assert.equal(plan.counts.rollbackTargetUnproven, 4);
  assert.equal(
    plan.counts.rollbackTargetProven + plan.counts.rollbackTargetUnproven,
    14,
    'aucune fonction ne doit être silencieusement écartée',
  );
});

test('sur le dépôt réel : les 4 workers réintégrés restent bloqués', () => {
  const plan = buildDeployOrder({ manifest: buildManifest() });
  const blocked = plan.refusals
    .filter((r) => r.code === ORDER_REFUSALS.ROLLBACK_TARGET_UNPROVEN)
    .map((r) => r.function)
    .sort();
  assert.deepEqual(blocked, [
    'scpi-annual-source-discover',
    'scpi-norma-quarterly-ingest',
    'scpi-parallel-backfill-worker',
    'scpi-parallel-discover-worker',
  ]);
});

test('sur le dépôt réel : aucune étape n\'est attribuée à Cursor pour le déploiement', () => {
  const plan = buildDeployOrder({ manifest: buildManifest() });
  for (const step of plan.steps) assert.equal(step.actor, STEP_ACTORS.CHATGPT);
});

test('le module n\'émet aucun appel réseau', () => {
  const source = readFileSync(new URL('./keyMigrationDeployOrder.mjs', import.meta.url), 'utf8');
  // Garde anti-régression : le fichier ne doit contenir aucun verbe réseau.
  assert.doesNotMatch(source, /\bfetch\s*\(/);
  assert.doesNotMatch(source, /https?:\/\//);
  assert.doesNotMatch(source, /node:https?/);
});

test('la seule écriture fichier est le document dérivé, sous docs/security', () => {
  const source = readFileSync(new URL('./keyMigrationDeployOrder.mjs', import.meta.url), 'utf8');
  const writes = [...source.matchAll(/writeFileSync\s*\(/g)];
  assert.equal(writes.length, 1, 'une seule écriture : le document dérivé');
  // Le chemin écrit doit être le document, jamais une source, un registre ou une évidence.
  assert.match(source, /writeFileSync\(target, renderDeployOrderMarkdown\(order\)/);
  assert.match(source, /'docs', 'security', 'ORDRE_DEPLOIEMENT_14_FONCTIONS\.md'/);
});

test('le document dérivé est identique à ce que produirait une régénération', () => {
  // Un document rédigé à la main dérive silencieusement. Celui-ci est comparé au rendu réel.
  const onDisk = readFileSync(
    new URL('../../docs/security/ORDRE_DEPLOIEMENT_14_FONCTIONS.md', import.meta.url),
    'utf8',
  );
  // Le rendu doit partir des mêmes entrées que le CLI : sans la vérification des octets
  // capturés, un plan différent serait comparé à un document qui, lui, l'a consommée.
  const { verification, error } = loadArtifactVerification(
    fileURLToPath(new URL('../../', import.meta.url)),
  );
  assert.equal(error, null, 'vérification des octets capturés illisible');
  const regenerated = renderDeployOrderMarkdown(buildDeployOrder({
    manifest: buildManifest(),
    artifactVerification: verification,
  }));
  assert.equal(
    onDisk.trimEnd(),
    regenerated.trimEnd(),
    'le document a divergé du plan : régénérer avec --write',
  );
});
