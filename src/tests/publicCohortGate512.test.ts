// #512 — Fiches affichées mais hors cohorte publique Supabase : chiffres prouvés datés conservés,
// régime « publication avec réserves », aucune sélection, simulation, recommandation ni score.
import { describe, expect, it } from 'vitest';
import catalog from '../data/scpi_complet.json';
import cohort from '../data/certified_scpi_cohort.json';
import { scpiData } from '../data/scpiData';
import { scpiDataExtended } from '../data/scpiDataExtended';
import { createSlugFromName } from '../utils/scpiSlugMapper';
import { filterOfferable, isOfferable } from '../utils/scpiOfferability';
import { isFeatureDisabled, isPublishedWithReserves } from '../utils/scpiPublicationQuality';
import { applyObjective } from '../utils/objectiveSelector';

type CatalogRow = Record<string, unknown> & { 'Nom SCPI': string };
const rows = catalog as unknown as CatalogRow[];
const gatedRows = rows.filter((row) => row.maximus_cohort_gate === true);
const gatedSlugs = new Set(gatedRows.map((row) => createSlugFromName(row['Nom SCPI'])));
const gated = scpiData.filter((scpi) => gatedSlugs.has(createSlugFromName(scpi.name)));

describe('#512 verrou de cohorte publique', () => {
  it('ne concerne que des fiches de la cohorte affichée', () => {
    expect(gatedRows.length).toBeGreaterThan(0);
    for (const slug of gatedSlugs) expect(cohort.slugs, slug).toContain(slug);
  });

  it('place chaque fiche verrouillée en publication avec réserves, adéquation désactivée', () => {
    expect(gated).toHaveLength(gatedRows.length);
    for (const scpi of gated) {
      expect(isPublishedWithReserves(scpi), scpi.name).toBe(true);
      expect(isFeatureDisabled(scpi, 'suitability_recommendations'), scpi.name).toBe(true);
      expect(isFeatureDisabled(scpi, 'undated_valuation_comparison'), scpi.name).toBe(true);
      expect(scpi.maximusPublicationReservations, scpi.name).toContain('CERTIFICATION_RENEWAL_PENDING');
      expect(isOfferable(scpi), scpi.name).toBe(false);
    }
  });

  it('conserve les chiffres prouvés et leur période (aucune valeur effacée ni inventée)', () => {
    for (const row of gatedRows) {
      expect(row['Taux de distribution (%)'], row['Nom SCPI']).not.toBeUndefined();
      expect(row.maximus_cohort_gate_previous, row['Nom SCPI']).toBeTypeOf('object');
    }
  });

  it('le catalogue étendu (accueil, simulateur pro) suit le même régime', () => {
    for (const scpi of scpiDataExtended.filter((item) => gatedSlugs.has(createSlugFromName(item.name)))) {
      expect(scpi.maximusPublicationStatus, scpi.name).toBe('published_with_reserves');
      expect(isOfferable(scpi), scpi.name).toBe(false);
    }
  });

  it('aucune sélection par objectif ni liste proposable ne contient une fiche verrouillée', () => {
    expect(filterOfferable(scpiData).some((scpi) => gatedSlugs.has(createSlugFromName(scpi.name)))).toBe(false);
    for (const objective of ['revenus', 'capitaliser', 'diversifier', 'fiscalite'] as const) {
      const picks = applyObjective(objective, 30, scpiData).selectedScpi;
      expect(picks.some((scpi) => gatedSlugs.has(createSlugFromName(scpi.name))), objective).toBe(false);
    }
  });

  it('les fiches certifiées de la cohorte publique restent proposables (non-régression)', () => {
    for (const name of ['Iroko Zen', 'Comète', 'Iroko Atlas']) {
      const scpi = scpiData.find((item) => item.name === name);
      expect(scpi, name).toBeDefined();
      expect(isPublishedWithReserves(scpi), name).toBe(false);
      expect(scpi ? isOfferable(scpi) : false, name).toBe(true);
    }
  });
});
