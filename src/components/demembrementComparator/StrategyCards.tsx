import React from 'react';
import { ArrowDown, Building2, PieChart, TrendingUp } from 'lucide-react';
import {
  formatEuro,
  formatPct,
  type ComparisonResult,
  type StrategyId,
  type StrategyResult,
} from '../../utils/demembrementComparatorEngine';
import { STRATEGY_THEME } from './theme';

const ICONS: Record<StrategyId, React.ComponentType<{ className?: string }>> = {
  pleine_propriete: Building2,
  nue_propriete: TrendingUp,
  usufruit: PieChart,
};

interface Props {
  result: ComparisonResult;
}

const StrategyCards: React.FC<Props> = ({ result }) => {
  const cols = result.strategies.length === 3 ? 'lg:grid-cols-3' : 'lg:grid-cols-2';
  // Grille plate remplie colonne par colonne : chaque stratégie = une colonne de 11 cellules,
  // donc chaque indicateur est à la même hauteur dans les trois cartes.
  return (
    <div className={`grid grid-cols-1 ${cols} lg:grid-flow-col lg:grid-rows-[repeat(11,auto)] gap-x-6`} data-testid="strategy-cards">
      {result.strategies.map((s, i) => (
        <StrategyCard key={s.strategy} s={s} result={result} index={i} />
      ))}
    </div>
  );
};

const CardContext = React.createContext<{ border: string }>({ border: '' });

const Row: React.FC<{ label?: string; children: React.ReactNode; className?: string; last?: boolean }> = ({
  label,
  children,
  className = '',
  last = false,
}) => {
  const { border } = React.useContext(CardContext);
  return (
    <div
      className={`border-x-2 ${border} bg-gray-900/70 px-5 py-3 ${last ? 'border-b-2 rounded-b-2xl' : ''} ${className}`}
    >
      <div className="border-t border-gray-700/70 -mx-5 -mt-3 mb-3" aria-hidden />
      {label && <div className="text-[11px] uppercase tracking-wide text-gray-400 mb-1">{label}</div>}
      {children}
    </div>
  );
};

function revenusTimingLabel(s: StrategyResult, result: ComparisonResult): string {
  const { horizon, delaiJouissanceMois } = result.inputs;
  if (s.strategy === 'pleine_propriete') {
    return delaiJouissanceMois > 0
      ? `Revenus après ${delaiJouissanceMois} mois de délai de jouissance, sur ${horizon} ans`
      : `Revenus dès la souscription, sur ${horizon} ans`;
  }
  if (s.strategy === 'nue_propriete') {
    return `Aucun revenu pendant ${s.dureeDemembrement} ans, puis pleine propriété reconstituée`;
  }
  return `Revenus pendant ${s.dureeDemembrement} ans${delaiJouissanceMois > 0 ? ` (délai de jouissance ${delaiJouissanceMois} mois)` : ''}, puis extinction`;
}

function attentionText(s: StrategyResult, result: ComparisonResult): string {
  if (s.strategy === 'pleine_propriete') {
    return 'Les revenus et la valeur des parts ne sont pas garantis. La revente dépend de la liquidité de la SCPI (retraits compensés ou marché secondaire).';
  }
  if (s.strategy === 'nue_propriete') {
    return `La décote de ${formatPct(s.decotePct, 0)} (${formatEuro(s.decoteMontant)}) n’est ni une plus-value acquise ni un gain garanti : elle correspond aux revenus abandonnés pendant ${s.dureeDemembrement} ans. Le remembrement des droits est automatique ; la valeur des parts à cette date reste incertaine.`;
  }
  const fisc =
    result.inputs.tmiPct >= 30
      ? ' En détention directe, les revenus sont imposés (TMI + prélèvements sociaux sur la part française) sans déduction du prix payé pour l’usufruit.'
      : '';
  return `L’usufruit temporaire s’éteint au terme : les ${formatEuro(s.capitalInvesti)} investis ne sont pas récupérés.${fisc}`;
}

