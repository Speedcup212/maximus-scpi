import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// #311 — la sonde d'identité est un outil de diagnostic : elle ne doit jamais écrire,
// ni lire autre chose que les PDF déjà archivés et nommés par leur empreinte.
const probe = readFileSync('supabase/functions/scpi-identity-probe/index.ts', 'utf8');
const watch = readFileSync('supabase/functions/scpi-bulletin-watch/index.ts', 'utf8');

describe('scpi-identity-probe (#311)', () => {
  it('ne contient aucune opération d écriture', () => {
    for (const op of ['.upload(', '.update(', '.insert(', '.upsert(', '.delete(', '.remove(', '.rpc(', 'fetch(']) {
      expect(probe.includes(op), op).toBe(false);
    }
  });

  it('exige le jeton cron et ne lit que <slug>/<periode>/<sha256>.pdf', () => {
    expect(probe).toContain('cron_token_sha256');
    expect(probe).toContain('/^[0-9a-f]{64}\\.pdf$/');
    expect(probe).toContain('/^20\\d{2}-T[1-4]$/');
  });

  it('utilise la même extraction unpdf et la même porte que scpi-bulletin-watch', () => {
    expect(watch).toContain('npm:unpdf@0.12.1');
    expect(probe).toContain('npm:unpdf@0.12.1');
    expect(watch).toContain('unpdf.extractText(pdf,{mergePages:false})');
    expect(probe).toContain('unpdf.extractText(pdf, { mergePages: false })');
    expect(watch).toContain('raw.join("\\n").replace(/\\s+/g," ")');
    expect(probe).toContain('raw.join("\\n").replace(/\\s+/g, " ")');
    expect(watch).toContain('from "./identityGate.mjs"');
    expect(probe).toContain('from "../scpi-bulletin-watch/identityGate.mjs"');
  });

  it('calcule la preuve de page avec le rapprocheur de scpi-evidence-certify', () => {
    expect(probe).toContain('from "../scpi-evidence-certify/matcher.mjs"');
    expect(probe).toContain('evidenceForNumeric(metric, v, cp, false)');
  });
});
