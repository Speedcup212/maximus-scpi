import { AlertTriangle } from 'lucide-react';
import {
  closedSimulationMessage,
  closedSubscriptionNotice,
  isPrimaryMarketClosed,
  lastSubscriptionPriceLabel,
  type PrimaryMarketCarrier,
} from '../utils/primaryMarket';

const formatEuro = (value: number) =>
  new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 2 }).format(value);

type Props = {
  scpi: PrimaryMarketCarrier;
  /** 'notice' : encadré de fiche (texte 1) ; 'simulation' : blocage d'un simulateur (texte 4). */
  variant?: 'notice' | 'simulation';
  className?: string;
};

/** #510 — Encadré « Souscription fermée » (textes validés le 02/12/2026). */
export default function ClosedSubscriptionNotice({ scpi, variant = 'notice', className = '' }: Props) {
  if (!isPrimaryMarketClosed(scpi)) return null;
  const lastPrice = variant === 'notice' ? lastSubscriptionPriceLabel(scpi, formatEuro) : null;
  return (
    <div
      role="note"
      data-testid={variant === 'notice' ? 'closed-subscription-notice' : 'closed-subscription-simulation'}
      className={`flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-100 ${className}`}
    >
      <AlertTriangle className="mt-0.5 h-5 w-5 flex-shrink-0" aria-hidden="true" />
      <div className="space-y-1 text-sm leading-relaxed">
        <p>{variant === 'notice' ? closedSubscriptionNotice(scpi) : closedSimulationMessage(scpi)}</p>
        {lastPrice && <p className="text-xs opacity-80">{lastPrice}</p>}
      </div>
    </div>
  );
}
