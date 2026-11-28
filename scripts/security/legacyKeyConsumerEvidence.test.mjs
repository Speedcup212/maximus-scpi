import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import {
  classifyBundleKeyConsumption,
  diffRegistryAgainstEvidence,
  partitionByRepoPresence,
  verdictBlocksRevocation,
} from './legacyKeyConsumerEvidence.mjs';
import { collectEvidenceFromCaptureDir } from './legacyKeyConsumerAudit.mjs';

/** Corps multipart au format réel du fournisseur (frontière à quatre tirets). */
function multipartBody(slug, files, { version = 9, projectRef = 'ygvsddcpohsnaowofuwc' } = {}) {
  const boundary = '----WebKitFormBoundaryTESTBOUNDARY';
  const metadata = {
    deployment_id: `${projectRef}_00000000-0000-0000-0000-000000000000_${version}`,
    original_size: 1,
    compressed_size: 1,
    module_count: files.length,
    deno2_entrypoint_path: slug ? `source/${slug}/index.ts` : 'source/index.ts',
  };
  const parts = [
    `--${boundary}\r\n`
    + 'Content-Disposition: form-data; name="metadata"\r\n'
    + 'Content-Type: application/json\r\n\r\n'
    + `${JSON.stringify(metadata)}\r\n`,
  ];
  for (const [name, content] of Object.entries(files)) {
    parts.push(
      `--${boundary}\r\n`
      + `Content-Disposition: form-data; name="file"; filename="${name}"\r\n`
      + 'Content-Type: text/plain\r\n\r\n'
      + `${content}\r\n`,
    );
  }
  parts.push(`--${boundary}--\r\n`);
  return {
    raw: Buffer.from(parts.join(''), 'utf8'),
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
}

const DIRECT = 'const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";';
const GUARDED = 'const key = readServiceKey((k) => Deno.env.get(k), "scpi_agents");';
const PLAIN = 'const x = 1;';

test('une lecture directe prime sur la présence du helper, quel que soit l ordre des modules', () => {
  const withHelperFirst = classifyBundleKeyConsumption([
    { name: 'source/_shared/serviceKey.ts', content: GUARDED },
    { name: 'source/index.ts', content: DIRECT },
  ]);
  assert.equal(withHelperFirst.verdict, 'DIRECT_LEGACY');

  const withHelperLast = classifyBundleKeyConsumption([
    { name: 'source/index.ts', content: DIRECT },
    { name: 'source/_shared/serviceKey.ts', content: GUARDED },
  ]);
  assert.equal(withHelperLast.verdict, 'DIRECT_LEGACY');
});

test('le helper seul est retenu comme migré, sans clé comme sans dépendance', () => {
  assert.equal(classifyBundleKeyConsumption([{ name: 'a.ts', content: GUARDED }]).verdict, 'GUARDED');
  assert.equal(classifyBundleKeyConsumption([{ name: 'a.ts', content: PLAIN }]).verdict, 'NO_KEY_READ');
  const dbUrl = 'Deno.env.get("SUPABASE_DB_URL")';
  assert.equal(classifyBundleKeyConsumption([{ name: 'a.ts', content: dbUrl }]).verdict, 'DB_URL_ONLY');
});

test('une capture vide ou absente rend UNKNOWN, jamais NO_KEY_READ', () => {
  for (const empty of [[], null, undefined]) {
    const r = classifyBundleKeyConsumption(empty);
    assert.equal(r.verdict, 'UNKNOWN');
    assert.equal(r.reason, 'NO_MODULE_CAPTURED');
  }
});

test('UNKNOWN bloque la révocation : une capture manquante n est pas une preuve d absence', () => {
  assert.equal(verdictBlocksRevocation('UNKNOWN'), true);
  assert.equal(verdictBlocksRevocation('DIRECT_LEGACY'), true);
  assert.equal(verdictBlocksRevocation('GUARDED'), true);
  assert.equal(verdictBlocksRevocation('DB_URL_ONLY'), false);
  assert.equal(verdictBlocksRevocation('NO_KEY_READ'), false);
});

test('une fonction déployée absente du registre est signalée, et bloquante si elle lit la clé', () => {
  const registry = { functions: [], outOfPerimeter: [] };
  const divergences = diffRegistryAgainstEvidence(registry, [
    { name: 'fonction-inconnue', verdict: 'DIRECT_LEGACY' },
    { name: 'fonction-lisible', verdict: 'NO_KEY_READ' },
  ]);
  assert.equal(divergences.length, 2);
  const blocking = divergences.filter((d) => d.blocksRevocation);
  assert.equal(blocking.length, 1);
  assert.equal(blocking[0].code, 'LIVE_FUNCTION_NOT_IN_REGISTRY');
});

test('une exclusion affirmée non bloquante mais qui lit la clé est signalée', () => {
  // Cas réel corrigé : `client-surveillance` était exclue « session utilisateur » alors que
  // sa source déployée construit un client d'administration avec la clé de service.
  const registry = {
    functions: [],
    outOfPerimeter: [{ name: 'client-surveillance', reason: 'VERIFY_JWT_USER_SESSION', blocksRevocation: false }],
  };
  const divergences = diffRegistryAgainstEvidence(registry, [
    { name: 'client-surveillance', verdict: 'DIRECT_LEGACY' },
  ]);
  assert.equal(divergences.length, 1);
  assert.equal(divergences[0].code, 'REVOCATION_GATE_UNDERSTATES_CONSUMER');
  assert.equal(divergences[0].blocksRevocation, true);
});

test('une fonction du périmètre suivie par son deployState n est pas un faux positif', () => {
  const registry = {
    functions: [{ name: 'calendly-webhook', deployState: 'PENDING_DEPLOY' }],
    outOfPerimeter: [],
  };
  const divergences = diffRegistryAgainstEvidence(registry, [
    { name: 'calendly-webhook', verdict: 'DIRECT_LEGACY' },
  ]);
  assert.deepEqual(divergences, []);
});

test('une exclusion sans capture reste une lacune de preuve, sauf fonction jamais déployée', () => {
  const registry = {
    functions: [],
    outOfPerimeter: [
      { name: 'jamais-deployee', reason: 'NOT_DEPLOYED_NOT_CALLED', blocksRevocation: false },
      { name: 'sans-capture', reason: 'SOURCE_REINTEGRATED_PENDING_DEPLOY', blocksRevocation: true },
    ],
  };
  const divergences = diffRegistryAgainstEvidence(registry, []);
  assert.equal(divergences.length, 1);
  assert.equal(divergences[0].name, 'sans-capture');
  assert.equal(divergences[0].code, 'REGISTERED_FUNCTION_NOT_CAPTURED');
});

test('la séparation par présence au dépôt distingue ce qui est patchable de ce qui ne l est pas', () => {
  const evidence = [
    { name: 'a', verdict: 'DIRECT_LEGACY' },
    { name: 'b', verdict: 'GUARDED' },
    { name: 'c', verdict: 'NO_KEY_READ' },
  ];
  // `GUARDED` reste bloquant : le helper ne fait que **replier** sur la clé legacy, donc la
  // révocation le casserait tant que le repli n'est pas retiré. Seul `NO_KEY_READ` et
  // `DB_URL_ONLY` sortent de la liste.
  const split = partitionByRepoPresence(evidence, (n) => n === 'a');
  assert.deepEqual(split.patchableFromRepo, ['a']);
  assert.deepEqual(split.sourceAbsent, ['b']);
});

/**
 * Collecte depuis un dossier de captures réelles.
 *
 * Le point à prouver est l'identité : le corps du fournisseur ne porte ni slug ni version,
 * donc une capture ne doit être classée que si son identité est déclarée et cohérente.
 */
test('la collecte refuse une capture dont le slug contredit le point d entrée du corps', () => {
  const dir = mkdtempSync(join(tmpdir(), 'audit-capture-'));
  try {
    const { raw, contentType } = multipartBody('vraie-fonction', { 'source/index.ts': DIRECT });
    const key = createHash('sha256').update(raw).digest('hex').slice(0, 16);
    writeFileSync(join(dir, `${key}.bin`), raw);
    writeFileSync(join(dir, `${key}.hdr`), `content-type: ${contentType}\n`);
    writeFileSync(join(dir, 'captures.json'), JSON.stringify({
      captures: [{ key, slug: 'autre-fonction', projectRef: 'ygvsddcpohsnaowofuwc' }],
    }));

    const report = collectEvidenceFromCaptureDir(dir);
    assert.equal(report.captured, 0);
    assert.equal(report.refused.length, 1);
    assert.equal(report.refused[0].reason, 'SLUG_CONTRADICTS_ENTRYPOINT');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('la collecte refuse une capture d un autre projet que celui demandé', () => {
  const dir = mkdtempSync(join(tmpdir(), 'audit-capture-'));
  try {
    const { raw, contentType } = multipartBody('fn', { 'source/index.ts': DIRECT });
    const key = createHash('sha256').update(raw).digest('hex').slice(0, 16);
    writeFileSync(join(dir, `${key}.bin`), raw);
    writeFileSync(join(dir, `${key}.hdr`), `content-type: ${contentType}\n`);
    writeFileSync(join(dir, 'captures.json'), JSON.stringify({
      captures: [{ key, slug: 'fn', projectRef: 'autre-projet' }],
    }));

    const report = collectEvidenceFromCaptureDir(dir);
    assert.equal(report.captured, 0);
    assert.equal(report.refused[0].reason, 'PROJECT_MISMATCH');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('la collecte retient une capture identifiée et en déduit le verdict mesuré', () => {
  const dir = mkdtempSync(join(tmpdir(), 'audit-capture-'));
  try {
    const { raw, contentType } = multipartBody('fn-directe', { 'source/index.ts': DIRECT });
    const key = createHash('sha256').update(raw).digest('hex').slice(0, 16);
    writeFileSync(join(dir, `${key}.bin`), raw);
    writeFileSync(join(dir, `${key}.hdr`), `content-type: ${contentType}\n`);
    writeFileSync(join(dir, 'captures.json'), JSON.stringify({
      captures: [{ key, slug: 'fn-directe', version: 9, projectRef: 'ygvsddcpohsnaowofuwc' }],
    }));

    const report = collectEvidenceFromCaptureDir(dir);
    assert.equal(report.captured, 1);
    assert.equal(report.refused.length, 0);
    assert.deepEqual(report.blocking, ['fn-directe']);
    assert.equal(report.evidence[0].verdict, 'DIRECT_LEGACY');
    // Le rapport ne doit porter aucune valeur de clé, seulement des constats.
    assert.equal(JSON.stringify(report).includes('service_role'), false);
    assert.equal(JSON.stringify(report).includes('eyJ'), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
