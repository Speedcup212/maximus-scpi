import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import {
  FLAT_BUNDLE_ENTRYPOINT,
  REPO_FUNCTIONS_SUBDIR,
  assembleRecoveryPacket,
  buildRecoveryRow,
  compareAnnouncedFingerprint,
  destinationPathFor,
  displayName,
  entrypointExpectation,
  formatRecoveryPacket,
  stateBlocksRecovery,
} from './orphanSourceRecoveryPacket.mjs';
import { buildRecoveryReport } from './orphanSourceRecovery.mjs';
import { EXCLUSION_REASONS } from './edgeFunctionDeploymentManifest.mjs';

const PROJECT = 'ygvsddcpohsnaowofuwc';
const DIRECT = 'const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";';
const PLAIN = 'const x = 1;';

const sha = (t) => createHash('sha256').update(t, 'utf8').digest('hex');
const files = (content) => [{ name: FLAT_BUNDLE_ENTRYPOINT, content }];

/** Fonction active telle que rendue par la liste fournisseur. */
const live = (slug, { version = 6, verifyJwt = false } = {}) => ({
  slug,
  status: 'ACTIVE',
  version,
  verify_jwt: verifyJwt,
});

/** Options de rapport où rien n'existe au dépôt et où aucun historique n'est lisible. */
const offline = (captures) => ({
  token: 'jeton-de-test-non-utilise',
  projectRef: PROJECT,
  sourceInRepoImpl: () => false,
  historyImpl: () => null,
  fetchBundleImpl: async (slug) => {
    const found = captures[slug];
    if (found === undefined) throw new Error('ORPHAN_RECOVERY_BODY_HTTP_404');
    return found;
  },
});

test('la destination est le chemin canonique du dépôt, un segment de nom par fonction', () => {
  assert.equal(
    destinationPathFor('scpi-strict-tof-repair'),
    `${REPO_FUNCTIONS_SUBDIR}/scpi-strict-tof-repair/index.ts`,
  );
  // Un séparateur dans le nom écrirait hors du dossier prévu : refus explicite.
  for (const bad of ['../evasion', 'a/b', 'a\\b', '..', '.', '   ', '']) {
    assert.throws(() => destinationPathFor(bad), /ORPHAN_RECOVERY/);
  }
});

test('un nom de 4 386 caractères reste un seul segment de chemin', () => {
  // Cas réel : le nom de la fonction atypique est du code collé. Il ne doit ni être tronqué
  // pour le calcul du chemin, ni provoquer un refus qui la ferait disparaître du paquet.
  const rogue = 'x'.repeat(4386);
  const path = destinationPathFor(rogue);
  assert.equal(path, `${REPO_FUNCTIONS_SUBDIR}/${rogue}/index.ts`);
  assert.equal(path.split('/').length, 4);
});

test('l empreinte de l entrée est recalculée depuis le contenu, jamais déclarée', () => {
  const expectation = entrypointExpectation(files(DIRECT));
  assert.equal(expectation.present, true);
  assert.equal(expectation.sha256, sha(DIRECT));
  assert.equal(expectation.bytes, Buffer.byteLength(DIRECT, 'utf8'));
});

test('une entrée absente, vide ou ambiguë rend un motif, pas une empreinte plausible', () => {
  assert.equal(entrypointExpectation([]).reason, 'BUNDLE_WITHOUT_FILES');
  assert.equal(entrypointExpectation(null).reason, 'BUNDLE_WITHOUT_FILES');
  assert.equal(
    entrypointExpectation([{ name: 'source/autre.ts', content: DIRECT }]).reason,
    'ENTRYPOINT_NOT_IN_BUNDLE',
  );
  assert.equal(entrypointExpectation(files('')).reason, 'ENTRYPOINT_CONTENT_EMPTY');
  // Deux fichiers de même nom : choisir l'un rendrait l'empreinte arbitraire.
  const ambiguous = entrypointExpectation([
    { name: FLAT_BUNDLE_ENTRYPOINT, content: DIRECT },
    { name: FLAT_BUNDLE_ENTRYPOINT, content: PLAIN },
  ]);
  assert.equal(ambiguous.present, false);
  assert.equal(ambiguous.reason, 'ENTRYPOINT_AMBIGUOUS');
});

