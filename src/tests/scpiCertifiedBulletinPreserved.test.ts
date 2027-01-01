import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  isCertifiedBulletinStatus,
  processNextScpiBulletin,
} from '../../netlify/functions/utils/scpi-bulletin-ingestion';

vi.mock('pdf-parse', () => ({
  default: vi.fn(async () => ({
    text: `SCPI Exemple Horizon - Bulletin trimestriel d'information 3e trimestre 2026. ${'Texte du bulletin officiel. '.repeat(20)}`,
  })),
}));

const PAGE = 'https://www.emetteur-exemple.fr/scpi/exemple-horizon';
const PDF = 'https://www.emetteur-exemple.fr/docs/exemple-horizon-bulletin-trimestriel-3T-2026-v2.pdf';

type Write = { table: string; op: 'insert' | 'update' | 'upsert'; values: Record<string, unknown> };

function fakeClient(existingBulletin: Record<string, unknown> | null) {
  const writes: Write[] = [];
  const uploads: string[] = [];
  const source = {
    scpi_slug: 'exemple-horizon', scpi_name: 'Exemple Horizon', management_company: 'Émetteur',
    official_scpi_page_url: PAGE, discovered_page_url: PAGE, source_domain: 'https://www.emetteur-exemple.fr',
    bulletin_url: null, automation_enabled: true, last_checked_at: null, next_check_at: null, error_count: 0,
  };
  const from = (table: string) => {
    const filters: Record<string, unknown> = {};
    let written = false;
    const result = () => {
      if (written) return { data: { id: 'ecrit' }, error: null };
      if (table === 'scpi_source_registry') return { data: [source], error: null };
      if (table === 'scpi_source_connectors') return { data: { allowed_hosts: ['www.emetteur-exemple.fr'] }, error: null };
      if (table === 'scpi_indicators') return { data: { source_period: '2026-T3', qa_status: 'auto_verified' }, error: null };
      if (table === 'scpi_bulletins' && !('pdf_sha256' in filters)) return { data: existingBulletin, error: null };
      return { data: null, error: null };
    };
    const query: Record<string, (...args: never[]) => unknown> = {
      select: () => query,
      limit: () => query,
      eq: (column: string, value: unknown) => { filters[column] = value; return query; },
      single: async () => result(),
      maybeSingle: async () => result(),
      then: (resolve: (value: unknown) => unknown) => Promise.resolve(result()).then(resolve),
    };
    for (const op of ['insert', 'update', 'upsert'] as const) {
      query[op] = (values: Record<string, unknown>) => { written = true; writes.push({ table, op, values }); return query; };
    }
    return query;
  };
  const storage = { from: () => ({ upload: async (path: string) => { uploads.push(path); return { error: null }; } }) };
  return { client: { from, storage } as unknown as SupabaseClient, writes, uploads };
}

describe('bulletin republié sur un trimestre déjà certifié', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => String(url).endsWith('.pdf')
      ? new Response(Buffer.concat([Buffer.from('%PDF-1.7 '), Buffer.alloc(2048, 32)]))
      : new Response(`<title>SCPI Exemple Horizon</title><a href="${PDF}">Bulletin trimestriel 3T 2026</a>`)));
  });
  afterEach(() => vi.unstubAllGlobals());

  it('conserve le bulletin certifié, archive le nouveau fichier et le signale', async () => {
    const { client, writes, uploads } = fakeClient({ id: 'certifie', qa_status: 'auto_verified', pdf_sha256: 'ancien' });
    const result = await processNextScpiBulletin(client);

    expect(result).toMatchObject({ status: 'needs_review', scpi_slug: 'exemple-horizon', period: '2026-T3' });
    expect(writes.filter((w) => w.table === 'scpi_bulletins')).toEqual([]);
    const registry = writes.filter((w) => w.table === 'scpi_source_registry').map((w) => w.values);
    expect(registry.length).toBeGreaterThan(0);
    for (const values of registry) {
      expect(values).not.toHaveProperty('verification_status');
      expect(values).not.toHaveProperty('confidence_level');
      expect(values).not.toHaveProperty('bulletin_url');
    }
    expect(uploads).toHaveLength(1);
    expect(writes.some((w) => w.table === 'scpi_ingestion_events' && w.values.step === 'certified_bulletin_preserved'
      && w.values.bulletin_url === PDF)).toBe(true);
  });

  it.each([null, { id: 'partiel', qa_status: 'auto_partial_review', pdf_sha256: 'ancien' }])(
    'continue à mettre en attente un trimestre sans version certifiée', async (existing) => {
      const { client, writes } = fakeClient(existing);
      const result = await processNextScpiBulletin(client);
      expect(result.status).toBe('needs_review');
      expect(writes.filter((w) => w.table === 'scpi_bulletins' && w.op === 'upsert')).toHaveLength(1);
    });
});

describe('statut certifié', () => {
  it.each(['auto_verified', 'auto_verified_dual_pdf_evidence', 'manual_verified_official', 'certified_official',
    'verified_issuer_html_8_metrics_pdf_tof'])('%s est protégé', (status) => {
    expect(isCertifiedBulletinStatus(status)).toBe(true);
  });
  it.each([null, undefined, '', 'auto_partial', 'auto_partial_review', 'needs_review', 'invalid_verified_wrong_document',
    'verified_with_reserve', 'provisional_verified'])('%s ne l’est pas', (status) => {
    expect(isCertifiedBulletinStatus(status)).toBe(false);
  });
});
