import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import {
  FLAT_BUNDLE_ENTRYPOINT,
  REPO_FUNCTIONS_SUBDIR,
  assembleRecoveryPacket,
  buildRecoveryRow,
  compareAnnouncedFingerprint,
  deployableNameCheck,
  destinationPathFor,
  displayName,
  entrypointExpectation,
  formatRecoveryPacket,
  stateBlocksRecovery,
} from './orphanSourceRecoveryPacket.mjs';
import { buildRecoveryReport, readExpected } from './orphanSourceRecovery.mjs';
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

test('un nom de 4 386 caractères n a pas de destination : aucune écriture ne le nomme', () => {
  // Consigne du propriétaire (29/11) : « Ne pas créer de chemin de fichier portant le nom
  // atypique ; conserver son identité dans le manifeste. » Le nom observé est du code collé
  // (4 386 caractères, un import Deno complet), pas un nom de fonction déployable.
  const rogue = 'x'.repeat(4386);
  assert.throws(() => destinationPathFor(rogue), /ORPHAN_RECOVERY_NAME_NOT_A_FUNCTION_NAME/);
  // Un nom déployable mais long reste accepté : le refus porte sur l'implausibilité, pas
  // sur une longueur arbitrairement basse.
  const longButReal = 'a'.repeat(200);
  assert.equal(
    destinationPathFor(longButReal),
    `${REPO_FUNCTIONS_SUBDIR}/${longButReal}/index.ts`,
  );
  assert.deepEqual(deployableNameCheck('scpi-strict-tof-repair'), {
    deployable: true, code: null,
  });
});

test('un nom plus long qu un composant de chemin est refusé avant tout écriture', () => {
  // 255 octets est la limite portable d'un composant de chemin ; au-delà, le refus ne
  // dépend même plus de la nature du contenu — mais il n'est atteignable que sous le seuil
  // d'implausibilité (200 caractères), d'où un nom accentué de 130 caractères (260 octets).
  const accented = 'é'.repeat(130);
  assert.equal(accented.length <= 200, true);
  assert.equal(Buffer.byteLength(accented, 'utf8'), 260);
  assert.equal(
    deployableNameCheck(accented).code,
    'ORPHAN_RECOVERY_NAME_EXCEEDS_PATH_COMPONENT',
  );
  // Un nom déployable reste accepté, y compris à la limite exacte d'octets.
  assert.equal(deployableNameCheck('a'.repeat(200)).deployable, true);
  assert.equal(deployableNameCheck('é'.repeat(125)).deployable, true); // 250 octets
});