test('une empreinte annoncée doit être recalculée, sinon la ligne n est pas réputée récupérable', () => {
  const measured = entrypointExpectation(files(DIRECT));
  assert.deepEqual(
    compareAnnouncedFingerprint({ sha256: measured.sha256 }, measured),
    { agrees: true, code: null },
  );
  // Une empreinte recopiée avec un caractère faux : c'est le risque réel du nom rogue.
  const typo = `${measured.sha256.slice(0, -1)}${measured.sha256.endsWith('a') ? 'b' : 'a'}`;
  assert.equal(compareAnnouncedFingerprint({ sha256: typo }, measured).code, 'FINGERPRINT_MISMATCH');
  assert.equal(compareAnnouncedFingerprint(null, measured).code, 'FINGERPRINT_NOT_ANNOUNCED');
  assert.equal(compareAnnouncedFingerprint({ sha256: 'abc' }, measured).code, 'FINGERPRINT_MALFORMED');
  // Mesure impossible : on ne peut pas en déduire un accord.
  assert.equal(
    compareAnnouncedFingerprint({ sha256: measured.sha256 }, { present: false, sha256: null }).code,
    'FINGERPRINT_NOT_MEASURED',
  );
});

test('sans capture, une source absente reste une demande et non une preuve', () => {
  const row = buildRecoveryRow({ name: 'fn', sourceInRepo: false, capture: null });
  assert.equal(row.state, 'AWAITING_PROVIDER_CAPTURE');
  assert.equal(row.destination, `${REPO_FUNCTIONS_SUBDIR}/fn/index.ts`);
  assert.equal(row.measuredEntrypoint, null);
  assert.equal(stateBlocksRecovery(row.state), true);
});

test('une capture conforme rend la ligne récupérable, une empreinte divergente non', () => {
  const conforming = buildRecoveryRow({
    name: 'fn',
    sourceInRepo: false,
    capture: { files: files(DIRECT), entrySha256: sha(DIRECT) },
  });
  assert.equal(conforming.state, 'RECOVERABLE_FROM_PROVIDER_CAPTURE');
  assert.equal(stateBlocksRecovery(conforming.state), false);

  const divergent = buildRecoveryRow({
    name: 'fn',
    sourceInRepo: false,
    capture: { files: files(DIRECT), entrySha256: sha(PLAIN) },
  });
  assert.equal(divergent.state, 'AWAITING_PROVIDER_CAPTURE');
  assert.equal(divergent.blockingReason, 'FINGERPRINT_MISMATCH');
});

test('une source présente au dépôt n a ni destination ni empreinte à attendre', () => {
  const row = buildRecoveryRow({ name: 'fn', sourceInRepo: true });
  assert.equal(row.state, 'SOURCE_PRESENT_IN_REPO');
  assert.equal(row.destination, null);
  assert.equal(row.expectedEntrypoint, null);
});

test('le décompte sépare les bloquantes des non mesurées, sans les fondre', () => {
  const packet = assembleRecoveryPacket([
    buildRecoveryRow({ name: 'a', sourceInRepo: false, blocksRevocation: true, capture: null }),
    buildRecoveryRow({ name: 'b', sourceInRepo: false, blocksRevocation: false, capture: null }),
    // `null` : aucune capture, donc aucune lecture mesurée. Ce n'est pas « non bloquant ».
    buildRecoveryRow({ name: 'c', sourceInRepo: false, blocksRevocation: null, capture: null }),
  ]);
  assert.equal(packet.total, 3);
  assert.equal(packet.blocking.count, 1);
  assert.deepEqual(packet.blocking.names, ['a']);
  assert.deepEqual(packet.blocking.unmeasured, ['c']);
  assert.equal(packet.blocking.measured, 2);
  assert.equal(packet.allRecoverable, false);
});

