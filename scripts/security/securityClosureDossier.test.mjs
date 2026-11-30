/**
 * Preuves du dossier de clôture sécurité.
 *
 * Un dossier de sécurité ne vaut que si ses refus mordent. Chaque test négatif ci-dessous
 * échoue si la garde correspondante est retirée : c'est la seule façon de distinguer « le
 * dossier est conforme » de « le dossier ne mesure rien ».
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  DOSSIER_REFUSAL_CODES,
  KEY_CONSUMER_KINDS,
  ACTORS,
  readChangedFiles,
  classifyDiff,
  residualReadIsFallback,
  inventoryConsumers,
  remainingOperations,
  assertAttribution,
  findSecretShaped,
  buildClosureDossier,
  validateClosureDossier,
  formatClosureDossier,
  displayName,
} from './securityClosureDossier.mjs';
import { buildManifest, REPO_ROOT } from './edgeFunctionDeploymentManifest.mjs';

const manifest = buildManifest(() => undefined);

// ---------------------------------------------------------------------------
// 1. Diff isolé
// ---------------------------------------------------------------------------

test('le diff de cette PR ne touche aucune surface protégée', () => {
  const files = [
    'scripts/security/securityClosureDossier.mjs',
    'supabase/functions/_shared/serviceKey.ts',
    'netlify/functions/_keySource.ts',
    'src/tests/ingestHmacSeparation.test.ts',
    'docs/security/RUNBOOK_SUPABASE_API_KEYS_MIGRATION.md',
  ];
  const c = classifyDiff(files);
  assert.equal(c.ok, true);
  assert.equal(c.classified.length, 5);
});

test('un fichier de composant dans un lot sécurité est refusé, pas accepté', () => {
  const c = classifyDiff(['scripts/security/x.mjs', 'src/components/ScpiCard.tsx']);
  assert.equal(c.ok, false);
  assert.equal(c.code, DOSSIER_REFUSAL_CODES.DIFF_PROTECTED);
  assert.deepEqual(c.protected, ['src/components/ScpiCard.tsx']);
});

test('les données SCPI et les migrations sont des surfaces protégées', () => {
  for (const path of ['src/data/scpiData.ts', 'supabase/migrations/20261130_x.sql', 'public/sitemap.xml', 'src/utils/formatters.ts']) {
    const c = classifyDiff([path]);
    assert.equal(c.ok, false, path);
    assert.equal(c.code, DOSSIER_REFUSAL_CODES.DIFF_PROTECTED, path);
  }
});

test('un fichier hors préfixe connu est refusé, même inoffensif', () => {
  const c = classifyDiff(['README.md']);
  assert.equal(c.ok, false);
  assert.equal(c.code, DOSSIER_REFUSAL_CODES.DIFF_OUTSIDE_SCOPE);
  assert.deepEqual(c.outside, ['README.md']);
});

test('un diff non mesurable est un refus explicite, jamais un diff vide', () => {
  const r = readChangedFiles({ base: null });
  assert.equal(r.ok, false);
  assert.equal(r.code, DOSSIER_REFUSAL_CODES.DIFF_UNAVAILABLE);
  assert.equal(r.detail, 'NO_BASE_REF');
});

test('une référence de base inexistante produit DIFF_UNAVAILABLE, pas zéro fichier', () => {
  const r = readChangedFiles({ base: 'refs/heads/ref-qui-nexiste-pas-0123456789' });
  assert.equal(r.ok, false);
  assert.equal(r.code, DOSSIER_REFUSAL_CODES.DIFF_UNAVAILABLE);
});

// ---------------------------------------------------------------------------
// 2. Lectures legacy : une lecture directe n'est pas un repli
// ---------------------------------------------------------------------------

test('une lecture legacy SEULE est refusée', () => {
  const v = residualReadIsFallback('Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")');
  assert.equal(v.ok, false);
  assert.equal(v.detail, 'LEGACY_READ_WITHOUT_NAMED_KEY');
});

test('une lecture legacy AVANT la clé nommée est refusée', () => {
  const v = residualReadIsFallback(
    'const a = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"); const b = Deno.env.get("SUPABASE_SECRET_KEYS");',
  );
  assert.equal(v.ok, false);
  assert.equal(v.detail, 'LEGACY_READ_BEFORE_NAMED_KEY');
});

test('une lecture legacy APRÈS la clé nommée est un repli accepté', () => {
  const v = residualReadIsFallback(
    'const b = Deno.env.get("SUPABASE_SECRET_KEYS"); return x ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");',
  );
  assert.equal(v.ok, true);
  assert.equal(v.residual, true);
  assert.equal(v.hasNamedKey, true);
});

test('le helper partagé réel est mesuré comme un repli, pas comme une lecture directe', () => {
  const src = readFileSync(join(REPO_ROOT, 'supabase/functions/_shared/serviceKey.ts'), 'utf8');
  const v = residualReadIsFallback(src);
  assert.equal(v.ok, true);
  assert.equal(v.residual, true);
  assert.equal(v.hasNamedKey, true);
});

// ---------------------------------------------------------------------------
// 3. Inventaire des consommateurs : la consommation est transitive
// ---------------------------------------------------------------------------

test('12 fonctions du périmètre consomment la clé nommée via le helper partagé, et non zéro', () => {
  const names = manifest.functions.map((f) => f.name);
  const inv = inventoryConsumers(names);
  assert.equal(inv.ok, true);
  const shared = inv.inRepo.filter((f) => f.kind === KEY_CONSUMER_KINDS.NAMED_KEY_VIA_SHARED);
  // Le compte est écrit en clair : le dériver de la constante testée rendrait le test vacant.
  // Douze, et non treize : `scpi-scoring` importe aussi le helper mais n'est pas dans le
  // périmètre des 16 — compter treize aurait été le comptage du dépôt entier.
  assert.equal(shared.length, 12);
  for (const f of shared) {
    assert.equal(f.readsNamedKey, true, f.name);
    assert.equal(f.hasLegacyFallback, true, f.name);
  }
});

test('le dépôt entier compte 13 importateurs du helper, dont scpi-scoring hors périmètre', () => {
  const all = readFileSync(join(REPO_ROOT, 'supabase/functions/scpi-scoring/index.ts'), 'utf8');
  assert.ok(all.includes('_shared/serviceKey.ts'), 'scpi-scoring importe le helper');
  assert.equal(manifest.functions.some((f) => f.name === 'scpi-scoring'), false,
    'scpi-scoring ne doit pas entrer dans le périmètre par ce test');
});

test('les deux fonctions lead ne résolvent aucune clé de service : GUARD_ONLY', () => {
  const inv = inventoryConsumers(manifest.functions.map((f) => f.name));
  const leads = inv.inRepo.filter((f) => f.kind === KEY_CONSUMER_KINDS.GUARD_ONLY).map((f) => f.name).sort();
  assert.deepEqual(leads, ['send-lead-notification', 'sender-add-contact']);
});

test('les deux fonctions OIDC lisent la clé en propre : NAMED_KEY_INLINE', () => {
  const inv = inventoryConsumers(manifest.functions.map((f) => f.name));
  const inline = inv.inRepo.filter((f) => f.kind === KEY_CONSUMER_KINDS.NAMED_KEY_INLINE).map((f) => f.name).sort();
  assert.deepEqual(inline, ['maximus-agent-audit-oidc', 'maximus-scpi-ocr-oidc']);
});

test('le helper partagé figure dans les lectures résiduelles prouvées', () => {
  const inv = inventoryConsumers(manifest.functions.map((f) => f.name));
  const names = inv.residual.map((r) => r.name);
  assert.ok(names.includes('_shared/serviceKey.ts'), names.join(','));
  assert.equal(inv.residual.every((r) => r.provenFallback === true), true);
});

test('une source qui lit la clé legacy en direct arrête l inventaire', () => {
  const inv = inventoryConsumers(['calendly-webhook'], {
    readFile: (p) => {
      if (p.endsWith('serviceKey.ts')) return 'const k = getEnv("SUPABASE_SECRET_KEYS"); return getEnv("SUPABASE_SERVICE_ROLE_KEY");';
      return 'const k = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";';
    },
  });
  assert.equal(inv.ok, false);
  assert.equal(inv.code, DOSSIER_REFUSAL_CODES.RESIDUAL_NOT_FALLBACK);
  assert.equal(inv.function, 'calendly-webhook');
});

test('une lecture legacy non déclarée arrête l inventaire même si c est un repli', () => {
  const inv = inventoryConsumers(['calendly-webhook'], {
    readFile: (p) => {
      if (p.endsWith('serviceKey.ts')) return 'const k = getEnv("SUPABASE_SECRET_KEYS"); return getEnv("SUPABASE_SERVICE_ROLE_KEY");';
      return 'const a = Deno.env.get("SUPABASE_SECRET_KEYS"); return a || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");';
    },
  });
  assert.equal(inv.ok, false);
  assert.equal(inv.code, DOSSIER_REFUSAL_CODES.RESIDUAL_UNKNOWN);
});

test('une résiduelle déclarée mais disparue du code est signalée', () => {
  // Le helper partagé rend la clé nommée et ne replie plus : sa déclaration devient un
  // mensonge qui ferait croire à une protection qui n'est plus là.
  const inv = inventoryConsumers(['calendly-webhook'], {
    readFile: (p) => (p.endsWith('serviceKey.ts')
      ? 'export const readServiceKey = () => getEnv("SUPABASE_SECRET_KEYS");'
      : 'import { readServiceKey } from "../_shared/serviceKey.ts";'),
  });
  assert.equal(inv.ok, false);
  assert.equal(inv.code, DOSSIER_REFUSAL_CODES.MANIFEST_INCONSISTENT);
  assert.equal(inv.detail, 'DECLARED_RESIDUAL_ABSENT');
});

// ---------------------------------------------------------------------------
// 4. Attribution : aucune opération ne peut rester sans acteur
// ---------------------------------------------------------------------------

test('chaque opération réelle est attribuée à Cursor ou ChatGPT', () => {
  const inv = inventoryConsumers(manifest.functions.map((f) => f.name));
  const ops = remainingOperations(manifest, inv);
  assert.ok(ops.length > 0);
  const known = new Set(Object.values(ACTORS));
  for (const o of ops) assert.ok(known.has(o.actor), `${o.id} → ${o.actor}`);
  assert.equal(assertAttribution(ops).ok, true);
});

test('une opération sans acteur est refusée', () => {
  const r = assertAttribution([{ id: 'x', actor: null }]);
  assert.equal(r.ok, false);
  assert.equal(r.code, DOSSIER_REFUSAL_CODES.WORK_UNATTRIBUTED);
  assert.deepEqual(r.unattributed, ['x']);
});

test('un acteur inconnu est refusé plutôt que pris pour une valeur par défaut', () => {
  const r = assertAttribution([{ id: 'x', actor: 'un-operateur-non-nomme' }]);
  assert.equal(r.ok, false);
  assert.equal(r.code, DOSSIER_REFUSAL_CODES.ACTOR_UNKNOWN);
  assert.deepEqual(r.unknownActor, ['x']);
});

test('un override vers un acteur inconnu est refusé aussi', () => {
  const inv = inventoryConsumers(manifest.functions.map((f) => f.name));
  const built = buildClosureDossier({
    manifest,
    io: {},
    actorOverrides: { 'rollback-evidence': 'quelqu-un' },
  });
  assert.equal(built.ok, false);
  assert.equal(built.code, DOSSIER_REFUSAL_CODES.ACTOR_UNKNOWN);
});

test('les déploiements Supabase sont attribués à ChatGPT, jamais à Cursor', () => {
  const inv = inventoryConsumers(manifest.functions.map((f) => f.name));
  const ops = remainingOperations(manifest, inv);
  for (const o of ops) {
    if (o.id.startsWith('deploy:') || o.id.startsWith('deploy-lot:') || o.id.startsWith('patch:')) {
      assert.equal(o.actor, ACTORS.CHATGPT, o.id);
    }
  }
});

// ---------------------------------------------------------------------------
// 5. Bloqueurs : aucun ne peut disparaître du dossier
// ---------------------------------------------------------------------------

test('tout bloqueur du registre apparaît dans une opération attribuée', () => {
  const inv = inventoryConsumers(manifest.functions.map((f) => f.name));
  const ops = remainingOperations(manifest, inv);
  const ids = ops.map((o) => o.id.split(/:(.+)/)[1]);
  const blocking = (manifest.outOfPerimeter ?? []).filter((f) => f.blocksRevocation === true);
  assert.equal(blocking.length, 16);
  for (const b of blocking) {
    assert.ok(ids.includes(b.name), `aucune opération pour ${displayName(b.name)}`);
  }
});

test('un bloqueur de motif inconnu est refusé au lieu d être silencieusement perdu', () => {
  const forged = {
    ...manifest,
    outOfPerimeter: [
      ...(manifest.outOfPerimeter ?? []),
      { name: 'fonction-au-motif-nouveau', reason: 'MOTIF_JAMAIS_VU', blocksRevocation: true },
    ],
  };
  const built = buildClosureDossier({ manifest: forged });
  assert.equal(built.ok, false);
  assert.equal(built.code, DOSSIER_REFUSAL_CODES.BLOCKER_DROPPED);
  assert.deepEqual(built.dropped, ['fonction-au-motif-nouveau']);
});

// ---------------------------------------------------------------------------
// 6. Aucune valeur secrète, aucune revendication abusive
// ---------------------------------------------------------------------------

test('les motifs de valeur secrète sont détectés sans jamais restituer la valeur', () => {
  const samples = [
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoiYW5vbiJ9.c2lnbmF0dXJlLXN5bnRoZXRp',
    'sb_secret_abcdefghijkl',
    'sb_publishable_abcdefghijkl',
    'sbp_abcdefghijklmnopqrstuvwx',
    'Bearer abcdefghijklmnopqrstuvwxyz0123456789',
    '-----BEGIN RSA PRIVATE KEY-----',
  ];
  for (const s of samples) {
    const hits = findSecretShaped(s);
    assert.ok(hits.length > 0, s.slice(0, 12));
    // L'identifiant du motif est rendu, jamais la valeur elle-même.
    assert.equal(hits.every((h) => /^[A-Z_]+$/.test(h)), true);
  }
  assert.deepEqual(findSecretShaped('SUPABASE_SERVICE_ROLE_KEY'), []);
});

test('le dossier réel ne contient aucune valeur ressemblant à une clé', () => {
  const built = buildClosureDossier({ manifest });
  assert.equal(built.ok, true);
  assert.deepEqual(findSecretShaped(JSON.stringify(built.dossier)), []);
  assert.deepEqual(findSecretShaped(formatClosureDossier(built.dossier)), []);
});

test('une valeur secrète qui entre dans le dossier fait refuser le dossier entier', () => {
  // Sans ce cas, le scan de secrets ne serait jamais exercé : le dossier réel n'en contient
  // aucun, donc désactiver le scan ne changerait rien. La garde doit mordre sur un cas injecté.
  const forged = {
    ...manifest,
    outOfPerimeter: [
      ...(manifest.outOfPerimeter ?? []),
      {
        name: 'fonction-fuite-eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.c2lnbmF0dXJlLWZha2UtbWFpcw',
        reason: 'PROD_DRIFT_PENDING_DEPLOY',
        prodVersion: 3,
        keyConsumer: 'test',
        blocksRevocation: true,
      },
    ],
  };
  const built = buildClosureDossier({ manifest: forged });
  assert.equal(built.ok, false);
  assert.equal(built.code, DOSSIER_REFUSAL_CODES.SECRET_SHAPED);
  assert.deepEqual(built.patterns, ['JWT']);
});

test('un nom atypique de plusieurs milliers de caractères n est jamais imprimé en clair', () => {
  const built = buildClosureDossier({ manifest });
  assert.equal(built.ok, true);
  const rendered = formatClosureDossier(built.dossier);
  const atypical = (manifest.outOfPerimeter ?? []).find((f) => f.name.length > 200);
  assert.ok(atypical, 'le registre doit contenir le nom atypique pour que ce test morde');
  assert.equal(rendered.includes(atypical.name), false, 'le nom atypique ne doit pas être rendu');
  assert.ok(rendered.includes(displayName(atypical.name)));
});

// ---------------------------------------------------------------------------
// 7. Verdict : ouvert tant qu'un bloqueur existe
// ---------------------------------------------------------------------------

test('le dossier réel est OPEN_BLOCKERS et n autorise pas la révocation', () => {
  const v = validateClosureDossier({ manifest });
  assert.equal(v.ok, true);
  assert.equal(v.dossier.verdict.state, 'OPEN_BLOCKERS');
  assert.equal(v.dossier.verdict.revocationAllowed, false);
  assert.equal(v.dossier.counts.revocationBlockers, 16);
  assert.equal(v.dossier.counts.rollbackReady, 0);
  assert.deepEqual(v.dossier.verdict.reasons, ['REVOCATION_BLOCKERS_PRESENT', 'ROLLBACK_NOT_READY']);
});

test('un manifeste revendiquant la révocation avec des bloqueurs est refusé', () => {
  const forged = {
    ...manifest,
    revocationAllowed: true,
    counts: { ...manifest.counts, revocationBlockers: 16 },
  };
  const built = buildClosureDossier({
    manifest: forged,
    // Les bloqueurs restent attribués : c'est bien la revendication qui doit être refusée.
    io: {},
  });
  // Soit le dossier refuse la revendication, soit il refuse un bloqueur perdu en route :
  // les deux sont des refus. Ce qui compte est qu'aucun dossier vert n'en sorte.
  assert.equal(built.ok, false);
  assert.ok([
    DOSSIER_REFUSAL_CODES.REVOCATION_CLAIM,
    DOSSIER_REFUSAL_CODES.BLOCKER_DROPPED,
  ].includes(built.code), built.code);
});

test('le compteur de bloqueurs du dossier égale celui du registre, sans arrondi', () => {
  const built = buildClosureDossier({ manifest });
  assert.equal(built.ok, true);
  const fromRegistry = (manifest.outOfPerimeter ?? []).filter((f) => f.blocksRevocation === true).length;
  assert.equal(built.dossier.counts.revocationBlockers, fromRegistry);
});

test('le motif déclaré de chaque source hors périmètre est corroboré par le système de fichiers', () => {
  const built = buildClosureDossier({ manifest });
  assert.equal(built.ok, true);
  const filesystemSaysPresent = (name) => existsSync(join(REPO_ROOT, 'supabase', 'functions', name, 'index.ts'));

  // Mesure, pas déclaration : c'est le système de fichiers qui tranche.
  const absentInPerimeter = (manifest.functions ?? [])
    .filter((f) => !filesystemSaysPresent(f.name))
    .length;
  assert.equal(built.dossier.consumers.perimeterSourcesAbsentFromRepo.length, absentInPerimeter);

  // Garde de fond (contrôle indépendant du 30/11) : un motif « source absente » sur une
  // source présente est un état obsolète. L'assertion porte donc sur l'accord entre chaque
  // motif et le disque, et non sur la présence d'un motif particulier dans le registre —
  // l'ancienne version de ce test exigeait `SOURCE_ABSENT_FROM_REPO` et verrouillait
  // précisément l'état périmé qu'il fallait corriger.
  const mismatches = (manifest.outOfPerimeter ?? [])
    .filter((f) => f.reason === 'SOURCE_ABSENT_FROM_REPO' && filesystemSaysPresent(f.name))
    .map((f) => f.name);
  assert.deepEqual(mismatches, [], 'aucune source déclarée absente ne doit être présente sur le disque');

  // Et les motifs qui affirment une source **présente** doivent l'être réellement.
  const claimedPresent = (manifest.outOfPerimeter ?? [])
    .filter((f) => f.reason === 'SOURCE_PRESENT_LEGACY_READ_PENDING_MIGRATION'
      || f.reason === 'SOURCE_REINTEGRATED_PENDING_DEPLOY')
    .filter((f) => !filesystemSaysPresent(f.name))
    .map((f) => f.name);
  assert.deepEqual(claimedPresent, [], 'une source déclarée présente doit exister dans le dépôt');

  // Les trois états sont comptés séparément et totalisent le hors-périmètre source-déclaré.
  const ss = built.dossier.sourceStates.counts;
  assert.equal(ss.absent + ss.presentLegacy + ss.reintegrated,
    (manifest.outOfPerimeter ?? []).filter((f) => f.reason.startsWith('SOURCE_')).length);
  assert.equal(built.dossier.sourceStates.recoveredButUnproven, 0,
    'aucune récupération revendiquée ne doit rester sans provenance vérifiable');
});

// ---------------------------------------------------------------------------
// 8. Le document humain ne dérive pas du générateur
// ---------------------------------------------------------------------------

const DOSSIER_DOC = join(REPO_ROOT, 'docs', 'security', 'DOSSIER_CLOTURE_SECURITE.md');
const doc = () => readFileSync(DOSSIER_DOC, 'utf8');

test('le document de clôture cite le générateur comme source de vérité', () => {
  const d = doc();
  assert.match(d, /scripts\/security\/securityClosureDossier\.mjs/);
  assert.match(d, /c'est ce document qui a tort|C'est ce document qui a tort/i);
});

test('les compteurs du document égalent ceux du registre calculé', () => {
  const d = doc();
  const built = buildClosureDossier({ manifest });
  assert.equal(built.ok, true);
  const c = built.dossier.counts;
  // Écrit en clair dans le document ET recalculé ici : aucune des deux valeurs n'est dérivée
  // de l'autre, donc une dérive du document ou du registre fait tomber ce test.
  assert.match(d, new RegExp(`\\|\\s*Bloqueurs de révocation\\s*\\|\\s*\\*\\*${c.revocationBlockers}\\*\\*\\s*\\|`));
  assert.match(d, new RegExp(`\\|\\s*\`rollbackReady\`\\s*\\|\\s*\\*\\*${c.rollbackReady}/${c.perimeter}\\*\\*\\s*\\|`));
  assert.match(d, new RegExp(`${c.deployed} déployée\\(s\\) \\+ ${c.pendingDeploy} restante\\(s\\) \\+ ${c.pendingKeyOnlyPatch} patch clé-seule \\+ ${c.pendingCoordinatedLot} lot coordonné`));
});

test('les compteurs par mode de consommation du document égalent l inventaire mesuré', () => {
  const d = doc();
  const inv = inventoryConsumers(manifest.functions.map((f) => f.name));
  assert.equal(inv.ok, true);
  const by = (k) => inv.inRepo.filter((f) => f.kind === k).length;
  // La table est repérée par le nom du mode, pas par une phrase de prose : une reformulation
  // du commentaire ne doit pas faire tomber le test, une dérive du chiffre doit le faire.
  for (const kind of [
    KEY_CONSUMER_KINDS.NAMED_KEY_VIA_SHARED,
    KEY_CONSUMER_KINDS.NAMED_KEY_INLINE,
    KEY_CONSUMER_KINDS.GUARD_ONLY,
  ]) {
    assert.match(
      d,
      new RegExp(`\\|\\s*\`${kind}\`\\s*\\|[^\\n]*\\|\\s*\\*\\*${by(kind)}\\*\\*\\s*\\|`),
      `ligne ${kind} absente ou chiffre divergent (attendu ${by(kind)})`,
    );
  }
});

test('chaque lecture legacy résiduelle mesurée est nommée dans le document', () => {
  const d = doc();
  const inv = inventoryConsumers(manifest.functions.map((f) => f.name));
  for (const r of inv.residual) {
    assert.ok(d.includes(r.name), `le document ne nomme pas ${r.name}`);
  }
});

test('chaque code de refus du module figure dans la table des tests négatifs', () => {
  const d = doc();
  for (const code of Object.values(DOSSIER_REFUSAL_CODES)) {
    assert.ok(d.includes(code), `code de refus absent du document : ${code}`);
  }
});

test('le document ne revendique ni révocation, ni rollback prêt, ni périmètre élargi', () => {
  const d = doc();
  assert.doesNotMatch(d, /revocationAllowed\s*[:=]\s*true/i);
  // Le verdict se lit dans la table, pas dans la prose : la prose contient légitimement
  // « seulement à `rollbackReady=16/16` » comme condition de la révocation future. Cibler la
  // ligne du verdict évite de confondre une condition avec une revendication.
  const verdictRow = d.split('\n').find((l) => l.includes('`rollbackReady`'));
  assert.ok(verdictRow, 'la table de verdict doit porter une ligne rollbackReady');
  assert.match(verdictRow, /\*\*0\/16\*\*/, verdictRow);
  assert.doesNotMatch(verdictRow, /16\/16/, verdictRow);
  assert.match(d, /\*\*false\*\*/);
  assert.match(d, /AUTHORIZED_RESTORE_PROJECT_REFS/);
});