const TriBlock: React.FC<{ s: StrategyResult }> = ({ s }) => {
  if (s.tri.status !== 'ok' || s.tri.ratePct === null) {
    return <p className="text-sm text-amber-200 leading-snug">{s.tri.message}</p>;
  }
  const differsAfterPV =
    s.triApresImpotPV.status === 'ok' &&
    s.triApresImpotPV.ratePct !== null &&
    Math.abs(s.triApresImpotPV.ratePct - s.tri.ratePct) > 0.005;
  return (
    <div>
      <div className="text-3xl font-bold text-white tabular-nums" data-testid={`tri-${s.strategy}`}>
        {formatPct(s.tri.ratePct, 2)}
      </div>
      <div className="text-xs text-gray-400 mt-1">
        {differsAfterPV
          ? `Après impôt estimé sur la plus-value : ${formatPct(s.triApresImpotPV.ratePct, 2)}`
          : s.strategy === 'usufruit'
            ? 'Revenus nets d’impôt, capital nul à l’extinction'
            : 'Revenus nets d’impôt · aucune plus-value imposable estimée'}
      </div>
    </div>
  );
};

const StrategyCard: React.FC<{ s: StrategyResult; result: ComparisonResult; index: number }> = ({ s, result, index }) => {
  const theme = STRATEGY_THEME[s.strategy];
  const Icon = ICONS[s.strategy];
  const H = result.inputs.horizon;
  const isNP = s.strategy === 'nue_propriete';
  const isUS = s.strategy === 'usufruit';
  const blocked = s.status !== 'ok';

  return (
    <CardContext.Provider value={{ border: theme.border }}>
    <article className="contents" data-testid={`card-${s.strategy}`} aria-label={s.label}>
      {/* 1. En-tête */}
      {/* div et non <header> : index.html applique une règle globale `header{position:sticky;height:64px}` */}
      <div className={`border-x-2 border-t-2 ${theme.border} rounded-t-2xl px-5 py-4 ${theme.softBg} ${index > 0 ? 'mt-6 lg:mt-0' : ''}`}>
        <h3 className={`text-lg font-bold flex items-center gap-2 ${theme.text}`}>
          <Icon className="w-5 h-5" aria-hidden />
          {s.label}
        </h3>
        <p className="text-xs text-gray-300 mt-1">{s.objectif}</p>
      </div>

      {/* 2. Capital investi → équivalent pleine propriété */}
      <Row>
        <div className="text-[11px] uppercase tracking-wide text-gray-400">Capital réellement investi</div>
        <div className="text-2xl sm:text-3xl font-extrabold text-white tabular-nums" data-testid={`capital-${s.strategy}`}>
          {formatEuro(s.capitalInvesti)}
        </div>
        <ArrowDown className="w-4 h-4 text-gray-500 my-1" aria-hidden />
        <div className={`text-xl sm:text-2xl font-bold tabular-nums ${theme.text}`} data-testid={`equivalent-${s.strategy}`}>
          {formatEuro(s.valeurPPInitiale)}
        </div>
        <div className="text-xs text-gray-400">en équivalent pleine propriété</div>
      </Row>

      {/* 3. Clé et décote */}
      <Row label={isNP ? 'Clé de nue-propriété · décote à l’acquisition' : isUS ? 'Clé d’usufruit' : 'Détention'}>
        {isNP ? (
          <p className="text-sm text-gray-200">
            <span className="font-semibold text-white">{formatPct(s.clePct, 0)}</span> · décote de{' '}
            <span className="font-semibold text-white">{formatPct(s.decotePct, 0)}</span>, soit{' '}
            <span className="font-semibold text-white">{formatEuro(s.decoteMontant)}</span> d’écart avec la valeur actuelle en pleine propriété
          </p>
        ) : isUS ? (
          <p className="text-sm text-gray-200">
            <span className="font-semibold text-white">{formatPct(s.clePct, 0)}</span> de la valeur en pleine propriété, pour un droit temporaire aux revenus
          </p>
        ) : (
          <p className="text-sm text-gray-200">100 % des droits : revenus et capital</p>
        )}
      </Row>

      {/* 4. Calendrier */}
      <Row label="Quand percevez-vous des revenus ?">
        <p className="text-sm text-gray-200">{revenusTimingLabel(s, result)}</p>
      </Row>

      {/* 5. Revenus annuels */}
      <Row label={isNP ? 'Revenus pendant le démembrement' : 'Revenus annuels moyens (pendant la perception)'}>
        {isNP ? (
          <div>
            <div className="text-2xl font-bold text-white tabular-nums">0 €</div>
            {s.revenusApresRemembrement && (
              <p className="text-xs text-gray-300 mt-1">
                Revenus potentiels après remembrement (hypothèse de distribution) :{' '}
                <span className="font-semibold text-white">{formatEuro(s.revenusApresRemembrement.netsMensuels)}/mois</span> nets, soit{' '}
                {formatEuro(s.revenusApresRemembrement.netsAnnuels)}/an ({formatEuro(s.revenusApresRemembrement.brutsAnnuels)} bruts)
              </p>
            )}
          </div>
        ) : (
          <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
            <dt className="text-gray-400">Bruts</dt>
            <dd className="text-right text-white tabular-nums">{formatEuro(s.revenusBrutsAnnuelsMoyens)}/an</dd>
            <dt className="text-gray-400">Fiscalité estimée</dt>
            <dd className="text-right text-red-300 tabular-nums">{formatEuro(-s.fiscaliteAnnuelleMoyenne)}/an</dd>
            <dt className="text-gray-300 font-medium">Nets</dt>
            <dd className="text-right text-white font-bold tabular-nums">
              {formatEuro(s.revenusNetsMensuelsMoyens)}/mois
              <span className="block text-xs font-normal text-gray-400">{formatEuro(s.revenusNetsAnnuelsMoyens)}/an</span>
            </dd>
          </dl>
        )}
      </Row>

      {/* 6. Revenus cumulés */}
      <Row label={`Revenus nets cumulés sur ${H} an${H > 1 ? 's' : ''}`}>
        <div className="text-xl font-bold text-white tabular-nums">{formatEuro(s.revenusNetsCumules)}</div>
        <div className="text-xs text-gray-400">Fiscalité cumulée estimée : {formatEuro(s.fiscaliteCumulee)}</div>
      </Row>

      {/* 7. Valeur patrimoniale théorique */}
      <Row label={isNP ? 'Valeur patrimoniale théorique au remembrement' : `Valeur patrimoniale théorique à ${H} ans`}>
        {s.valeurTheoriqueHorizon === null ? (
          <p className="text-sm text-amber-200">Non modélisée à cet horizon (voir TRI).</p>
        ) : (
          <>
            <div className="text-xl font-bold text-white tabular-nums">{formatEuro(s.valeurTheoriqueHorizon)}</div>
            <div className="text-xs text-gray-400">
              {isUS
                ? 'Capital résiduel à l’extinction : l’usufruit disparaît'
                : isNP
                  ? 'Pleine propriété reconstituée automatiquement, valeur financière future non garantie'
                  : 'Valeur des parts au prix de souscription, selon l’hypothèse de revalorisation'}
            </div>
          </>
        )}
      </Row>

      {/* 8. Capital net si revente */}
      <Row label="Capital net estimé en cas de revente">
        {s.capitalNetRevente === null ? (
          <p className="text-sm text-amber-200">Non modélisé à cet horizon.</p>
        ) : (
          <>
            <div className="text-xl font-bold text-white tabular-nums">{formatEuro(s.capitalNetRevente)}</div>
            <div className="text-xs text-gray-400">
              {isUS
                ? 'Rien à revendre au terme'
                : `Après écart souscription/retrait de ${formatPct(result.inputs.ecartSouscriptionRetraitPct, 0)}, sous réserve de liquidité.${
                    s.plusValue && s.plusValue.total > 0 ? ` Impôt estimé sur la plus-value : ${formatEuro(s.plusValue.total)}.` : ''
                  }`}
            </div>
          </>
        )}
      </Row>

      {/* 9. Gain net */}
      <Row label={isUS ? 'Gain ou perte nette globale' : 'Gain net global simulé'}>
        {s.gainNetGlobal === null ? (
          <p className="text-sm text-amber-200">Non calculable à cet horizon.</p>
        ) : (
          <div className={`text-2xl font-bold tabular-nums ${s.gainNetGlobal >= 0 ? 'text-emerald-300' : 'text-red-300'}`}>
            {formatEuro(s.gainNetGlobal, { signed: true })}
          </div>
        )}
        <div className="text-xs text-gray-400">Revenus nets cumulés + capital net de revente − capital investi</div>
      </Row>

      {/* 10. TRI */}
      <Row label="TRI annualisé">
        <TriBlock s={s} />
      </Row>

      {/* 11. Point d'attention */}
      <Row last className={`${blocked ? '!bg-amber-500/10' : '!bg-gray-800/60'} text-xs leading-relaxed text-gray-300`}>
        <span className="font-semibold text-gray-100">À retenir : </span>
        {attentionText(s, result)}
      </Row>
    </article>
    </CardContext.Provider>
  );
};

export default StrategyCards;
