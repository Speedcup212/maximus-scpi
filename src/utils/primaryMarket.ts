// #510 — Souscription fermée (marché primaire fermé).
//
// Point d'entrée unique : une SCPI dont le frais de souscription est
// « non applicable » (preuve RECOVERY-200 : variabilité du capital suspendue,
// pas de souscription au marché primaire) n'a plus de prix de souscription
// exploitable. Aucune surface ne doit alors :
//   - afficher ce prix comme prix d'achat actuel ;
//   - calculer une décote/surcote à partir de ce prix ;
//   - simuler une souscription à ce prix (jamais de faux zéro non plus).
//
// Textes validés par le propriétaire le 02/12/2026 (conformité CIF).

import { feeStateOf } from './scpiFeeState';

type ProofLike = { value_state?: unknown; valid_from?: unknown } | null | undefined;

export type PrimaryMarketCarrier = {
  fees?: number | null;
  feesState?: 'value' | 'zero' | 'unknown' | 'not_applicable';
  price?: number | null;
  metricProvenance?: Record<string, unknown> | null;
} | null | undefined;

export const CLOSED_SUBSCRIPTION_SHORT_LABEL = 'Fermée';
export const CLOSED_SUBSCRIPTION_LABEL = 'Souscription fermée';
export const CLOSED_SUBSCRIPTION_TOOLTIP =
  'Souscription fermée : parts échangées sur le marché secondaire.';
export const CLOSED_SUBSCRIPTION_SEO_FRAGMENT = 'souscription fermée (marché secondaire)';

/** Vrai si la souscription au marché primaire est fermée (preuve « not_applicable »). */
export function isPrimaryMarketClosed(scpi: PrimaryMarketCarrier): boolean {
  return feeStateOf(scpi as Parameters<typeof feeStateOf>[0]) === 'not_applicable';
}

/** Inverse explicite, pour filtrer les listes de simulation et de sélection. */
export function isSubscribable(scpi: PrimaryMarketCarrier): boolean {
  return !isPrimaryMarketClosed(scpi);
}

export function filterSubscribable<T extends PrimaryMarketCarrier>(list: readonly T[]): T[] {
  return list.filter((scpi) => isSubscribable(scpi));
}

function closureProof(scpi: PrimaryMarketCarrier): ProofLike {
  const provenance = scpi?.metricProvenance as Record<string, ProofLike> | null | undefined;
  return provenance?.frais_souscription ?? null;
}

/** Date de fermeture au format JJ/MM/AAAA, uniquement si elle est documentée. */
export function primaryMarketClosedSince(scpi: PrimaryMarketCarrier): string | null {
  if (!isPrimaryMarketClosed(scpi)) return null;
  const raw = closureProof(scpi)?.valid_from;
  if (typeof raw !== 'string') return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (!match) return null;
  return `${match[3]}/${match[2]}/${match[1]}`;
}

/** Texte 1 (encadré de fiche), validé le 02/12/2026. */
export function closedSubscriptionNotice(scpi: PrimaryMarketCarrier): string {
  const since = primaryMarketClosedSince(scpi);
  const opening = since ? `Souscription fermée depuis le ${since}.` : 'Souscription fermée.';
  return `${opening} La société de gestion a suspendu l'émission de nouvelles parts. ` +
    "Les parts s'échangent uniquement sur le marché secondaire, à un prix issu de la confrontation " +
    "des ordres d'achat et de vente. Ce prix peut être nettement inférieur au dernier prix de souscription. " +
    "La revente n'est garantie ni en prix ni en délai.";
}

/** Texte 4 (simulateurs), validé le 02/12/2026. */
export function closedSimulationMessage(scpi: PrimaryMarketCarrier): string {
  const since = primaryMarketClosedSince(scpi);
  const closed = since
    ? `la souscription de cette SCPI est fermée depuis le ${since}.`
    : 'la souscription de cette SCPI est fermée.';
  return `Simulation indisponible : ${closed} ` +
    "Les parts s'échangent sur le marché secondaire, sans garantie de prix ni de délai. " +
    "Pour étudier un achat sur le marché secondaire, prenez rendez-vous avec un conseiller.";
}

/**
 * Dernier prix de souscription, réservé au détail de la fiche et toujours daté
 * (décision du propriétaire du 02/12/2026). Null si la date n'est pas documentée.
 */
export function lastSubscriptionPriceLabel(
  scpi: PrimaryMarketCarrier,
  formatPrice: (value: number) => string,
): string | null {
  if (!isPrimaryMarketClosed(scpi)) return null;
  const since = primaryMarketClosedSince(scpi);
  const price = scpi?.price;
  if (!since || typeof price !== 'number' || !Number.isFinite(price) || price <= 0) return null;
  return `Dernier prix de souscription : ${formatPrice(price)} (avant le ${since})`;
}

/** Libellé de prix pour toutes les surfaces : jamais l'ancien prix comme prix actuel. */
export function subscriptionPriceDisplay(
  scpi: PrimaryMarketCarrier,
  formatPrice: (value: number) => string,
  closedLabel: string = CLOSED_SUBSCRIPTION_SHORT_LABEL,
): string {
  if (isPrimaryMarketClosed(scpi)) return closedLabel;
  const price = scpi?.price;
  return typeof price === 'number' && Number.isFinite(price) && price > 0 ? formatPrice(price) : 'ND';
}

/** Prix utilisable dans un calcul ; null pour une souscription fermée (ni ancien prix, ni zéro). */
export function subscriptionPriceForCalculation(scpi: PrimaryMarketCarrier): number | null {
  if (isPrimaryMarketClosed(scpi)) return null;
  const price = scpi?.price;
  return typeof price === 'number' && Number.isFinite(price) && price > 0 ? price : null;
}

/** Nombre de parts souscriptibles pour un montant ; 0 si la souscription est fermée ou le prix inconnu. */
export function subscribableShares(scpi: PrimaryMarketCarrier, amount: number): number {
  const price = subscriptionPriceForCalculation(scpi);
  if (price === null || !Number.isFinite(amount) || amount <= 0) return 0;
  return Math.floor(amount / price);
}
