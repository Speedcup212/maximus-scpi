import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

const root = process.cwd();
const walk = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
  const file = path.join(dir, entry.name);
  return entry.isDirectory() ? walk(file) : [file];
});
const components = walk(path.join(root, 'src/components')).filter((file) => file.endsWith('.tsx') || file.endsWith('.ts'));
const publicPages = fs.readdirSync(path.join(root, 'public')).filter((file) => file.endsWith('.html')).map((file) => path.join(root, 'public', file));
const offenders = (files: string[], pattern: RegExp) => files
  .filter((file) => pattern.test(fs.readFileSync(file, 'utf-8')))
  .map((file) => path.relative(root, file));

describe('mentions réglementaires exactes', () => {
  it('ne présente jamais le conseil MaximusSCPI comme indépendant', () => {
    // Eric Bellaiche est CIF non indépendant : il peut percevoir des commissions.
    const claim = /(?<!non[ -])(conseils? indépendants?|comparateur (?:gratuit et )?indépendant|accompagnement indépendant|en investissement indépendant|expertise indépendante)/i;
    expect(offenders([...components, ...publicPages], claim)).toEqual([]);
  });

  it('parle d’immatriculation ORIAS, jamais de certification', () => {
    expect(offenders([...components, ...publicPages], /certifiée?s? (?:à l.)?ORIAS|certifiée?s? AMF/i)).toEqual([]);
  });

  it('garde les pages Expertise et Méthodologie dans leur version à jour', () => {
    const outdated = /350 ?\+? ?clients|25 millions d.euros investis|valid(?:ée?s?|ation)[^.<]{0,20}(?:2|deux) personnes|prix de part sont vérifiés hebdomadairement|Vérification hebdomadaire des prix/i;
    expect(offenders([...components, ...publicPages], outdated)).toEqual([]);
  });

  it('n’affiche pas la date du jour comme date de mise à jour', () => {
    const computed = components.filter((file) => {
      const source = fs.readFileSync(file, 'utf-8');
      return /Dernière mise à jour/.test(source) && /const currentDate = new Date\(\)/.test(source);
    }).map((file) => path.relative(root, file));
    expect(computed).toEqual([]);
  });
});
