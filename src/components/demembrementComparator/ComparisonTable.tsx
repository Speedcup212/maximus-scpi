import React from 'react';
import {
  formatEuro,
  formatPct,
  type ComparisonResult,
  type StrategyResult,
} from '../../utils/demembrementComparatorEngine';
import { STRATEGY_THEME } from './theme';

interface RowDef {
  label: string;
  hint?: string;
  render: (s: StrategyResult, result: ComparisonResult) => React.ReactNode;
  emphasis?: boolean;
}

function triCell(s: StrategyResult, afterPV = false): React.ReactNode {
  const tri = afterPV ? s.triApresImpotPV : s.tri;
  if (tri.status === 'ok' && tri.ratePct !== null) return formatPct(tri.ratePct, 2);
  return <span className="text-xs text-amber-200 font-normal">{tri.reason === 'aucun_flux_positif' ? 'Perte totale (TRI non défini)' : 'Non déterminable'}</span>;
}

const ROWS: RowDef[] = [
  { label: '1. Capital initial investi', render: (s) => formatEuro(s.capitalInvesti), emphasis: true },
  { label: '2. Valeur initiale en équivalent pleine propriété', render: (s) => formatEuro(s.valeurPPInitiale), emphasis: true },
  {
    label: '3. Décote à l’acquisition',
    render: (s) =>
      s.strategy === 'nue_propriete'
        ? `${formatPct(s.decotePct, 0)} · ${formatEuro(s.decoteMontant)}`
        : s.strategy === 'usufruit'
          ? `Sans objet (clé ${formatPct(s.clePct, 0)})`
          : 'Aucune',
  },
  {
    label: '4. Durée de démembrement',
    render: (s) => (s.dureeDemembrement === null ? 'Sans objet' : `${s.dureeDemembrement} ans`),
  },
  {
    label: '5. Revenus nets mensuels moyens',
    hint: 'pendant la période de perception',
    render: (s) => (s.anneesPerception > 0 ? formatEuro(s.revenusNetsMensuelsMoyens) : '0 €'),
  },
  {
    label: '6. Revenus nets annuels moyens',
    hint: 'pendant la période de perception',
    render: (s) => (s.anneesPerception > 0 ? `${formatEuro(s.revenusNetsAnnuelsMoyens)} sur ${s.anneesPerception} an${s.anneesPerception > 1 ? 's' : ''}` : '0 €'),
  },
  { label: '7. Revenus nets cumulés', hint: 'sur l’horizon', render: (s) => formatEuro(s.revenusNetsCumules) },
  { label: '8. Fiscalité cumulée estimée', hint: 'sur les revenus', render: (s) => formatEuro(s.fiscaliteCumulee) },
  {
    label: '9. Valeur patrimoniale théorique à l’horizon',
    hint: 'droits détenus, base prix de souscription',
    render: (s) => (s.valeurTheoriqueHorizon === null ? 'Non modélisée' : formatEuro(s.valeurTheoriqueHorizon)),
  },
  {
    label: '10. Capital net estimé en cas de revente',
    hint: 'valeur de retrait, sous réserve de liquidité, avant impôt sur la plus-value',
    render: (s) => (s.capitalNetRevente === null ? 'Non modélisé' : formatEuro(s.capitalNetRevente)),
  },
  {
    label: '10 bis. Impôt estimé sur la plus-value',
    hint: 'règles en vigueur au 09/12/2026',
    render: (s) => (s.plusValue === null ? 'Sans objet' : formatEuro(s.plusValue.total)),
  },
  {
    label: '11. Gain net global simulé',
    render: (s) => (s.gainNetGlobal === null ? 'Non calculable' : formatEuro(s.gainNetGlobal, { signed: true })),
    emphasis: true,
  },
  { label: '12. TRI annualisé', hint: 'revenus nets d’impôt', render: (s) => triCell(s), emphasis: true },
  { label: '12 bis. TRI après impôt estimé sur la plus-value', render: (s) => triCell(s, true) },
  { label: '13. Objectif patrimonial correspondant', render: (s) => <span className="text-xs font-normal text-gray-200">{s.objectif}</span> },
];

const ComparisonTable: React.FC<{ result: ComparisonResult }> = ({ result }) => (
  <div className="overflow-x-auto rounded-xl border border-gray-700" data-testid="comparison-table">
    <table className="w-full min-w-[640px] text-sm">
      <caption className="sr-only">Tableau comparatif des trois stratégies</caption>
      <thead>
        <tr className="bg-gray-900">
          <th scope="col" className="sticky left-0 z-10 bg-gray-900 text-left py-3 px-4 font-semibold text-gray-300 w-[38%]">
            Critère
          </th>
          {result.strategies.map((s) => (
            <th key={s.strategy} scope="col" className={`text-right py-3 px-4 font-semibold ${STRATEGY_THEME[s.strategy].text}`}>
              <span className={`inline-block w-2.5 h-2.5 rounded-full mr-2 align-middle ${STRATEGY_THEME[s.strategy].dot}`} aria-hidden />
              {s.label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {ROWS.map((row, i) => (
          <tr key={row.label} className={`border-t border-gray-700/70 ${i % 2 ? 'bg-gray-800/40' : 'bg-gray-800/10'}`}>
            <th scope="row" className="sticky left-0 z-10 bg-gray-800 text-left py-2.5 px-4 font-medium text-gray-300">
              {row.label}
              {row.hint && <span className="block text-[11px] font-normal text-gray-500">{row.hint}</span>}
            </th>
            {result.strategies.map((s) => (
              <td
                key={s.strategy}
                className={`text-right py-2.5 px-4 tabular-nums ${row.emphasis ? 'text-white font-bold' : 'text-gray-100 font-semibold'}`}
              >
                {row.render(s, result)}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);

export default ComparisonTable;
