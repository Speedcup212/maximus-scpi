import React, { useMemo } from 'react';
import { scpiDataExtended } from '../../data/scpiDataExtended';
import { subscriptionPriceDisplay } from '../../utils/primaryMarket';

/**
 * Les quatre blocs outils de la page d'accueil (Comparateur, Analyse détaillée,
 * Évolution & signaux, Simulateurs). Un seul composant, deux emplacements :
 * - `hero`    : colonne droite du hero, rendu identique à la production actuelle
 *               (tant que la vidéo de présentation n'est pas activée) ;
 * - `section` : section « Nos outils d'analyse » sous le hero quand la vidéo
 *               occupe le hero ; chaque bloc devient un lien vers son outil.
 *
 * Ce fichier est la source des classes du dashboard autrefois appliquées par
 * scripts/patchHomeHeroVisuals.mjs au prebuild.
 */

type ShowcaseVariant = 'hero' | 'section';
type ToolType = 'compare' | 'analysis' | 'trend' | 'simulation';

interface HomeToolsShowcaseProps {
  variant: ShowcaseVariant;
  /** Clic vers le comparateur (suivi analytique), en variante section. */
  onComparatorClick?: () => void;
}

const ToolIcon = ({ type }: { type: ToolType }) => {
  if (type === 'compare') {
    return (
      <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        <path d="M4 19V9M10 19V5M16 19v-7M22 19V3" />
      </svg>
    );
  }
  if (type === 'analysis') {
    return (
      <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        <path d="M3 3v18h18" /><path d="m7 16 4-5 4 3 4-7" />
      </svg>
    );
  }
  if (type === 'trend') {
    return (
      <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        <path d="M3 18 9 12l4 4 8-10" /><path d="M15 6h6v6" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <rect x="4" y="2" width="16" height="20" rx="2" /><path d="M8 6h8M8 10h2M14 10h2M8 14h2M14 14h2M8 18h2M14 18h2" />
    </svg>
  );
};

const MiniRadar = () => (
  <svg viewBox="0 0 180 150" className="h-32 w-full" aria-hidden="true">
    <polygon points="90,12 160,58 134,132 46,132 20,58" fill="rgba(15,23,42,.55)" stroke="#475569" strokeWidth="1.5" />
    <polygon points="90,34 137,66 118,113 58,112 40,68" fill="rgba(16,185,129,.18)" stroke="#34d399" strokeWidth="2.5" />
    <line x1="90" y1="12" x2="90" y2="132" stroke="#334155" />
    <line x1="20" y1="58" x2="134" y2="132" stroke="#334155" />
    <line x1="160" y1="58" x2="46" y2="132" stroke="#334155" />
    {[[90,34],[137,66],[118,113],[58,112],[40,68]].map(([cx, cy]) => (
      <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r="3.5" fill="#34d399" />
    ))}
  </svg>
);

const MiniTrend = () => (
  <svg viewBox="0 0 320 120" className="h-28 w-full" aria-hidden="true">
    {[26, 54, 82].map(y => <line key={y} x1="10" x2="310" y1={y} y2={y} stroke="#334155" strokeWidth="1" />)}
    <path d="M16 91 C54 82 82 76 112 72 C146 68 160 59 192 58 C224 57 255 48 302 35" fill="none" stroke="#34d399" strokeWidth="3" strokeLinecap="round" />
    <path d="M16 91 C54 82 82 76 112 72 C146 68 160 59 192 58 C224 57 255 48 302 35 L302 108 L16 108 Z" fill="rgba(16,185,129,.08)" />
    {[[16,91],[76,78],[136,66],[196,58],[252,49],[302,35]].map(([cx, cy]) => (
      <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r="4" fill="#34d399" />
    ))}
  </svg>
);

// Classes de production (dashboard du hero) — inchangées.
const HERO_CONTAINER =
  'mx-auto grid w-full max-w-2xl grid-cols-1 gap-3 lg:mx-0 lg:w-[128%] lg:max-w-none lg:-translate-x-8 lg:-translate-y-2.5 lg:grid-cols-12 lg:gap-3';
const CARD_BASE = 'relative h-full rounded-2xl border border-slate-700 bg-slate-800/95 shadow-xl shadow-black/20';
const HERO_SPAN: Record<ToolType, string> = {
  compare: 'lg:col-span-7',
  analysis: 'lg:col-span-5',
  trend: 'lg:col-span-7',
  simulation: 'lg:col-span-5',
};

// Variante section : 1 colonne mobile, 2 × 2 tablette et petit portable, 4 blocs sur une ligne dès 1280 px.
const SECTION_CONTAINER = 'grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4';
const SECTION_LINK =
  'group flex flex-col transition duration-200 hover:-translate-y-0.5 hover:border-emerald-500/50 hover:shadow-emerald-500/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 motion-reduce:transition-none motion-reduce:hover:translate-y-0';

const TOOL_LINKS: Record<ToolType, { href: string; cta: string; label: string }> = {
  compare: { href: '/comparateur-scpi/', cta: 'Comparer les SCPI', label: 'Ouvrir le comparateur SCPI' },
  analysis: { href: '/analyses/', cta: 'Voir les analyses', label: 'Ouvrir les analyses SCPI : radar et trajectoire' },
  trend: { href: '/surveillance/', cta: 'Suivre les signaux', label: 'Ouvrir la surveillance des SCPI : évolution et signaux' },
  simulation: { href: '/simulateurs/', cta: 'Voir les simulateurs', label: 'Ouvrir les simulateurs SCPI' },
};

interface ToolCardProps {
  type: ToolType;
  className: string;
  isSection: boolean;
  onComparatorClick?: () => void;
  children: React.ReactNode;
}

const ToolCard: React.FC<ToolCardProps> = ({ type, className, isSection, onComparatorClick, children }) => {
  if (!isSection) {
    return <div className={`${className} ${HERO_SPAN[type]}`}>{children}</div>;
  }
  const link = TOOL_LINKS[type];
  return (
    <a
      href={link.href}
      aria-label={link.label}
      onClick={type === 'compare' ? onComparatorClick : undefined}
      className={`${className} ${SECTION_LINK}`}
    >
      {children}
      <span className={`mt-auto inline-flex items-center gap-1 pt-4 text-xs font-semibold text-emerald-400 group-hover:text-emerald-300 ${type === 'compare' ? 'px-4 pb-4' : ''}`}>
        {link.cta} <span aria-hidden="true" className="transition group-hover:translate-x-0.5 motion-reduce:transition-none">→</span>
      </span>
    </a>
  );
};

const HomeToolsShowcase: React.FC<HomeToolsShowcaseProps> = ({ variant, onComparatorClick }) => {
  const previewScpis = useMemo(() => scpiDataExtended.slice(0, 3), []);
  const featuredScpi = previewScpis[0];
  const isSection = variant === 'section';
  const cardProps = { isSection, onComparatorClick };
  // Section : colonne « SCPI » élargie pour garder les noms lisibles sur 4 colonnes.
  const tableCols = isSection ? 'grid-cols-[1.7fr_1fr_1fr_1fr] gap-x-2' : 'grid-cols-4';

  return (
    <div className={isSection ? SECTION_CONTAINER : HERO_CONTAINER}>
      <ToolCard {...cardProps} type="compare" className={`${CARD_BASE} overflow-hidden`}>
        <div className="border-b border-slate-700 bg-slate-900/70 p-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-emerald-400">
              <ToolIcon type="compare" />
              <p className="text-sm font-bold text-white">Comparateur SCPI</p>
            </div>
            <span className="rounded-lg border border-slate-600 bg-slate-700 px-2 py-1 text-[9px] font-semibold text-slate-300">Grille</span>
          </div>
          <p className="mt-1 text-[10px] text-slate-400">Même logique visuelle que le comparateur MaximusSCPI.</p>
        </div>
        <div className={`grid ${tableCols} border-b border-slate-700 bg-slate-900/40 px-3 py-2 text-[9px] font-semibold uppercase tracking-wide text-slate-500`}>
          <span>SCPI</span><span>TD</span><span>TOF</span><span>Prix</span>
        </div>
        {previewScpis.map((scpi) => (
          <div key={scpi.id} className={`grid ${tableCols} items-center border-b border-slate-700/70 px-3 py-2.5 text-[10px] last:border-b-0`}>
            <span className="truncate font-semibold text-white">{scpi.name}</span>
            <span className="font-bold text-emerald-400">{scpi.yield.toFixed(2)}%</span>
            <span className="text-slate-300">{scpi.tof}%</span>
            <span className="text-slate-300">{subscriptionPriceDisplay(scpi, (v) => `${v}€`)}</span>
          </div>
        ))}
      </ToolCard>

      <ToolCard {...cardProps} type="analysis" className={`${CARD_BASE} p-5`}>
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="flex items-center gap-2 text-cyan-400">
              <ToolIcon type="analysis" />
              <p className="text-sm font-bold text-white">Analyse détaillée</p>
            </div>
            <p className="mt-1 text-[10px] text-slate-400">Radar, chiffres clés et points de vigilance.</p>
          </div>
          <span className="h-2.5 w-2.5 rounded-full bg-emerald-400" />
        </div>
        <MiniRadar />
        <div className="grid grid-cols-2 gap-2">
          <div className="rounded-lg border border-slate-700 bg-slate-900/50 p-2">
            <p className="text-[9px] text-slate-500">TD brut</p>
            <p className="mt-0.5 text-sm font-bold text-emerald-400">{featuredScpi ? `${featuredScpi.yield.toFixed(2)}%` : '—'}</p>
          </div>
          <div className="rounded-lg border border-slate-700 bg-slate-900/50 p-2">
            <p className="text-[9px] text-slate-500">TOF</p>
            <p className="mt-0.5 text-sm font-bold text-blue-400">{featuredScpi ? `${featuredScpi.tof}%` : '—'}</p>
          </div>
        </div>
      </ToolCard>

      <ToolCard {...cardProps} type="trend" className={`${CARD_BASE} p-5`}>
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-emerald-400">
              <ToolIcon type="trend" />
              <p className="text-sm font-bold text-white">Évolution & signaux</p>
            </div>
            <p className="mt-1 text-[10px] text-slate-400">Visualisez les indicateurs trimestre après trimestre.</p>
          </div>
          <span className={`${isSection ? 'shrink-0 whitespace-nowrap ' : ''}rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-[9px] font-bold text-amber-300`}>À surveiller</span>
        </div>
        <div className="mt-3 flex gap-1.5 text-[9px] font-semibold">
          <span className="rounded-lg bg-emerald-600 px-2 py-1 text-white">TOF</span>
          <span className="rounded-lg bg-slate-700 px-2 py-1 text-slate-300">Prix</span>
          <span className="rounded-lg bg-slate-700 px-2 py-1 text-slate-300">Dette</span>
          <span className="rounded-lg bg-slate-700 px-2 py-1 text-slate-300">Liquidité</span>
        </div>
        <MiniTrend />
      </ToolCard>

      <ToolCard {...cardProps} type="simulation" className={`${CARD_BASE} p-5`}>
        <div className="flex items-center gap-2 text-orange-400">
          <ToolIcon type="simulation" />
          <p className="text-sm font-bold text-white">Simulateurs</p>
        </div>
        <p className="mt-1 text-[10px] leading-relaxed text-slate-400">Testez votre projet avec les outils MaximusSCPI.</p>
        <div className="mt-4 space-y-2.5">
          {['Montant investi', 'Durée', 'Hypothèses fiscales'].map((label, index) => (
            <div key={label} className="rounded-lg border border-slate-700 bg-slate-900/50 px-3 py-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[9px] text-slate-400">{label}</span>
                <span className={`h-1.5 rounded-full ${index === 0 ? 'w-14 bg-emerald-500' : index === 1 ? 'w-10 bg-blue-500' : 'w-12 bg-orange-500'}`} />
              </div>
            </div>
          ))}
        </div>
        {!isSection && (
          <a href="/simulateurs/" className="mt-4 inline-flex text-[10px] font-semibold text-emerald-400 hover:text-emerald-300">
            Voir les simulateurs →
          </a>
        )}
      </ToolCard>
    </div>
  );
};

export default HomeToolsShowcase;
