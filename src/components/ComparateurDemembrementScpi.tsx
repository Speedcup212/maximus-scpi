import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Info, Scale, Wallet } from 'lucide-react';
import {
  areKeysComplementary,
  computeComparison,
  DEFAULT_INPUTS,
  formatEuro,
  formatPct,
  INCOME_ORIGIN_LABELS,
  INPUT_BOUNDS,
  TMI_OPTIONS,
  type ComparatorInputs,
  type ComparisonMode,
  type IncomeOrigin,
} from '../utils/demembrementComparatorEngine';
import StrategyCards from './demembrementComparator/StrategyCards';
import ComparisonTable from './demembrementComparator/ComparisonTable';
import ComparisonCharts from './demembrementComparator/ComparisonCharts';
import HypothesesPanel from './demembrementComparator/HypothesesPanel';
import { REGULATORY_DISCLAIMER } from './demembrementComparator/theme';

// ============================================================================
// CHAMPS DE SAISIE
// ============================================================================

type NumericKey = keyof typeof INPUT_BOUNDS;

const inputCls =
  'w-full rounded-lg border border-gray-600 bg-gray-900 px-3 py-2 text-white tabular-nums focus:outline-none focus:ring-2 focus:ring-orange-500/70 focus:border-orange-500';

const formatInput = (v: number) => (Number.isFinite(v) ? v.toLocaleString('fr-FR', { maximumFractionDigits: 2 }) : '');
const parseInput = (raw: string): number | null => {
  const cleaned = raw.replace(/\s/g, '').replace(',', '.');
  if (cleaned === '' || cleaned === '-' || cleaned === '.') return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
};