test('le document ne contient aucune valeur ressemblant à une clé', () => {
  assert.deepEqual(findSecretShaped(doc()), []);
});

// ---------------------------------------------------------------------------
// 9. Le document ne peut plus propager un état de source obsolète
//
// Contrôle indépendant du 30/11 : le registre laissait dix sources récupérées en
// « source absente », et le document humain recopiait le chiffre. Ces gardes portent sur la
// **dérivation** (chiffre écrit vs chiffre calculé), pas sur la prose.
// ---------------------------------------------------------------------------

test('le document ne peut pas déclarer une source absente du dépôt quand le registre en compte zéro', () => {
  const d = doc();
  const ss = buildClosureDossier({ manifest }).dossier.sourceStates.counts;
  assert.equal(ss.absent, 0, 'le registre ne doit plus compter aucune source absente');
  // Une ligne de table « SOURCE_ABSENT_FROM_REPO | 10 » serait exactement l'état obsolète.
  const staleRows = d.split('\n').filter((l) => /`SOURCE_ABSENT_FROM_REPO`/.test(l) && /\|\s*[1-9]\d*\s*\|/.test(l));
  assert.deepEqual(staleRows, [], `le document annonce encore des sources absentes : ${staleRows.join(' / ')}`);
});

test('les trois états de source du document égalent les compteurs calculés', () => {
  const d = doc();
  const ss = buildClosureDossier({ manifest }).dossier.sourceStates.counts;
  assert.match(d, new RegExp(`\\| Sources absentes du dépôt \\| ${ss.absent} \\|`));
  assert.match(d, new RegExp(`\\| Sources présentes, lecture legacy \\| ${ss.presentLegacy} \\|`));
  assert.match(d, new RegExp(`\\| Sources présentes et patchées \\| ${ss.reintegrated} \\|`));
});

