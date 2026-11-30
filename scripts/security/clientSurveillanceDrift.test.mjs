/**
 * Preuves du diagnostic de drift `client-surveillance`.
 *
 * Le risque de ce diagnostic n'est pas de se tromper de chiffre : c'est de produire un
 * « patch isolé » qui n'aurait aucun effet sur la production. Les tests négatifs portent donc
 * sur la **faisabilité du patch**, pas seulement sur son contenu.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  TARGET,
  DRIFT_CODES,
  repoSourceFacts,
  readDeployedCapture,
  buildDriftDiagnosis,
  formatDriftDiagnosis,
} from './clientSurveillanceDrift.mjs';
import { buildManifest, PRODUCTION_PROJECT_REF } from './edgeFunctionDeploymentManifest.mjs';
import { applyKeyOnlyPatch } from './applyKeyOnlyPatch.mjs';

const registryEntry = () => {
  const m = buildManifest(() => undefined);
  const x = m.outOfPerimeter.find((o) => o.name === TARGET);
  assert.ok(x, `${TARGET} doit figurer hors périmètre`);
  return x;
};

/** Capture de test : dossier conforme au collecteur, sans contenu de bundle réel. */
function captureDir({ slug = TARGET, version, verifyJwt, projectRef = PRODUCTION_PROJECT_REF, withBin = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'drift-'));
  writeFileSync(join(dir, 'captures.json'), JSON.stringify({
    captures: [{ key: 'abc', slug, version, verifyJwt, projectRef }],
  }));
  if (withBin) writeFileSync(join(dir, 'abc.bin'), 'corps multipart factice');
  return dir;
}

test('le registre consigne la version et verify_jwt constatés de client-surveillance', () => {
  const x = registryEntry();
  assert.equal(x.reason, 'PROD_DRIFT_PENDING_DEPLOY');
  assert.equal(x.prodVersion, 7);
  // Sans cette valeur, une capture fournisseur divergente ne pourrait pas être confrontée.
  assert.equal(x.prodVerifyJwt, false);
  assert.equal(x.blocksRevocation, true);
});

test('la source du dépôt n a qu une version : aucune révision antérieure n existe', () => {
  const facts = repoSourceFacts();
  assert.equal(facts.present, true);
  assert.equal(facts.historySingleVersion, true,
    'si l\'histoire portait plusieurs versions, l\'hypothèse « version antérieure » redeviendrait plausible');
  assert.match(facts.sha256, /^[0-9a-f]{64}$/);
});

test('sans capture fournisseur, aucun patch n est déclaré produisible', () => {
  const diag = buildDriftDiagnosis({ registry: registryEntry(), captureDir: null });
  assert.equal(diag.patch.producible, false);
  assert.ok(diag.patch.blockedBy.includes(DRIFT_CODES.CAPTURE_ABSENT));
  assert.ok(diag.blocking.includes(DRIFT_CODES.PATCH_INAPPLICABLE));
  assert.match(diag.conclusion, /aucun patch prouvé possible/i);
});

test('le patch du dépôt est explicitement déclaré inutile quand les octets déployés manquent', () => {
  const diag = buildDriftDiagnosis({ registry: registryEntry() });
  assert.equal(diag.patch.wouldBeSource, `supabase/functions/${TARGET}/index.ts`);
  assert.equal(diag.patch.wouldBeUseless, true);
  // Le garde-fou : un patch du dépôt ne doit jamais être présenté comme la migration.
  assert.equal(diag.patch.command, null);
});

test('une capture d un autre projet est refusée, pas rapprochée de force', () => {
  const dir = captureDir({ version: 7, verifyJwt: false, projectRef: 'un-autre-projet' });
  try {
    const cap = readDeployedCapture(dir);
    assert.equal(cap.ok, false);
    assert.equal(cap.code, DRIFT_CODES.CAPTURE_WRONG_PROJECT);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('une capture sans version ni verify_jwt est refusée : l identité ne se devine pas', () => {
  const dir = captureDir({ version: undefined, verifyJwt: undefined });
  try {
    const cap = readDeployedCapture(dir);
    assert.equal(cap.ok, false);
    assert.equal(cap.code, DRIFT_CODES.CAPTURE_INCOMPLETE);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('une capture pour une autre fonction est refusée', () => {
  const dir = captureDir({ slug: 'autre-fonction', version: 7, verifyJwt: false });
  try {
    const cap = readDeployedCapture(dir);
    assert.equal(cap.ok, false);
    assert.equal(cap.code, DRIFT_CODES.CAPTURE_INCOMPLETE);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('une capture divergente du registre est signalée, pas absorbée', () => {
  const dir = captureDir({ version: 9, verifyJwt: true });
  try {
    const diag = buildDriftDiagnosis({ registry: registryEntry(), captureDir: dir });
    const ids = diag.findings.map((f) => f.id);
    assert.ok(ids.includes('REGISTRY_VERSION_DIVERGES'), ids.join(','));
    assert.ok(ids.includes('REGISTRY_VERIFY_JWT_DIVERGES'), ids.join(','));
    assert.ok(diag.blocking.includes(DRIFT_CODES.REGISTRY_DIVERGES_FROM_CAPTURE));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('verify_jwt=false en production est nommé comme un fait de sécurité distinct du patch clé', () => {
  const dir = captureDir({ version: 7, verifyJwt: false });
  try {
    const diag = buildDriftDiagnosis({ registry: registryEntry(), captureDir: dir });
    assert.ok(diag.findings.some((f) => f.id === 'VERIFY_JWT_DISABLED_IN_PROD'));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('une capture complète rend le patch produisible, sur les octets déployés seulement', () => {
  const dir = captureDir({ version: 7, verifyJwt: false });
  try {
    const diag = buildDriftDiagnosis({ registry: registryEntry(), captureDir: dir });
    assert.equal(diag.patch.producible, true);
    assert.deepEqual(diag.blocking, []);
    assert.equal(diag.patch.method, 'PATCH_DEPLOYED_BUNDLE_BYTES_ONLY');
    // La commande doit cibler le bundle déployé, jamais le fichier du dépôt.
    assert.match(diag.patch.command, /applyKeyOnlyPatch\.mjs --source/);
    assert.doesNotMatch(diag.patch.command, /supabase\/functions\/client-surveillance/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('le formateur ne revendique jamais une autorisation', () => {
  const text = formatDriftDiagnosis(buildDriftDiagnosis({ registry: registryEntry() }));
  assert.match(text, /aucun déploiement, aucune fusion, aucune révocation/);
  assert.doesNotMatch(text, /revocationAllowed\s*[:=]\s*true/i);
});

test('le patch clé-seule reste applicable à un bundle déployé de la forme attendue', () => {
  // Vérifie que la voie prouvée fonctionne quand les octets existent : le diagnostic renvoie
  // vers un outil réel, pas vers un scénario.
  const bundle = [
    'import { createClient } from "jsr:@supabase/supabase-js@2";',
    'Deno.serve(async (req) => {',
    '  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";',
    '  return new Response(key ? "ok" : "no");',
    '});',
  ].join('\n');
  const { patched, changes } = applyKeyOnlyPatch(bundle, { name: 'scpi_agents' });
  assert.match(patched, /readServiceKey\(/);
  assert.doesNotMatch(patched, /Deno\.env\.get\("SUPABASE_SERVICE_ROLE_KEY"\)/);
  assert.equal(changes.filter((c) => c.kind === 'KEY_RESOLUTION_REPLACED').length, 1);
});
