import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// #122 : le registre décrit la source certifiée publiée. Invariants de la migration (lecture statique).
// La preuve de comportement a été exécutée sur la base de production dans une transaction annulée
// (cas A à F décrits dans la PR).
const sql = readFileSync('supabase/migrations/20261203133000_issue122_registry_certified_source_of_record.sql', 'utf8');
const code = sql.replace(/--[^\n]*\n/g, '\n');

describe('#122 registre = source certifiée publiée', () => {
  it('ne vise que la cohorte stricte et garde une dérogation explicite', () => {
    expect(code).toMatch(/scpi_trajectory_pilot p where p\.scpi_slug = new\.scpi_slug and p\.enabled/);
    expect(code).toMatch(/current_setting\('maximus\.registry_force', true\)/);
  });

  it("n'avance la période que si elle est publiée en live et chargée", () => {
    expect(code).toMatch(/v_live_key < v_new_key or not v_loaded/);
    expect(code).toMatch(/status not in \('already_loaded','not_applicable'\)/);
    expect(code).toMatch(/new\.last_document_period := old\.last_document_period/);
  });

  it('ne modifie ni le crash test, ni les données financières, ni les certifications', () => {
    expect(code).not.toMatch(/scpi_crash_test_strict_v2\s+as/i);
    expect(code).not.toMatch(/create (or replace )?view/i);
    expect(code).not.toMatch(/update public\.scpi_(indicators|indicator_history|metric_certifications|bulletins)\b/i);
    expect(code).not.toMatch(/delete from/i);
  });

  it("s'annule si la cohorte stricte n'est pas à 69/69", () => {
    expect(code).toMatch(/crash_test_status = 'PASS_100'\) from public\.scpi_crash_test_strict_v2\) <> 69/);
  });
});
