// #510 — Souscription fermée : aucune surface ne doit présenter une SCPI fermée comme souscriptible,
// ni afficher son ancien prix comme un prix actuel, ni produire un 0 / NaN de calcul.
import { describe, expect, it } from 'vitest';
import { scpiData } from '../data/scpiData';
import { scpiDataExtended } from '../data/scpiDataExtended';
import {
  CLOSED_SUBSCRIPTION_LABEL,
  CLOSED_SUBSCRIPTION_SEO_FRAGMENT,
  CLOSED_SUBSCRIPTION_SHORT_LABEL,
  CLOSED_SUBSCRIPTION_TOOLTIP,
  closedSimulationMessage,
  closedSubscriptionNotice,
  filterSubscribable,
  isPrimaryMarketClosed,
  lastSubscriptionPriceLabel,
  primaryMarketClosedSince,
  subscribableShares,
  subscriptionPriceDisplay,
  subscriptionPriceForCalculation,
} from '../utils/primaryMarket';
import { closedSubscriptionSlugs, isClosedSubscriptionName, isClosedSubscriptionSlug } from '../utils/closedSubscriptionCatalog';
import { closedSubscriptionDescription, generateFinancialProductSchema, generateOptimizedScpiSEO } from '../utils/seoOptimizer';
import { applyObjective } from '../utils/objectiveSelector';
import { getScpiDiscountPremium } from '../utils/scpiDiscountPremium';

const EXPECTED_CLOSED_SLUGS = [
  'credit-mutuel-pierre-1',
  'lf-grand-paris-patrimoine',
  'patrimmo-commerce',
  'patrimmo-croissance-impact',
  'perial-grand-paris',
  'perial-o2',
  'primovie',
  'selectinvest-1',
];

const closedRows = scpiData.filter((scpi) => isPrimaryMarketClosed(scpi));
const openRow = scpiData.find((scpi) => scpi.name === 'Iroko Zen');
const formatEuro = (value: number) => `${value} €`;

describe('#510 souscription fermée — détection', () => {
  it('détecte exactement les 8 SCPI prouvées fermées (RECOVERY-200), sans liste saisie à la main', () => {
    expect(closedSubscriptionSlugs()).toEqual(EXPECTED_CLOSED_SLUGS);
    expect(closedRows).toHaveLength(8);
  });

  it('reste cohérent sur le catalogue étendu (simulateurs, accueil)', () => {
    const extendedClosed = scpiDataExtended.filter((scpi) => isPrimaryMarketClosed(scpi)).map((scpi) => scpi.name).sort();
    expect(extendedClosed).toEqual(closedRows.map((scpi) => scpi.name).sort());
  });

  it('ne marque pas une SCPI ouverte comme fermée', () => {
    expect(openRow).toBeDefined();
    expect(isPrimaryMarketClosed(openRow)).toBe(false);
    expect(isClosedSubscriptionName('Iroko Zen')).toBe(false);
    expect(isClosedSubscriptionSlug('iroko-zen')).toBe(false);
  });

  it('chaque SCPI fermée porte une date de fermeture documentée', () => {
    for (const scpi of closedRows) {
      expect(primaryMarketClosedSince(scpi), scpi.name).toMatch(/^\d{2}\/\d{2}\/\d{4}$/);
    }
  });
});

describe('#510 souscription fermée — prix et calculs', () => {
  it('aucun prix, 0 ou NaN exploitable dans un calcul pour une SCPI fermée', () => {
    for (const scpi of closedRows) {
      expect(subscriptionPriceForCalculation(scpi), scpi.name).toBeNull();
      expect(subscribableShares(scpi, 10_000), scpi.name).toBe(0);
      expect(subscriptionPriceDisplay(scpi, formatEuro)).toBe(CLOSED_SUBSCRIPTION_SHORT_LABEL);
      expect(subscriptionPriceDisplay(scpi, formatEuro, CLOSED_SUBSCRIPTION_LABEL)).toBe(CLOSED_SUBSCRIPTION_LABEL);
    }
  });

  it('une SCPI ouverte garde son prix et un nombre de parts entier', () => {
    const price = subscriptionPriceForCalculation(openRow);
    expect(price).toBeGreaterThan(0);
    expect(subscribableShares(openRow, 10_000)).toBe(Math.floor(10_000 / (price as number)));
    expect(subscriptionPriceDisplay(openRow, formatEuro)).toBe(`${price} €`);
  });

  it('le dernier prix de souscription n’apparaît que daté (décision B)', () => {
    const pgp = closedRows.find((scpi) => scpi.name === 'Perial Grand Paris');
    expect(pgp).toBeDefined();
    const label = lastSubscriptionPriceLabel(pgp, (value) => `${value} €`);
    expect(label).toMatch(/^Dernier prix de souscription : \d+ € \(avant le \d{2}\/\d{2}\/\d{4}\)$/);
    expect(lastSubscriptionPriceLabel(openRow, formatEuro)).toBeNull();
  });

  it('aucune décote / surcote n’est calculée pour une SCPI fermée', () => {
    for (const scpi of closedRows) {
      expect(getScpiDiscountPremium(scpi).kind, scpi.name).toBe('absent');
    }
  });
});

