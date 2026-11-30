import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import {
  ARTIFACT_REFUSALS,
  VERIFICATION_SCHEMA,
  verifyCapturedArtifact,
  verifyRevocationBlockers,
  renderVerificationSummary,
} from './verifyCapturedArtifacts.mjs';
import { buildManifest } from './edgeFunctionDeploymentManifest.mjs';
import { buildDeployOrder, ORDER_REFUSALS } from './keyMigrationDeployOrder.mjs';

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

/**
 * Construit une capture synthétique sous une racine hors dépôt.
 *
 * Les contenus sont des marqueurs inertes : ce qui est éprouvé est la mécanique de
 * vérification, jamais une valeur de production (le dépôt est public).
 */
function makeCapture(root, slug, overrides = {}) {
  const dir = join(root, 'artifacts');
  mkdirSync(dir, { recursive: true });
  const entrypoint = overrides.entrypoint ?? 'export default () => "marqueur-inerte";\n';
  const boundary = '----BancDeTest';
  const body = [
    `--${boundary}`,
    'Content-Disposition: form-data; name="metadata"',
    '',
    JSON.stringify({ module_count: 1, deno2_entrypoint_path: 'source/index.ts' }),
    `--${boundary}`,
    'Content-Disposition: form-data; name="file"; filename="source/index.ts"',
    'Content-Type: application/typescript',
    '',
    entrypoint,
    `--${boundary}--`,
    '',
  ].join('\r\n');
  const bytes = Buffer.from(body, 'utf8');
  writeFileSync(join(dir, `${slug}.multipart.bin`), bytes);

  const seal = {
    schemaVersion: 'rollback-custody-artifact-v1',
    function: slug,
    projectRef: 'ygvsddcpohsnaowofuwc',
    capturedAt: '2026-11-30T07:00:00.000Z',
    version: overrides.version ?? 8,
    verifyJwt: overrides.verifyJwt ?? false,
    status: 'ACTIVE',
    providerEntrypointPath: 'file:///tmp/user_fn_x/source/index.ts',
    providerEzbrSha256: overrides.providerEzbrSha256 ?? 'a'.repeat(64),
    contentType: `multipart/form-data; boundary=${boundary}`,
    artifactBytes: bytes.length,
    artifactSha256: overrides.artifactSha256 ?? sha256(bytes) ,
    entrypointSha256: overrides.entrypointSha256 ?? sha256(Buffer.from(entrypoint, 'utf8')),
    bundleSha256: 'b'.repeat(64),
    configSha256: 'c'.repeat(64),
    dependencies: overrides.dependencies ?? [],
  };
  writeFileSync(join(dir, `${slug}.seal.json`), JSON.stringify(seal, null, 2));
  return { dir, bytes, seal };
}

