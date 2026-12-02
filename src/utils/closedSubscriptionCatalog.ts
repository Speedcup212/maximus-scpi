// #510 — Liste dérivée (jamais saisie à la main) des SCPI à souscription fermée,
// pour les surfaces qui ne manipulent que des noms ou des slugs.
import { scpiData } from '../data/scpiData';
import { createSlugFromName } from './scpiSlugMapper';
import { isPrimaryMarketClosed } from './primaryMarket';

const closedSlugs = new Set(
  scpiData.filter((scpi) => isPrimaryMarketClosed(scpi)).map((scpi) => createSlugFromName(scpi.name)),
);

export function isClosedSubscriptionSlug(slug: string | null | undefined): boolean {
  return typeof slug === 'string' && closedSlugs.has(slug);
}

export function isClosedSubscriptionName(name: string | null | undefined): boolean {
  return typeof name === 'string' && closedSlugs.has(createSlugFromName(name));
}

export function closedSubscriptionSlugs(): string[] {
  return Array.from(closedSlugs).sort();
}
