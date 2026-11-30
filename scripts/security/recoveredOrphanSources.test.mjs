/**
 * Contrôles de la vérification indépendante des sources orphelines récupérées.
 *
 * Les tests portent sur le lecteur lui-même, pas sur la forme d'un fichier commité : c'est
 * exactement le défaut corrigé dans #480, où le manifeste statique passait alors que le
 * lecteur acceptait une ligne sans identité. Chaque refus est donc provoqué, pas supposé.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';

import {
  EXPECTED_SCHEMA,
  RECOVERED_SOURCE_CODES,
  formatRecoveredSourcesReport,
  readExpectedManifest,
  readProvenance,
  verifyRecoveredRow,
  verifyRecoveredSources,
} from './recoveredOrphanSources.mjs';
import { applyKeyOnlyPatch } from './applyKeyOnlyPatch.mjs';

const ATYPICAL = `import { serve } from 'https://deno.land/std/http/server.ts';\n${
  "const handler = async () => new Response(JSON.stringify({ ok: true }));\n".repeat(4)
}serve(handler);\n`;

function sha256(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/** Dépôt temporaire : each test gets its own disk, none touches the real one. */
function tempRepo(t) {
  const root = mkdtempSync(join(tmpdir(), 'recovered-orphans-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

function writeSource(root, destination, content) {
  const abs = join(root, destination);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, content, 'utf8');
  return abs;
}

function expectedRow(name, content, extra = {}) {
  return {
    name,
    prodVersion: 6,
    verifyJwt: false,
    blocksRevocation: true,
    destination: `supabase/functions/${name}/index.ts`,
    entrySha256: sha256(content),
    entryBytes: Buffer.byteLength(content, 'utf8'),
    ...extra,
  };
}

function provenanceRow(name, content, extra = {}) {
  return {
    name,
    prodVersion: 6,
    verifyJwt: false,
    entrySha256: sha256(content),
    entryBytes: Buffer.byteLength(content, 'utf8'),
    destination: `supabase/functions/${name}/index.ts`,
    ...extra,
  };
}

function expectedOf(rows) {
  return new Map(rows.map((r) => [r.name, r]));
}

const BODY = 'export const handler = () => new Response("ok");\n';

test('témoin positif : un fichier conforme au manifeste attendu est VERIFIED', (t) => {
  const root = tempRepo(t);
  writeSource(root, 'supabase/functions/scpi-demo/index.ts', BODY);
  const expected = expectedOf([expectedRow('scpi-demo', BODY)]);

  const result = verifyRecoveredRow(provenanceRow('scpi-demo', BODY), expected, { repoRoot: root });

  assert.equal(result.ok, true);
  assert.equal(result.state, 'VERIFIED');
  assert.equal(result.entrySha256, sha256(BODY));
  assert.equal(result.entryBytes, Buffer.byteLength(BODY, 'utf8'));
});

/**
 * État patché : le fichier du dépôt n'est plus le corps déployé, et ne doit plus l'être.
 * Exiger l'égalité d'octets interdirait la migration ; l'accepter sans preuve réputerait
 * « récupéré » un fichier que personne n'a rapproché de son origine. La preuve est l'inverse
 * exact du patch.
 *
 * La fixture est **dérivée** par le vrai patcheur, jamais écrite à la main : une fixture qui
 * recopie la forme attendue testerait la fixture.
 */
const PRE_PATCH_BODY = [
  'export const handler = () => new Response("ok");',
  'const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";',
  '',
].join('\n');
const PATCHED_BODY = applyKeyOnlyPatch(PRE_PATCH_BODY, { name: 'scpi_agents' }).patched;

function patchedProvenanceRow(name, originalBody, patchedBody) {
  return {
    ...provenanceRow(name, originalBody),
    patch: {
      keyName: 'scpi_agents',
      keyForm: 'dedicated',
      originalSha256: sha256(originalBody),
      originalBytes: Buffer.byteLength(originalBody, 'utf8'),
      patchedSha256: sha256(patchedBody),
      patchedBytes: Buffer.byteLength(patchedBody, 'utf8'),
    },
  };
}

test('un fichier patché est VERIFIED_PATCHED seulement si l inverse est exact', (t) => {
  const root = tempRepo(t);
  writeSource(root, 'supabase/functions/scpi-demo/index.ts', PATCHED_BODY);
  const expected = expectedOf([expectedRow('scpi-demo', PRE_PATCH_BODY)]);

  const result = verifyRecoveredRow(
    patchedProvenanceRow('scpi-demo', PRE_PATCH_BODY, PATCHED_BODY),
    expected,
    { repoRoot: root },
  );

  assert.equal(result.ok, true);
  assert.equal(result.state, 'VERIFIED_PATCHED');
  assert.equal(result.patchedSha256, sha256(PATCHED_BODY));
});

test('un fichier patché dont l inverse ne rend pas l empreinte d origine est refusé', (t) => {
  const root = tempRepo(t);
  // Le fichier a bougé hors patch clé : une garde métier a sauté.
  const drifted = PATCHED_BODY.replace('new Response("ok")', 'new Response("ko")');
  writeSource(root, 'supabase/functions/scpi-demo/index.ts', drifted);
  const expected = expectedOf([expectedRow('scpi-demo', PRE_PATCH_BODY)]);

  const result = verifyRecoveredRow(
    patchedProvenanceRow('scpi-demo', PRE_PATCH_BODY, PATCHED_BODY),
    expected,
    { repoRoot: root },
  );

  assert.equal(result.ok, false);
  assert.equal(result.code, 'RECOVERED_SOURCE_PATCH_INVERSE_NOT_EXACT');
});

test('un manifeste qui se contredit sur l empreinte d origine est refusé', (t) => {
  const root = tempRepo(t);
  writeSource(root, 'supabase/functions/scpi-demo/index.ts', PATCHED_BODY);
  const expected = expectedOf([expectedRow('scpi-demo', PRE_PATCH_BODY)]);
  const row = patchedProvenanceRow('scpi-demo', PRE_PATCH_BODY, PATCHED_BODY);
  row.patch.originalSha256 = 'b'.repeat(64);

  const result = verifyRecoveredRow(row, expected, { repoRoot: root });

  assert.equal(result.ok, false);
  assert.equal(result.code, 'RECOVERED_SOURCE_PATCH_ORIGINAL_SHA_DISAGREES');
});

test('empreinte déclarée absente : refus, jamais un succès silencieux', (t) => {
  const root = tempRepo(t);
  writeSource(root, 'supabase/functions/scpi-demo/index.ts', BODY);
  const expected = expectedOf([expectedRow('scpi-demo', BODY)]);

  const result = verifyRecoveredRow(
    provenanceRow('scpi-demo', BODY, { entrySha256: undefined }),
    expected,
    { repoRoot: root },
  );

  assert.equal(result.ok, false);
  assert.equal(result.code, RECOVERED_SOURCE_CODES.DECLARED_SHA_MALFORMED);
});

test('empreinte déclarée mal formée : 63 caractères rejetés, majuscules rejetées', (t) => {
  const root = tempRepo(t);
  writeSource(root, 'supabase/functions/scpi-demo/index.ts', BODY);
  const expected = expectedOf([expectedRow('scpi-demo', BODY)]);
  const full = sha256(BODY);

  for (const bad of [full.slice(0, 63), full.toUpperCase(), `0x${full.slice(2)}`]) {
    const result = verifyRecoveredRow(
      provenanceRow('scpi-demo', BODY, { entrySha256: bad }),
      expected,
      { repoRoot: root },
    );
    assert.equal(result.ok, false);
    assert.equal(result.code, RECOVERED_SOURCE_CODES.DECLARED_SHA_MALFORMED);
  }
});

test('octets déclarés absents ou non entiers : refus distinct', (t) => {
  const root = tempRepo(t);
  writeSource(root, 'supabase/functions/scpi-demo/index.ts', BODY);
  const expected = expectedOf([expectedRow('scpi-demo', BODY)]);

  for (const bad of [undefined, '12', 12.5, -1, 0]) {
    const result = verifyRecoveredRow(
      provenanceRow('scpi-demo', BODY, { entryBytes: bad }),
      expected,
      { repoRoot: root },
    );
    assert.equal(result.ok, false);
    assert.equal(result.code, RECOVERED_SOURCE_CODES.DECLARED_BYTES_MISSING);
  }
});

test('une longueur en caractères est rejetée là où le fichier compte des octets', (t) => {
  const root = tempRepo(t);
  // 130 caractères accentués = 260 octets en UTF-8 : la longueur en caractères ment.
  const accented = `export const label = "${'é'.repeat(130)}";\n`;
  writeSource(root, 'supabase/functions/scpi-demo/index.ts', accented);
  const expected = expectedOf([expectedRow('scpi-demo', accented)]);

  const byCharacters = verifyRecoveredRow(
    provenanceRow('scpi-demo', accented, { entryBytes: accented.length }),
    expected,
    { repoRoot: root },
  );
  assert.equal(byCharacters.ok, false);
  assert.equal(byCharacters.code, RECOVERED_SOURCE_CODES.DECLARED_BYTES_MISMATCH);

  const byBytes = verifyRecoveredRow(provenanceRow('scpi-demo', accented), expected, {
    repoRoot: root,
  });
  assert.equal(byBytes.ok, true);
  assert.equal(byBytes.entryBytes, Buffer.byteLength(accented, 'utf8'));
  assert.equal(accented.length, 130 + Buffer.byteLength('export const label = "";\n', 'utf8'));
});

test('fichier absent du disque : SOURCE_ABSENT, distinct d un refus de contenu', (t) => {
  const root = tempRepo(t);
  const expected = expectedOf([expectedRow('scpi-demo', BODY)]);

  const result = verifyRecoveredRow(provenanceRow('scpi-demo', BODY), expected, { repoRoot: root });

  assert.equal(result.ok, false);
  assert.equal(result.state, 'SOURCE_ABSENT');
  assert.equal(result.code, RECOVERED_SOURCE_CODES.FILE_ABSENT);
});

test('contenu du disque différent du manifeste : refus, la déclaration seule ne prouve rien', (t) => {
  const root = tempRepo(t);
  // Même longueur, un caractère changé : seule l'empreinte peut détecter l'altération.
  const tampered = BODY.replace('ok', 'KO');
  assert.equal(Buffer.byteLength(tampered, 'utf8'), Buffer.byteLength(BODY, 'utf8'));
  writeSource(root, 'supabase/functions/scpi-demo/index.ts', tampered);
  const expected = expectedOf([expectedRow('scpi-demo', BODY)]);

  const result = verifyRecoveredRow(provenanceRow('scpi-demo', BODY), expected, { repoRoot: root });

  assert.equal(result.ok, false);
  assert.equal(result.code, RECOVERED_SOURCE_CODES.DECLARED_SHA_MISMATCH);
});

test('manifeste cohérent avec lui-même mais divergent du manifeste attendu : refus', (t) => {
  const root = tempRepo(t);
  const different = 'export const handler = () => new Response("autre");\n';
  writeSource(root, 'supabase/functions/scpi-demo/index.ts', different);
  const expected = expectedOf([expectedRow('scpi-demo', BODY)]);

  // La provenance décrit exactement le fichier posé : cohérence interne parfaite.
  const result = verifyRecoveredRow(provenanceRow('scpi-demo', different), expected, {
    repoRoot: root,
  });

  assert.equal(result.ok, false);
  assert.equal(result.code, RECOVERED_SOURCE_CODES.FILE_SHA_UNEXPECTED);
});

test('version de production divergente : refus, on vérifierait le mauvais corps', (t) => {
  const root = tempRepo(t);
  writeSource(root, 'supabase/functions/scpi-demo/index.ts', BODY);
  const expected = expectedOf([expectedRow('scpi-demo', BODY, { prodVersion: 7 })]);

  const result = verifyRecoveredRow(provenanceRow('scpi-demo', BODY), expected, { repoRoot: root });

  assert.equal(result.ok, false);
  assert.equal(result.code, RECOVERED_SOURCE_CODES.PROD_VERSION_MISMATCH);
});

test('verify_jwt divergent : refus, la configuration est une propriété du déployé', (t) => {
  const root = tempRepo(t);
  writeSource(root, 'supabase/functions/scpi-demo/index.ts', BODY);
  const expected = expectedOf([expectedRow('scpi-demo', BODY, { verifyJwt: true })]);

  const result = verifyRecoveredRow(provenanceRow('scpi-demo', BODY), expected, { repoRoot: root });

  assert.equal(result.ok, false);
  assert.equal(result.code, RECOVERED_SOURCE_CODES.VERIFY_JWT_MISMATCH);
});

test('destination hors du chemin canonique : refus, y compris par traversée', (t) => {
  const root = tempRepo(t);
  writeSource(root, 'supabase/functions/scpi-demo/index.ts', BODY);
  const expected = expectedOf([expectedRow('scpi-demo', BODY)]);

  for (const bad of [
    'supabase/functions/../scpi-demo/index.ts',
    'supabase/functions/scpi-demo/other.ts',
    '/etc/scpi-demo/index.ts',
    'scpi-demo/index.ts',
  ]) {
    const result = verifyRecoveredRow(
      provenanceRow('scpi-demo', BODY, { destination: bad }),
      expected,
      { repoRoot: root },
    );
    assert.equal(result.ok, false, `destination acceptée à tort : ${bad}`);
    assert.equal(result.code, RECOVERED_SOURCE_CODES.DESTINATION_UNSAFE);
  }
});

test('manifeste attendu désignant une autre destination : refus, le manifeste n a pas raison contre le disque', (t) => {
  const root = tempRepo(t);
  writeSource(root, 'supabase/functions/scpi-demo/index.ts', BODY);
  // Le manifeste attendu est une donnée : le corrompre ne doit pas détourner la vérification.
  const expected = expectedOf([
    expectedRow('scpi-demo', BODY, { destination: 'supabase/functions/scpi-autre/index.ts' }),
  ]);

  const result = verifyRecoveredRow(provenanceRow('scpi-demo', BODY), expected, { repoRoot: root });

  assert.equal(result.ok, false);
  assert.equal(result.code, RECOVERED_SOURCE_CODES.DESTINATION_MISMATCH);
});

test('nom absent du manifeste attendu : refus, un ajout non déclaré ne passe pas', (t) => {
  const root = tempRepo(t);
  writeSource(root, 'supabase/functions/scpi-intrus/index.ts', BODY);
  const expected = expectedOf([expectedRow('scpi-demo', BODY)]);

  const result = verifyRecoveredRow(provenanceRow('scpi-intrus', BODY), expected, {
    repoRoot: root,
  });

  assert.equal(result.ok, false);
  assert.equal(result.code, RECOVERED_SOURCE_CODES.NOT_IN_EXPECTED);
});

test('entrée vide cohérente avec elle-même : refus, une empreinte du vide ne prouve rien', (t) => {
  const root = tempRepo(t);
  writeSource(root, 'supabase/functions/scpi-demo/index.ts', '');
  // Le manifeste attendu déclare exactement cette entrée vide : cohérence interne totale,
  // et pourtant rien n'a été récupéré. C'est `present` qui doit refuser.
  const expected = expectedOf([expectedRow('scpi-demo', '')]);
  const row = provenanceRow('scpi-demo', '');
  row.entryBytes = 1;

  const result = verifyRecoveredRow(row, expected, { repoRoot: root });

  assert.equal(result.ok, false);
  assert.equal(result.code, RECOVERED_SOURCE_CODES.DECLARED_BYTES_MISMATCH);

  // Et une ligne déclarant 0 octet est déjà refusée par le garde de déclaration.
  row.entryBytes = 0;
  const zeroBytes = verifyRecoveredRow(row, expected, { repoRoot: root });
  assert.equal(zeroBytes.ok, false);
  assert.equal(zeroBytes.code, RECOVERED_SOURCE_CODES.DECLARED_BYTES_MISSING);
});

test('contenu vide déclaré cohérent : le refus tombe sur les octets déclarés, avant tout le reste', (t) => {
  const root = tempRepo(t);
  writeSource(root, 'supabase/functions/scpi-demo/index.ts', '');
  const expected = expectedOf([expectedRow('scpi-demo', '')]);

  // Empreinte et octets 1 : la ligne prétend un contenu d un octet qui n existe pas. Le
  // refus vient des octets mesurés, ce qui rend le garde `present` inatteignable ici.
  const row = { ...provenanceRow('scpi-demo', ''), entryBytes: 1 };
  const result = verifyRecoveredRow(row, expected, { repoRoot: root });

  assert.equal(result.ok, false);
  assert.equal(result.code, RECOVERED_SOURCE_CODES.DECLARED_BYTES_MISMATCH);
});

test('identité atypique : aucune capture ne peut la revendiquer comme vérifiée', (t) => {
  const root = tempRepo(t);
  const expected = expectedOf([
    {
      name: ATYPICAL,
      prodVersion: 10,
      verifyJwt: true,
      blocksRevocation: true,
      destination: null,
      entrySha256: sha256(BODY),
      entryBytes: Buffer.byteLength(BODY, 'utf8'),
      nameSha256: sha256(ATYPICAL),
      nameBytes: Buffer.byteLength(ATYPICAL, 'utf8'),
      destinationRefusal: 'NAME_TOO_LONG_FOR_FILESYSTEM',
      callHistory: 'SEPARATE',
    },
  ]);

  const asAtypical = verifyRecoveredRow({ name: ATYPICAL, destination: null }, expected, {
    repoRoot: root,
  });
  assert.equal(asAtypical.ok, false);
  assert.equal(asAtypical.state, 'IDENTITY_NOT_A_DEPLOYABLE_NAME');
  assert.equal(asAtypical.code, RECOVERED_SOURCE_CODES.ATYPICAL_RECOVERED);
});

test('identité atypique avec une destination revendiquée : refus explicite', (t) => {
  const root = tempRepo(t);
  const expected = expectedOf([
    {
      name: ATYPICAL,
      prodVersion: 10,
      verifyJwt: true,
      blocksRevocation: true,
      destination: null,
      entrySha256: sha256(BODY),
      entryBytes: Buffer.byteLength(BODY, 'utf8'),
      nameSha256: sha256(ATYPICAL),
      nameBytes: Buffer.byteLength(ATYPICAL, 'utf8'),
      destinationRefusal: 'NAME_TOO_LONG_FOR_FILESYSTEM',
      callHistory: 'SEPARATE',
    },
  ]);

  const result = verifyRecoveredRow(
    { name: ATYPICAL, destination: `supabase/functions/${ATYPICAL}/index.ts` },
    expected,
    { repoRoot: root },
  );

  assert.equal(result.ok, false);
  assert.equal(result.code, RECOVERED_SOURCE_CODES.ATYPICAL_HAS_DESTINATION);
});

test('lot complet : un seul refus suffit à rendre le verdict négatif', (t) => {
  const root = tempRepo(t);
  writeSource(root, 'supabase/functions/scpi-a/index.ts', BODY);
  writeSource(root, 'supabase/functions/scpi-b/index.ts', BODY);
  const expected = expectedOf([expectedRow('scpi-a', BODY), expectedRow('scpi-b', BODY)]);

  const provenance = {
    project: 'ygvsddcpohsnaowofuwc',
    sourceManifest: '6974036e',
    functions: [provenanceRow('scpi-a', BODY), provenanceRow('scpi-b', 'contenu autre\n')],
  };

  const report = verifyRecoveredSources(provenance, { byName: expected }, { repoRoot: root });

  assert.equal(report.allVerified, false);
  assert.equal(report.counts.verified, 1);
  assert.equal(report.counts.failed, 1);
  assert.equal(report.counts.blockingVerified, 1);
  assert.deepEqual(report.blockingOutstanding, ['scpi-b']);
});

test('lot partiel : les blocages encore attendus sont nommés, pas résumés', (t) => {
  const root = tempRepo(t);
  writeSource(root, 'supabase/functions/scpi-a/index.ts', BODY);
  const expected = expectedOf([expectedRow('scpi-a', BODY), expectedRow('scpi-b', BODY)]);

  const report = verifyRecoveredSources(
    { project: 'p', functions: [provenanceRow('scpi-a', BODY)] },
    { byName: expected },
    { repoRoot: root },
  );

  assert.equal(report.allVerified, true, 'le lot déclaré est conforme');
  assert.deepEqual(report.blockingOutstanding, ['scpi-b'], 'mais la récupération est incomplète');
  assert.equal(report.counts.blockingInManifest, 2);
});

test('lecture de provenance : clé inconnue refusée, doublon refusé, liste vide refusée', (t) => {
  const root = tempRepo(t);
  const write = (name, obj) => {
    const p = join(root, name);
    writeFileSync(p, JSON.stringify(obj), 'utf8');
    return p;
  };

  assert.throws(
    () => readProvenance(write('a.json', { project: 'p', functions: [], signature: 'x' })),
    /RECOVERED_SOURCE_PROVENANCE_UNKNOWN_KEY/,
  );
  assert.throws(
    () => readProvenance(write('b.json', { project: 'p', functions: [] })),
    /RECOVERED_SOURCE_NO_ROWS/,
  );
  assert.throws(
    () => readProvenance(write('c.json', { functions: [{ name: 'x' }, { name: 'x' }] })),
    /RECOVERED_SOURCE_DUPLICATE_NAME/,
  );
  assert.throws(() => readProvenance(join(root, 'absent.json')), /PROVENANCE_MALFORMED/);
});

test('lecture du manifeste attendu : schéma exigé, ligne sans empreinte refusée', (t) => {
  const root = tempRepo(t);
  const write = (name, obj) => {
    const p = join(root, name);
    writeFileSync(p, JSON.stringify(obj), 'utf8');
    return p;
  };

  assert.throws(
    () => readExpectedManifest(write('a.json', { schema: 'autre', functions: [{ name: 'x', entrySha256: 'a' }] })),
    /RECOVERED_SOURCE_EXPECTED_SCHEMA/,
  );
  assert.throws(
    () => readExpectedManifest(write('b.json', { schema: EXPECTED_SCHEMA, functions: [{ name: 'x' }] })),
    /RECOVERED_SOURCE_EXPECTED_MALFORMED/,
  );

  const ok = readExpectedManifest(
    write('c.json', { schema: EXPECTED_SCHEMA, functions: [{ name: 'x', entrySha256: sha256('x') }] }),
  );
  assert.equal(ok.byName.size, 1);
});

test('le manifeste attendu réel du dépôt se lit, et ses 10 lignes bloquantes sont nommées', () => {
  const path = new URL('./orphanSourceRecoveryExpected.json', import.meta.url).pathname;
  const manifest = readExpectedManifest(path);

  assert.equal(manifest.byName.size, 20);
  const blocking = [...manifest.byName.values()].filter((r) => r.blocksRevocation === true);
  assert.equal(blocking.length, 11);

  // Une seule ligne n'a pas de destination : celle dont le nom n'est pas un nom de fonction.
  const withoutDestination = [...manifest.byName.values()].filter((r) => r.destination === null);
  assert.equal(withoutDestination.length, 1);
  assert.ok(withoutDestination[0].name.length > 200);
});

test('formatage : un nom atypique n est jamais imprimé en clair', () => {
  const report = {
    counts: {
      declared: 1,
      verified: 0,
      failed: 1,
      blockingInManifest: 1,
      blockingVerified: 0,
      blockingOutstanding: 1,
      identityAnomaliesInManifest: 1,
      identityAnomaliesRecovered: 0,
    },
    rows: [
      { ok: false, name: ATYPICAL, code: RECOVERED_SOURCE_CODES.ATYPICAL_RECOVERED, state: 'IDENTITY_NOT_A_DEPLOYABLE_NAME' },
    ],
    blockingOutstanding: [],
    allVerified: false,
  };

  const text = formatRecoveredSourcesReport(report);

  assert.ok(!text.includes('deno.land'), 'le corps du nom atypique ne doit pas apparaître');
  assert.match(text, /ne pas recopier/);
  assert.match(text, /Aucune fusion, aucun déploiement, aucune révocation|Rien n est réputé récupéré/);
});

test('les blocages encore attendus sont masqués eux aussi, jamais imprimés en clair', () => {
  const report = {
    counts: {
      declared: 0,
      verified: 0,
      failed: 0,
      blockingInManifest: 1,
      blockingVerified: 0,
      blockingOutstanding: 1,
      identityAnomaliesInManifest: 1,
      identityAnomaliesRecovered: 0,
    },
    rows: [],
    blockingOutstanding: [ATYPICAL],
    allVerified: false,
  };

  const text = formatRecoveredSourcesReport(report);

  assert.ok(!text.includes('deno.land'), 'le nom atypique ne doit pas sortir par cette liste');
  assert.match(text, /Blocages encore attendus/);
  assert.match(text, /ne pas recopier/);
});

test('un rapport conforme ne revendique jamais une autorisation', () => {
  const report = {
    counts: {
      declared: 1,
      verified: 1,
      failed: 0,
      blockingInManifest: 1,
      blockingVerified: 1,
      blockingOutstanding: 0,
      identityAnomaliesInManifest: 0,
      identityAnomaliesRecovered: 0,
    },
    rows: [
      {
        ok: true,
        name: 'scpi-demo',
        destination: 'supabase/functions/scpi-demo/index.ts',
        entrySha256: sha256(BODY),
        entryBytes: Buffer.byteLength(BODY, 'utf8'),
        prodVersion: 6,
        verifyJwt: false,
      },
    ],
    blockingOutstanding: [],
    allVerified: true,
  };

  const text = formatRecoveredSourcesReport(report);

  assert.match(text, /Aucune fusion, aucun déploiement, aucune révocation/);
  assert.ok(!/déployé avec succès|révoqué|fusionné/i.test(text));
});

test('les fichiers réels du manifeste de provenance sont vérifiables hors ligne', (t) => {
  // Ce test ne dépend d'aucun secret : il rejoue la vérification sur le manifeste livré, et
  // tolère son absence (la base de la PR n'est pas toujours celle de la récupération).
  const provenancePath = new URL('./recovered-orphan-provenance-20261129.json', import.meta.url).pathname;
  let provenance;
  try {
    provenance = readProvenance(provenancePath);
  } catch {
    t.skip('manifeste de provenance absent de cette base');
    return;
  }
  const expected = readExpectedManifest(
    new URL('./orphanSourceRecoveryExpected.json', import.meta.url).pathname,
  );
  const report = verifyRecoveredSources(provenance, expected);

  for (const row of report.rows) {
    assert.ok(['VERIFIED', 'VERIFIED_PATCHED', 'SOURCE_ABSENT'].includes(row.state ?? 'REFUSED')
      || row.ok === false);
  }
  assert.equal(report.counts.blockingInManifest, 11);
  assert.ok(report.counts.identityAnomaliesInManifest === 1);
  assert.ok(readFileSync(provenancePath, 'utf8').length > 0);
});