test('une identité non déployable figure au paquet sans destination, jamais en omission', () => {
  const rogue = 'x'.repeat(4386);
  const row = buildRecoveryRow({
    name: rogue,
    prodVersion: 9,
    verifyJwt: true,
    sourceInRepo: false,
    blocksRevocation: true,
    capture: { files: files(DIRECT), entrySha256: sha(DIRECT) },
  });
  assert.equal(row.state, 'IDENTITY_NOT_A_DEPLOYABLE_NAME');
  assert.equal(row.destination, null);
  assert.equal(row.destinationRefusal, 'ORPHAN_RECOVERY_NAME_NOT_A_FUNCTION_NAME');
  // Le nom exact est transporté, pas tronqué : le manifeste doit pouvoir le hacher.
  assert.equal(row.name, rogue);

  const packet = assembleRecoveryPacket([row]);
  assert.equal(packet.blocking.identityAnomalies.length, 1);
  assert.equal(packet.blocking.identityAnomalies[0].refusal,
    'ORPHAN_RECOVERY_NAME_NOT_A_FUNCTION_NAME');
  // Une anomalie d'identité ne compte pas comme une récupération à chemin légitime.
  assert.equal(packet.blocking.needingRecoveryWithPath, 0);
  // Rien n'est « récupérable » : l'anomalie n'est pas un feu vert.
  assert.equal(packet.allRecoverable, false);
  assert.equal(stateBlocksRecovery('IDENTITY_NOT_A_DEPLOYABLE_NAME'), true);
  // Le rendu le dit, sans imprimer 4 386 caractères de code collé.
  const rendered = formatRecoveryPacket(packet);
  assert.match(rendered, /Identités non déployables/);
  assert.match(rendered, /historique d'appels à instruire séparément/);
  assert.ok(!rendered.includes(rogue));
});

test('le doublon d une identité atypique est cité par empreinte de nom, pas par recopie', () => {
  const rogue = 'x'.repeat(4386);
  const rogueSha = sha(rogue);
  const rogueRow = buildRecoveryRow({
    name: rogue,
    sourceInRepo: false,
    blocksRevocation: true,
    capture: { files: files(DIRECT), entrySha256: sha(DIRECT) },
  });
  const legitRow = buildRecoveryRow({
    name: 'clever-endpoint',
    sourceInRepo: false,
    blocksRevocation: true,
    duplicateOrphanRef: {
      selector: 'IDENTITY_NOT_A_DEPLOYABLE_NAME',
      nameSha256: rogueSha,
    },
    capture: { files: files(DIRECT), entrySha256: sha(DIRECT) },
  });
  assert.equal(legitRow.duplicateOrphanOf, null);
  assert.equal(legitRow.duplicateOrphanRef.nameSha256, rogueSha);

  const rendered = formatRecoveryPacket(assembleRecoveryPacket([rogueRow, legitRow]));
  assert.ok(rendered.includes(rogueSha));
  assert.ok(!rendered.includes(rogue), 'le nom atypique ne doit jamais être recopié');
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
  assert.equal(expected.schema, 'orphan-source-recovery-expected-v2');
  assert.equal(expected.projectRef, PROJECT);
  assert.ok(expected.functions.length > 0);

  const names = expected.functions.map((f) => f.name);
  assert.equal(new Set(names).size, names.length);

  const atypical = expected.functions.filter((f) => !deployableNameCheck(f.name).deployable);
  // Consigne du 29/11 : l'identité atypique est conservée, aucun chemin ne la nomme.
  assert.equal(atypical.length, 1);

  for (const fn of expected.functions) {
    assert.match(fn.entrySha256, /^[0-9a-f]{64}$/, `empreinte absente ou malformée : ${fn.name.slice(0, 40)}`);
    assert.equal(typeof fn.entryBytes, 'number');
    assert.ok(fn.entryBytes > 0);
    assert.equal(fn.sourceEntrypoint, FLAT_BUNDLE_ENTRYPOINT);
    // Une entrée sans raison de registre serait une orpheline non déclarée.
    assert.ok(EXCLUSION_REASONS.includes(fn.registryReason), 'raison inconnue');
    assert.equal(typeof fn.blocksRevocation, 'boolean');

    if (deployableNameCheck(fn.name).deployable) {
      assert.equal(fn.destination, `${REPO_FUNCTIONS_SUBDIR}/${fn.name}/index.ts`);
      assert.equal(fn.destinationRefusal ?? null, null);
      assert.equal(fn.nameSha256 ?? null, null);
    } else {
      // Aucun chemin : le manifeste doit le déclarer, et porter l'identité hachée + le
      // traitement séparé de l'historique d'appels.
      assert.equal(fn.destination, null);
      assert.equal(fn.destinationRefusal, deployableNameCheck(fn.name).code);
      assert.equal(fn.nameSha256, sha(fn.name));
      assert.equal(fn.nameBytes, Buffer.byteLength(fn.name, 'utf8'));
      assert.equal(fn.callHistory, 'SEPARATE');
    }
  }

  // Une référence croisée ne recopie jamais le nom atypique : elle le désigne par empreinte.
  for (const fn of expected.functions) {
    if (fn.duplicateOrphanRef !== undefined) {
      assert.equal(fn.duplicateOrphanRef.selector, 'IDENTITY_NOT_A_DEPLOYABLE_NAME');
      assert.match(fn.duplicateOrphanRef.nameSha256, /^[0-9a-f]{64}$/);
      assert.equal(fn.duplicateOrphanOf, undefined);
      assert.ok(atypical.some((a) => a.nameSha256 === fn.duplicateOrphanRef.nameSha256));
    }
    if (typeof fn.duplicateOrphanOf === 'string') {
      // Un doublon citable est un nom de fonction plausible, jamais du code collé.
      assert.equal(deployableNameCheck(fn.duplicateOrphanOf).deployable, true);
      assert.ok(names.includes(fn.duplicateOrphanOf));
    } else {
      assert.equal(fn.duplicateOrphanOf ?? null, null);
    }
  }

  // Le texte du nom atypique n'apparaît qu'une fois : sur sa propre ligne d'identité.
  const serialized = JSON.stringify(expected);
  const occurrences = serialized.split(atypical[0].name).length - 1;
  assert.equal(occurrences, 1);

  // Le chiffre annoncé au propriétaire est mesuré ici, pas recopié : 11 bloquantes.
  assert.equal(expected.functions.filter((f) => f.blocksRevocation === true).length, 11);
  // Et il reste des fonctions sans source qui ne bloquent pas : ne pas les confondre.
  assert.ok(expected.functions.filter((f) => f.blocksRevocation === false).length > 0);
});

test('le manifeste commité est accepté par le lecteur, identités atypiques comprises', () => {
  const parsed = readExpected(new URL('./orphanSourceRecoveryExpected.json', import.meta.url).pathname);
  assert.equal(parsed.fingerprints.size, 20);
  const atypicalSha = sha('x'.repeat(4386));
  assert.equal(parsed.refs.has(atypicalSha), false, 'le nom réel n est pas « x » répété');
  // Les identités atypiques déclarées sont indexées par empreinte de leur nom réel.
  assert.equal(parsed.refs.size, 1);
  for (const [sha256, ref] of parsed.refs) {
    assert.equal(sha(ref.name), sha256);
    assert.ok(ref.name.length > 200);
    // Décision du 29/11 : l'historique d'appels de ce nom est instruit séparément.
    assert.equal(ref.callHistory, 'SEPARATE');
  }
});

test('un manifeste dont l identité atypique porte un chemin est refusé', () => {
  const base = JSON.parse(readFileSync(
    new URL('./orphanSourceRecoveryExpected.json', import.meta.url),
    'utf8',
  ));
  const tmp = join(mkdtempSync(join(tmpdir(), 'orphan-expected-')), 'expected.json');
  const rogue = base.functions.find((f) => !deployableNameCheck(f.name).deployable);

  // 1) un chemin réintroduit sur la ligne atypique
  const withPath = structuredClone(base);
  withPath.functions.find((f) => f.nameSha256 === rogue.nameSha256).destination
    = `supabase/functions/${'x'.repeat(10)}/index.ts`;
  writeFileSync(tmp, JSON.stringify(withPath));
  assert.throws(() => readExpected(tmp), /ORPHAN_RECOVERY_ATYPICAL_ROW_HAS_DESTINATION/);

  // 2) une empreinte de nom qui ne correspond pas au nom transporté
  const wrongSha = structuredClone(base);
  wrongSha.functions.find((f) => f.nameSha256 === rogue.nameSha256).nameSha256 = 'a'.repeat(64);
  writeFileSync(tmp, JSON.stringify(wrongSha));
  assert.throws(() => readExpected(tmp), /ORPHAN_RECOVERY_IDENTITY_SHA_MISMATCH/);

  // 3) un motif de refus qui ne correspond pas à ce que le contrôle calcule
  const wrongCode = structuredClone(base);
  wrongCode.functions.find((f) => f.nameSha256 === rogue.nameSha256).destinationRefusal
    = 'ORPHAN_RECOVERY_SLUG_NOT_A_SEGMENT';
  writeFileSync(tmp, JSON.stringify(wrongCode));
  assert.throws(() => readExpected(tmp), /ORPHAN_RECOVERY_ATYPICAL_ROW_REFUSAL_MISMATCH/);

  // 4) la décision de traiter l'historique d'appels séparément est retirée : la ligne
  // redeviendrait une simple source à récupérer, donc le manifeste est refusé.
  const noCallHistory = structuredClone(base);
  delete noCallHistory.functions.find((f) => f.nameSha256 === rogue.nameSha256).callHistory;
  writeFileSync(tmp, JSON.stringify(noCallHistory));
  assert.throws(() => readExpected(tmp), /ORPHAN_RECOVERY_ATYPICAL_ROW_CALL_HISTORY_MISSING/);

  // 5) une valeur de traitement non admise ne vaut pas une décision.
  const badCallHistory = structuredClone(base);
  badCallHistory.functions.find((f) => f.nameSha256 === rogue.nameSha256).callHistory = 'IGNORED';
  writeFileSync(tmp, JSON.stringify(badCallHistory));
  assert.throws(() => readExpected(tmp), /ORPHAN_RECOVERY_ATYPICAL_ROW_CALL_HISTORY_MISSING/);
});

/**
 * Contrôle indépendant du 29/11 sur `cc8e1f02` : le lecteur ne recalculait `nameSha256` que
 * sous `if (typeof row.nameSha256 === 'string')`, et la branche `!check.deployable` imposait
 * destination/refus/historique sans exiger l'empreinte. Le test du manifeste statique ne
 * prouvait donc rien du lecteur : une ligne atypique **sans** identité passait.
 *
 * Ces tests attaquent le lecteur seul, avec des manifestes réduits à une ligne atypique.
 */
test('le lecteur refuse une ligne atypique sans empreinte de nom, sans octets ou avec un SHA altéré', () => {
  // Nom court mais non déployable (séparateur) : l'anomalie ne dépend pas des 4 386 octets,
  // seule la forme d'identité est en cause ici.
  const name = '../evasion';
  const tmpDir = mkdtempSync(join(tmpdir(), 'orphan-identity-'));
  const good = {
    name,
    entrySha256: sha(PLAIN),
    destination: null,
    destinationRefusal: 'ORPHAN_RECOVERY_SLUG_NOT_A_SEGMENT',
    callHistory: 'SEPARATE',
    nameSha256: sha(name),
    nameBytes: Buffer.byteLength(name, 'utf8'),
  };
  const write = (patch) => {
    const file = join(tmpDir, `expected-${Math.random().toString(36).slice(2)}.json`);
    const row = { ...good, ...patch };
    for (const [k, v] of Object.entries(patch)) if (v === undefined) delete row[k];
    writeFileSync(file, JSON.stringify({ functions: [row] }));
    return file;
  };

  // Témoin : la ligne complète est acceptée, et indexée par l'empreinte de son nom.
  const accepted = readExpected(write({}));
  assert.equal(accepted.refs.size, 1);
  assert.ok(accepted.refs.has(sha(name)));

  // 1) empreinte de nom absente — c'est le cas que la condition `typeof … === 'string'`
  //    laissait passer sans un mot.
  assert.throws(() => readExpected(write({ nameSha256: undefined })),
    /ORPHAN_RECOVERY_IDENTITY_SHA_MISSING/);
  // 2) empreinte de nom d'un type inattendu : ni absente, ni valide.
  assert.throws(() => readExpected(write({ nameSha256: 42 })),
    /ORPHAN_RECOVERY_IDENTITY_SHA_MALFORMED/);
  // 3) empreinte tronquée : 63 caractères hexadécimaux ne sont pas une empreinte.
  assert.throws(() => readExpected(write({ nameSha256: sha(name).slice(0, 63) })),
    /ORPHAN_RECOVERY_IDENTITY_SHA_MALFORMED/);
  // 4) empreinte d'un autre nom : elle est bien formée mais ne correspond pas au nom porté.
  assert.throws(() => readExpected(write({ nameSha256: 'a'.repeat(64) })),
    /ORPHAN_RECOVERY_IDENTITY_SHA_MISMATCH/);
  // 5) longueur en octets absente.
  assert.throws(() => readExpected(write({ nameBytes: undefined })),
    /ORPHAN_RECOVERY_IDENTITY_BYTES_MISSING/);
  // 6) longueur en octets d'un type inattendu.
  assert.throws(() => readExpected(write({ nameBytes: '9' })),
    /ORPHAN_RECOVERY_IDENTITY_BYTES_MALFORMED/);
  // 7) longueur en octets divergente, y compris une valeur plausible (caractères ≠ octets).
  assert.throws(() => readExpected(write({ nameBytes: name.length + 1 })),
    /ORPHAN_RECOVERY_IDENTITY_BYTES_MISMATCH/);
});

test('le lecteur mesure la longueur en octets, pas en caractères, sur un nom accentué', () => {
  // 130 caractères accentués font 260 octets : le nom est refusé pour dépassement de
  // composant de chemin, et une longueur déclarée en caractères doit alors être rejetée.
  const name = 'é'.repeat(130);
  const refusal = deployableNameCheck(name).code;
  assert.equal(refusal, 'ORPHAN_RECOVERY_NAME_EXCEEDS_PATH_COMPONENT');
  const dir = mkdtempSync(join(tmpdir(), 'orphan-bytes-'));
  const write = (nameBytes) => {
    const file = join(dir, `expected-${Math.random().toString(36).slice(2)}.json`);
    writeFileSync(file, JSON.stringify({
      functions: [{
        name,
        entrySha256: sha(PLAIN),
        destination: null,
        destinationRefusal: refusal,
        callHistory: 'SEPARATE',
        nameSha256: sha(name),
        nameBytes,
      }],
    }));
    return file;
  };
  assert.equal(readExpected(write(260)).refs.size, 1);
  assert.throws(() => readExpected(write(130)), /ORPHAN_RECOVERY_IDENTITY_BYTES_MISMATCH/);
});

test('le lecteur refuse une identité hachée posée sur une ligne au nom déployable', () => {
  // Symétrique du cas précédent : une ligne déployable est citée par son nom, en clair.
  // Lui donner une identité hachée ferait croire à une référence qui n'existe pas.
  const dir = mkdtempSync(join(tmpdir(), 'orphan-deployable-'));
  const file = join(dir, 'expected.json');
  writeFileSync(file, JSON.stringify({
    functions: [{
      name: 'clever-endpoint',
      entrySha256: sha(PLAIN),
      destination: `${REPO_FUNCTIONS_SUBDIR}/clever-endpoint/index.ts`,
      nameSha256: sha('clever-endpoint'),
      nameBytes: 15,
    }],
  }));
  assert.throws(() => readExpected(file), /ORPHAN_RECOVERY_DEPLOYABLE_ROW_HAS_IDENTITY/);
});

test('une fonction au nom atypique entre au rapport sans chemin et avec historique séparé', async () => {
  const rogue = 'x'.repeat(4386);
  const rogueSha = sha(rogue);
  const report = await buildRecoveryReport({
    ...offline({
      [rogue]: files(DIRECT),
      'clever-endpoint': files(DIRECT),
    }),
    // Le manifeste porte la décision ; le rapport ne l'invente jamais.
    identityRefs: new Map([[rogueSha, { name: rogue, callHistory: 'SEPARATE' }]]),
    live: [live(rogue, { version: 9, verifyJwt: true }), live('clever-endpoint', { version: 10 })],
  });

  const anomaly = report.packet.rows.find((r) => r.name === rogue);
  assert.equal(anomaly.state, 'IDENTITY_NOT_A_DEPLOYABLE_NAME');
  assert.equal(anomaly.destination, null);
  assert.equal(anomaly.callHistory, 'SEPARATE');

  // La fonction légitime cite l'atypique par empreinte, jamais par recopie du nom.
  const legit = report.packet.rows.find((r) => r.name === 'clever-endpoint');
  assert.equal(legit.duplicateOrphanOf, null);
  assert.equal(legit.duplicateOrphanRef.nameSha256, rogueSha);
  assert.equal(legit.destination, `${REPO_FUNCTIONS_SUBDIR}/clever-endpoint/index.ts`);

  // Aucune ligne du rapport ne transporte le nom atypique dans un chemin.
  for (const row of report.packet.rows) {
    if (typeof row.destination === 'string') {
      assert.ok(!row.destination.includes(rogue));
    }
  }
  assert.equal(report.packet.blocking.needingRecoveryWithPath, 1);
  assert.equal(report.packet.allRecoverable, false);
});

test('une décision d historique d appels absente reste visible comme absente', async () => {
  const rogue = 'x'.repeat(4386);
  const report = await buildRecoveryReport({
    ...offline({ [rogue]: files(DIRECT) }),
    // Manifeste muet sur cet identifiant : ce n'est pas « rien à faire ».
    identityRefs: new Map(),
    live: [live(rogue, { version: 9 })],
  });
  assert.deepEqual(
    report.packet.blocking.identityAnomaliesWithoutCallHistory,
    [rogue],
  );
  const rendered = formatRecoveryPacket(report.packet);
  assert.match(rendered, /historique d'appels à instruire séparément/);
  assert.ok(!rendered.includes(rogue));
});

test('le constructeur refuse un doublon citable qui n est pas un nom de fonction', () => {
  // Garde-fou de dernier recours : même si un appelant se trompait, un nom atypique ne
  // peut pas entrer dans un champ destiné à être imprimé.
  assert.throws(() => buildRecoveryRow({
    name: 'clever-endpoint',
    sourceInRepo: false,
    blocksRevocation: true,
    duplicateOrphanOf: 'x'.repeat(4386),
  }), /ORPHAN_RECOVERY_DUPLICATE_NAME_NOT_DEPLOYABLE/);
});

test('une référence d identité déclarée mais non observée est signalée, pas ignorée', async () => {
  const declaredSha = 'b'.repeat(64);
  const report = await buildRecoveryReport({
    ...offline({ 'avec-cle': files(DIRECT) }),
    identityRefs: new Map([[declaredSha, { name: 'x'.repeat(300), callHistory: 'SEPARATE' }]]),
    live: [live('avec-cle', { version: 8 })],
  });
  // Le manifeste cite une identité qui n'est pas dans l'univers mesuré : le rapport le dit.
  assert.equal(report.unresolvedIdentityRefs.length, 1);
  assert.equal(report.unresolvedIdentityRefs[0].nameSha256, declaredSha);
  // Et la ligne de longueur déclarée est transportée, jamais le nom présumé.
  assert.equal(report.unresolvedIdentityRefs[0].declaredLength, 300);
});
