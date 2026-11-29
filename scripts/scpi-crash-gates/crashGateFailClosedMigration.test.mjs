// Contrat du correctif RECOVERY-227 : le gate ne peut plus compter dans un
// périmètre déjà filtré par la confiance, ni rendre PASS un périmètre vide.
// Vérification statique du SQL livré, sans contact avec Supabase.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const sql = fs.readFileSync(
  new URL('../../supabase/migrations/20261129_recovery227_crash_gate_fail_closed_counters.sql', import.meta.url),
  'utf8',
);

// Corps du seul CTE qui alimente les compteurs de défauts.
const canonBody = (() => {
  const start = sql.indexOf('canon AS (');
  assert.ok(start > 0, 'le CTE canon doit exister');
  const end = sql.indexOf('q AS (', start);
  assert.ok(end > start);
  return sql.slice(start, end);
})();

test('le CTE canon ne filtre plus sur la confiance avant comptage', () => {
  assert.equal(
    /source_confidence\s*>=\s*0\.95/.test(canonBody),
    false,
    'le filtre de confiance doit avoir disparu du périmètre de comptage',
  );
});

test('le défaut de confiance est explicitement compté', () => {
  assert.match(sql, /count\(\*\) FILTER \(\s*WHERE COALESCE\(c\.source_confidence, 0\) < 0\.95\)\s*AS low_confidence/);
});

test('le périmètre vide rend FAIL et jamais PASS', () => {
  assert.match(sql, /COALESCE\(cv\.has_measured_rows, false\) = false THEN 'FAIL'/);
  const passBranch = sql.slice(sql.indexOf("THEN 'PASS'::text"));
  assert.ok(
    !/has_measured_rows/.test(sql.slice(sql.indexOf("THEN 'PASS'::text"), sql.indexOf("ELSE 'FAIL'::text"))),
    'PASS ne doit pas dépendre directement de la couverture',
  );
  assert.ok(passBranch.length > 0);
});

test('les périodes non canoniques sont mesurées hors du filtre de confiance', () => {
  const ncBody = sql.slice(sql.indexOf('nc AS ('), sql.indexOf('coverage AS ('));
  assert.equal(/source_confidence/.test(ncBody), false, 'aucun filtre de confiance sur les non canoniques');
  assert.match(ncBody, /source_period !~ '\^20\[0-9\]\{2\}-T\[1-4\]\$'/);
});

test('la migration ne réécrit aucune vue dont le corps n’est pas dans le dépôt', () => {
  assert.match(sql, /CREATE OR REPLACE VIEW public\.scpi_crash_test_status/);
  assert.equal(/CREATE OR REPLACE VIEW public\.scpi_crash_test_strict_v2/.test(sql), false);
  assert.equal(/CREATE OR REPLACE VIEW public\.scpi_operational_status/.test(sql), false);
  assert.match(sql, /FROM public\.scpi_operational_status o/);
});

test('la migration n’écrit aucune donnée financière', () => {
  const writeStatements = sql.match(/\b(INSERT INTO|UPDATE\s+public\.|DELETE FROM|ALTER TABLE|DROP TABLE|TRUNCATE)\b/gi) ?? [];
  assert.deepEqual(writeStatements, [], 'une correction de gate ne doit rien écrire');
});

test('la migration ne touche ni quarantaine ni certification', () => {
  assert.equal(/tof_policy_quarantine_audit/.test(sql), false);
  assert.equal(/scpi_metric_certifications/.test(sql), false);
  assert.equal(/independent_tof_geometric_proof_valid/.test(sql), false);
});

test('les colonnes publiées restent identiques pour les consommateurs', () => {
  for (const column of [
    'pilot_order',
    'scpi_slug',
    'legacy_status',
    'missing_tof',
    'missing_source',
    'low_confidence',
    'cap_inconsistency',
    'active_noncanonical',
    'crash_status',
  ]) {
    assert.match(sql, new RegExp(`\\bAS ${column}\\b|\\b${column}\\b,`), `colonne ${column} attendue`);
  }
});

test('la migration documente le sens de l’erreur attendu sur le décompte', () => {
  assert.match(sql, /69\/69/, 'le rapport doit nommer le décompte concerné');
  assert.match(sql, /66\/69/, 'le rapport doit nommer l’effet attendu');
});
