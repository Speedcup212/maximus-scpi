import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

import {
  inverseKeyOnlyPatch,
  verifyPatchedSourceProvenance,
  PATCH_PROVENANCE_CODES,
} from './recoveredSourcePatchProvenance.mjs';
import { SERVICE_KEY_IMPORT } from './applyKeyOnlyPatch.mjs';
import {
  FUNCTIONS_DIR,
  REPO_ROOT,
  readRecoveredProvenance,
  buildManifest,
} from './edgeFunctionDeploymentManifest.mjs';
import { LEGACY_SOURCES } from './applyRecoveredKeyPatches.mjs';

const sha = (t) => createHash('sha256').update(t, 'utf8').digest('hex');
const recovery = readRecoveredProvenance();
const manifest = buildManifest();
const entryFor = (name) => manifest.outOfPerimeter.find((x) => x.name === name);
const readSource = (name) => readFileSync(join(FUNCTIONS_DIR, name, 'index.ts'), 'utf8');
const ioWith = (text) => ({ readFileImpl: () => Buffer.from(text, 'utf8') });

test('les dix sources récupérées sont patchées et leur inverse est exact', () => {
  assert.equal(LEGACY_SOURCES.length, 10);
  for (const name of LEGACY_SOURCES) {
    const text = readSource(name);
    // Plus aucune lecture vivante de la clé legacy.
    const live = text.split('\n').filter(
      (l) => /Deno\.env\.get\(\s*["']SUPABASE_SERVICE_ROLE_KEY["']\s*\)/.test(l)
        && !/throw new Error/.test(l),
    );
    assert.deepEqual(live, [], `${name} lit encore la clé legacy`);
    assert.ok(text.includes(SERVICE_KEY_IMPORT), `${name} : import partagé absent`);

    const rec = recovery.entries.get(name);
    const inverses = inverseKeyOnlyPatch(text, 'scpi_agents')
      .filter((c) => sha(c.text) === rec.expectedSha256);
    assert.equal(inverses.length, 1, `${name} : l'inverse doit reproduire exactement les octets récupérés`);
    assert.deepEqual(verifyPatchedSourceProvenance(entryFor(name), recovery), [], name);
  }
});

test('l inverse est unique : aucune autre restitution ne convient', () => {
  // Si plusieurs formes restituaient l'empreinte, le module ne pourrait pas choisir, et un
  // patch approximatif passerait. On l'interdit par construction.
  for (const name of LEGACY_SOURCES) {
    const rec = recovery.entries.get(name);
    const matches = inverseKeyOnlyPatch(readSource(name), 'scpi_agents')
      .filter((c) => sha(c.text) === rec.expectedSha256);
    assert.equal(matches.length, 1, name);
  }
});

test('une garde métier retirée après patch est refusée', () => {
  const name = 'scpi-quarterly-certify';
  const text = readSource(name);
  const altered = text.replace(
    'readServiceKey((k)=>Deno.env.get(k),"scpi_agents")',
    'readServiceKey((k)=>Deno.env.get(k),"scpi_agents")',
  ).replace(/slug required/, 'slug');
  assert.notEqual(altered, text, 'la mutation doit réellement changer le texte');
  const codes = verifyPatchedSourceProvenance(entryFor(name), recovery, ioWith(altered));
  assert.deepEqual(codes, [PATCH_PROVENANCE_CODES.UNEXPECTED_SHA]);
});

test('réintroduire la clé legacy est refusé, même en gardant l import', () => {
  const name = 'scpi-strict-tof-repair';
  const altered = readSource(name).replace(
    'readServiceKey((k)=>Deno.env.get(k),"scpi_agents")',
    "Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')||''",
  );
  const codes = verifyPatchedSourceProvenance(entryFor(name), recovery, ioWith(altered));
  // Deux défauts distincts et tous deux vrais : la clé est relue, et le patch ne s'inverse plus.
  assert.ok(codes.includes(PATCH_PROVENANCE_CODES.LEGACY_STILL_READ), codes.join(','));
  assert.ok(codes.includes(PATCH_PROVENANCE_CODES.SHARED_IMPORT_NOT_RESOLVED), codes.join(','));
});

test('un import dupliqué est refusé plutôt que toléré', () => {
  const name = 'scpi-backfill-extract';
  const doubled = readSource(name).replace(SERVICE_KEY_IMPORT, `${SERVICE_KEY_IMPORT}\n${SERVICE_KEY_IMPORT}`);
  const codes = verifyPatchedSourceProvenance(entryFor(name), recovery, ioWith(doubled));
  assert.deepEqual(codes, [PATCH_PROVENANCE_CODES.IMPORT_DUPLICATED]);
});

test('un import retiré est refusé', () => {
  const name = 'scpi-backfill-extract';
  const stripped = readSource(name).replace(`${SERVICE_KEY_IMPORT}\n`, '');
  const codes = verifyPatchedSourceProvenance(entryFor(name), recovery, ioWith(stripped));
  assert.deepEqual(codes, [PATCH_PROVENANCE_CODES.IMPORT_MISSING]);
});

test('une empreinte d origine inventée est refusée', () => {
  const name = 'clever-endpoint';
  const entry = JSON.parse(JSON.stringify(entryFor(name)));
  entry.recoveredSource.patched.originalSha256 = 'a'.repeat(64);
  entry.recoveredSource.patched.originalBytes = 1;
  const codes = verifyPatchedSourceProvenance(entry, recovery);
  assert.ok(codes.includes(PATCH_PROVENANCE_CODES.ORIGINAL_SHA_MISMATCH), codes.join(','));
  assert.ok(codes.includes(PATCH_PROVENANCE_CODES.ORIGINAL_BYTES_MISMATCH), codes.join(','));
});

test('un nom de clé différent du patch réel est refusé', () => {
  const name = 'clever-endpoint';
  const entry = JSON.parse(JSON.stringify(entryFor(name)));
  entry.recoveredSource.patched.keyName = 'default';
  const codes = verifyPatchedSourceProvenance(entry, recovery, ioWith(readSource(name)));
  assert.deepEqual(codes, [PATCH_PROVENANCE_CODES.SHARED_IMPORT_NOT_RESOLVED]);
});

test('la provenance n est vérifiée que si un patch est revendiqué', () => {
  // Une entrée sans `patched` n'est pas contrôlée ici : c'est `verifyRecoveredProvenance`
  // qui la compare directement aux octets du corps déployé. Les deux preuves ne se doublent
  // pas, elles se remplacent selon l'état réel du fichier.
  assert.deepEqual(verifyPatchedSourceProvenance({ name: 'x', recoveredSource: {} }, recovery), []);
});

test('le module ne dépend pas du registre pour sa racine de dépôt', () => {
  // Un cycle d'import rendrait `REPO_ROOT` dépendant de l'ordre d'évaluation ; le module
  // résout donc la sienne. On vérifie que le chemin produit bien le dépôt.
  assert.equal(REPO_ROOT, join(FUNCTIONS_DIR, '..', '..'));
});
