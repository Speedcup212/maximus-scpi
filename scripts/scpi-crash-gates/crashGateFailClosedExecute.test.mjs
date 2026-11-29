// Preuve d'exécution RÉELLE du correctif RECOVERY-227 dans PostgreSQL.
//
// Le test rejoue les fixtures sur une instance PostgreSQL locale jetable
// (aucun contact avec Supabase, aucune donnée de production). Il rejoue trois
// régimes et les distingue explicitement :
//   1. corps DÉPLOYÉ, borne temporelle résolue  -> reproduit la mesure privilégiée ;
//   2. corps DÉPLOYÉ, borne NULL (vue `anon`)   -> PASS vacue, c'est le défaut ;
//   3. corps CORRIGÉ, borne NULL                -> FAIL, jamais PASS.
//
// En CI, l'absence de PostgreSQL est une erreur explicite : une preuve absente
// ne doit jamais passer pour une preuve réussie. Hors CI, le test est ignoré
// pour ne pas bloquer un poste sans serveur.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixtures = path.join(here, 'fixtures');

function psqlAvailable() {
  const candidates = [
    process.env.PSQL_BIN,
    'psql',
    '/usr/lib/postgresql/16/bin/psql',
    '/usr/local/bin/psql',
  ].filter(Boolean);
  return candidates.find((bin) => spawnSync(bin, ['--version'], { encoding: 'utf8' }).status === 0) ?? null;
}

const psqlBin = psqlAvailable();
const dsn = process.env.FIXTURE_PG_URL;
const isCI = Boolean(process.env.CI);
const skip = !psqlBin || !dsn
  ? isCI
    ? false
    : 'psql et FIXTURE_PG_URL requis pour cette preuve'
  : false;

if (isCI && (!psqlBin || !dsn)) {
  throw new Error(
    `preuve PostgreSQL indisponible en CI (psql=${psqlBin ?? 'absent'}, FIXTURE_PG_URL=${dsn ? 'défini' : 'absent'})`,
  );
}

function run(file) {
  const result = spawnSync(psqlBin, [dsn, '-v', 'ON_ERROR_STOP=1', '-f', file], { encoding: 'utf8' });
  assert.equal(result.status, 0, `${path.basename(file)} a échoué : ${result.stderr}`);
  return result.stdout;
}

function query(sql) {
  const result = spawnSync(psqlBin, [dsn, '-At', '-F', '|', '-c', sql], { encoding: 'utf8' });
  assert.equal(result.status, 0, `requête échouée : ${result.stderr}`);
  return result.stdout.trim().split('\n').filter(Boolean).map((line) => line.split('|'));
}

const statuses = (view) =>
  new Map(query(`select scpi_slug,crash_status from public.${view}`).map(([s, v]) => [s, v]));

const counters = (view) =>
  new Map(
    query(`select scpi_slug,low_confidence,active_noncanonical from public.${view}`).map(
      ([s, lc, nc]) => [s, { lowConfidence: Number(lc), noncanonical: Number(nc) }],
    ),
  );

test('le corpus est chargé une seule fois pour toute la suite', { skip }, () => {
  run(path.join(fixtures, 'recovery227_old_gate.sql'));
  run(path.join(fixtures, 'recovery227_new_gate.sql'));
});

test('corps déployé, borne résolue : les trois défauts produisent bien FAIL', { skip }, () => {
  // C'est la mesure privilégiée du 29/11/2026. Si ce test tombe, c'est que le
  // corps versionné a changé, pas que le diagnostic a changé.
  const deployed = statuses('gate_deployed');
  assert.equal(deployed.get('edissimo'), 'FAIL', 'edissimo porte deux lignes à confiance nulle');
  assert.equal(deployed.get('iroko-zen'), 'FAIL', 'iroko-zen porte une ligne à 0,667');
  assert.equal(deployed.get('rivoli-avenir-patrimoine'), 'FAIL');
  assert.equal(deployed.get('sain'), 'PASS', 'un fonds sain ne doit pas être bloqué');

  const c = counters('gate_deployed');
  assert.equal(c.get('edissimo').lowConfidence, 2);
  assert.equal(c.get('iroko-zen').lowConfidence, 1);
  assert.equal(c.get('rivoli-avenir-patrimoine').lowConfidence, 1);
});

