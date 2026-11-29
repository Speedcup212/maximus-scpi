// Preuve d'exécution RÉELLE du correctif RECOVERY-227 dans PostgreSQL.
//
// Le test rejoue les fixtures sur une instance PostgreSQL locale jetable
// (aucun contact avec Supabase, aucune donnée de production). Il est ignoré si
// aucun serveur PostgreSQL n'est disponible, pour ne pas bloquer la CI ; le
// harnais reste néanmoins rejouable hors ligne avec :
//   psql -f scripts/scpi-crash-gates/fixtures/recovery227_old_gate.sql
//   psql -f scripts/scpi-crash-gates/fixtures/recovery227_new_gate.sql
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
// En CI, l'absence de PostgreSQL est une erreur, pas un motif de silence : la
// preuve d'exécution est le cœur du contrat. Hors CI, le test est ignoré pour ne
// pas bloquer un poste sans serveur (le harnais reste rejouable à la main).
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

test('le harnais rejoue le défaut puis le corrige', { skip }, () => {
  run(path.join(fixtures, 'recovery227_old_gate.sql'));

  const before = new Map(query('select scpi_slug,crash_status from public.gate_old').map(([s, v]) => [s, v]));
  // Défaut reproduit : trois fonds rendus PASS alors qu'ils portent un défaut.
  assert.equal(before.get('edissimo'), 'PASS');
  assert.equal(before.get('iroko-zen'), 'PASS');
  assert.equal(before.get('perimetre-vide'), 'PASS');
  assert.equal(before.get('sain'), 'PASS');

  run(path.join(fixtures, 'recovery227_new_gate.sql'));

  const after = new Map(query('select scpi_slug,crash_status from public.gate_new').map(([s, v]) => [s, v]));
  assert.equal(after.get('edissimo'), 'FAIL', 'deux lignes à confiance nulle doivent faire échouer');
  assert.equal(after.get('iroko-zen'), 'FAIL', 'une ligne à 0,667 doit faire échouer');
  assert.equal(after.get('rivoli-avenir-patrimoine'), 'FAIL');
  assert.equal(after.get('perimetre-vide'), 'FAIL', 'aucun périmètre mesuré ne vaut pas PASS');
  assert.equal(after.get('sain'), 'PASS', 'un fonds sain ne doit pas être bloqué');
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
  assert.deepEqual(columns('gate_old'), deployed, 'la fixture doit reproduire la vue déployée');
});

test('le nouveau gate compte bien les défauts bruts', { skip }, () => {
  const rows = query('select scpi_slug,low_confidence,active_noncanonical from public.gate_new order by scpi_slug');
  const bySlug = new Map(rows.map(([s, lc, nc]) => [s, { lowConfidence: Number(lc), noncanonical: Number(nc) }]));
  assert.equal(bySlug.get('edissimo').lowConfidence, 2);
  assert.equal(bySlug.get('iroko-zen').lowConfidence, 1);
  assert.equal(bySlug.get('rivoli-avenir-patrimoine').lowConfidence, 1);
  assert.equal(bySlug.get('rivoli-avenir-patrimoine').noncanonical, 1);
  assert.equal(bySlug.get('sain').lowConfidence, 0);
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
