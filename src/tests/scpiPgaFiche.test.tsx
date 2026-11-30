import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { scpiData } from '../data/scpiData';
import certifiedAnnual from '../data/pga_certified_2025.json';
import PgaMetricCard from '../components/PgaMetricCard';
import PgaIndicator from '../components/PgaIndicator';
import { formatPga } from '../utils/scpiPga';
import { mergeScpiWithLiveIndicators } from '../utils/scpiLiveData';
import { getPgaDisplayInfo } from '../utils/scpiPga';

const slug = (name: string) => name.toLowerCase().normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

describe('PGA visibly present and source-backed in all published SCPI fiches', () => {
  it('renders one explicit annual PGA card for each of the 69 certified-cohort fiches', () => {
    const cohort = new Map(scpiData.map(scpi => [slug(scpi.name), scpi]));
    expect(cohort.size).toBeGreaterThanOrEqual(69);
    for (const scpi of cohort.values()) {
      const markup = renderToStaticMarkup(<PgaMetricCard scpi={scpi} />);
      expect(markup).toContain('data-testid="scpi-pga-metric"');
      expect(markup).toContain('PGA');
      expect(markup).toContain('Performance globale annuelle');
    }
  });

  it('shows sourced annual values (including negative values) and never invents missing ones', () => {
    const bySlug = new Map(scpiData.map(scpi => [slug(scpi.name), scpi]));
    const proven = new Set(certifiedAnnual.map(row => row.slug));
    for (const [key, scpi] of bySlug) {
      const markup = renderToStaticMarkup(<PgaMetricCard scpi={scpi} variant="hero" />);
      if (proven.has(key)) {
        expect(markup).toContain('Publication officielle');
        expect(markup).toContain('PGA 2025');
      } else {
        expect(markup).toContain('Non disponible');
        expect(markup).not.toContain('Publication officielle');
      }
    }
    const novapierre = bySlug.get('novapierre-residentiel')!;
    expect(renderToStaticMarkup(<PgaMetricCard scpi={novapierre} />)).toContain('-41,53');
  });

  it('protects 2025 certified TD/PGA against a conflicting live bulletin value', () => {
    const coeur = scpiData.find(scpi => slug(scpi.name) === 'coeur-de-region')!;
    expect(coeur.yield).toBeCloseTo(6.2);
    const merged = mergeScpiWithLiveIndicators(coeur, {
      scpi_slug: 'coeur-de-region', td: 4.44, td_annee: 2025,
      td_reference_period: null, td_reference_url: null,
    });
    expect(merged.yield).toBeCloseTo(6.2);
    expect(merged.distributionReferencePeriod).toBe('2025-RA');
    expect(getPgaDisplayInfo(merged)).toMatchObject({ available: true, year: 2025, value: 6.2 });
  });

  it('never pairs PGA 2025 with a newer separately documented TD 2026', () => {
    const coeur = scpiData.find(scpi => slug(scpi.name) === 'coeur-de-region')!;
    const merged = mergeScpiWithLiveIndicators(coeur, {
      scpi_slug: 'coeur-de-region', td: 6.5, td_annee: 2026,
      td_reference_period: '2026-RA',
      td_reference_url: 'https://example.org/official-2026.pdf',
    });
    expect(merged.yield).toBe(6.5);
    expect(merged.distributionReferencePeriod).toBe('2026-RA');
    expect(getPgaDisplayInfo(merged).available).toBe(false);
  });
});

describe('PGA dans les chiffres clés de la modale', () => {
  it('uses the same source, value and year as the comparator for the entire cohort', () => {
    expect(scpiData.length).toBeGreaterThanOrEqual(69);
    for (const scpi of scpiData) {
      const info = getPgaDisplayInfo(scpi);
      const card = renderToStaticMarkup(<PgaIndicator scpi={scpi} />);
      const modal = renderToStaticMarkup(<PgaMetricCard scpi={scpi} variant="analysis" />);
      expect(modal).toContain('data-testid="scpi-pga-metric"');
      if (info.available) {
        expect(card).toContain(formatPga(info.value!));
        expect(modal).toContain(formatPga(info.value!));
        expect(modal).toContain('PGA ' + info.year);
        expect(modal).toContain('Publication officielle');
      } else {
        expect(card).toContain('non disponible');
        expect(modal).toContain('Non disponible');
        expect(modal).not.toContain('Publication officielle');
      }
    }
  });
  it('does not present a stale PGA as current, and preserves verified zero and negative returns', () => {
    const source = {pga: -2.5, pgaYear: 2025, pgaSourceUrl: 'https://example.org/report.pdf', pgaQaStatus: 'qa_pass', distributionReferencePeriod: '2025-RA'};
    expect(renderToStaticMarkup(<PgaMetricCard scpi={source} variant="analysis" />)).toContain('-2,50');
    expect(renderToStaticMarkup(<PgaMetricCard scpi={{...source,pga:0}} variant="analysis" />)).toContain('0,00');
    expect(renderToStaticMarkup(<PgaMetricCard scpi={{...source,distributionReferencePeriod:'2026-RA'}} variant="analysis" />)).toContain('Non disponible');
    expect(renderToStaticMarkup(<PgaMetricCard scpi={{...source,pgaQaStatus:undefined}} variant="analysis" />)).toContain('Non disponible');
  });
});