test('le corps déployé ne filtre PAS la confiance dans son périmètre de comptage', { skip }, () => {
  // Réfutation explicite du premier diagnostic de cette branche : si un filtre
  // `source_confidence >= 0.95` subsistait dans `canon`, low_confidence serait
  // structurellement nul sous privilège. Il ne l'est pas.
  const c = counters('gate_deployed');
  assert.notEqual(c.get('edissimo').lowConfidence, 0);
  assert.notEqual(c.get('iroko-zen').lowConfidence, 0);
});

test('corps déployé, borne NULL : le même corpus rend PASS, c’est le défaut réel', { skip }, () => {
  const unbounded = statuses('gate_deployed_unbounded');
  // edissimo et iroko-zen : leurs lignes fautives ne sont plus dans le périmètre,
  // donc leurs compteurs tombent à 0 et le verdict devient PASS.
  assert.equal(unbounded.get('edissimo'), 'PASS', 'sans borne, le défaut disparaît du verdict');
  assert.equal(unbounded.get('iroko-zen'), 'PASS');
  const c = counters('gate_deployed_unbounded');
  assert.equal(c.get('edissimo').lowConfidence, 0, 'aucune ligne mesurée, donc aucun compteur');
  assert.equal(c.get('iroko-zen').lowConfidence, 0);
  // rivoli reste FAIL par un autre chemin : sa période hors format est comptée
  // hors du périmètre borné, donc elle survit à la disparition de la borne.
  // Ce détail est la raison pour laquelle le défaut ne se voit pas sur lui.
  assert.equal(unbounded.get('rivoli-avenir-patrimoine'), 'FAIL');
});

test('corps corrigé, borne NULL : FAIL et non PASS, sans exception', { skip }, () => {
  const corrected = statuses('gate_new_unbounded');
  assert.equal(corrected.size, 5, 'le verdict doit couvrir tous les fonds, y compris sans borne');
  for (const [slug, value] of corrected) {
    assert.equal(value, 'FAIL', `${slug} ne doit jamais être PASS quand la borne est inconnue`);
  }
});

test('corps corrigé, borne résolue : aucun verdict ne change sur les fonds mesurables', { skip }, () => {
  const deployed = statuses('gate_deployed');
  const corrected = statuses('gate_new');
  // `perimetre-vide` est exclu : c'est précisément le fonds que le second garde
  // fail-closed fait basculer (aucune ligne mesurable). En production, aucun des
  // 54 fonds ne se trouve dans ce cas (mesuré : 54/54 ont un périmètre non vide),
  // donc cette bascule ne réécrit aucun verdict réel.
  for (const [slug, value] of deployed) {
    if (slug === 'perimetre-vide') continue;
    assert.equal(corrected.get(slug), value, `${slug} : le correctif ne doit rien réécrire de rétroactif`);
  }
  assert.equal(deployed.get('perimetre-vide'), 'PASS', 'le corps déployé rend PASS un périmètre vide');
  assert.equal(corrected.get('perimetre-vide'), 'FAIL', 'le corps corrigé refuse ce PASS');
});

test('le nouveau gate publie exactement les mêmes colonnes que la vue déployée', { skip }, () => {
  const columns = (view) =>
    query(`select column_name from information_schema.columns where table_schema='public' and table_name='${view}' order by ordinal_position`)
      .map(([name]) => name);
  // Ordre constaté sur la surface publique de production le 29/11/2026
  // (select=* renvoie ces neuf colonnes dans cet ordre). Toute divergence casse
  // les consommateurs qui lisent la vue par position.
  const deployed = [
    'pilot_order',
    'scpi_slug',
    'legacy_status',
    'missing_tof',
    'missing_source',
    'low_confidence',
    'cap_inconsistency',
    'active_noncanonical',
    'crash_status',
  ];
  assert.deepEqual(columns('gate_new'), deployed, 'le nouveau gate doit garder le contrat de colonnes');
  assert.deepEqual(columns('gate_deployed'), deployed, 'la fixture doit reproduire la vue déployée');
});

test('le corps exécuté dans les fixtures est identique au corps livré', () => {
  const delivered = fs.readFileSync(
    new URL('../../supabase/migrations/20261129_recovery227_crash_gate_fail_closed_counters.sql', import.meta.url),
    'utf8',
  );
  const fixture = fs.readFileSync(path.join(fixtures, 'recovery227_new_gate.sql'), 'utf8');
  const body = (text) => text.slice(text.indexOf('CREATE OR REPLACE VIEW')).split(';')[0].replace(/\s+/g, ' ').trim();
  const deliveredBody = body(delivered).replace('public.scpi_crash_test_status', 'public.gate_new');
  assert.equal(body(fixture), deliveredBody, 'la fixture doit exécuter exactement le corps livré');
});
