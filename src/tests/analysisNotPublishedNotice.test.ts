import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import cohort from '../data/certified_scpi_cohort.json';

const source = readFileSync(new URL('../components/ScpiQuarterlyAnalysis.tsx', import.meta.url), 'utf8');

describe('mention « Analyse trimestrielle non publiée » (#311, texte validé par le propriétaire)', () => {
  it('reprend exactement le texte validé', () => {
    expect(source).toContain("'Analyse trimestrielle non publiée'");
    expect(source).toContain('Les données de cette SCPI font l’objet d’un contrôle indépendant complémentaire. ');
    expect(source).toContain('L’analyse sera affichée une fois ce contrôle terminé.');
  });

  it('ne s’affiche qu’après un chargement réussi, sans analyse exposée, pour une SCPI publiée', () => {
    expect(source).toContain('if (!loaded || !isPublishedScpi(slug)) return null;');
    expect(source).toMatch(/if \(data\) setAnalysis\(data as BulletinAnalysisRow\);\s*setLoaded\(true\);/);
  });

  it('n’affirme aucune certification dans la mention', () => {
    const block = source.slice(source.indexOf('ANALYSIS_NOT_PUBLISHED_TEXT ='), source.indexOf('const publishedSlugs'));
    expect(block.toLowerCase()).not.toContain('certifi');
  });

  it('la liste des SCPI publiées vient de la cohorte certifiée publique', () => {
    const slugs = (cohort as { slugs: string[] }).slugs;
    expect(Array.isArray(slugs)).toBe(true);
    expect(slugs.length).toBeGreaterThanOrEqual(69);
    expect(source).toContain("import certifiedCohort from '../data/certified_scpi_cohort.json';");
  });
});
