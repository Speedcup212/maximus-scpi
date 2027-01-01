import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import managerCanonicalRoutes from '../data/managerCanonicalRoutes.json';
import certifiedScpiCohort from '../data/certified_scpi_cohort.json';
import { managementCompanyConfigs } from '../data/managementCompanyArticlesConfig';
import { semanticCoconConfig } from '../data/semanticCocon';
import { INTERNAL_LINKS } from '../components/scpiEducational/shared';
import { canonicalInternalPath, legacyManagerTarget } from '../utils/canonicalInternalPath';

const slugify = (value: string) => value
  .toLowerCase()
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .replace(/[^a-z0-9]+/g, '-')
  .replace(/(^-|-$)/g, '');
const managerSlugs = new Set(managementCompanyConfigs.map((config) => config.slug));
const read = (file: string) => fs.readFileSync(path.join(process.cwd(), file), 'utf-8');

describe('une seule adresse par société de gestion', () => {
  it('chaque ancienne adresse vise une page existante', () => {
    const entries = Object.entries(managerCanonicalRoutes.managers);
    expect(entries).toHaveLength(25);
    for (const [legacy, slug] of entries) {
      expect(managerSlugs.has(slug), `${legacy} -> ${slug}`).toBe(true);
      expect(legacyManagerTarget(`/${legacy}`)).toBe(`/societe-gestion/${slug}/`);
    }
  });

  it('les anciennes pages ne sont plus ni générées ni déclarées au sitemap', () => {
    const generator = read('scripts/generateOptimizedThematicPages.js');
    const list = generator.slice(0, generator.indexOf('];'));
    const sitemap = read('scripts/generateSitemapFromDB.ts');
    for (const legacy of Object.keys(managerCanonicalRoutes.managers)) {
      expect(list).not.toContain(`'${legacy}'`);
      expect(sitemap).not.toContain(`'${legacy}'`);
    }
  });

  it('aucune redirection publique ne passe par une étape intermédiaire', () => {
    const rules = read('scripts/generateRedirectsSSG.js').split('\n')
      .map((line) => line.trim().split(/\s+/))
      .filter((parts) => parts.length === 3 && parts[0].startsWith('/') && /^301!?$/.test(parts[2]) && !parts[0].includes(':'));
    const sources = new Set(rules.map(([from]) => from.replace(/\/+$/, '')));
    expect(rules.length).toBeGreaterThan(50);
    expect(rules.filter(([, to]) => sources.has(to.replace(/\/+$/, '')))).toEqual([]);
  });

  it('chaque SCPI certifiée est rattachée à une société de gestion', () => {
    const covered = new Set(managementCompanyConfigs.flatMap((config) => config.managedScpis.map((scpi) => slugify(scpi.name))));
    // Edmond de Rothschild REIM et Tikehau IM n'ont pas encore de page société de gestion.
    const withoutPage = ['edr-europa', 'sofidynamic'];
    expect(certifiedScpiCohort.slugs.filter((slug) => !covered.has(slug)).sort()).toEqual(withoutPage);
  });

  it('ne présente pas un OPCI ou un ancien nom comme une SCPI gérée', () => {
    const names = managementCompanyConfigs.flatMap((config) => config.managedScpis.map((scpi) => scpi.name));
    expect(names).not.toContain('Diversipierre');
    expect(names).not.toContain('Corum Convictions');
  });
});

describe('liens internes directs', () => {
  it('ajoute la barre finale sans toucher aux autres liens', () => {
    expect(canonicalInternalPath('/tof-scpi')).toBe('/tof-scpi/');
    expect(canonicalInternalPath('/tof-scpi/')).toBe('/tof-scpi/');
    expect(canonicalInternalPath('/')).toBe('/');
    expect(canonicalInternalPath('/comparateur-scpi?tri=tof#liste')).toBe('/comparateur-scpi/?tri=tof#liste');
    expect(canonicalInternalPath('/cgu_maximusscpi.pdf')).toBe('/cgu_maximusscpi.pdf');
    expect(canonicalInternalPath('https://www.amf-france.org/fr')).toBe('https://www.amf-france.org/fr');
    expect(canonicalInternalPath('#contact')).toBe('#contact');
  });

  it('aucun lien du cocon ou des guides ne passe par une redirection connue', () => {
    const links = [...Object.values(semanticCoconConfig).flat().map((link) => link.url), ...INTERNAL_LINKS.map((link) => link.href)];
    for (const link of links.filter((url) => url.startsWith('/')).map(canonicalInternalPath)) {
      expect(legacyManagerTarget(link), link).toBeNull();
      expect(link.split(/[?#]/)[0].endsWith('/'), link).toBe(true);
    }
  });
});
