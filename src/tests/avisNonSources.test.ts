import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOTS = ['src', 'scripts', 'public', 'index.html'];
const EXTENSIONS = /\.(tsx?|m?js|html)$/;
const FORBIDDEN: Array<[string, RegExp]> = [
  ['témoignage sans source', /Marie C\.|Jean-Luc D\.|Sophie B\./],
  ['nombre d’investisseurs sans source', /200 investisseurs/i],
  ['nombre de clients sans source', /1\s?800\s?\+/],
  ['nombre d’avis sans source', /\+\s?200 avis|38 avis/i],
  ['note moyenne sans source', /4,9\s?\/\s?5/],
  ['nombre d’investisseurs clients sans source', /milliers d['’]investisseurs qui nous font confiance/i],
  ['note structurée sans source', /["']aggregateRating["']\s*:/],
];

function files(path: string): string[] {
  if (!statSync(path).isDirectory()) return [path];
  return readdirSync(path).filter((name) => name !== 'tests' && name !== 'node_modules')
    .flatMap((name) => files(join(path, name)));
}

describe('avis et chiffres clients', () => {
  const sources = ROOTS.flatMap(files).filter((file) => EXTENSIONS.test(file))
    .map((file) => ({ file, text: readFileSync(file, 'utf8') }));

  it.each(FORBIDDEN)('aucune page ne publie de %s', (_label, pattern) => {
    expect(sources.filter(({ text }) => pattern.test(text)).map(({ file }) => file)).toEqual([]);
  });

  it('aucune note décorative ne suit le nom du conseiller', () => {
    const rated = sources.filter(({ text }) => /Éric Bellaiche\s*<\/h3>[\s\S]{0,160}\[1, 2, 3, 4, 5\]\.map/.test(text));
    expect(rated.map(({ file }) => file)).toEqual([]);
  });
});