/** Champ numérique tolérant à la saisie (virgule décimale, champ vide temporaire). */
const NumberField: React.FC<{
  id: string;
  label: string;
  value: number;
  onChange: (v: number) => void;
  unit: string;
  step?: number;
  bounds: { min: number; max: number };
  help?: string;
}> = ({ id, label, value, onChange, unit, step = 1, bounds, help }) => {
  const [text, setText] = useState(formatInput(value));
  useEffect(() => {
    if (parseInput(text) !== value) setText(formatInput(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return (
    <div className="flex flex-col">
      <label htmlFor={id} className="block text-sm font-medium text-gray-300 mb-1.5">
        {label}
      </label>
      <div className="relative mt-auto">
        <input
          id={id}
          inputMode="decimal"
          type="text"
          value={text}
          onChange={(e) => {
            const raw = e.target.value;
            setText(raw);
            const parsed = parseInput(raw);
            if (parsed !== null) onChange(parsed);
          }}
          onBlur={() => setText(formatInput(value))}
          aria-describedby={help ? `${id}-help` : undefined}
          className={`${inputCls} pr-12`}
          data-step={step}
        />
        <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-gray-400">{unit}</span>
      </div>
      {help && (
        <p id={`${id}-help`} className="mt-1 text-[11px] text-gray-500">
          {help} (de {bounds.min.toLocaleString('fr-FR')} à {bounds.max.toLocaleString('fr-FR')} {unit})
        </p>
      )}
    </div>
  );
};

// ============================================================================
// SÉLECTEUR DE MODE
// ============================================================================

const MODES: Array<{ id: ComparisonMode; title: string; desc: string; Icon: React.ComponentType<{ className?: string }> }> = [
  {
    id: 'capital_identique',
    title: 'À capital investi identique',
    desc: 'Même budget pour les trois stratégies : la décote donne accès à davantage de parts en équivalent pleine propriété.',
    Icon: Wallet,
  },
  {
    id: 'valeur_pp_identique',
    title: 'À valeur de pleine propriété identique',
    desc: 'Même valeur de parts pour les trois stratégies : le capital réellement investi diffère.',
    Icon: Scale,
  },
];

const ModeSelector: React.FC<{ mode: ComparisonMode; onChange: (m: ComparisonMode) => void }> = ({ mode, onChange }) => (
  <div role="radiogroup" aria-label="Mode de comparaison" className="grid grid-cols-1 sm:grid-cols-2 gap-2 rounded-2xl bg-gray-950/70 p-1.5 ring-1 ring-gray-700" data-testid="mode-selector">
    {MODES.map(({ id, title, desc, Icon }) => {
      const active = mode === id;
      return (
        <button
          key={id}
          type="button"
          role="radio"
          aria-checked={active}
          onClick={() => onChange(id)}
          data-testid={`mode-${id}`}
          className={`text-left rounded-xl px-4 py-3 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 ${
            active ? 'bg-orange-500 text-white shadow-lg shadow-orange-500/20' : 'text-gray-300 hover:bg-gray-800'
          }`}
        >
          <span className="flex items-center gap-2 font-semibold">
            <Icon className="w-4 h-4" aria-hidden />
            {title}
            {id === 'capital_identique' && <span className={`text-[10px] font-normal ${active ? 'text-orange-100' : 'text-gray-500'}`}>(par défaut)</span>}
          </span>
          <span className={`block text-xs mt-1 ${active ? 'text-orange-50' : 'text-gray-500'}`}>{desc}</span>
        </button>
      );
    })}
  </div>
);

// ============================================================================
// COMPOSANT PRINCIPAL
// ============================================================================

const SectionTitle: React.FC<{ n: number; children: React.ReactNode }> = ({ n, children }) => (
  <h2 className="text-xl sm:text-2xl font-bold text-white mb-5 flex items-center">
    <span className="w-9 h-9 shrink-0 bg-orange-500 text-white rounded-full flex items-center justify-center mr-3 text-base">{n}</span>
    {children}
  </h2>
);

const ComparateurDemembrementScpi: React.FC = () => {
  const [inputs, setInputs] = useState<ComparatorInputs>(DEFAULT_INPUTS);
  const [showAdvanced, setShowAdvanced] = useState(false);

  const result = useMemo(() => computeComparison(inputs), [inputs]);
  const eff = result.inputs; // entrées normalisées réellement utilisées
  const hasEurope = eff.origineLoyers !== '100_france';

  const set = <K extends keyof ComparatorInputs>(key: K, value: ComparatorInputs[K]) =>
    setInputs((prev) => ({ ...prev, [key]: value }));

  const num = (key: NumericKey) => (v: number) => set(key, v as ComparatorInputs[typeof key]);

  const montantLabel = eff.mode === 'capital_identique' ? 'Capital disponible à investir' : 'Valeur de référence en pleine propriété';

  return (
    <div className="bg-gray-900 text-gray-100">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 sm:py-12">
        {/* EN-TÊTE */}
        <div className="text-center mb-8">
          <h1 className="text-3xl sm:text-4xl font-bold text-white mb-3">Comparateur SCPI : Pleine Propriété vs Démembrement</h1>
          <p className="text-base sm:text-lg text-gray-300 max-w-3xl mx-auto">
            Pleine propriété, nue-propriété ou usufruit temporaire : combien vous investissez, quelle valeur de parts cela représente, quand vous percevez des revenus et ce que vous pourriez détenir au terme.
          </p>
          <p className="text-xs text-gray-500 max-w-3xl mx-auto mt-3">
            Outil pédagogique · fiscalité d’une personne physique résidente de France détenant ses parts en direct · hypothèses modifiables
          </p>
        </div>

        {/* SÉLECTEUR DE MODE — au-dessus des paramètres communs */}
        <div className="mb-6">
          <ModeSelector mode={eff.mode} onChange={(m) => set('mode', m)} />
        </div>

        {/* BLOC 1 : PARAMÈTRES */}
        <section className="bg-gray-800 rounded-2xl shadow-xl p-5 sm:p-8 mb-8 border border-gray-700" aria-labelledby="params-title">
          <SectionTitle n={1}>
            <span id="params-title">Paramètres communs</span>
          </SectionTitle>

          <div className="grid grid-cols-2 lg:grid-cols-5 gap-4 sm:gap-5">
            <div className="col-span-2 lg:col-span-1">
              <NumberField id="montant" label={montantLabel} value={inputs.montant} onChange={num('montant')} unit="€" step={1000} bounds={INPUT_BOUNDS.montant} />
            </div>
            <NumberField id="horizon" label="Horizon d’analyse" value={inputs.horizon} onChange={num('horizon')} unit="ans" bounds={INPUT_BOUNDS.horizon} />
            <NumberField id="distribution" label="Taux de distribution" value={inputs.tauxDistributionPct} onChange={num('tauxDistributionPct')} unit="%/an" step={0.01} bounds={INPUT_BOUNDS.tauxDistributionPct} />
            <NumberField id="revalorisation" label="Revalorisation des parts" value={inputs.revalorisationPct} onChange={num('revalorisationPct')} unit="%/an" step={0.1} bounds={INPUT_BOUNDS.revalorisationPct} />
            <NumberField id="ecart" label="Écart souscription/retrait" value={inputs.ecartSouscriptionRetraitPct} onChange={num('ecartSouscriptionRetraitPct')} unit="%" step={0.5} bounds={INPUT_BOUNDS.ecartSouscriptionRetraitPct} />
          </div>

          <h3 className="text-sm font-semibold uppercase tracking-wide text-gray-400 mt-8 mb-3">Démembrement temporaire</h3>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-5">
            <NumberField id="duree" label="Durée du démembrement" value={inputs.dureeDemembrement} onChange={num('dureeDemembrement')} unit="ans" bounds={INPUT_BOUNDS.dureeDemembrement} />
            <NumberField id="cle-np" label="Clé de nue-propriété" value={inputs.cleNueProprietePct} onChange={num('cleNueProprietePct')} unit="%" step={0.5} bounds={INPUT_BOUNDS.cleNueProprietePct} />
            <div className="col-span-2 sm:col-span-1">
              <div className="block text-sm font-medium text-gray-300 mb-1.5">Clé d’usufruit</div>
              <div className="rounded-lg border border-gray-700 bg-gray-900/60 px-3 py-2 text-white tabular-nums">
                {formatPct(eff.cleUsufruitPct, eff.cleUsufruitPct % 1 ? 2 : 0)}
                <span className="ml-2 text-xs text-gray-400">
                  {eff.usufruitLie ? 'complémentaire (même opération)' : `sur ${eff.dureeUsufruit} ans (paramétrée séparément)`}
                </span>
              </div>
            </div>
            <label className="col-span-2 sm:col-span-1 flex items-center gap-3 self-end rounded-lg border border-gray-700 bg-gray-900/60 px-3 py-2 cursor-pointer">
              <input type="checkbox" checked={eff.usufruitActive} onChange={(e) => set('usufruitActive', e.target.checked)} className="w-4 h-4 accent-purple-500" />
              <span className="text-sm text-gray-200">Afficher l’usufruit</span>
            </label>
          </div>

          <h3 className="text-sm font-semibold uppercase tracking-wide text-gray-400 mt-8 mb-3">Profil fiscal</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
            <div>
              <label htmlFor="tmi" className="block text-sm font-medium text-gray-300 mb-1.5">
                Tranche marginale d’imposition (TMI)
              </label>
              <select id="tmi" value={eff.tmiPct} onChange={(e) => set('tmiPct', Number(e.target.value))} className={inputCls}>
                {TMI_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="origine" className="block text-sm font-medium text-gray-300 mb-1.5">
                Origine des loyers
              </label>
              <select id="origine" value={eff.origineLoyers} onChange={(e) => set('origineLoyers', e.target.value as IncomeOrigin)} className={inputCls}>
                {(Object.keys(INCOME_ORIGIN_LABELS) as IncomeOrigin[]).map((k) => (
                  <option key={k} value={k}>
                    {INCOME_ORIGIN_LABELS[k]}
                  </option>
                ))}
              </select>
            </div>
            {hasEurope && (
              <NumberField
                id="impot-etranger"
                label="Impôt prélevé à l’étranger"
                value={inputs.impotEtrangerPct}
                onChange={num('impotEtrangerPct')}
                unit="%"
                step={0.5}
                bounds={INPUT_BOUNDS.impotEtrangerPct}
                help="En % des revenus européens, selon le rapport annuel de la SCPI"
              />
            )}
          </div>
          {hasEurope && eff.impotEtrangerPct === 0 && (
            <p className="mt-3 text-xs text-amber-200 flex gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden />
              Impôt étranger non renseigné : les revenus européens sont présentés avant l’impôt payé dans le pays de situation des immeubles, qui varie selon le pays et la SCPI.
            </p>
          )}

          <button
            type="button"
            onClick={() => setShowAdvanced((v) => !v)}
            aria-expanded={showAdvanced}
            className="mt-6 text-sm text-orange-400 hover:text-orange-300"
          >
            {showAdvanced ? '▼ Masquer' : '▶ Afficher'} les paramètres avancés
          </button>
          {showAdvanced && (
            <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5 rounded-xl border border-gray-700 bg-gray-900/40 p-4">
              <NumberField id="delai" label="Délai de jouissance" value={inputs.delaiJouissanceMois} onChange={num('delaiJouissanceMois')} unit="mois" bounds={INPUT_BOUNDS.delaiJouissanceMois} />
              <NumberField id="ps" label="Prélèvements sociaux (revenus fonciers)" value={inputs.prelevementsSociauxPct} onChange={num('prelevementsSociauxPct')} unit="%" step={0.1} bounds={INPUT_BOUNDS.prelevementsSociauxPct} />
              <label className="flex items-start gap-3 sm:col-span-2 rounded-lg border border-gray-700 bg-gray-900/60 px-3 py-2 cursor-pointer">
                <input type="checkbox" checked={!eff.usufruitLie} onChange={(e) =>
                    setInputs((prev) => ({
                      ...prev,
                      usufruitLie: !e.target.checked,
                      dureeUsufruit: eff.dureeUsufruit,
                      cleUsufruitPct: eff.cleUsufruitPct,
                    }))
                  } className="mt-1 w-4 h-4 accent-purple-500" />
                <span className="text-sm text-gray-200">
                  Paramétrer l’usufruit séparément
                  <span className="block text-xs text-gray-500">Autre opération : durée et clé d’usufruit indépendantes de la nue-propriété.</span>
                </span>
              </label>
              {!eff.usufruitLie && (
                <>
                  <NumberField id="duree-us" label="Durée de l’usufruit" value={inputs.dureeUsufruit} onChange={num('dureeUsufruit')} unit="ans" bounds={INPUT_BOUNDS.dureeUsufruit} />
                  <NumberField id="cle-us" label="Clé d’usufruit" value={inputs.cleUsufruitPct} onChange={num('cleUsufruitPct')} unit="%" step={0.5} bounds={INPUT_BOUNDS.cleUsufruitPct} />
                  {!areKeysComplementary(eff) && (
                    <p className="sm:col-span-2 text-xs text-amber-200 flex gap-2 items-start">
                      <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden />
                      Clés non complémentaires ({formatPct(eff.cleNueProprietePct, 0)} + {formatPct(eff.cleUsufruitPct, 0)}) : l’usufruit simulé ne correspond plus à la contrepartie de la même opération.
                    </p>
                  )}
                </>
              )}
            </div>
          )}

          {result.corrections.length > 0 && (
            <div className="mt-5 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-100" role="status">
              <div className="font-semibold mb-1">Saisie ajustée pour le calcul :</div>
              <ul className="list-disc pl-5 space-y-0.5">
                {result.corrections.map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
            </div>
          )}
        </section>

        {/* BLOC 2 : RÉSULTATS */}
        <section className="bg-gray-800 rounded-2xl shadow-xl p-5 sm:p-8 mb-8 border border-gray-700" aria-labelledby="results-title">
          <SectionTitle n={2}>
            <span id="results-title">Résultats comparatifs</span>
          </SectionTitle>

          <p className="text-sm text-gray-300 mb-4" data-testid="mode-summary">
            {eff.mode === 'capital_identique' ? (
              <>
                Les trois stratégies mobilisent le même capital de <strong className="text-white">{formatEuro(eff.montant)}</strong> pendant{' '}
                {eff.horizon} an{eff.horizon > 1 ? 's' : ''}. La nue-propriété et l’usufruit portent sur davantage de parts en équivalent pleine propriété.
              </>
            ) : (
              <>
                Les trois stratégies portent sur la même valeur de parts de <strong className="text-white">{formatEuro(eff.montant)}</strong> en pleine propriété. Le capital réellement investi diffère :{' '}
                {result.strategies.map((s, i) => (
                  <span key={s.strategy}>
                    {i > 0 && (i === result.strategies.length - 1 ? ' et ' : ', ')}
                    <strong className="text-white">{formatEuro(s.capitalInvesti)}</strong> en {s.label.toLowerCase()}
                  </span>
                ))}
                .
              </>
            )}
          </p>

          {/* Mention réglementaire à proximité immédiate des résultats */}
          <p className="mb-6 rounded-lg border border-blue-500/30 bg-blue-500/10 px-4 py-3 text-xs leading-relaxed text-blue-100 flex gap-2" data-testid="regulatory-disclaimer">
            <Info className="w-4 h-4 shrink-0 mt-0.5" aria-hidden />
            <span>{REGULATORY_DISCLAIMER}</span>
          </p>

          <StrategyCards result={result} />

          <h3 className="text-lg font-semibold text-white mt-10 mb-4">Visualisation comparative</h3>
          <ComparisonCharts result={result} />

          <h3 className="text-lg font-semibold text-white mt-10 mb-4">Tableau comparatif</h3>
          <ComparisonTable result={result} />
          <p className="mt-3 text-xs text-gray-400">
            Valeur patrimoniale théorique ≠ valeur de retrait ≠ capital effectivement récupérable : la valeur au remembrement n’est pas une somme d’argent disponible ; une revente dépend de la liquidité de la SCPI et n’est pas garantie.
          </p>
        </section>

        {/* BLOC 3 : HYPOTHÈSES */}
        <HypothesesPanel result={result} />
      </div>
    </div>
  );
};

export default ComparateurDemembrementScpi;
