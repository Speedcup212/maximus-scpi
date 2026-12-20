import { describe, expect, it } from 'vitest';
import {
  extractPdfLinks,
  resolvePeriodConcordance,
} from '../../netlify/functions/utils/scpi-bulletin-ingestion';

describe('official bulletin discovery document exclusions', () => {
  it('keeps the quarterly bulletin and excludes the actual Altixia ISR report', () => {
    const html = `<a href="/medias/documentations/doc1-20260730-213819.pdf">Bulletin 2e trimestre 2026</a>
      <a href="/medias/documentations/rapport-isr-scpi-altixia-commerces-2023-235.PDF">Altixia Commerces</a>`;
    expect(extractPdfLinks(html, 'https://www.altixia.fr/scpi-altixia-commerces.php').map(x => x.url))
      .toEqual(['https://www.altixia.fr/medias/documentations/doc1-20260730-213819.pdf']);
  });

  it('excludes annual and ISR reports across URL and label separators, including script PDF links', () => {
    const html = `<a href="/rapport_annuel_2025.pdf">Altixia</a>
      <a href="/report.pdf">Rapport ISR SCPI Altixia</a>
      <script>const document="/rapport-isr-2025.pdf";</script>
      <a href="/bulletin.pdf">Bulletin T2 2026</a>`;
    expect(extractPdfLinks(html, 'https://www.altixia.fr/').map(x => x.url))
      .toEqual(['https://www.altixia.fr/bulletin.pdf']);
  });
});

describe('period concordance before geometric adoption', () => {
  it('requires the document period to agree with the queued period', () => {
    const conflict = resolvePeriodConcordance({ candidatePeriod: '2026-T3', documentPeriod: '2026-T2' });
    expect(conflict.conflict).toBe(true);
    // L'ingestion conserve la période annoncée ; seule la géométrie est refusée.
    expect(conflict.effectivePeriod).toBe('2026-T3');
    expect(conflict.alignmentPeriod).toBeNull();
  });

  it('adopts the period when both sources agree, in either spelling', () => {
    const agreeing = resolvePeriodConcordance({ candidatePeriod: '2026-T3', documentPeriod: '2026-T3' });
    expect(agreeing.conflict).toBe(false);
    expect(agreeing.alignmentPeriod).toBe('2026-T3');
  });

  it('never invents a conflict from a missing source', () => {
    expect(resolvePeriodConcordance({ candidatePeriod: '2026-T3', documentPeriod: null }))
      .toEqual({ conflict: false, effectivePeriod: '2026-T3', alignmentPeriod: '2026-T3' });
    expect(resolvePeriodConcordance({ candidatePeriod: null, documentPeriod: '2026-T1' }))
      .toEqual({ conflict: false, effectivePeriod: '2026-T1', alignmentPeriod: '2026-T1' });
    expect(resolvePeriodConcordance({ candidatePeriod: null, documentPeriod: null }))
      .toEqual({ conflict: false, effectivePeriod: null, alignmentPeriod: null });
  });
});