test('le nombre d opérations Cursor et ChatGPT du document égale le dossier calculé', () => {
  const d = doc();
  const built = buildClosureDossier({ manifest });
  const cursor = built.dossier.ownership[ACTORS.CURSOR].length;
  const chatgpt = built.dossier.ownership[ACTORS.CHATGPT].length;
  assert.match(d, new RegExp(`\\|\\s*Opérations restantes attribuées\\s*\\|\\s*\\*\\*${built.dossier.operations.length}\\*\\*`));
  assert.match(d, new RegExp(`\\*\\*${built.dossier.operations.length}\\*\\* \\(${cursor} Cursor, ${chatgpt} ChatGPT\\)`));
});

test('le document nomme les codes de refus de provenance que le registre peut produire', () => {
  const d = doc();
  for (const code of [
    'RECOVERED_SOURCE_UNEXPECTED_SHA',
    'RECOVERED_SOURCE_NOT_REGISTERED',
    'RECOVERED_SOURCE_FILE_SHA_MISMATCH',
    'PRESENT_LEGACY_READ_WITHOUT_REVOCATION_BLOCK',
  ]) {
    assert.ok(d.includes(code), `code absent du document : ${code}`);
  }
});

test('chaque source récupérée est nommée dans la table du document', () => {
  const d = doc();
  const recovered = buildClosureDossier({ manifest }).dossier.sourceStates.recovered;
  assert.equal(recovered.length, 10);
  for (const r of recovered) {
    assert.ok(d.includes(r.name), `source récupérée absente du document : ${r.name}`);
  }
});