test('un doublon du dépôt réduit le travail de récupération, sans le déclarer fait', () => {
  const packet = assembleRecoveryPacket([
    buildRecoveryRow({
      name: 'orpheline',
      sourceInRepo: false,
      blocksRevocation: true,
      duplicateOf: 'fonction-legitime',
      capture: { files: files(DIRECT), entrySha256: sha(DIRECT) },
    }),
    buildRecoveryRow({
      name: 'autre',
      sourceInRepo: false,
      blocksRevocation: true,
      capture: { files: files(DIRECT), entrySha256: sha(DIRECT) },
    }),
  ]);
  assert.equal(packet.blocking.count, 2);
  assert.deepEqual(packet.blocking.coveredByDuplicate, ['orpheline']);
  assert.equal(packet.blocking.needingRecovery, 1);
  // Le blocage de révocation reste entier : le doublon ne supprime pas la fonction en trop.
  assert.equal(packet.blocking.names.length, 2);
});

test('le paquet refuse un état inconnu et un nom en double', () => {
  assert.throws(
    () => assembleRecoveryPacket([{ name: 'a', state: 'INVENTE' }]),
    /ORPHAN_RECOVERY_UNKNOWN_STATE/,
  );
  assert.throws(
    () => assembleRecoveryPacket([
      buildRecoveryRow({ name: 'a', sourceInRepo: true }),
      buildRecoveryRow({ name: 'a', sourceInRepo: true }),
    ]),
    /ORPHAN_RECOVERY_DUPLICATE_NAME/,
  );
});

test('le rendu n imprime pas un nom de 4 386 caractères en clair, mais le transporte exact', () => {
  const rogue = `send-lead-notification${'y'.repeat(4386 - 'send-lead-notification'.length)}`;
  const packet = assembleRecoveryPacket([
    buildRecoveryRow({ name: rogue, sourceInRepo: false, blocksRevocation: true, capture: null }),
  ]);
  // Le paquet porte le nom exact, sans troncature.
  assert.equal(packet.rows[0].name, rogue);
  const rendered = formatRecoveryPacket(packet);
  assert.equal(rendered.includes(rogue), false);
  assert.equal(rendered.includes('4386 caractères'), true);
  assert.equal(displayName(rogue).includes('ne pas recopier'), true);
  // Un nom normal reste imprimé tel quel.
  assert.equal(displayName('scpi-strict-tof-repair'), 'scpi-strict-tof-repair');
});

test('le rendu d un paquet bloquant conclut explicitement à l instruction incomplète', () => {
  const rendered = formatRecoveryPacket(assembleRecoveryPacket([
    buildRecoveryRow({ name: 'a', sourceInRepo: false, blocksRevocation: true, capture: null }),
  ]));
  assert.match(rendered, /au moins une source absente reste non instruite/);
});

/**
 * Constat de bout en bout, sans réseau : la liste et les bundles sont injectés.
 *
 * Ce qui est vérifié ici est le comportement du classement, pas la production.
 */
