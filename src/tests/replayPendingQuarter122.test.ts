import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// #122 : invariants du garde-fou de rejeu (lecture statique). Preuve de comportement exécutée sur la
// base de production dans une transaction annulée (voir l'en-tête de la migration et la PR).
const sql = readFileSync('supabase/migrations/20261204090000_issue122_replay_withhold_pending_quarter.sql', 'utf8');
const code = sql.replace(/--[^\n]*\n/g, '\n');
const restore = readFileSync('supabase/migrations/20261204071500_issue122_restore_strict_69_replay_pending_t3.sql', 'utf8')
  .replace(/--[^\n]*\n/g, '\n');

describe('#122 rejeu : trimestre non publié sans TOF', () => {
  it('ne cible que les lignes de rejeu sans TOF de la cohorte stricte', () => {
    expect(code).toMatch(/new\.source_type = 'official_bulletin_historical' and new\.qa_status = 'auto_partial_review'/);
    expect(code).toMatch(/scpi_trajectory_pilot p where p\.scpi_slug = new\.scpi_slug and p\.enabled/);
  });

  it('exclut sans supprimer, et seulement au-delà du trimestre publié', () => {
    expect(code).toMatch(/new\.qa_status := 'invalid_withheld_pending_quarter_no_tof'/);
    expect(code).toMatch(/> substring\(v_live,1,4\)::integer\*10/);
    expect(code).not.toMatch(/return null/i);
    expect(code).not.toMatch(/delete from/i);
  });

  it('ne modifie ni le crash test ni les données live et s\'annule hors 69/69', () => {
    expect(code).not.toMatch(/create (or replace )?view/i);
    expect(code).not.toMatch(/update public\.scpi_indicators\b/i);
    expect(code).toMatch(/<> 69/);
  });

  it('le rétablissement du 04/12 archive puis exclut sans supprimer', () => {
    expect(restore).toMatch(/insert into public\.scpi_history_quarantine/);
    expect(restore).not.toMatch(/delete from/i);
    expect(restore).toMatch(/<> 69/);
  });
});