function withRoot(fn) {
  const root = mkdtempSync(join(tmpdir(), 'maximus-capture-'));
  try {
    return fn(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test('positif : une capture intègre est vérifiée, empreintes recalculées', () => {
  withRoot((root) => {
    const { seal } = makeCapture(root, 'alpha');
    const v = verifyCapturedArtifact('alpha', { root });
    assert.equal(v.verified, true);
    assert.equal(v.artifactSha256, seal.artifactSha256);
    assert.equal(v.version, 8);
    assert.equal(v.verifyJwt, false);
    assert.deepEqual(v.refusals, []);
  });
});

test('négatif : des octets déplacés sont refusés, et l\'écart est nommé', () => {
  withRoot((root) => {
    const { dir } = makeCapture(root, 'alpha');
    writeFileSync(join(dir, 'alpha.multipart.bin'), 'octets remplacés');
    const v = verifyCapturedArtifact('alpha', { root });
    assert.equal(v.verified, false);
    assert.ok(v.refusals.some((r) => r.code === ARTIFACT_REFUSALS.ARTIFACT_SHA256_MISMATCH));
  });
});

test('négatif : une capture absente n\'est pas « conforme », elle est non mesurée', () => {
  withRoot((root) => {
    const v = verifyCapturedArtifact('absente', { root });
    assert.equal(v.verified, false);
    assert.equal(v.artifactSha256, null);
    assert.deepEqual(v.refusals.map((r) => r.code), [ARTIFACT_REFUSALS.CAPTURE_MISSING]);
  });
});

test('négatif : un sceau qui décrit une autre fonction est refusé', () => {
  withRoot((root) => {
    const { dir } = makeCapture(root, 'alpha');
    const seal = JSON.parse(readFileSync(join(dir, 'alpha.seal.json'), 'utf8'));
    seal.function = 'beta';
    writeFileSync(join(dir, 'alpha.seal.json'), JSON.stringify(seal));
    const v = verifyCapturedArtifact('alpha', { root });
    assert.equal(v.verified, false);
    assert.equal(v.refusals[0].code, ARTIFACT_REFUSALS.SEAL_OTHER_FUNCTION);
  });
});

test('négatif : l\'empreinte de stockage fournisseur absente ne vaut pas un zéro', () => {
  withRoot((root) => {
    makeCapture(root, 'alpha', { providerEzbrSha256: '' });
    const v = verifyCapturedArtifact('alpha', { root });
    assert.equal(v.verified, false);
    assert.ok(v.refusals.some((r) => r.code === ARTIFACT_REFUSALS.PROVIDER_EZBR_UNMEASURED));
  });
});

test('négatif : un entrypoint modifié dans les octets contredit le sceau', () => {
  withRoot((root) => {
    const { dir } = makeCapture(root, 'alpha');
    // Octets ET sceau restent cohérents entre eux, mais l'entrypoint du sceau est faux : la
    // mesure doit recomparer le contenu extrait, pas seulement le fichier global.
    const seal = JSON.parse(readFileSync(join(dir, 'alpha.seal.json'), 'utf8'));
    seal.entrypointSha256 = 'd'.repeat(64);
    writeFileSync(join(dir, 'alpha.seal.json'), JSON.stringify(seal));
    const v = verifyCapturedArtifact('alpha', { root });
    assert.equal(v.verified, false);
    assert.ok(v.refusals.some((r) => r.code === ARTIFACT_REFUSALS.ENTRYPOINT_SHA256_MISMATCH));
  });
});

test('une identité vérifiée ne prouve JAMAIS une restauration exercée', () => {
  withRoot((root) => {
    makeCapture(root, 'alpha');
    const v = verifyCapturedArtifact('alpha', { root });
    assert.equal(v.verified, true);
    assert.equal(v.provesRestore, false);
  });
});

test('le périmètre des bloqueurs vient du registre, jamais d\'une liste recopiée', () => {
  withRoot((root) => {
    const manifest = buildManifest(() => undefined);
    const expected = manifest.outOfPerimeter
      .filter((x) => x.blocksRevocation)
      .map((x) => x.name)
      .sort();
    const verification = verifyRevocationBlockers({ root, manifest });
    assert.deepEqual(verification.functions.map((f) => f.function), expected);
    assert.equal(verification.schema, VERIFICATION_SCHEMA);
  });
});

test('le résumé ne publie aucun contenu de source', () => {
  withRoot((root) => {
    makeCapture(root, 'alpha', { entrypoint: 'const MARQUEUR_DE_SOURCE = "secret-interne";\n' });
    const manifest = { outOfPerimeter: [{ name: 'alpha', reason: 'PROD_DRIFT_PENDING_DEPLOY', blocksRevocation: true, prodVersion: 8 }] };
    const summary = renderVerificationSummary(verifyRevocationBlockers({ root, manifest }));
    assert.doesNotMatch(summary, /MARQUEUR_DE_SOURCE/);
    assert.match(summary, /alpha/);
  });
});

/* ---- Intégration : l'ordre de déploiement consomme la mesure, pas la déclaration ---- */

function manifestWithWorker(registryOverrides = {}) {
  return {
    functions: [],
    outOfPerimeter: [{
      name: 'scpi-parallel-backfill-worker',
      reason: 'SOURCE_REINTEGRATED_PENDING_DEPLOY',
      prodVersion: 8,
      prodVerifyJwt: null,
      blocksRevocation: true,
      rollbackArtifactSha256: registryOverrides.declaredSeal ?? 'e'.repeat(64),
      ...registryOverrides,
    }],
  };
}

test('sans vérification, l\'ordre refuse : une déclaration seule ne planifie rien', () => {
  const order = buildDeployOrder({ manifest: manifestWithWorker() });
  const codes = order.refusals.map((r) => r.code);
  assert.ok(codes.includes(ORDER_REFUSALS.VERIFY_JWT_UNKNOWN));
  assert.ok(codes.includes(ORDER_REFUSALS.ROLLBACK_TARGET_UNPROVEN));
});

test('avec une capture vérifiée, l\'ordre planifie et lit vraiment verify_jwt', () => {
  withRoot((root) => {
    const { seal } = makeCapture(root, 'scpi-parallel-backfill-worker', { version: 8, verifyJwt: false });
    const artifactVerification = verifyRevocationBlockers({
      root,
      manifest: manifestWithWorker({ declaredSeal: seal.artifactSha256 }),
    });
    const order = buildDeployOrder({
      manifest: manifestWithWorker({ declaredSeal: seal.artifactSha256 }),
      artifactVerification,
    });
    assert.deepEqual(order.refusals, []);
    assert.equal(order.steps[0].verifyJwt, false);
    assert.equal(order.steps[0].rollback.targetProven, true);
    // Le sceau déclaré n'est compté comme preuve que parce qu'il a été recalculé.
    assert.equal(order.steps[0].rollback.declaredSeal.verified, true);
  });
});

test('négatif : un sceau déclaré FAUX reste non prouvé malgré la capture', () => {
  withRoot((root) => {
    makeCapture(root, 'scpi-parallel-backfill-worker', { version: 8 });
    // Le registre déclare un sceau qui n'est pas l'empreinte des octets : la vérification le
    // contredit, et l'ordre doit le dire au lieu de promouvoir la déclaration.
    const manifest = manifestWithWorker({ declaredSeal: 'f'.repeat(64) });
    const artifactVerification = verifyRevocationBlockers({ root, manifest });
    const order = buildDeployOrder({ manifest, artifactVerification });
    assert.equal(order.steps[0].rollback.declaredSeal.verified, false);
    assert.match(order.steps[0].rollback.declaredSeal.note, /non confirmé/);
  });
});

test('négatif : une capture d\'une AUTRE version contredit le registre et bloque l\'ordre', () => {
  withRoot((root) => {
    makeCapture(root, 'scpi-parallel-backfill-worker', { version: 12 });
    const artifactVerification = verifyRevocationBlockers({
      root,
      manifest: manifestWithWorker(),
    });
    const order = buildDeployOrder({
      manifest: manifestWithWorker(),
      artifactVerification,
    });
    assert.ok(order.refusals.some((r) => r.code === ORDER_REFUSALS.CAPTURED_ARTIFACT_DISAGREES));
  });
});
