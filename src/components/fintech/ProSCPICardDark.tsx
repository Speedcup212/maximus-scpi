import React, { useState } from 'react';
import { ChevronDown, ChevronUp, TrendingUp, Building2, Plus, Check, BarChart3, Heart, Home, ShoppingCart, Package, Building, Briefcase, TreePine, Sparkles, Star } from 'lucide-react';
import { SCPIExtended } from '../../data/scpiDataExtended';
import PgaIndicator from '../PgaIndicator';
import { TMIValue, isEuropeanSCPI, shouldOptimizeForTax } from '../../utils/taxOptimization';
import { scoreToStars } from '../../utils/scoreToStars';

import { subscriptionPriceDisplay, isPrimaryMarketClosed, CLOSED_SUBSCRIPTION_TOOLTIP } from '../../utils/primaryMarket';
interface SCPICardDarkProps {
  scpi: SCPIExtended;
  score?: number | null;
  isSelected: boolean;
  onToggleSelect: () => void;
  onAnalyze: () => void;
  userTmi?: TMIValue;
  onGuidedJourneyClick?: () => void;
  isFavorite?: boolean;
  onToggleFavorite?: () => void;
}

const SCPICardDark: React.FC<SCPICardDarkProps> = ({ scpi, score = null, isSelected, onToggleSelect, onAnalyze, userTmi = null, onGuidedJourneyClick, isFavorite = false, onToggleFavorite }) => {
  const [isExpanded, setIsExpanded] = useState(false);

  const partial = scpi.maximusPublicationStatus === 'published_with_reserves';
  // #510 : souscription fermée -> non sélectionnable pour une souscription simulée.
  const subscriptionClosed = isPrimaryMarketClosed(scpi);
  const selectionBlocked = partial || subscriptionClosed;
  const isEuropean = isEuropeanSCPI(scpi);
  const showTaxOptimization = shouldOptimizeForTax(userTmi) && isEuropean;

  const getSectorIcon = (sectorName: string) => {
    const name = sectorName.toLowerCase();
    if (name.includes('santé') || name.includes('ehpad')) return Heart;
    if (name.includes('résidentiel') || name.includes('habitation')) return Home;
    if (name.includes('commerce') || name.includes('retail')) return ShoppingCart;
    if (name.includes('logistique') || name.includes('entrepôt')) return Package;
    if (name.includes('bureau')) return Briefcase;
    if (name.includes('hôtel') || name.includes('tourisme')) return Building;
    if (name.includes('éducation') || name.includes('école')) return Building2;
    return TreePine;
  };

  const getSectorColor = (sectorName: string) => {
    const name = sectorName.toLowerCase();
    if (name.includes('santé') || name.includes('ehpad')) return {
      bg: 'bg-pink-500/10',
      text: 'text-pink-400',
      border: 'border-pink-500/30',
      icon: 'text-pink-400'
    };
    if (name.includes('résidentiel') || name.includes('habitation')) return {
      bg: 'bg-green-500/10',
      text: 'text-green-400',
      border: 'border-green-500/30',
      icon: 'text-green-400'
    };
    if (name.includes('commerce') || name.includes('retail')) return {
      bg: 'bg-orange-500/10',
      text: 'text-orange-400',
      border: 'border-orange-500/30',
      icon: 'text-orange-400'
    };
    if (name.includes('logistique') || name.includes('entrepôt')) return {
      bg: 'bg-amber-500/10',
      text: 'text-amber-400',
      border: 'border-amber-500/30',
      icon: 'text-amber-400'
    };
    if (name.includes('bureau')) return {
      bg: 'bg-blue-500/10',
      text: 'text-blue-400',
      border: 'border-blue-500/30',
      icon: 'text-blue-400'
    };
    if (name.includes('hôtel') || name.includes('tourisme')) return {
      bg: 'bg-purple-500/10',
      text: 'text-purple-400',
      border: 'border-purple-500/30',
      icon: 'text-purple-400'
    };
    return {
      bg: 'bg-slate-500/10',
      text: 'text-slate-400',
      border: 'border-slate-500/30',
      icon: 'text-slate-400'
    };
  };

  const getCategoryColor = (category: string) => {
    const colors: Record<string, string> = {
      'Diversifiée': 'bg-blue-500/20 text-blue-400 border-blue-500/30',
      'Résidentiel': 'bg-green-500/20 text-green-400 border-green-500/30',
      'Santé': 'bg-pink-500/20 text-pink-400 border-pink-500/30',
      'Bureaux': 'bg-blue-500/20 text-blue-400 border-blue-500/30',
      'Européenne': 'bg-yellow-500/20 text-yellow-400 border-yellow-500/30',
      'Logistique': 'bg-amber-500/20 text-amber-400 border-amber-500/30'
    };
    return colors[category] || 'bg-slate-500/20 text-slate-400 border-slate-500/30';
  };

  // Sort sectors once by value (descending)
  const sortedSectors = scpi.sectors && scpi.sectors.length > 0
    ? [...scpi.sectors].sort((a, b) => b.value - a.value)
    : [];

  // Get top 3 sectors
  const topSectors = sortedSectors.slice(0, 3);

  // Get main sector (highest percentage)
  const mainSector = sortedSectors.length > 0 ? sortedSectors[0] : null;

  // Couleur de fond du taux de distribution :
  // - Vert (emerald) pour les SCPI France
  // - Bleu pour les SCPI européennes
  const yieldBackgroundClass = isEuropean
    ? 'bg-gradient-to-br from-blue-700 to-blue-500'
    : 'bg-gradient-to-br from-emerald-600 to-emerald-500';

  return (
    <div
      className={`bg-slate-800 rounded-2xl overflow-hidden transition-all duration-300 border-2 ${
        isSelected ? 'border-orange-500 shadow-xl shadow-orange-500/20' : 'border-slate-700 hover:border-slate-600'
      }`}
    >
      {/* Header - Compact */}
      <div className={`p-3 border-b transition-colors ${
        isSelected ? 'bg-orange-500/10 border-orange-500/30' : 'bg-slate-900/50 border-slate-700'
      }`}>
        <div className="flex items-start justify-between gap-2 mb-2">
          <div className="flex items-center gap-2 flex-1">
            <div className="w-10 h-10 rounded-lg bg-slate-700 flex items-center justify-center">
              <Building2 className="w-5 h-5 text-emerald-400" />
            </div>
            <div>
              <h3 className="text-base font-bold text-white leading-tight">{scpi.name}</h3>
              <p className="text-xs text-slate-400">{scpi.managementCompany}</p>
              {partial && <p data-testid="scpi-fintech-pro-caveat" className="text-xs text-slate-400">Bulletin {scpi.dataPeriod || 'période non renseignée'}</p>}
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {onToggleFavorite && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleFavorite();
                }}
                className={`p-1.5 rounded-lg transition-colors ${
                  isFavorite
                    ? 'bg-amber-500/20 text-amber-400 hover:bg-amber-500/30'
                    : 'text-slate-500 hover:text-amber-400 hover:bg-slate-700'
                }`}
                title={isFavorite ? 'Retirer des préférées' : 'Ajouter aux préférées'}
              >
                <Star className={`w-4 h-4 ${isFavorite ? 'fill-amber-400' : ''}`} />
              </button>
            )}
          {isSelected && (
            <div className="flex items-center gap-1 px-2 py-1 bg-orange-500 text-white rounded-full text-xs font-bold">
              <Check className="w-3 h-3" />
              <span>Sélectionnée</span>
            </div>
          )}
          </div>
        </div>

        {/* Main Sector Badge & Tax Optimization Badge */}
        <div className="flex items-center gap-2 flex-wrap">
          {mainSector ? (
            <span className={`inline-block px-2 py-0.5 rounded-lg text-xs font-semibold border ${getSectorColor(mainSector.name).bg} ${getSectorColor(mainSector.name).text} ${getSectorColor(mainSector.name).border}`}>
              {mainSector.name} {mainSector.value.toFixed(0)}%
            </span>
          ) : (
            <span className={`inline-block px-2 py-0.5 rounded-lg text-xs font-semibold border ${getCategoryColor(scpi.category)}`}>
              {scpi.category}
            </span>
          )}
          {showTaxOptimization && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-xs font-bold bg-amber-500/20 text-amber-400 border border-amber-500/30">
              <Sparkles className="w-3 h-3" />
              Optimisé TMI {userTmi}%+
            </span>
          )}
        </div>
      </div>

      {/* Hero Yield - Compact */}
      <div className={`${yieldBackgroundClass} p-4 text-white`}>
        <div className="flex items-center justify-between">
          <div className="flex-1">
            <p className="text-xs font-medium text-emerald-100 uppercase tracking-wide mb-0.5">
              Taux de distribution brut
            </p>
            <div className="flex items-baseline gap-2 flex-wrap">
              <p className="text-4xl font-bold">{scpi.yield.toFixed(2)}%</p>
              <PgaIndicator scpi={scpi} light className="block mt-1" />
            </div>
            {isExpanded && (
              <div className="mt-2 pt-2 border-t border-emerald-400/20">
                <p className="text-[10px] text-emerald-100/80 leading-tight">
                  Taux brut avant fiscalité – la fiscalité dépend de la situation personnelle de l'investisseur.
                </p>
              </div>
            )}
          </div>
          <TrendingUp className="w-12 h-12 text-emerald-200 opacity-40" />
        </div>
      </div>

      {/* Primary Metrics - Compact */}
      <div className="p-3 grid grid-cols-2 gap-3 bg-slate-900/30">
        <div>
          <p className="text-xs text-slate-400 mb-0.5">Prix de la part</p>
          <p className="text-lg font-bold text-white">{subscriptionPriceDisplay(scpi, (v) => `${v}€`)}</p>
        </div>
        <div>
          <p className="text-xs text-slate-400 mb-0.5">Investissement min.</p>
          <p className="text-lg font-bold text-white">{scpi.minInvestment.toLocaleString('fr-FR')}€</p>
        </div>
        <div className="col-span-2">
          <p className="text-xs text-slate-400 mb-0.5">Note MaximusSCPI</p>
          <div className="flex items-center gap-2">
            {[1, 2, 3, 4, 5].map(star => {
              const stars = scoreToStars(score);
              const filled = stars != null && star <= stars;
              return (
                <Star key={star} className={`w-4 h-4 ${filled ? 'fill-yellow-400 text-yellow-400' : 'text-slate-600'}`} />
              );
            })}
            <span className="text-sm font-bold text-white ml-1">
              {score != null ? `${Math.round(score)}/100` : 'N/A'}
            </span>
          </div>
        </div>
      </div>

      {/* Expandable Section */}
      {isExpanded && (
        <div className="p-3 bg-slate-900/50 border-t border-slate-700 space-y-3">
          {/* Top Sectors - Moved from header */}
          <div className="bg-slate-800 rounded-lg p-3 border border-slate-700">
            <p className="text-xs font-semibold text-slate-400 uppercase tracking-wide mb-2">
              Secteurs Principaux
            </p>
            <div className="space-y-1.5">
              {topSectors.map((sector) => {
                const Icon = getSectorIcon(sector.name);
                const colors = getSectorColor(sector.name);
                return (
                  <div
                    key={sector.name}
                    className={`flex items-center gap-2 px-2 py-1.5 rounded-lg border ${colors.bg} ${colors.border}`}
                  >
                    <Icon className={`w-4 h-4 ${colors.icon} flex-shrink-0`} />
                    <div className="flex-1 min-w-0">
                      <span className={`text-xs font-medium ${colors.text}`}>
                        {sector.name}
                      </span>
                    </div>
                    <span className={`text-xs font-bold ${colors.text}`}>
                      {sector.value.toFixed(0)}%
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="bg-slate-800 rounded-lg p-2.5 border border-slate-700">
              <p className="text-xs text-slate-400 mb-0.5">Taux d'occupation</p>
              <p className="text-base font-bold text-white">{scpi.tof}%</p>
            </div>
            <div className="bg-slate-800 rounded-lg p-2.5 border border-slate-700">
              <p className="text-xs text-slate-400 mb-0.5">Capitalisation</p>
              <p className="text-base font-bold text-white">{scpi.capitalization}</p>
            </div>
          </div>

          {/* All Sectors List */}
          {sortedSectors.length > 3 && (
            <div className="bg-slate-800 rounded-lg p-3 border border-slate-700">
              <p className="text-xs font-semibold text-slate-400 mb-2 uppercase tracking-wide">
                Tous les Secteurs
              </p>
              <div className="space-y-1">
                {sortedSectors
                  .map((sector) => {
                    const Icon = getSectorIcon(sector.name);
                    const colors = getSectorColor(sector.name);
                    return (
                      <div
                        key={sector.name}
                        className="flex items-center justify-between py-1"
                      >
                        <div className="flex items-center gap-2">
                          <Icon className={`w-3.5 h-3.5 ${colors.icon}`} />
                          <span className="text-xs text-slate-300">
                            {sector.name}
                          </span>
                        </div>
                        <span className={`text-xs font-bold ${colors.text}`}>
                          {sector.value.toFixed(1)}%
                        </span>
                      </div>
                    );
                  })}
              </div>
            </div>
          )}

          {/* Strategy */}
          <div className="bg-slate-800 rounded-lg p-3 border border-slate-700">
            <p className="text-xs font-semibold text-slate-400 mb-2">Stratégie</p>
            <p className="text-sm text-slate-300 leading-relaxed">{scpi.strategy}</p>
          </div>
        </div>
      )}

      {/* Expand Button - Compact */}
      <button
        onClick={() => setIsExpanded(!isExpanded)}
        className="w-full py-2 px-3 flex items-center justify-center gap-2 text-xs font-medium text-slate-300 hover:bg-slate-700/50 transition-colors border-t border-slate-700"
      >
        {isExpanded ? (
          <>
            <span>Voir moins</span>
            <ChevronUp className="w-3.5 h-3.5" />
          </>
        ) : (
          <>
            <span>Voir plus de détails</span>
            <ChevronDown className="w-3.5 h-3.5" />
          </>
        )}
      </button>

      {/* Action Buttons - Compact */}
      <div className="p-3 space-y-2 bg-slate-900/30">
        <div className="grid grid-cols-2 gap-2">
          <button
            onClick={selectionBlocked ? undefined : onToggleSelect}
            disabled={selectionBlocked}
            title={subscriptionClosed ? CLOSED_SUBSCRIPTION_TOOLTIP : undefined}
            className={`py-2.5 px-3 rounded-xl font-bold text-sm transition-all flex items-center justify-center gap-2 ${
              isSelected
                ? 'bg-amber-500 hover:bg-amber-600 text-white shadow-lg shadow-amber-500/30'
                : 'bg-amber-500 hover:bg-amber-600 text-white shadow-lg shadow-amber-500/20'
            } active:scale-95`}
          >
            {isSelected ? (
              <>
                <Check className="w-4 h-4" />
                <span>Sélectionnée</span>
              </>
            ) : (
              <>
                <Plus className="w-4 h-4" />
                <span>{subscriptionClosed ? 'Souscription fermée' : 'Ajouter à ma sélection'}</span>
              </>
            )}
          </button>

          <button
            onClick={onAnalyze}
            className="py-2.5 px-3 bg-slate-700 hover:bg-slate-600 border border-slate-600 hover:border-slate-500 text-white rounded-xl font-semibold text-sm transition-all flex items-center justify-center gap-2 active:scale-95"
          >
            <BarChart3 className="w-4 h-4" />
            <span>Voir la fiche</span>
          </button>
        </div>
        
        {/* Lien vers parcours guidé */}
        {onGuidedJourneyClick && (
          <button
            onClick={onGuidedJourneyClick}
            className="w-full py-2 px-3 text-xs font-medium text-emerald-400 hover:text-emerald-300 hover:bg-emerald-500/10 rounded-lg transition-all flex items-center justify-center gap-1.5 border border-emerald-500/20 hover:border-emerald-500/40"
          >
            <span>👉</span>
            <span>Je préfère être guidé</span>
          </button>
        )}
      </div>
    </div>
  );
};

export default SCPICardDark;