describe('#510 souscription fermée — sélection et simulation', () => {
  it('les listes de souscription excluent les SCPI fermées', () => {
    const subscribable = filterSubscribable(scpiData);
    expect(subscribable.some((scpi) => isPrimaryMarketClosed(scpi))).toBe(false);
    expect(subscribable).toHaveLength(scpiData.length - closedRows.length);
  });

  it('la sélection par objectif ne propose jamais une SCPI fermée', () => {
    for (const objective of ['revenus', 'capitaliser', 'diversifier', 'fiscalite'] as const) {
      const picks = applyObjective(objective, 30, scpiData).selectedScpi;
      expect(picks.some((scpi) => isPrimaryMarketClosed(scpi)), objective).toBe(false);
    }
  });
});

describe('#510 souscription fermée — textes validés le 02/12/2026', () => {
  const pgp = scpiData.find((scpi) => scpi.name === 'Perial Grand Paris');
  const since = primaryMarketClosedSince(pgp);

  it('texte 1 : encadré de fiche', () => {
    expect(closedSubscriptionNotice(pgp)).toBe(
      `Souscription fermée depuis le ${since}. La société de gestion a suspendu l'émission de nouvelles parts. ` +
        "Les parts s'échangent uniquement sur le marché secondaire, à un prix issu de la confrontation des ordres d'achat et de vente. " +
        'Ce prix peut être nettement inférieur au dernier prix de souscription. La revente n\'est garantie ni en prix ni en délai.',
    );
  });

  it('texte 2 : description Google (forme réduite du texte validé si > 155 caractères, contrôle CI conservé)', () => {
    const tail = 'Analyse des frais, du patrimoine, de la liquidité et des risques.';
    for (const scpi of closedRows) {
      const description = closedSubscriptionDescription(scpi as never);
      expect(description.startsWith(`SCPI ${scpi.name} : ${CLOSED_SUBSCRIPTION_SEO_FRAGMENT}`), scpi.name).toBe(true);
      expect(description.endsWith(tail), scpi.name).toBe(true);
      expect(description.length, scpi.name).toBeLessThanOrEqual(155);
      expect(description, scpi.name).not.toMatch(/prix|rendement/i);
      expect(generateOptimizedScpiSEO(scpi as never).description).toBe(description);
    }
    // Le texte 2 complet dépasse toujours 155 caractères (au moins 171 avec un nom d'une lettre) :
    // la capitalisation est retirée en premier, puis le taux de distribution. Décision du 02/12/2026 :
    // forme réduite retenue (sous-ensemble mot pour mot du texte validé, aucun taux affiché dans Google).
    const sample = closedSubscriptionDescription({ ...pgp, name: 'X' } as never);
    expect(sample).toBe(`SCPI X : ${CLOSED_SUBSCRIPTION_SEO_FRAGMENT}, taux de distribution 2025 4,8 %. ${tail}`);
  });

  it('texte 3 : comparateur', () => {
    expect(CLOSED_SUBSCRIPTION_SHORT_LABEL).toBe('Fermée');
    expect(CLOSED_SUBSCRIPTION_TOOLTIP).toBe('Souscription fermée : parts échangées sur le marché secondaire.');
  });

  it('texte 4 : simulateurs', () => {
    expect(closedSimulationMessage(pgp)).toBe(
      `Simulation indisponible : la souscription de cette SCPI est fermée depuis le ${since}. ` +
        "Les parts s'échangent sur le marché secondaire, sans garantie de prix ni de délai. " +
        'Pour étudier un achat sur le marché secondaire, prenez rendez-vous avec un conseiller.',
    );
  });

  it('aucune offre schema.org (prix) pour une SCPI fermée, offre conservée pour une ouverte', () => {
    expect(generateFinancialProductSchema(pgp as never)).not.toHaveProperty('offers');
    expect(generateFinancialProductSchema(openRow as never)).toHaveProperty('offers');
  });
});
