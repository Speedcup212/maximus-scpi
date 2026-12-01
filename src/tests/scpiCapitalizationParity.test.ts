import { describe, expect, it } from 'vitest';
import { scpiData } from '../data/scpiData';
import { scpiDataExtended } from '../data/scpiDataExtended';
import { enrichScpiExtended, enrichScpiExtendedArray } from '../utils/enrichScpiExtended';
import { buildScpiForAnalysis } from '../utils/buildScpiForAnalysis';
import { formatScpiCapitalization } from '../utils/scpiCapitalization';
import { mapScpiExtendedToInput } from '../utils/computeClientScores';

describe('capitalisation canonique commune aux cartes et à la modale', () => {
  const base = scpiData.find(s => s.name === 'Iroko Zen')!;
  const extended = scpiDataExtended.find(s => s.name === 'Iroko Zen')!;

  it('ne reprend pas les 1499 M€ historiques quand le référentiel T3 fournit 1700 M€', () => {
    const current = { ...base, capitalization: 1_700_000_000 };
    const card = enrichScpiExtended({ ...extended, capitalization: '1499M€' }, [current]);
    expect(card.capitalization).toBe('1,7 Md€');
    expect(card.capitalizationEuros).toBe(1_700_000_000);
    const analysis = buildScpiForAnalysis(card, [base])!;
    expect(analysis.capitalization).toBe(current.capitalization);
    expect(formatScpiCapitalization(analysis.capitalization)).toBe(card.capitalization);
    expect(mapScpiExtendedToInput(card).capitalisation).toBe(1700);
  });

  it.each([0, -1, NaN, Infinity])('ne réutilise pas une capitalisation ancienne si la valeur canonique %s est invalide', capitalization => {
    const card = enrichScpiExtended(extended, [{ ...base, capitalization }]);
    expect(card.capitalization).toBe('n.d.');
    expect(card.capitalizationEuros).toBeNull();
    expect(mapScpiExtendedToInput(card).capitalisation).toBeNull();
  });

  it('ne réutilise pas le fichier statique sans correspondance canonique', () => {
    expect(enrichScpiExtended(extended, []).capitalization).toBe('n.d.');
  });

  it('limite la précision visuelle à deux décimales sans modifier les euros canoniques', () => {
    expect(formatScpiCapitalization(98_530_000)).toBe('98,53 M€');
    expect(formatScpiCapitalization(152_923_494)).toBe('152,92 M€');
    expect(formatScpiCapitalization(1_499_010_000)).toBe('1,5 Md€');
    expect(formatScpiCapitalization(1_000_000_000)).toBe('1 Md€');
    const card = enrichScpiExtended(extended, [{ ...base, capitalization: 152_923_494 }]);
    expect(card.capitalization).toBe('152,92 M€');
    expect(card.capitalizationEuros).toBe(152_923_494);
    expect(buildScpiForAnalysis(card, [base])!.capitalization).toBe(152_923_494);
    expect(mapScpiExtendedToInput(card).capitalisation).toBe(152.923494);
  });

  it('aligne les cartes et analyses de toute la cohorte disponible', () => {
    const cards = enrichScpiExtendedArray(scpiDataExtended, scpiData);
    expect(cards.length).toBeGreaterThanOrEqual(69);
    for (const card of cards) {
      const expected = scpiData.find(s => s.name.toLowerCase() === card.name.toLowerCase());
      if (!expected) {
        expect(card.capitalization).toBe('n.d.');
        continue;
      }
      const analysis = buildScpiForAnalysis(card, scpiData)!;
      expect(card.capitalization).toBe(formatScpiCapitalization(analysis.capitalization));
      expect(mapScpiExtendedToInput(card).capitalisation).toBe(
        card.capitalizationEuros === null ? null : card.capitalizationEuros! / 1_000_000
      );
    }
  });
});