test('le rapport mesure les bloquantes sur les octets et signale les écarts de registre', async () => {
  const report = await buildRecoveryReport({
    ...offline({
      'avec-cle': files(DIRECT),
      'sans-cle': files(PLAIN),
      'sans-bundle-expose': [],
    }),
    live: [
      live('avec-cle', { version: 8 }),
      live('sans-cle', { version: 6 }),
      live('sans-bundle-expose'),
      // Non active : hors univers, sinon une fonction supprimée compterait comme orpheline.
      { slug: 'supprimee', status: 'REMOVED', version: 3, verify_jwt: false },
    ],
  });

  const names = report.packet.rows.map((r) => r.name).sort();
  assert.deepEqual(names, ['avec-cle', 'sans-bundle-expose', 'sans-cle']);

  const withKey = report.packet.rows.find((r) => r.name === 'avec-cle');
  assert.equal(withKey.blocksRevocation, true);
  assert.equal(withKey.measuredEntrypoint.sha256, sha(DIRECT));

  const withoutKey = report.packet.rows.find((r) => r.name === 'sans-cle');
  assert.equal(withoutKey.blocksRevocation, false);

  // Un bundle illisible n'est pas « aucune lecture de clé » : son verdict est `UNKNOWN`, qui
  // bloque par défaut, et son état dit que la capture n'a rien rendu d'exploitable.
  const unreadable = report.packet.rows.find((r) => r.name === 'sans-bundle-expose');
  assert.equal(unreadable.blocksRevocation, true);
  assert.equal(unreadable.state, 'CAPTURE_UNAVAILABLE');

  // Toutes ces fonctions sont hors du registre de production : le rapport doit le dire.
  assert.deepEqual(report.absentFromRegistry.sort(), ['avec-cle', 'sans-bundle-expose', 'sans-cle']);
});

test('une capture indisponible ne devient jamais une absence de dépendance', async () => {
  const report = await buildRecoveryReport({
    ...offline({}),
    live: [live('injoignable')],
  });
  const row = report.packet.rows[0];
  assert.equal(row.state, 'AWAITING_PROVIDER_CAPTURE');
  assert.equal(row.blocksRevocation, null);
  // Surtout : elle n'est pas rangée parmi les non bloquantes.
  assert.equal(report.packet.blocking.count, 0);
  assert.deepEqual(report.packet.blocking.unmeasured, ['injoignable']);
});

test('une source retrouvée dans l historique git n est pas traitée en orpheline', async () => {
  const report = await buildRecoveryReport({
    ...offline({ 'ancienne-fonction': files(DIRECT) }),
    historyImpl: (name) => name === 'ancienne-fonction',
    live: [live('ancienne-fonction')],
  });
  assert.deepEqual(report.packet.rows, []);
  assert.equal(report.packet.allRecoverable, false);
});

/**
 * Le fichier de référence commité est la liste demandée par le propriétaire : chemins de
 * destination et empreintes attendues. Il est contrôlé ici sur sa forme, pour qu'une
 * régénération partielle ne puisse pas publier une entrée sans empreinte.
 */
test('le fichier de référence commité porte une empreinte par fonction et 11 bloquantes', () => {
  const expected = JSON.parse(readFileSync(
    new URL('./orphanSourceRecoveryExpected.json', import.meta.url),
    'utf8',
  ));
  assert.equal(expected.schema, 'orphan-source-recovery-expected-v1');
  assert.equal(expected.projectRef, PROJECT);
  assert.ok(expected.functions.length > 0);

  const names = expected.functions.map((f) => f.name);
  assert.equal(new Set(names).size, names.length);

  for (const fn of expected.functions) {
    assert.match(fn.entrySha256, /^[0-9a-f]{64}$/, `empreinte absente ou malformée : ${fn.name}`);
    assert.equal(typeof fn.entryBytes, 'number');
    assert.ok(fn.entryBytes > 0);
    assert.equal(fn.destination, `${REPO_FUNCTIONS_SUBDIR}/${fn.name}/index.ts`);
    assert.equal(fn.sourceEntrypoint, FLAT_BUNDLE_ENTRYPOINT);
    // Une entrée sans raison de registre serait une orpheline non déclarée.
    assert.ok(EXCLUSION_REASONS.includes(fn.registryReason), `raison inconnue : ${fn.name}`);
    assert.equal(typeof fn.blocksRevocation, 'boolean');
  }

  // Le chiffre annoncé au propriétaire est mesuré ici, pas recopié : 11 bloquantes.
  assert.equal(expected.functions.filter((f) => f.blocksRevocation === true).length, 11);
  // Et il reste des fonctions sans source qui ne bloquent pas : ne pas les confondre.
  assert.ok(expected.functions.filter((f) => f.blocksRevocation === false).length > 0);
});
