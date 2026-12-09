import type { StrategyId } from '../../utils/demembrementComparatorEngine';

/**
 * Identité visuelle des trois stratégies (classes Tailwind statiques : aucune classe
 * construite dynamiquement, sinon elle n'est pas compilée).
 * Couleurs de graphiques validées (lightness, CVD, contraste) sur fond #1f2937.
 */
export const STRATEGY_THEME: Record<
  StrategyId,
  { chart: string; text: string; border: string; softBg: string; dot: string; pill: string }
> = {
  pleine_propriete: {
    chart: '#3b82f6',
    text: 'text-blue-400',
    border: 'border-blue-500/70',
    softBg: 'bg-blue-500/10',
    dot: 'bg-blue-500',
    pill: 'bg-blue-500/15 text-blue-200 ring-1 ring-blue-500/40',
  },
  nue_propriete: {
    chart: '#10b981',
    text: 'text-emerald-400',
    border: 'border-emerald-500/70',
    softBg: 'bg-emerald-500/10',
    dot: 'bg-emerald-500',
    pill: 'bg-emerald-500/15 text-emerald-200 ring-1 ring-emerald-500/40',
  },
  usufruit: {
    chart: '#a855f7',
    text: 'text-purple-400',
    border: 'border-purple-500/70',
    softBg: 'bg-purple-500/10',
    dot: 'bg-purple-500',
    pill: 'bg-purple-500/15 text-purple-200 ring-1 ring-purple-500/40',
  },
};

export const REGULATORY_DISCLAIMER =
  'Simulation indicative réalisée à partir d’hypothèses non garanties. Les SCPI présentent notamment un risque de perte en capital et de liquidité. Les revenus, la valeur des parts et les performances futures ne sont pas garantis. La fiscalité dépend de la situation individuelle de l’investisseur et de la réglementation applicable. Cet outil pédagogique ne constitue pas un conseil en investissement personnalisé.';
