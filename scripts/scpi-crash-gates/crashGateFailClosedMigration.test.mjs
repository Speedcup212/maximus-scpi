// Contrat du correctif RECOVERY-227 : le verdict du gate ne dépend plus des
// droits du lecteur. Vérification statique du SQL livré, sans contact Supabase.
//
// Le diagnostic d'origine de cette branche (« le CTE canon filtre la confiance »)
// a été réfuté par la définition versionnée dans le dépôt et par la
// contre-vérification privilégiée. Les tests ci-dessous protègent le diagnostic
// CORRIGÉ, et protègent aussi le fait que l'ancien diagnostic ne revienne pas.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const MIGRATION =
  '../../supabase/migrations/20261129_recovery227_crash_gate_fail_closed_counters.sql';
const sql = fs.readFileSync(new URL(MIGRATION, import.meta.url), 'utf8');
const deployed = fs.readFileSync(
  new URL(
    '../../supabase/migrations/20261028114000_scpi_crash_status_tof_quarantine_fail_closed.sql',
    import.meta.url,
  ),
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

test('le CTE canon ne filtre pas sur la confiance avant comptage', () => {
  assert.equal(
    /source_confidence\s*>=\s*0\.95/.test(canonBody),
    false,
    'un filtre de confiance rendrait low_confidence structurellement nul',
  );
});

test('le défaut de confiance est explicitement compté', () => {
  assert.match(sql, /count\(\*\) FILTER \(\s*WHERE COALESCE\(c\.source_confidence, 0\) < 0\.95\)\s*AS low_confidence/);
});

test('l’ancien diagnostic est réfuté par la définition déployée elle-même', () => {
  // Si un jour le corps déployé se met à filtrer la confiance, ce test tombe et
  // le diagnostic doit être rouvert. Tant qu'il ne filtre pas, l'affirmation
  // « le compteur est structurellement nul » est fausse et ne doit pas revenir.
  const deployedCanon = deployed.slice(deployed.indexOf('canon AS ('), deployed.indexOf('q AS ('));
  assert.equal(
    /source_confidence\s*>=\s*0\.95/.test(deployedCanon),
    false,
    'le canon déployé ne filtre pas la confiance : le premier diagnostic de la branche était faux',
  );
  assert.match(sql, /DIAGNOSTIC CORRIGÉ/, 'la migration doit conserver la trace de la correction');
});

test('le périmètre exige explicitement une borne temporelle connue', () => {
  // Cause réelle du PASS observé en anon : `source_period <= NULL` élimine tout.
  assert.match(
    canonBody,
    /b\.last_document_period IS NOT NULL/,
    'la borne doit être exigée, sinon la jointure vide le périmètre en silence',
  );
});

test('une borne inconnue rend FAIL et jamais PASS', () => {
  assert.match(sql, /COALESCE\(cv\.perimeter_bound_known, false\) = false THEN 'FAIL'/);
});

test('une borne connue mais un périmètre vide rend FAIL et jamais PASS', () => {
  assert.match(sql, /COALESCE\(cv\.has_measured_rows, false\) = false THEN 'FAIL'/);
  const passBranch = sql.slice(sql.indexOf("THEN 'PASS'::text"), sql.indexOf("ELSE 'FAIL'::text"));
  assert.ok(passBranch.length > 0);
  assert.equal(/perimeter_bound_known/.test(passBranch), false, 'PASS ne doit pas dépendre de la couverture');
  assert.equal(/has_measured_rows/.test(passBranch), false);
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

test('la migration n’écrit aucune donnée financière et ne force aucun statut', () => {
  const writeStatements = sql.match(/\b(INSERT INTO|UPDATE\s+public\.|DELETE FROM|ALTER TABLE|DROP TABLE|TRUNCATE)\b/gi) ?? [];
  assert.deepEqual(writeStatements, [], 'une correction de gate ne doit rien écrire');
  assert.equal(/SET\s+source_confidence/i.test(sql), false, 'la confiance ne doit jamais être forcée');
  assert.equal(/verification_status\s*=/i.test(sql), false, 'aucun statut de vérification ne doit être écrit');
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

test('la migration ne prétend ni 69/69 ni 66/69', () => {
  // La contre-vérification privilégiée donne 68 PASS_100 / 1 FAIL_STRICT sur
  // strict_v2, vue distincte que ce lot ne modifie pas. Aucun de ces deux
  // décomptes ne peut donc être présenté comme démontré ici : ils ne peuvent
  // apparaître que dans une phrase qui les réfute explicitement.
  assert.equal(
    /69\/69\s*(->|→|devient)/.test(sql),
    false,
    'ne pas revendiquer une transition 69/69 -> …',
  );
  assert.equal(
    /devient\s+\*?\*?66\/69/.test(sql),
    false,
    'ne pas revendiquer 66/69 comme effet démontré',
  );
  assert.match(sql, /ne produit donc ni 69\/69 ni 66\/69/, 'la réfutation doit être explicite');
  assert.match(sql, /68 PASS_100 \/ 1 FAIL_STRICT/, 'le décompte réel doit être nommé');
});

test('la migration rappelle que le gate legacy ne décide pas du décompte strict', () => {
  assert.match(sql, /scpi_crash_test_strict_v2/, 'la distinction des deux vues doit être explicite');
  assert.match(sql, /sous `?anon`?/i, 'l’effet propre au rôle anon doit être documenté');
});
