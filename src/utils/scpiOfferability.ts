// #512 — Une SCPI n'entre dans une sélection, une simulation, un quiz ou un portefeuille de
// souscription que si elle est souscriptible (#510) ET si l'adéquation n'est pas désactivée
// par son régime de publication (publication avec réserves, dont les fiches hors cohorte publique).
import { isPrimaryMarketClosed, type PrimaryMarketCarrier } from './primaryMarket';
import { isFeatureDisabled } from './scpiPublicationQuality';

type OfferabilityCarrier = PrimaryMarketCarrier & {
  maximusPublicationStatus?: 'certified' | 'published_with_reserves';
  maximusDisabledFeatures?: string[];
};

export function isOfferable(scpi: OfferabilityCarrier): boolean {
  if (!scpi) return false;
  if (isPrimaryMarketClosed(scpi)) return false;
  return !isFeatureDisabled(scpi, 'suitability_recommendations');
}

export function filterOfferable<T extends OfferabilityCarrier>(list: readonly T[]): T[] {
  return list.filter((scpi) => isOfferable(scpi));
}
