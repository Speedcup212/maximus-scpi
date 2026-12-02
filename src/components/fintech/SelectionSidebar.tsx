import React, { useState, useMemo, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { TrendingUp, ArrowRight, Trash2, X, PieChart, Star, Award, DollarSign, BarChart3, Sliders, Info, ChevronDown } from 'lucide-react';
import { SCPIExtended } from '../../data/scpiDataExtended';
import { getScpiDiscountPremium, getScpiDiscountPremiumClass } from '../../utils/scpiDiscountPremium';
import { normalizeGeoLabel } from '../../utils/geoNormalization';
import LoadingSpinner from '../LoadingSpinner';
import { PieChart as RechartsPie, Pie, Cell, ResponsiveContainer, Tooltip, BarChart, Bar, XAxis, YAxis, CartesianGrid, Legend, RadarChart, PolarGrid, PolarAngleAxis, PolarRadiusAxis, Radar, Text as RechartsText } from 'recharts';
import ZScoreBar from '../ZScoreBar';
import { resolveRadarTickLayout } from '../../utils/radarTickLayout';
import type { BaseTickContentProps } from 'recharts';
import { getInvestorProfile } from '../../utils/investorProfile';
import { getZScoreAttention } from '../../utils/zScoreAttention';
import { isVeryWellDiversified } from '../../config/diversificationDoctrine';
import { computePortfolioDiversificationScore } from '../../utils/portfolioDiversificationScore';
import { CALENDLY_URL } from '../../config/calendly';
import EricAvatar from '../EricAvatar';
import { subscribableShares, subscriptionPriceDisplay } from '../../utils/primaryMarket';

interface SelectionSidebarProps {
  selectedScpis: SCPIExtended[];
  onRemove: (scpi: SCPIExtended) => void;
  onClear: () => void;
  onVisualize: () => void;
  zScoreVariant?: 'full' | 'compact';
  /** Ouverture pilotée par le parent (ex. barre mobile « Voir ma sélection »). */
  resultOpen?: boolean;
  onResultOpenChange?: (open: boolean) => void;
}

const GRADIENT_IDS = {
  sectors: ['gradBlue', 'gradTeal', 'gradOrange', 'gradPink', 'gradPurple', 'gradCyan', 'gradLime', 'gradRed'],
  geography: ['gradBlue2', 'gradTeal2', 'gradOrange2', 'gradPink2', 'gradPurple2', 'gradCyan2', 'gradLime2', 'gradRed2']
};

const LEGEND_COLORS = {
  sectors: ['#2563eb', '#059669', '#d97706', '#db2777', '#7c3aed', '#0891b2', '#65a30d', '#ea580c'],
  geography: ['#2563eb', '#059669', '#d97706', '#db2777', '#7c3aed', '#0891b2', '#65a30d', '#ea580c']
};

const getCategoryColor = (category: string) => {
  const colors: Record<string, string> = {
    'Diversifiée': 'bg-blue-500/20 text-blue-400 border-blue-500/30',
    'Résidentiel': 'bg-green-500/20 text-green-400 border-green-500/30',
    'Santé': 'bg-pink-500/20 text-pink-400 border-pink-500/30',
    'Bureaux': 'bg-blue-500/20 text-blue-400 border-blue-500/30',
    'Européenne': 'bg-yellow-500/20 text-yellow-400 border-yellow-500/30',
    'Logistique': 'bg-amber-500/20 text-amber-400 border-amber-500/30',
  };
  return colors[category] || 'bg-slate-500/20 text-slate-400 border-slate-500/30';
};


const CustomTooltip = ({ active, payload }: any) => {
  if (active && payload && payload.length) {
    const cleanName = (name: string): string => {
      return name.replace(/^[\s,\.]+/, '').trim();
    };
    return (
      <div className="bg-slate-800 px-4 py-2 rounded-lg border border-slate-600 shadow-xl">
        <p className="text-white font-semibold text-sm">{cleanName(payload[0].name)}</p>
        <p className="text-emerald-400 font-bold text-lg">{payload[0].value}%</p>
      </div>
    );
  }
  return null;
};

const SelectionSidebar: React.FC<SelectionSidebarProps> = ({
  selectedScpis,
  onRemove,
  onClear,
  onVisualize,
  zScoreVariant = 'full',
  resultOpen,
  onResultOpenChange
}) => {
  const [internalResultOpen, setInternalResultOpen] = useState(false);
  const [radarSize, setRadarSize] = useState({ width: 0, height: 0 });
  const isResultOpen = resultOpen ?? internalResultOpen;
  const setIsResultOpen = onResultOpenChange ?? setInternalResultOpen;
  const [expandedScpiIds, setExpandedScpiIds] = useState<Set<number>>(new Set());

  const toggleExpandScpi = (id: number) => {
    setExpandedScpiIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // Mode d'investissement : Comptant / Crédit / Démembrement
  const [investmentMode, setInvestmentMode] = useState<'cash' | 'credit' | 'demembrement'>('cash');
  
  // États pour le montant et les pourcentages modulables
  const [totalAmount, setTotalAmount] = useState(100000);
  const [scpiPercentages, setScpiPercentages] = useState<Record<string, number>>({});
  
  // Paramètres du mode Crédit
  const [creditApport, setCreditApport] = useState(0);
  const [creditDurationYears, setCreditDurationYears] = useState(20);
  const [creditRate, setCreditRate] = useState(3.5); // Taux nominal annuel %
  const [insuranceRate, setInsuranceRate] = useState(0.3); // Taux d'assurance annuel %
  const [creditDeferred, setCreditDeferred] = useState<'none' | 'partial' | 'total'>('none');
  const [creditDeferredMonths, setCreditDeferredMonths] = useState(0); // Durée de différé en mois (0 = aucun)
  
  // États temporaires pour la saisie libre des taux
  const [creditRateInput, setCreditRateInput] = useState<string>('');
  const [insuranceRateInput, setInsuranceRateInput] = useState<string>('');
  
  // Paramètres du mode Démembrement
  const [demembrementType, setDemembrementType] = useState<'nue-propriete' | 'usufruit'>('nue-propriete');
  const [demembrementCleNp, setDemembrementCleNp] = useState(65); // % de nue-propriété
  const [demembrementDurationYears, setDemembrementDurationYears] = useState(10);
  const [demembrementRevalo, setDemembrementRevalo] = useState(1.0); // % de revalorisation annuelle

  const investorProfileLabel = useMemo(() => getInvestorProfile(), []);
  
  // Initialiser les pourcentages à parts égales
  useEffect(() => {
    if (selectedScpis.length > 0) {
      const equalPercentage = 100 / selectedScpis.length;
      const initialPercentages: Record<string, number> = {};
      selectedScpis.forEach(scpi => {
        initialPercentages[scpi.id] = equalPercentage;
      });
      setScpiPercentages(initialPercentages);
    }
  }, [selectedScpis]);
  
  // Calculer les montants par SCPI et la performance financière
  const portfolioAnalysis = useMemo(() => {
    if (selectedScpis.length === 0) return null;
    
    const scpiData = selectedScpis.map(scpi => {
      const percentage = scpiPercentages[scpi.id] || 0;
      const amount = (totalAmount * percentage) / 100;
      const annualIncome = (amount * scpi.yield) / 100;
      const monthlyIncome = annualIncome / 12;
      
      return {
        id: scpi.id,
        name: scpi.name,
        percentage,
        amount,
        yield: scpi.yield,
        annualIncome,
        monthlyIncome,
        price: scpi.price,
        minInvestment: scpi.minInvestment,
        parts: subscribableShares(scpi, amount)
      };
    });
    
    const totalPercentage = Object.values(scpiPercentages).reduce((sum, p) => sum + p, 0);
    const weightedYield = scpiData.reduce((sum, item) => sum + (item.yield * item.percentage / 100), 0);
    const totalAnnualIncome = scpiData.reduce((sum, item) => sum + item.annualIncome, 0);
    const totalMonthlyIncome = totalAnnualIncome / 12;
    
    return {
      scpiData,
      totalAmount,
      totalPercentage,
      weightedYield,
      totalAnnualIncome,
      totalMonthlyIncome
    };
  }, [selectedScpis, scpiPercentages, totalAmount]);
  
  // Calculs spécifiques au mode Crédit
  const creditMetrics = useMemo(() => {
    if (!portfolioAnalysis || investmentMode !== 'credit') {
      return null;
    }

    const financedAmount = Math.max(0, portfolioAnalysis.totalAmount - creditApport);
    const years = Math.max(1, creditDurationYears);
    const n = years * 12;
    const monthlyRate = creditRate > 0 ? (creditRate / 100) / 12 : 0;
    const monthlyInsuranceRate = (insuranceRate / 100) / 12;

    // Mensualité de crédit (hors assurance) – formule d'emprunt classique
    let monthlyCreditPayment = 0;
    if (monthlyRate > 0 && financedAmount > 0) {
      const factor = Math.pow(1 + monthlyRate, -n);
      monthlyCreditPayment = (financedAmount * monthlyRate) / (1 - factor);
    } else if (financedAmount > 0) {
      monthlyCreditPayment = financedAmount / n;
    }

    const monthlyInsurance = financedAmount * monthlyInsuranceRate;
    const monthlyTotal = monthlyCreditPayment + monthlyInsurance;

    const monthlyScpiIncome = portfolioAnalysis.totalMonthlyIncome;
    const monthlyEffort = monthlyTotal - monthlyScpiIncome;
    const monthlyCashflow = monthlyScpiIncome - monthlyTotal;

    // Calcul du coût mensuel du différé
    const monthlyInterest = financedAmount * monthlyRate; // Intérêts mensuels
    const monthlyDeferredCost = creditDeferred === 'partial' 
      ? monthlyInterest + monthlyInsurance // Différé partiel : on paie intérêts + assurance
      : creditDeferred === 'total'
      ? monthlyInsurance // Différé total : on paie seulement l'assurance (intérêts capitalisés)
      : 0; // Pas de différé

    // Approche pédagogique : approximation de la part de capital remboursé la 1ère année
    const annualInterestApprox = financedAmount * (creditRate / 100);
    const annualCreditPaid = monthlyCreditPayment * 12;
    const annualPrincipalRepaid = Math.max(0, annualCreditPaid - annualInterestApprox);
    const annualCashflow = monthlyCashflow * 12;
    const equity = Math.max(creditApport, 0.0001); // éviter division par 0
    const realReturnOnEquity = ((annualCashflow + annualPrincipalRepaid) / equity) * 100;

    return {
      financedAmount,
      monthlyCreditPayment,
      monthlyInsurance,
      monthlyTotal,
      monthlyScpiIncome,
      monthlyEffort,
      monthlyCashflow,
      monthlyDeferredCost,
      annualPrincipalRepaid,
      realReturnOnEquity
    };
  }, [
    portfolioAnalysis,
    investmentMode,
    creditApport,
    creditDurationYears,
    creditRate,
    insuranceRate,
    creditDeferred
  ]);

  // Calculs spécifiques au mode Démembrement
  const demembrementMetrics = useMemo(() => {
    if (!portfolioAnalysis || investmentMode !== 'demembrement') {
      return null;
    }

    const cleNp = Math.max(10, Math.min(90, demembrementCleNp));
    const cleUs = 100 - cleNp;
    const duree = Math.max(1, demembrementDurationYears);
    const revalo = demembrementRevalo / 100;

    const fullPropertyValueToday = portfolioAnalysis.totalAmount;
    const priceNuePro = (fullPropertyValueToday * cleNp) / 100;
    const priceUsufruit = (fullPropertyValueToday * cleUs) / 100;

    const futureFullPropertyValue =
      fullPropertyValueToday * Math.pow(1 + revalo, duree);

    const annualGrossIncome = portfolioAnalysis.totalAnnualIncome;
    // Version pédagogique : pas d'indexation fine des revenus
    const totalIncomeUsufruit = annualGrossIncome * duree;

    const rendementImpliciteNp =
      priceNuePro > 0
        ? (Math.pow(futureFullPropertyValue / priceNuePro, 1 / duree) - 1) * 100
        : 0;

    const rendementGlobalUsufruit =
      priceUsufruit > 0
        ? ((totalIncomeUsufruit / priceUsufruit) / duree) * 100
        : 0;

    return {
      cleNp,
      cleUs,
      duree,
      fullPropertyValueToday,
      priceNuePro,
      priceUsufruit,
      futureFullPropertyValue,
      totalIncomeUsufruit,
      rendementImpliciteNp,
      rendementGlobalUsufruit
    };
  }, [
    portfolioAnalysis,
    investmentMode,
    demembrementCleNp,
    demembrementDurationYears,
    demembrementRevalo
  ]);
  
  // Fonction pour ajuster un pourcentage
  const updatePercentage = (scpiId: string, newPercentage: number) => {
    const clamped = Math.max(0, Math.min(100, newPercentage));
    setScpiPercentages(prev => ({
      ...prev,
      [scpiId]: clamped
    }));
  };
  
  // Normaliser les pourcentages pour qu'ils totalisent 100%
  const normalizePercentages = () => {
    const total = Object.values(scpiPercentages).reduce((sum, p) => sum + p, 0);
    if (total === 0) return;
    
    const normalized: Record<string, number> = {};
    Object.keys(scpiPercentages).forEach(scpiId => {
      normalized[scpiId] = (scpiPercentages[scpiId] / total) * 100;
    });
    setScpiPercentages(normalized);
  };
  if (selectedScpis.length === 0) {
    return (
      <div className="hidden lg:block w-full bg-slate-800 border-l border-slate-700 p-3">
        <div className="sticky top-24">
          <div className="text-center py-12">
            <div className="w-20 h-20 rounded-full bg-slate-700 mx-auto mb-4 flex items-center justify-center">
              <TrendingUp className="w-10 h-10 text-slate-500" />
            </div>
            <h3 className="text-lg font-bold text-white mb-2">
              Votre Sélection
            </h3>
            <p className="text-sm text-slate-400">
              Cliquez sur <span className="text-amber-500 font-semibold">Ajouter</span> pour intégrer une SCPI à votre portefeuille.
            </p>
          </div>
        </div>
      </div>
    );
  }

  const avgYield = selectedScpis.reduce((sum, s) => sum + s.yield, 0) / selectedScpis.length;
  const minInvestment = selectedScpis.reduce((sum, s) => sum + s.minInvestment, 0);

  // Fonction pour nettoyer les noms (retirer les virgules et points au début)
  const cleanName = (name: string): string => {
    return name.replace(/^[\s,\.]+/, '').trim();
  };

  // Fonction pour normaliser les noms de secteurs (regrouper les variantes)
  const normalizeSectorName = (name: string): string => {
    const cleaned = cleanName(name);
    const lower = cleaned.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''); // Normaliser les accents
    
    // Règles de normalisation par ordre de priorité
    // Hôtellerie / Tourisme / Loisirs
    if (lower.includes('hotel') || lower.includes('hotellerie') || 
        lower.includes('tourisme') || lower.includes('loisir') || 
        lower.includes('seminaire') || lower.includes('séminaire')) {
      return 'Hôtels, tourisme, loisirs';
    }
    
    // Santé & Éducation
    if ((lower.includes('sante') || lower.includes('santé')) && 
        (lower.includes('education') || lower.includes('éducation') || lower.includes('enseignement'))) {
      return 'Santé et éducation';
    }
    if (lower.includes('sante') || lower.includes('santé')) {
      // Si c'est juste "Santé", on garde tel quel ou on regroupe selon le contexte
      // Pour l'instant, on regroupe avec "Santé et éducation" si on trouve aussi "éducation" ailleurs
      return 'Santé et éducation';
    }
    if (lower.includes('education') || lower.includes('éducation') || lower.includes('enseignement')) {
      return 'Santé et éducation';
    }
    
    // Logistique
    if (lower.includes('logistique') || lower.includes('entrepot') || 
        lower.includes('entrepôt') || lower.includes('activite') || 
        lower.includes('activité') || lower.includes('transport')) {
      return 'Logistique et locaux d\'activités';
    }
    
    // Commerces
    if (lower.includes('commerce')) {
      return 'Commerces';
    }
    
    // Bureaux
    if (lower.includes('bureau') && !lower.includes('commerce')) {
      return 'Bureaux';
    }
    
    // Résidentiel
    if (lower.includes('residentiel') || lower.includes('résidentiel') || 
        lower.includes('logement') || lower.includes('habitation')) {
      return 'Résidentiel';
    }
    
    // Si pas de correspondance, retourner le nom nettoyé avec première lettre en majuscule
    return cleaned.charAt(0).toUpperCase() + cleaned.slice(1).toLowerCase();
  };

  // Liste des termes géographiques à exclure de la répartition sectorielle
  const geoKeywords = ['france', 'paris', 'région', 'europe', 'espagne', 'allemagne', 'italie',
    'royaume', 'pays', 'belgique', 'portugal', 'étranger', 'international', 'idf', 'ile-de-france',
    'atlantique', 'parisienne', 'dorsale', 'métropol', 'irlande', 'pologne', 'uk', 'pays-bas',
    'netherlands', 'hollande', 'suisse', 'luxembourg', 'autriche', 'grèce', 'danemark', 'suède',
    'norvège', 'finlande', 'tchéquie', 'hongrie', 'roumanie', 'bulgarie', 'croatie', 'slovénie'];

  const isGeographicName = (name: string): boolean => {
    const lowerName = name.toLowerCase();
    return geoKeywords.some(keyword => lowerName.includes(keyword));
  };

  const normalizeGeographyName = (name: string): { key: string; label: string } => {
    const cleaned = cleanName(name);
    const normalized = cleaned
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();

    const toKey = (value: string) =>
      value
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '')
        .trim();

    if (!normalized) {
      return { key: '', label: '' };
    }

    const exactMap: Record<string, string> = {
      'france': 'France',
      'idf': 'France',
      'ile de france': 'France',
      'paris': 'France',
      'region': 'France',
      'regions': 'France',
      'europe': 'Europe',
      'ue': 'Europe',
      'union europeenne': 'Europe',
      'zone euro': 'Europe',
      'international': 'International',
      'autres': 'Autres',
      'royaume uni': 'Royaume-Uni',
      'uk': 'Royaume-Uni',
      'angleterre': 'Royaume-Uni',
      'etats unis': 'États-Unis',
      'usa': 'États-Unis',
      'us': 'États-Unis',
      'pays bas': 'Pays-Bas',
      'hollande': 'Pays-Bas',
      'espagne': 'Espagne',
      'italie': 'Italie',
      'portugal': 'Portugal',
      'allemagne': 'Allemagne',
      'belgique': 'Belgique',
      'irlande': 'Irlande',
      'autriche': 'Autriche',
      'luxembourg': 'Luxembourg',
      'pologne': 'Pologne',
      'tchequie': 'Tchéquie',
      'tcheque': 'Tchéquie',
      'suisse': 'Suisse',
      'suede': 'Suède',
      'norvege': 'Norvège',
      'finlande': 'Finlande',
      'danemark': 'Danemark',
      'grece': 'Grèce'
    };

    if (exactMap[normalized]) {
      const label = exactMap[normalized];
      return { key: toKey(label), label };
    }

    if (normalized.includes('ile de france') || normalized.includes('paris') || normalized.includes('region')) {
      return { key: 'france', label: 'France' };
    }

    if (normalized.includes('france')) {
      return { key: 'france', label: 'France' };
    }

    if (normalized.includes('europe')) {
      return { key: 'europe', label: 'Europe' };
    }

    if (normalized.includes('international')) {
      return { key: 'international', label: 'International' };
    }

    const geoNorm = normalizeGeoLabel(cleaned);
    if (geoNorm) return geoNorm;

    return { key: toKey(cleaned), label: cleaned };
  };

  // Calcul des répartitions agrégées du portefeuille (sans doublons)
  const calculateAggregatedSectors = () => {
    const sectorMap: Record<string, number> = {};
    const weightPerScpi = 100 / selectedScpis.length; // Répartition égale par défaut

    selectedScpis.forEach(scpi => {
      if (scpi.sectors && scpi.sectors.length > 0) {
        scpi.sectors.forEach(sector => {
          // Exclure les noms géographiques de la répartition sectorielle
          if (isGeographicName(sector.name)) return;
          
          const normalizedName = normalizeSectorName(sector.name);
          if (!sectorMap[normalizedName]) {
            sectorMap[normalizedName] = 0;
          }
          // Pondérer par le poids de la SCPI dans le portefeuille
          sectorMap[normalizedName] += (sector.value * weightPerScpi) / 100;
        });
      }
    });

    return Object.entries(sectorMap)
      .map(([name, value]) => ({ name, value: Math.round(value * 10) / 10 }))
      .filter(item => item.value > 0)
      .sort((a, b) => b.value - a.value);
  };

  const calculateAggregatedGeography = () => {
    const geoMap: Record<string, { name: string; value: number }> = {};
    const weightPerScpi = 100 / selectedScpis.length; // Répartition égale par défaut

    selectedScpis.forEach(scpi => {
      if (scpi.geography && scpi.geography.length > 0) {
        scpi.geography.forEach(geo => {
          const normalizedGeo = normalizeGeographyName(geo.name);
          if (!normalizedGeo.key) return;
          if (!geoMap[normalizedGeo.key]) {
            geoMap[normalizedGeo.key] = { name: normalizedGeo.label, value: 0 };
          }
          // Pondérer par le poids de la SCPI dans le portefeuille
          geoMap[normalizedGeo.key].value += (geo.value * weightPerScpi) / 100;
        });
      }
    });

    return Object.values(geoMap)
      .map(item => ({ name: item.name, value: Math.round(item.value * 10) / 10 }))
      .filter(item => item.value > 0)
      .sort((a, b) => b.value - a.value);
  };

  const aggregatedSectors = calculateAggregatedSectors();
  const aggregatedGeography = calculateAggregatedGeography();

  // Score de diversification structurelle (calcul direct — pas de hook après return anticipé)
  const mgmtCompanies = new Set(selectedScpis.map(s => s.managementCompany).filter(Boolean));
  const diversificationResult = computePortfolioDiversificationScore({
    scpiCount: selectedScpis.length,
    sectorCount: aggregatedSectors.length,
    maxSectorWeight: aggregatedSectors.length > 0 ? aggregatedSectors[0].value : 0,
    geographyCount: aggregatedGeography.length,
    maxGeoWeight: aggregatedGeography.length > 0 ? aggregatedGeography[0].value : 0,
    managementCompanyCount: mgmtCompanies.size > 0 ? mgmtCompanies.size : undefined,
  });

  // Calcul de l'avis Maximusscpi sur la sélection
  const calculateMaximusAvis = () => {
    // Score de répartition sectorielle (0-5 étoiles)
    // Plus il y a de secteurs différents, mieux c'est (max 5 secteurs = 5 étoiles)
    const sectorDiversityScore = Math.min(aggregatedSectors.length / 1, 5);
    
    // Score de répartition géographique (0-5 étoiles)
    // Plus il y a de zones différentes, mieux c'est (max 5 zones = 5 étoiles)
    const geoDiversityScore = Math.min(aggregatedGeography.length / 1, 5);
    
    // Score de performance (0-5 étoiles basé sur le rendement moyen)
    // 3% = 2 étoiles, 4% = 3 étoiles, 5% = 4 étoiles, 6%+ = 5 étoiles
    let performanceScore = 0;
    if (avgYield >= 6) performanceScore = 5;
    else if (avgYield >= 5) performanceScore = 4;
    else if (avgYield >= 4) performanceScore = 3;
    else if (avgYield >= 3) performanceScore = 2;
    else performanceScore = 1;
    
    // Score de liquidité (0-5 étoiles) fondé sur des données de marché des parts,
    // jamais sur le TOF qui mesure l'occupation locative et non la liquidité.
    const liquidityScores = selectedScpis.map((s) => {
      if (s.hasWaitingShares === true) return 1;
      if (s.hasWaitingShares === false) {
        if (typeof s.collecteNetteTrimestre === 'number' && s.collecteNetteTrimestre < 0) return 3;
        return 4;
      }
      return 3; // information de marché non disponible : score neutre
    });
    const liquidityScore = liquidityScores.length > 0
      ? liquidityScores.reduce((sum, value) => sum + value, 0) / liquidityScores.length
      : 3;
    
    // Score de diversification (0-5 étoiles) — calcul structurel
    const diversificationScore = diversificationResult.stars;
    
    // Score de risque (0-5 étoiles, inversé : moins de risque = plus d'étoiles)
    // Basé sur la concentration : si un secteur représente >50%, risque plus élevé
    const maxSectorWeight = aggregatedSectors.length > 0 ? aggregatedSectors[0].value : 0;
    let riskScore = 5;
    if (maxSectorWeight > 60) riskScore = 2;
    else if (maxSectorWeight > 50) riskScore = 3;
    else if (maxSectorWeight > 40) riskScore = 4;
    else riskScore = 5;
    
    // Calcul de la note globale avec pondération
    // Pondération : Risque (1.3x), Liquidité (1.2x), Diversification (1.2x), autres (1.0x)
    const weightedSum = 
      sectorDiversityScore * 1.0 +
      geoDiversityScore * 1.0 +
      performanceScore * 1.0 +
      liquidityScore * 1.2 +  // Pondéré à 1.2x
      diversificationScore * 1.2 +  // Pondéré à 1.2x
      riskScore * 1.3;  // Pondéré à 1.3x
    
    const weightedMax = 5 * (1.0 + 1.0 + 1.0 + 1.2 + 1.2 + 1.3); // Somme des poids max
    const overall = Math.round((weightedSum / weightedMax) * 5);

    return {
      sectorDiversity: Math.round(sectorDiversityScore),
      geoDiversity: Math.round(geoDiversityScore),
      performance: performanceScore,
      liquidity: Math.round(liquidityScore),
      diversification: diversificationScore,
      risk: riskScore,
      overall: Math.max(1, Math.min(5, overall)) // Entre 1 et 5
    };
  };

  const maximusAvis = calculateMaximusAvis();
  const radarData = [
    { subject: 'Rendement', score: maximusAvis.performance * 20, fullMark: 100 },
    { subject: 'Liquidité', score: maximusAvis.liquidity * 20, fullMark: 100 },
    { subject: 'Diversif.', score: maximusAvis.diversification * 20, fullMark: 100 },
    { subject: 'Secteurs', score: maximusAvis.sectorDiversity * 20, fullMark: 100 },
    { subject: 'Géographie', score: maximusAvis.geoDiversity * 20, fullMark: 100 },
    { subject: 'Concentration', score: maximusAvis.risk * 20, fullMark: 100 },
  ].map(item => ({ ...item, label: `${item.subject} ${Math.round(item.score)}` }));
  const coherenceZScore = Number((maximusAvis.overall - 3).toFixed(2));

  // Analyse professionnelle CIF/CGP : Avantages et Inconvénients
  const analyzePortfolioProsCons = () => {
    const pros: string[] = [];
    const consGeneral: string[] = [];
    const consStructural: string[] = [];
    
    // Analyse de la diversification
    if (selectedScpis.length >= 4) {
      pros.push('Diversification plus large avec plusieurs SCPI, ce qui peut réduire le risque de concentration sans le supprimer');
    } else if (selectedScpis.length >= 2) {
      pros.push('Diversification correcte permettant de limiter l\'exposition au risque spécifique d\'une seule SCPI');
    } else {
      consStructural.push('Concentration sur une seule SCPI : risque spécifique non diversifié, la sélection repose sur un seul support.');
    }
    
    const isHighlyDiversified = isVeryWellDiversified(
      aggregatedSectors.length,
      aggregatedGeography.length
    );

    // Analyse sectorielle
    if (aggregatedSectors.length >= 4) {
      pros.push('Diversification sectorielle large couvrant plusieurs segments immobiliers, ce qui réduit la concentration sans garantir la résilience future');
    } else if (aggregatedSectors.length >= 2) {
      pros.push('Diversification sectorielle correcte, mais pourrait être améliorée pour une meilleure résilience');
    } else {
      if (!isHighlyDiversified) {
        consStructural.push('Concentration sectorielle importante : exposition accrue aux risques spécifiques du secteur, diversification recommandée');
      }
    }
    
    // Analyse géographique
    const normalizeGeo = (value: string) =>
      value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

    const isFranceGeo = (value: string) => {
      const geo = normalizeGeo(value);
      return /france|paris|ile-de-france|region|province|francais/.test(geo);
    };

    const isEuropeanGeo = (value: string) => {
      const geo = normalizeGeo(value);
      return /europe|allemagne|germany|espagne|spain|italie|italy|belgique|belgium|pays-bas|netherlands|irlande|ireland|portugal|pologne|poland|autriche|austria|finlande|finland|suede|sweden|danemark|denmark|norvege|norway|tchequie|czech|hongrie|hungary|royaume-uni|united kingdom|uk|suisse|switzerland/.test(geo);
    };

    const isNonEuroCurrencyGeo = (value: string) => {
      const geo = normalizeGeo(value);
      return /royaume-uni|united kingdom|\buk\b|suisse|switzerland|suede|sweden|danemark|denmark|norvege|norway|pologne|poland|tchequie|czech|hongrie|hungary/.test(geo);
    };

    const hasFrance = aggregatedGeography.some(g => isFranceGeo(g.name));
    const hasEurope = aggregatedGeography.some(g => !isFranceGeo(g.name) && isEuropeanGeo(g.name));
    const hasNonEuroCurrencyExposure = aggregatedGeography.some(g => isNonEuroCurrencyGeo(g.name));
    
    if (aggregatedGeography.length >= 3) {
      pros.push('Exposition géographique diversifiée, réduisant la concentration sur un seul marché');
    } else if (hasEurope && hasFrance) {
      pros.push('Répartition combinant la France et d’autres marchés européens');
    } else if (hasEurope) {
      pros.push('Exposition à des marchés européens hors France, contribuant à la diversification géographique');
    } else if (!isHighlyDiversified) {
      consStructural.push('Concentration géographique sur la France : exposition plus forte à un seul marché national');
    }
    
    // Analyse du rendement
    if (avgYield >= 6) {
      pros.push(`Taux de distribution moyen historique élevé dans le barème interne MaximusSCPI (${avgYield.toFixed(2)}%), à confronter aux risques et à la pérennité des distributions`);
    } else if (avgYield >= 5) {
      pros.push(`Taux de distribution moyen historique intermédiaire à élevé (${avgYield.toFixed(2)}%)`);
    } else if (avgYield >= 4) {
      consGeneral.push(`Taux de distribution moyen historique modéré (${avgYield.toFixed(2)}%) : vérifier sa cohérence avec le niveau de risque et les objectifs de la sélection`);
    } else {
      consGeneral.push(`Taux de distribution moyen historique faible (${avgYield.toFixed(2)}%) : analyser les causes et la cohérence avec les objectifs de la sélection`);
    }
    
    // Analyse de la liquidité
    const avgTof = selectedScpis.reduce((sum, s) => sum + (s.tof || 0), 0) / selectedScpis.length;
    if (avgTof >= 95) {
      pros.push('Taux d\'occupation financier moyen élevé, indiquant une occupation locative solide à la date des données');
    } else if (avgTof >= 90) {
      pros.push('Taux d\'occupation financier moyen satisfaisant à la date des données');
    } else if (avgTof >= 85) {
      consGeneral.push('Taux d\'occupation financier moyen : vigilance sur la qualité locative, certains actifs pourraient nécessiter un suivi renforcé');
    } else {
      consGeneral.push('Taux d\'occupation financier faible : vigilance sur la vacance locative et son impact potentiel sur les distributions');
    }
    
    // Analyse de la concentration
    const maxSectorWeight = aggregatedSectors.length > 0 ? aggregatedSectors[0].value : 0;
    if (!isHighlyDiversified) {
      if (maxSectorWeight > 60) {
        consStructural.push(`Concentration sectorielle élevée (${maxSectorWeight.toFixed(1)}% sur un seul secteur) : risque de corrélation élevée en cas de crise sectorielle`);
      } else if (maxSectorWeight > 50) {
        consStructural.push(`Concentration sectorielle modérée (${maxSectorWeight.toFixed(1)}%) : considérer une meilleure répartition pour réduire le risque`);
      } else {
        pros.push('Répartition sectorielle équilibrée, bonne diversification des risques');
      }
    } else {
      pros.push('Répartition sectorielle et géographique étendue, lecture globale robuste.');
    }
    
    // Analyse fiscale et structure
    const hasResidential = aggregatedSectors.some(s => s.name.toLowerCase().includes('résidentiel') || s.name.toLowerCase().includes('residentiel'));
    const hasCommercial = aggregatedSectors.some(s => s.name.toLowerCase().includes('commerce') || s.name.toLowerCase().includes('bureau'));
    
    if (hasResidential && hasCommercial) {
      pros.push('Mix résidentiel/commercial contribuant à la diversification des moteurs locatifs');
    }
    
    // Analyse du nombre de parts et investissement minimum
    if (minInvestment > 50000) {
      consGeneral.push(`Investissement minimum total élevé (${minInvestment.toLocaleString('fr-FR')}€) : barrière à l'entrée importante, considérer des SCPI avec des montants minimums plus faibles`);
    }
    
    // Analyse de la maturité et capitalisation
    const avgCapitalization = selectedScpis
      .filter(s => s.capitalization)
      .reduce((sum, s) => {
        const cap = typeof s.capitalization === 'string' ? parseFloat(s.capitalization.replace(/[^\d,]/g, '').replace(',', '.')) : 0;
        return sum + cap;
      }, 0) / selectedScpis.filter(s => s.capitalization).length;
    
    if (avgCapitalization > 500) {
      pros.push('Capitalisation moyenne élevée, pouvant favoriser la mutualisation des actifs et des locataires sans garantir la stabilité future');
    }
    
    // Analyse des frais et performance
    const hasHighYield = selectedScpis.some(s => s.yield >= 6);
    if (hasHighYield) {
      pros.push('Présence d’au moins une SCPI à taux de distribution historique élevé, à confronter à la qualité des actifs, aux frais et aux risques');
    }
    
    // Analyse du risque de change : uniquement si exposition hors zone euro identifiée
    if (hasNonEuroCurrencyExposure) {
      consStructural.push('Exposition à des marchés hors zone euro : risque de change potentiel selon les devises, les modalités de détention et les éventuelles couvertures');
    }

    // Analyse de la liquidité du marché des parts — distincte du TOF
    const waitingSharesCount = selectedScpis.filter(s => s.hasWaitingShares === true).length;
    const knownLiquidityCount = selectedScpis.filter(s => typeof s.hasWaitingShares === 'boolean').length;

    if (waitingSharesCount > 0) {
      consGeneral.push(`${waitingSharesCount} SCPI de la sélection présente${waitingSharesCount > 1 ? 'nt' : ''} des parts en attente de retrait dans les données disponibles : vigilance sur le délai de revente`);
    } else if (knownLiquidityCount < selectedScpis.length) {
      consGeneral.push(`Liquidité : données de marché des parts incomplètes pour ${selectedScpis.length - knownLiquidityCount} SCPI ; impossible de conclure sur le délai de revente de l'ensemble de la sélection`);
    } else if (knownLiquidityCount > 0) {
      pros.push('Aucune part en attente de retrait détectée dans les données disponibles à la date de mise à jour, sans garantie de liquidité future');
    }
    
    // Recommandation générale
    if (selectedScpis.length < 3) {
      consStructural.push("Portefeuille composé de moins de 3 SCPI : concentration plus forte sur un nombre limité de supports");
    }

    return { pros: Array.from(new Set(pros)), consGeneral: Array.from(new Set(consGeneral)), consStructural: Array.from(new Set(consStructural)) };
  };

  const zScoreAttention = getZScoreAttention(
    coherenceZScore,
    aggregatedSectors.length,
    aggregatedGeography.length
  );

  const portfolioProsCons = analyzePortfolioProsCons();
  const allowStructural =
    zScoreAttention?.level === 'concentration' ||
    zScoreAttention?.level === 'dispersion-excessive';
  const zScoreWarning = allowStructural
    ? `${zScoreAttention!.shortLabel} : ${zScoreAttention!.message}`
    : null;
  const consWithZScore = Array.from(new Set([
    ...portfolioProsCons.consGeneral,
    ...portfolioProsCons.consStructural,
    ...(zScoreWarning ? [zScoreWarning] : []),
  ]));

  return (
    <div className="hidden lg:block w-full bg-gradient-to-b from-slate-800 to-slate-900 border-l border-slate-700 p-3">
      <div className="sticky top-24">
        <div className="mb-6">
          <div className="flex items-center justify-between mb-2">
            <h3 className="text-xl font-bold text-white">
              Votre Sélection
            </h3>
            <button
              onClick={onClear}
              className="p-2 rounded-lg hover:bg-red-500/10 text-red-400 hover:text-red-300 transition-colors"
              title="Vider la sélection"
            >
              <Trash2 className="w-5 h-5" />
            </button>
          </div>
          <p className="text-sm text-slate-400">
            {selectedScpis.length} SCPI sélectionnée{selectedScpis.length > 1 ? 's' : ''}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            Jusqu’à <span className="font-semibold text-slate-300">6 SCPI</span> maximum dans votre portefeuille.
          </p>
        </div>

        <div className="space-y-3 mb-6 max-h-[calc(100vh-450px)] overflow-y-auto">
          {selectedScpis.map(scpi => (
            <div
              key={scpi.id}
              className="bg-slate-900 rounded-lg p-4 border-2 border-emerald-500/30 hover:border-emerald-500/50 transition-colors"
            >
              <div className="flex items-start justify-between gap-3 mb-2">
                <div className="flex-1">
                  <h4 className="font-bold text-white text-sm">{scpi.name}</h4>
                  <p className="text-xs text-slate-400">{scpi.managementCompany}</p>
                </div>
                <button
                  onClick={() => onRemove(scpi)}
                  className="p-1 rounded hover:bg-red-500/10 text-slate-400 hover:text-red-400 transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="flex items-center justify-between">
                <div>
                  <p className="text-xs text-slate-500">Rendement</p>
                  <p className="text-lg font-bold text-emerald-400">{scpi.yield.toFixed(2)}%</p>
                </div>
                <div className="text-right">
                  <p className="text-xs text-slate-500">Prix</p>
                  <p className="text-sm font-semibold text-white">{subscriptionPriceDisplay(scpi, (v) => `${v}€`)}</p>
                </div>
              </div>
            </div>
          ))}
        </div>

        <div className="bg-emerald-500/10 rounded-lg p-4 mb-4 border border-emerald-500/30">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <p className="text-xs text-emerald-400 font-medium mb-1">Rendement moyen</p>
              <p className="text-xl font-bold text-emerald-400">
                {avgYield.toFixed(2)}%
              </p>
            </div>
            <div>
              <p className="text-xs text-emerald-400 font-medium mb-1">Investissement min.</p>
              <p className="text-xl font-bold text-emerald-400">
                {minInvestment.toLocaleString('fr-FR')}€
              </p>
            </div>
          </div>
        </div>

        <div className="bg-slate-900/70 rounded-lg p-4 mb-4 border border-slate-700">
          <div className="flex items-center justify-between gap-2 mb-1">
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold text-slate-300">
                {zScoreVariant === 'compact' ? 'Indicateur de cohérence structurelle' : 'Z-score de cohérence du portefeuille'}
              </span>
              <span
                className="text-[11px] text-slate-400"
                title="Z-score de cohérence MaximusSCPI® — Indicateur propriétaire d’écart structurel — non prédictif de performance."
              >
                ⓘ
              </span>
            </div>
          </div>
          <ZScoreBar zScore={coherenceZScore} profileLabel={investorProfileLabel} variant={zScoreVariant} />
        </div>

        <button
          onClick={() => setIsResultOpen(true)}
          className="w-full py-4 px-6 bg-gradient-to-r from-orange-600 to-orange-500 text-white rounded-xl font-bold text-base shadow-lg shadow-orange-500/30 hover:shadow-xl hover:from-orange-700 hover:to-orange-600 transition-all flex items-center justify-center gap-2 active:scale-95"
        >
          <span>Valider ma sélection</span>
          <ArrowRight className="w-5 h-5" />
        </button>

        <p className="text-xs text-center text-slate-500 mt-4">
          Finalisez votre souscription en quelques étapes
        </p>
      </div>

      {/* Pop-up de résultat de la sélection — rendu dans <body> pour rester visible
          sous lg, où la colonne latérale est masquée (hidden lg:block). */}
      {isResultOpen && typeof document !== 'undefined' && createPortal(
        <div className="fixed inset-0 z-50 bg-slate-950/80 flex items-start justify-center pt-12 sm:pt-20 px-2 sm:px-4">
          <div className="relative w-full max-w-4xl bg-slate-900 rounded-xl sm:rounded-2xl border border-slate-700 shadow-2xl max-h-[95vh] sm:max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between px-3 sm:px-6 py-2 sm:py-4 border-b border-slate-700 flex-shrink-0">
              <h2 className="text-base sm:text-lg font-bold text-white">Résultat de votre sélection</h2>
              <button
                onClick={() => setIsResultOpen(false)}
                className="p-1.5 sm:p-2 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-white transition-colors"
              >
                <X className="w-4 h-4 sm:w-5 sm:h-5" />
              </button>
            </div>

            <div className="px-3 sm:px-6 py-3 sm:py-4 mt-10 space-y-3 sm:space-y-4 overflow-y-auto flex-1">
              {/* Avis Maximusscpi */}
              <div className="bg-gradient-to-br from-emerald-500/10 to-blue-500/10 rounded-lg sm:rounded-xl p-3 sm:p-6 border border-emerald-500/30 mb-4 sm:mb-6">
                <div className="flex items-center gap-2 sm:gap-3 mb-3 sm:mb-4">
                  <div className="flex-shrink-0">
                    <EricAvatar size={40} className="sm:w-12 sm:h-12 ring-2 ring-emerald-500/50" />
                  </div>
                  <div>
                    <h3 className="text-base sm:text-lg font-bold text-white">Avis Maximusscpi</h3>
                    <p className="text-[10px] sm:text-xs text-slate-300">Évaluation de votre sélection</p>
                  </div>
                </div>
                
                {/* Note globale */}
                <div className="mb-4 sm:mb-6 pb-3 sm:pb-4 border-b border-slate-700">
                  <p className="text-[11px] text-slate-400 mb-1">Lecture de cohérence détectée</p>
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-sm font-semibold text-slate-300">Note globale</span>
                    <div className="flex items-center gap-1">
                      {[...Array(5)].map((_, i) => (
                        <Star
                          key={i}
                          className={`w-5 h-5 ${
                            i < maximusAvis.overall
                              ? 'text-yellow-400 fill-yellow-400'
                              : 'text-slate-600 fill-slate-600'
                          }`}
                        />
                      ))}
                    </div>
                  </div>
                  <p className="text-[11px] text-slate-400 mb-2">
                    Indicateur de cohérence structurelle — pas une note de qualité ni de performance.
                  </p>
                  <p className="text-xs text-slate-300 italic mb-1">
                    Note globale issue d'une analyse multicritères pondérée.
                  </p>
                  <p className="text-xs text-slate-300">
                    {maximusAvis.overall >= 4
                      ? 'Portefeuille globalement cohérent au regard des critères analysés.'
                      : maximusAvis.overall >= 3
                      ? 'Structure équilibrée à confirmer selon votre situation réelle.'
                      : 'Aucune incohérence majeure détectée à ce stade, mais la diversification reste à renforcer.'}
                  </p>
                </div>

                {/* Radar de lecture multicritères */}
                <div className="mb-4 sm:mb-6 rounded-xl border border-slate-700 bg-slate-700/30 p-4 sm:p-5 shadow-lg">
                  <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2 mb-4">
                    <div>
                      <h4 className="text-sm sm:text-base font-bold text-white flex items-center gap-2">
                        <BarChart3 className="w-4 h-4 sm:w-5 sm:h-5 text-emerald-400" />
                        Radar MaximusSCPI
                      </h4>
                      <p className="text-[10px] sm:text-xs text-slate-400 mt-1">
                        Décomposition visuelle des six dimensions de la sélection.
                      </p>
                    </div>
                    <div className="text-left sm:text-right">
                      <div className="text-[10px] sm:text-xs text-slate-500">Cohérence globale</div>
                      <div className="text-lg sm:text-xl font-bold text-white">{Math.round(maximusAvis.overall * 20)}/100</div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.35fr)_minmax(220px,0.65fr)] gap-5 items-center">
                    <div className="h-72 sm:h-80 w-full">
                      <ResponsiveContainer
                        width="100%"
                        height="100%"
                        onResize={(width, height) => setRadarSize({ width, height })}
                      >
                        <RadarChart data={radarData} outerRadius="82%">
                          <PolarGrid stroke="#64748b" strokeOpacity={0.7} />
                          <PolarAngleAxis
                            dataKey="label"
                            tick={(props: BaseTickContentProps) => {
                              const { x, y, textAnchor, payload, width, height, verticalAnchor } = props;
                              const label = String(payload.value);
                              const layout = resolveRadarTickLayout({
                                x: typeof x === 'number' ? x : Number(x),
                                y: typeof y === 'number' ? y : Number(y),
                                textAnchor,
                                label,
                                containerWidth: radarSize.width,
                                containerHeight: radarSize.height,
                              });
                              // Libellé qui tient dans le cadre : rendu Recharts d'origine, au pixel près.
                              if (!layout.moved) {
                                return (
                                  <RechartsText
                                    x={layout.x}
                                    y={layout.y}
                                    cx={x}
                                    cy={y}
                                    width={width}
                                    height={height}
                                    orientation="outer"
                                    verticalAnchor={verticalAnchor}
                                    textAnchor={textAnchor ?? undefined}
                                    fill="#e2e8f0"
                                    fontSize={11}
                                    fontWeight={600}
                                  >
                                    {label}
                                  </RechartsText>
                                );
                              }
                              return (
                                <text
                                  x={layout.x}
                                  y={layout.y}
                                  textAnchor="middle"
                                  dominantBaseline="middle"
                                  fill="#e2e8f0"
                                  fontSize={11}
                                  fontWeight={600}
                                >
                                  {label}
                                </text>
                              );
                            }}
                          />
                          <PolarRadiusAxis
                            angle={90}
                            domain={[0, 100]}
                            ticks={[0, 25, 50, 75, 100]}
                            tick={{ fill: '#94a3b8', fontSize: 9 }}
                            axisLine={false}
                            tickLine={false}
                          />
                          <Radar
                            name="Sélection"
                            dataKey="score"
                            stroke="#10b981"
                            strokeWidth={2.5}
                            fill="#10b981"
                            fillOpacity={0.32}
                            dot={{ r: 3, fill: '#10b981' }}
                          />
                        </RadarChart>
                      </ResponsiveContainer>
                    </div>

                    <div className="space-y-2">
                      {radarData.map((item) => (
                        <div
                          key={item.subject}
                          className="flex items-center justify-between gap-3 rounded-lg border border-slate-700 bg-slate-800/50 px-3 py-2"
                        >
                          <span className="text-xs sm:text-sm text-slate-300">{item.subject}</span>
                          <span className="text-sm font-bold text-emerald-400">{Math.round(item.score)}/100</span>
                        </div>
                      ))}
                      <p className="pt-2 text-[9px] sm:text-[10px] leading-relaxed text-slate-500 italic">
                        Chaque sommet reprend exactement le score affiché à droite. Les anneaux correspondent à 0, 25, 50, 75 et 100. Le radar est un indicateur structurel pédagogique, non prédictif de performance.
                      </p>
                    </div>
                  </div>
                </div>

                {/* Critères détaillés */}
                <div className="space-y-2 sm:space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs text-slate-300">Répartition sectorielle</span>
                    <div className="flex items-center gap-1">
                      {[...Array(5)].map((_, i) => (
                        <Star
                          key={i}
                          className={`w-4 h-4 ${
                            i < maximusAvis.sectorDiversity
                              ? 'text-yellow-400 fill-yellow-400'
                              : 'text-slate-600 fill-slate-600'
                          }`}
                        />
                      ))}
                    </div>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-xs text-slate-300">Répartition géographique</span>
                    <div className="flex items-center gap-1">
                      {[...Array(5)].map((_, i) => (
                        <Star
                          key={i}
                          className={`w-4 h-4 ${
                            i < maximusAvis.geoDiversity
                              ? 'text-yellow-400 fill-yellow-400'
                              : 'text-slate-600 fill-slate-600'
                          }`}
                        />
                      ))}
                    </div>
                  </div>
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-xs text-slate-300">Potentiel de rendement</span>
                      <div className="flex items-center gap-1">
                        {[...Array(5)].map((_, i) => (
                          <Star
                            key={i}
                            className={`w-4 h-4 ${
                              i < maximusAvis.performance
                                ? 'text-yellow-400 fill-yellow-400'
                                : 'text-slate-600 fill-slate-600'
                            }`}
                          />
                        ))}
                      </div>
                    </div>
                    <p className="text-[10px] text-slate-300 italic">Indicateur basé sur des données historiques, non garanti.</p>
                  </div>
                  <div className="flex items-center justify-between group relative">
                    <span className="text-xs text-slate-300 cursor-help">
                      Liquidité
                      <span className="ml-1 text-[10px] text-slate-300">ℹ️</span>
                    </span>
                    <div className="flex items-center gap-1">
                      {[...Array(5)].map((_, i) => (
                        <Star
                          key={i}
                          className={`w-4 h-4 ${
                            i < maximusAvis.liquidity
                              ? 'text-yellow-400 fill-yellow-400'
                              : 'text-slate-600 fill-slate-600'
                          }`}
                        />
                      ))}
                    </div>
                    {/* Tooltip */}
                    <div className="absolute left-0 top-full mt-2 w-64 p-3 bg-slate-800 border border-slate-600 rounded-lg shadow-xl opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all duration-200 z-10 text-xs text-slate-300">
                      <p className="font-semibold mb-2 text-white">Évaluation de la liquidité</p>
                      <p className="mb-1">Basée en priorité sur la présence de parts en attente de retrait et, lorsqu'elle est disponible, la dynamique récente de collecte.</p>
                      <p className="text-slate-300 italic">C'est un indicateur ponctuel, non une garantie de délai de revente.</p>
                      <ul className="list-disc list-inside mt-1 text-slate-300 space-y-0.5">
                        <li>Le marché des parts peut évoluer rapidement</li>
                        <li>Une absence de parts en attente ne garantit pas une cession immédiate</li>
                      </ul>
                    </div>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-xs text-slate-300">Diversification</span>
                    <div className="flex items-center gap-1">
                      {[...Array(5)].map((_, i) => (
                        <Star
                          key={i}
                          className={`w-4 h-4 ${
                            i < maximusAvis.diversification
                              ? 'text-yellow-400 fill-yellow-400'
                              : 'text-slate-600 fill-slate-600'
                          }`}
                        />
                      ))}
                    </div>
                  </div>
                  <div className="text-[10px] text-slate-500 italic mt-1">
                    {diversificationResult.label}
                    <span className="ml-1" title="Indicateur pédagogique basé sur le nombre de SCPI, la répartition sectorielle, la répartition géographique et les concentrations du portefeuille.">ⓘ</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-xs text-slate-300">Maîtrise des concentrations</span>
                    <div className="flex items-center gap-1">
                      {[...Array(5)].map((_, i) => (
                        <Star
                          key={i}
                          className={`w-4 h-4 ${
                            i < maximusAvis.risk
                              ? 'text-yellow-400 fill-yellow-400'
                              : 'text-slate-600 fill-slate-600'
                          }`}
                        />
                      ))}
                    </div>
                  </div>
                </div>
                
                <div className="mt-4 sm:mt-6 pt-4 sm:pt-6 border-t border-slate-700">
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-slate-300">Z-score de cohérence du portefeuille</span>
                      <span
                        className="text-[11px] text-slate-400"
                        title="Z-score de cohérence MaximusSCPI® — Indicateur propriétaire d’écart structurel — non prédictif de performance."
                      >
                        ⓘ
                      </span>
                    </div>
                  </div>
                  <ZScoreBar zScore={coherenceZScore} profileLabel={investorProfileLabel} variant="full" />
                </div>

                {/* Lecture structurelle — affichée uniquement si un signal est détecté */}
                {zScoreAttention && (
                  <div className="mt-4 sm:mt-6 pt-4 sm:pt-6 border-t border-slate-700">
                    <h4 className="text-xs sm:text-sm font-bold text-white mb-2 sm:mb-3 flex items-center gap-2">
                      <Award className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-slate-300" />
                      Lecture structurelle du portefeuille
                    </h4>
                    <div className="text-[11px] sm:text-xs text-slate-300 space-y-1">
                      <div className="font-semibold text-slate-200">{zScoreAttention.shortLabel}</div>
                      <div>{zScoreAttention.message}</div>
                    </div>
                  </div>
                )}

                {/* Avantages et Inconvénients - Analyse du portefeuille */}
                <div className="mt-4 sm:mt-6 pt-4 sm:pt-6 border-t border-slate-700">
                  <h4 className="text-xs sm:text-sm font-bold text-white mb-3 sm:mb-4 flex items-center gap-2">
                    <Award className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-emerald-400" />
                    Points forts et vigilances
                  </h4>
                  
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4">
                    {/* Avantages */}
                    <div className={`bg-emerald-500/10 rounded-lg p-3 sm:p-4 border border-emerald-500/30 ${consWithZScore.length === 0 ? 'md:col-span-2' : ''}`}>
                      <div className="flex items-center gap-2 mb-2 sm:mb-3">
                        <div className="w-1.5 h-1.5 sm:w-2 sm:h-2 rounded-full bg-emerald-400"></div>
                        <h5 className="text-xs sm:text-sm font-bold text-emerald-400">Points forts</h5>
                      </div>
                      {portfolioProsCons.pros.length > 0 ? (
                        <ul className="space-y-1.5 sm:space-y-2">
                          {portfolioProsCons.pros.map((pro, index) => (
                            <li key={index} className="text-[10px] sm:text-xs text-slate-300 flex items-start gap-1.5 sm:gap-2">
                              <span className="text-emerald-400 mt-0.5 sm:mt-1 flex-shrink-0">✓</span>
                              <span>{pro}</span>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="text-[10px] sm:text-xs text-slate-400 italic">Aucun point fort identifié</p>
                      )}
              </div>

                    {/* Vigilances — affichées uniquement lorsqu'elles existent */}
                    {consWithZScore.length > 0 && (
                      <div className="bg-amber-500/10 rounded-lg p-3 sm:p-4 border border-amber-500/30">
                        <div className="flex items-center gap-2 mb-2 sm:mb-3">
                          <div className="w-1.5 h-1.5 sm:w-2 sm:h-2 rounded-full bg-amber-400"></div>
                          <h5 className="text-xs sm:text-sm font-bold text-amber-400">Vigilances structurelles</h5>
                        </div>
                        <ul className="space-y-1.5 sm:space-y-2">
                          {consWithZScore.map((con, index) => (
                            <li key={index} className="text-[10px] sm:text-xs text-slate-300 flex items-start gap-1.5 sm:gap-2">
                              <span className="text-slate-400 mt-0.5 sm:mt-1 flex-shrink-0">•</span>
                              <span>{con}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>

                  {consWithZScore.length === 0 && (
                    <div className="mt-3 flex items-center gap-2 rounded-lg border border-emerald-500/20 bg-emerald-500/5 px-3 py-2">
                      <span className="text-emerald-400 text-xs">✓</span>
                      <p className="text-[10px] sm:text-xs text-slate-400">
                        Aucune vigilance structurelle majeure détectée selon les critères disponibles.
                      </p>
                    </div>
                  )}
                  
                  <div className="mt-3 sm:mt-4 p-2 sm:p-3 bg-slate-800/50 rounded-lg border border-slate-700">
                    <p className="text-[9px] sm:text-[10px] text-slate-400 italic leading-relaxed">
                      <strong className="text-slate-300">Note :</strong> Cette analyse est basée sur les caractéristiques objectives du portefeuille sélectionné. 
                      Elle ne constitue pas un conseil personnalisé en investissement. 
                      Un CGP-CIF peut analyser votre situation personnelle avant toute décision.
                    </p>
                  </div>
                </div>
              </div>
              
              <p className="text-xs sm:text-sm text-slate-300">
                Vous avez sélectionné <span className="font-semibold text-white">{selectedScpis.length} SCPI</span>.
                Voici un récapitulatif avant de commencer votre souscription en ligne.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 sm:gap-4">
                <div className="bg-slate-800 rounded-lg p-2.5 sm:p-4 border border-slate-700">
                  <p className="text-[10px] sm:text-xs text-slate-300 mb-1">Rendement moyen estimé</p>
                  <p className="text-xl sm:text-2xl font-bold text-emerald-400">{avgYield.toFixed(2)}%</p>
                </div>
                <div className="bg-slate-800 rounded-lg p-2.5 sm:p-4 border border-slate-700">
                  <p className="text-[10px] sm:text-xs text-slate-300 mb-1">Investissement minimal estimé</p>
                  <p className="text-xl sm:text-2xl font-bold text-emerald-400">
                    {minInvestment.toLocaleString('fr-FR')}€
                  </p>
                </div>
              </div>

              {/* Répartitions agrégées du portefeuille */}
              {aggregatedSectors.length > 0 && aggregatedGeography.length > 0 && (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  {/* Répartition Sectorielle Agregée */}
                  <div className="bg-slate-800 rounded-lg p-4 border border-slate-700">
                    <h3 className="text-sm font-bold text-white mb-3 flex items-center gap-2">
                      <PieChart className="w-4 h-4 text-blue-400" />
                      Répartition Sectorielle du Portefeuille
                    </h3>
                    <div className="relative">
                      <ResponsiveContainer width="100%" height={250}>
                        <RechartsPie>
                          <defs>
                            <linearGradient id="gradBlue-portfolio" x1="0" y1="0" x2="1" y2="1">
                              <stop offset="0%" stopColor="#60a5fa" stopOpacity={1} />
                              <stop offset="100%" stopColor="#2563eb" stopOpacity={1} />
                            </linearGradient>
                            <linearGradient id="gradTeal-portfolio" x1="0" y1="0" x2="1" y2="1">
                              <stop offset="0%" stopColor="#34d399" stopOpacity={1} />
                              <stop offset="100%" stopColor="#059669" stopOpacity={1} />
                            </linearGradient>
                            <linearGradient id="gradOrange-portfolio" x1="0" y1="0" x2="1" y2="1">
                              <stop offset="0%" stopColor="#fbbf24" stopOpacity={1} />
                              <stop offset="100%" stopColor="#d97706" stopOpacity={1} />
                            </linearGradient>
                            <linearGradient id="gradPink-portfolio" x1="0" y1="0" x2="1" y2="1">
                              <stop offset="0%" stopColor="#f472b6" stopOpacity={1} />
                              <stop offset="100%" stopColor="#db2777" stopOpacity={1} />
                            </linearGradient>
                            <linearGradient id="gradPurple-portfolio" x1="0" y1="0" x2="1" y2="1">
                              <stop offset="0%" stopColor="#a78bfa" stopOpacity={1} />
                              <stop offset="100%" stopColor="#7c3aed" stopOpacity={1} />
                            </linearGradient>
                            <linearGradient id="gradCyan-portfolio" x1="0" y1="0" x2="1" y2="1">
                              <stop offset="0%" stopColor="#22d3ee" stopOpacity={1} />
                              <stop offset="100%" stopColor="#0891b2" stopOpacity={1} />
                            </linearGradient>
                            <linearGradient id="gradLime-portfolio" x1="0" y1="0" x2="1" y2="1">
                              <stop offset="0%" stopColor="#a3e635" stopOpacity={1} />
                              <stop offset="100%" stopColor="#65a30d" stopOpacity={1} />
                            </linearGradient>
                            <linearGradient id="gradRed-portfolio" x1="0" y1="0" x2="1" y2="1">
                              <stop offset="0%" stopColor="#fb923c" stopOpacity={1} />
                              <stop offset="100%" stopColor="#ea580c" stopOpacity={1} />
                            </linearGradient>
                          </defs>
                          <Pie
                            data={aggregatedSectors}
                            cx="50%"
                            cy="50%"
                            innerRadius="50%"
                            outerRadius="85%"
                            paddingAngle={0}
                            dataKey="value"
                            animationBegin={0}
                            animationDuration={800}
                            animationEasing="ease-out"
                          >
                            {aggregatedSectors.map((entry, index) => (
                              <Cell
                                key={`cell-sector-portfolio-${index}`}
                                fill={`url(#${['gradBlue', 'gradTeal', 'gradOrange', 'gradPink', 'gradPurple', 'gradCyan', 'gradLime', 'gradRed'][index % 8]}-portfolio)`}
                                stroke="#1e293b"
                                strokeWidth={2}
                                style={{ outline: 'none' }}
                              />
                            ))}
                          </Pie>
                          <Tooltip content={<CustomTooltip />} />
                        </RechartsPie>
                      </ResponsiveContainer>
                      <div className="absolute top-1/2 left-1/2 transform -translate-x-1/2 -translate-y-1/2 text-center pointer-events-none">
                        <div className="text-2xl font-bold text-white">{aggregatedSectors.length}</div>
                        <div className="text-xs text-slate-300">secteurs</div>
                      </div>
                    </div>
                    <div className="mt-4 space-y-1.5">
                      {aggregatedSectors.map((sector, index) => (
                        <div key={sector.name} className="flex items-center justify-between text-xs">
                          <div className="flex items-center gap-2">
                            <div
                              className="w-2.5 h-2.5 rounded-full"
                              style={{
                                backgroundColor: LEGEND_COLORS.sectors[index % LEGEND_COLORS.sectors.length]
                              }}
                            ></div>
                            <span className="text-slate-300 truncate">{sector.name}</span>
                          </div>
                          <span className="font-semibold text-white">{sector.value}%</span>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Répartition Géographique Agregée */}
                  <div className="bg-slate-800 rounded-lg p-4 border border-slate-700">
                    <h3 className="text-sm font-bold text-white mb-3 flex items-center gap-2">
                      <PieChart className="w-4 h-4 text-green-400" />
                      Répartition Géographique du Portefeuille
                    </h3>
                    <div className="relative">
                      <ResponsiveContainer width="100%" height={250}>
                        <RechartsPie>
                          <defs>
                            <linearGradient id="gradBlue2-portfolio" x1="0" y1="0" x2="1" y2="1">
                              <stop offset="0%" stopColor="#60a5fa" stopOpacity={1} />
                              <stop offset="100%" stopColor="#2563eb" stopOpacity={1} />
                            </linearGradient>
                            <linearGradient id="gradTeal2-portfolio" x1="0" y1="0" x2="1" y2="1">
                              <stop offset="0%" stopColor="#34d399" stopOpacity={1} />
                              <stop offset="100%" stopColor="#059669" stopOpacity={1} />
                            </linearGradient>
                            <linearGradient id="gradOrange2-portfolio" x1="0" y1="0" x2="1" y2="1">
                              <stop offset="0%" stopColor="#fbbf24" stopOpacity={1} />
                              <stop offset="100%" stopColor="#d97706" stopOpacity={1} />
                            </linearGradient>
                            <linearGradient id="gradPink2-portfolio" x1="0" y1="0" x2="1" y2="1">
                              <stop offset="0%" stopColor="#f472b6" stopOpacity={1} />
                              <stop offset="100%" stopColor="#db2777" stopOpacity={1} />
                            </linearGradient>
                            <linearGradient id="gradPurple2-portfolio" x1="0" y1="0" x2="1" y2="1">
                              <stop offset="0%" stopColor="#a78bfa" stopOpacity={1} />
                              <stop offset="100%" stopColor="#7c3aed" stopOpacity={1} />
                            </linearGradient>
                            <linearGradient id="gradCyan2-portfolio" x1="0" y1="0" x2="1" y2="1">
                              <stop offset="0%" stopColor="#22d3ee" stopOpacity={1} />
                              <stop offset="100%" stopColor="#0891b2" stopOpacity={1} />
                            </linearGradient>
                            <linearGradient id="gradLime2-portfolio" x1="0" y1="0" x2="1" y2="1">
                              <stop offset="0%" stopColor="#a3e635" stopOpacity={1} />
                              <stop offset="100%" stopColor="#65a30d" stopOpacity={1} />
                            </linearGradient>
                            <linearGradient id="gradRed2-portfolio" x1="0" y1="0" x2="1" y2="1">
                              <stop offset="0%" stopColor="#fb923c" stopOpacity={1} />
                              <stop offset="100%" stopColor="#ea580c" stopOpacity={1} />
                            </linearGradient>
                          </defs>
                          <Pie
                            data={aggregatedGeography}
                            cx="50%"
                            cy="50%"
                            innerRadius="50%"
                            outerRadius="85%"
                            paddingAngle={0}
                            dataKey="value"
                            animationBegin={0}
                            animationDuration={800}
                            animationEasing="ease-out"
                          >
                            {aggregatedGeography.map((entry, index) => (
                              <Cell
                                key={`cell-geo-portfolio-${index}`}
                                fill={`url(#${['gradBlue2', 'gradTeal2', 'gradOrange2', 'gradPink2', 'gradPurple2', 'gradCyan2', 'gradLime2', 'gradRed2'][index % 8]}-portfolio)`}
                                stroke="#1e293b"
                                strokeWidth={2}
                                style={{ outline: 'none' }}
                              />
                            ))}
                          </Pie>
                          <Tooltip content={<CustomTooltip />} />
                        </RechartsPie>
                      </ResponsiveContainer>
                      <div className="absolute top-1/2 left-1/2 transform -translate-x-1/2 -translate-y-1/2 text-center pointer-events-none">
                        <div className="text-2xl font-bold text-white">{aggregatedGeography.length}</div>
                        <div className="text-xs text-slate-300">zones</div>
                      </div>
                    </div>
                    <div className="mt-4 space-y-1.5">
                      {aggregatedGeography.map((geo, index) => (
                        <div key={geo.name} className="flex items-center justify-between text-xs">
                          <div className="flex items-center gap-2">
                            <div
                              className="w-2.5 h-2.5 rounded-full"
                              style={{
                                backgroundColor: LEGEND_COLORS.geography[index % LEGEND_COLORS.geography.length]
                              }}
                            ></div>
                            <span className="text-slate-300 truncate">{geo.name}</span>
                          </div>
                          <span className="font-semibold text-white">{geo.value}%</span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {/* Bloc Montant à investir et Performance financière */}
              {portfolioAnalysis && (
                <div className="bg-slate-800 rounded-lg sm:rounded-xl p-3 sm:p-6 border border-slate-700 mb-4 sm:mb-6">
                  <div className="flex items-center gap-2 mb-3 sm:mb-4">
                    <Sliders className="w-4 h-4 sm:w-5 sm:h-5 text-emerald-400" />
                    <h3 className="text-base sm:text-lg font-bold text-white">Configuration du portefeuille</h3>
                  </div>
                  
                  {/* Mode d'investissement */}
                  <div className="mb-4 sm:mb-5">
                    <label className="block text-xs sm:text-sm font-semibold text-slate-300 mb-2">
                      Mode d'investissement
                    </label>
                    <div className="grid grid-cols-3 gap-2 sm:gap-3">
                      <button
                        type="button"
                        onClick={() => setInvestmentMode('cash')}
                        className={`px-2 sm:px-3 py-1.5 sm:py-2 rounded-lg text-[10px] sm:text-xs font-semibold border transition-all ${
                          investmentMode === 'cash'
                            ? 'bg-emerald-600 text-white border-emerald-500 shadow-lg shadow-emerald-500/30'
                            : 'bg-slate-900 text-slate-300 border-slate-600 hover:bg-slate-700'
                        }`}
                      >
                        Comptant
                      </button>
                      <button
                        type="button"
                        onClick={() => setInvestmentMode('credit')}
                        className={`px-2 sm:px-3 py-1.5 sm:py-2 rounded-lg text-[10px] sm:text-xs font-semibold border transition-all ${
                          investmentMode === 'credit'
                            ? 'bg-emerald-600 text-white border-emerald-500 shadow-lg shadow-emerald-500/30'
                            : 'bg-slate-900 text-slate-300 border-slate-600 hover:bg-slate-700'
                        }`}
                      >
                        Crédit
                      </button>
                      <button
                        type="button"
                        onClick={() => setInvestmentMode('demembrement')}
                        className={`px-2 sm:px-3 py-1.5 sm:py-2 rounded-lg text-[10px] sm:text-xs font-semibold border transition-all ${
                          investmentMode === 'demembrement'
                            ? 'bg-emerald-600 text-white border-emerald-500 shadow-lg shadow-emerald-500/30'
                            : 'bg-slate-900 text-slate-300 border-slate-600 hover:bg-slate-700'
                        }`}
                      >
                        Démembrement
                      </button>
                    </div>
                    <p className="mt-2 text-[10px] sm:text-xs text-slate-400">
                      Sélectionnez votre mode pour voir l'impact sur les revenus, le cash-flow ou la valeur future,
                      sans modifier votre sélection de SCPI.
                    </p>
                  </div>
                  
                  {/* Montant total à investir */}
                  <div className="mb-4 sm:mb-6">
                    <label className="block text-xs sm:text-sm font-semibold text-slate-300 mb-1.5 sm:mb-2">
                      Montant total à investir
                    </label>
                    <div className="flex items-center gap-2 sm:gap-4">
                      <input
                        type="number"
                        value={totalAmount}
                        onChange={(e) => setTotalAmount(Math.max(0, parseInt(e.target.value) || 0))}
                        className="flex-1 px-3 sm:px-4 py-1.5 sm:py-2 bg-slate-900 border border-slate-600 rounded-lg text-white text-base sm:text-lg font-bold focus:outline-none focus:ring-2 focus:ring-emerald-500"
                        min="0"
                        step="1000"
                      />
                      <span className="text-slate-400 font-semibold text-sm sm:text-base">€</span>
                    </div>
                    <div className="flex flex-wrap gap-1.5 sm:gap-2 mt-2">
                      {[50000, 100000, 150000, 200000, 300000].map(amount => (
                        <button
                          key={amount}
                          onClick={() => setTotalAmount(amount)}
                          className={`px-2 sm:px-3 py-1 text-[10px] sm:text-xs rounded-lg transition-colors ${
                            totalAmount === amount
                              ? 'bg-emerald-600 text-white'
                              : 'bg-slate-700 text-slate-300 hover:bg-slate-600'
                          }`}
                        >
                          {amount.toLocaleString('fr-FR')}€
                        </button>
                      ))}
                    </div>
                  </div>
                  
                  {/* Performance financière du portefeuille */}
                  <div className={`grid grid-cols-1 ${investmentMode === 'credit' ? 'sm:grid-cols-4' : 'sm:grid-cols-3'} gap-2 sm:gap-4 mb-4 sm:mb-6`}>
                    <div className="bg-slate-900 rounded-lg p-2.5 sm:p-4 border border-slate-700">
                      <div className="flex items-center gap-1.5 sm:gap-2 mb-1.5 sm:mb-2">
                        <TrendingUp className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-emerald-400" />
                        <p className="text-[10px] sm:text-xs text-slate-400">Rendement moyen pondéré</p>
                      </div>
                      <p className="text-xl sm:text-2xl font-bold text-emerald-400">
                        {portfolioAnalysis.weightedYield.toFixed(2)}%
                      </p>
                    </div>
                    <div className="bg-slate-900 rounded-lg p-2.5 sm:p-4 border border-slate-700">
                      <div className="flex items-center gap-1.5 sm:gap-2 mb-1.5 sm:mb-2">
                        <DollarSign className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-blue-400" />
                        <p className="text-[10px] sm:text-xs text-slate-400">
                          {investmentMode === 'credit'
                            ? 'Mensualité totale (crédit + assurance)'
                            : investmentMode === 'demembrement'
                            ? demembrementType === 'nue-propriete'
                              ? 'Capital investi réel (nue-propriété)'
                              : 'Capital investi réel (usufruit)'
                            : 'Revenus annuels estimés'}
                        </p>
                      </div>
                      <p className="text-xl sm:text-2xl font-bold text-blue-400">
                        {investmentMode === 'credit' && creditMetrics
                          ? `${creditMetrics.monthlyTotal.toLocaleString('fr-FR', {
                              maximumFractionDigits: 0
                            })}€ / mois`
                          : investmentMode === 'demembrement' && demembrementMetrics
                          ? `${
                              (demembrementType === 'nue-propriete'
                                ? demembrementMetrics.priceNuePro
                                : demembrementMetrics.priceUsufruit
                              ).toLocaleString('fr-FR', { maximumFractionDigits: 0 })
                            }€`
                          : `${portfolioAnalysis.totalAnnualIncome.toLocaleString('fr-FR', {
                              maximumFractionDigits: 0
                            })}€`}
                      </p>
                    </div>
                    {investmentMode === 'credit' && (
                      <div className="bg-slate-900 rounded-lg p-2.5 sm:p-4 border border-slate-700">
                        <div className="flex items-center gap-1.5 sm:gap-2 mb-1.5 sm:mb-2">
                          <DollarSign className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-green-400" />
                          <p className="text-[10px] sm:text-xs text-slate-400">Revenus mensuels estimés</p>
                        </div>
                        <p className="text-xl sm:text-2xl font-bold text-green-400">
                          {portfolioAnalysis.totalMonthlyIncome.toLocaleString('fr-FR', {
                            maximumFractionDigits: 0
                          })}€
                        </p>
                      </div>
                    )}
                    <div className="bg-slate-900 rounded-lg p-2.5 sm:p-4 border border-slate-700">
                      <div className="flex items-center gap-1.5 sm:gap-2 mb-1.5 sm:mb-2">
                        <DollarSign className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-purple-400" />
                        <p className="text-[10px] sm:text-xs text-slate-400">
                          {investmentMode === 'credit'
                            ? "Effort d'épargne mensuel"
                            : investmentMode === 'demembrement'
                            ? demembrementType === 'nue-propriete'
                              ? 'Valeur future estimée (pleine propriété)'
                              : 'Revenus totaux sur la durée'
                            : 'Revenus mensuels estimés'}
                        </p>
                      </div>
                      <p className="text-xl sm:text-2xl font-bold text-purple-400">
                        {investmentMode === 'credit' && creditMetrics
                          ? `${creditMetrics.monthlyEffort.toLocaleString('fr-FR', {
                              maximumFractionDigits: 0
                            })}€`
                          : investmentMode === 'demembrement' && demembrementMetrics
                          ? demembrementType === 'nue-propriete'
                            ? `${demembrementMetrics.futureFullPropertyValue.toLocaleString('fr-FR', {
                                maximumFractionDigits: 0
                              })}€`
                            : `${demembrementMetrics.totalIncomeUsufruit.toLocaleString('fr-FR', {
                                maximumFractionDigits: 0
                              })}€`
                          : `${portfolioAnalysis.totalMonthlyIncome.toLocaleString('fr-FR', {
                              maximumFractionDigits: 0
                            })}€`}
                      </p>
                    </div>
                  </div>

                  {/* Paramètres supplémentaires selon le mode */}
                  {investmentMode === 'credit' && (
                    <div className="mb-4 sm:mb-6 grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
                      <div>
                        <label className="block text-[10px] sm:text-xs font-semibold text-slate-300 mb-1.5">
                          Apport (optionnel)
                        </label>
                        <div className="flex items-center gap-2">
                          <input
                            type="number"
                            value={creditApport || ''}
                            onChange={(e) => {
                              const val = e.target.value;
                              if (val === '' || val === '-') {
                                setCreditApport(0);
                              } else {
                                const numVal = parseInt(val, 10);
                                if (!isNaN(numVal) && numVal >= 0) {
                                  setCreditApport(numVal);
                                }
                              }
                            }}
                            onBlur={(e) => {
                              const val = parseInt(e.target.value, 10);
                              if (isNaN(val) || val < 0) {
                                setCreditApport(0);
                              }
                            }}
                            className="flex-1 px-3 py-1.5 bg-slate-900 border border-slate-600 rounded-lg text-white text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
                            min={0}
                            step={1000}
                          />
                          <span className="text-slate-400 text-xs sm:text-sm">€</span>
                        </div>
                      </div>
                      <div>
                        <label className="block text-[10px] sm:text-xs font-semibold text-slate-300 mb-1.5">
                          Durée du crédit (années)
                        </label>
                        <div className="flex items-center gap-2">
                          <input
                            type="number"
                            value={creditDurationYears}
                            onChange={(e) =>
                              setCreditDurationYears(
                                Math.min(30, Math.max(5, parseInt(e.target.value) || 0))
                              )
                            }
                            className="w-20 px-3 py-1.5 bg-slate-900 border border-slate-600 rounded-lg text-white text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
                            min={5}
                            max={30}
                          />
                          <div className="flex flex-wrap gap-1.5">
                            {[10, 15, 20, 25].map((d) => (
                              <button
                                key={d}
                                type="button"
                                onClick={() => setCreditDurationYears(d)}
                                className={`px-2 py-1 rounded-lg text-[10px] sm:text-xs ${
                                  creditDurationYears === d
                                    ? 'bg-emerald-600 text-white'
                                    : 'bg-slate-700 text-slate-300 hover:bg-slate-600'
                                }`}
                              >
                                {d} ans
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>
                      <div>
                        <label className="block text-[10px] sm:text-xs font-semibold text-slate-300 mb-1.5">
                          Taux d'intérêt (%) <span className="text-slate-500 font-normal">(défaut: 3.5%)</span>
                        </label>
                        <input
                          type="number"
                          value={creditRateInput !== '' ? creditRateInput : creditRate}
                          onChange={(e) => {
                            const val = e.target.value;
                            setCreditRateInput(val);
                            const numVal = parseFloat(val);
                            if (!isNaN(numVal) && val !== '') {
                              // Limiter seulement si la valeur dépasse les bornes
                              if (numVal < 0.5) {
                                setCreditRate(0.5);
                              } else if (numVal > 6) {
                                setCreditRate(6);
                              } else {
                                setCreditRate(numVal);
                              }
                            }
                          }}
                          onFocus={() => {
                            setCreditRateInput(creditRate.toString());
                          }}
                          onBlur={(e) => {
                            const val = e.target.value;
                            const numVal = parseFloat(val);
                            setCreditRateInput('');
                            // Si vide ou invalide, restaurer la valeur par défaut
                            if (val === '' || isNaN(numVal) || numVal < 0.5) {
                              setCreditRate(3.5);
                            } else if (numVal > 6) {
                              setCreditRate(6);
                            } else {
                              setCreditRate(numVal);
                            }
                          }}
                          placeholder="3.5"
                          className="w-full px-3 py-1.5 bg-slate-900 border border-slate-600 rounded-lg text-white text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500 placeholder:text-slate-500"
                          min={0.5}
                          max={6}
                          step={0.1}
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] sm:text-xs font-semibold text-slate-300 mb-1.5">
                          Taux d'assurance (% annuel, optionnel) <span className="text-slate-500 font-normal">(défaut: 0.3%)</span>
                        </label>
                        <input
                          type="number"
                          value={insuranceRateInput !== '' ? insuranceRateInput : insuranceRate}
                          onChange={(e) => {
                            const val = e.target.value;
                            setInsuranceRateInput(val);
                            const numVal = parseFloat(val);
                            if (!isNaN(numVal) && val !== '') {
                              // Limiter seulement si la valeur dépasse les bornes
                              if (numVal < 0) {
                                setInsuranceRate(0);
                              } else if (numVal > 1.5) {
                                setInsuranceRate(1.5);
                              } else {
                                setInsuranceRate(numVal);
                              }
                            }
                          }}
                          onFocus={() => {
                            setInsuranceRateInput(insuranceRate.toString());
                          }}
                          onBlur={(e) => {
                            const val = e.target.value;
                            const numVal = parseFloat(val);
                            setInsuranceRateInput('');
                            // Si vide ou invalide, restaurer la valeur par défaut
                            if (val === '' || isNaN(numVal) || numVal < 0) {
                              setInsuranceRate(0.3);
                            } else if (numVal > 1.5) {
                              setInsuranceRate(1.5);
                            } else {
                              setInsuranceRate(numVal);
                            }
                          }}
                          placeholder="0.3"
                          className="w-full px-3 py-1.5 bg-slate-900 border border-slate-600 rounded-lg text-white text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500 placeholder:text-slate-500"
                          min={0}
                          max={1.5}
                          step={0.05}
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-[10px] sm:text-xs font-semibold text-slate-300 mb-1.5">
                          Différé
                        </label>
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() => setCreditDeferred('none')}
                            className={`px-2 sm:px-3 py-1 rounded-lg text-[10px] sm:text-xs border ${
                              creditDeferred === 'none'
                                ? 'bg-slate-100 text-slate-900 border-slate-300'
                                : 'bg-slate-900 text-slate-300 border-slate-600 hover:bg-slate-700'
                            }`}
                          >
                            Aucun
                          </button>
                          <button
                            type="button"
                            onClick={() => setCreditDeferred('partial')}
                            className={`px-2 sm:px-3 py-1 rounded-lg text-[10px] sm:text-xs border ${
                              creditDeferred === 'partial'
                                ? 'bg-slate-100 text-slate-900 border-slate-300'
                                : 'bg-slate-900 text-slate-300 border-slate-600 hover:bg-slate-700'
                            }`}
                          >
                            Différé partiel
                          </button>
                          <button
                            type="button"
                            onClick={() => setCreditDeferred('total')}
                            className={`px-2 sm:px-3 py-1 rounded-lg text-[10px] sm:text-xs border ${
                              creditDeferred === 'total'
                                ? 'bg-slate-100 text-slate-900 border-slate-300'
                                : 'bg-slate-900 text-slate-300 border-slate-600 hover:bg-slate-700'
                            }`}
                          >
                            Différé total
                          </button>
                        </div>
                        {creditDeferred !== 'none' && (
                          <div className="mt-3">
                            <label className="block text-[10px] sm:text-xs font-semibold text-slate-300 mb-1.5">
                              Durée du différé (entre 1 et 24 mois)
                            </label>
                            <div className="flex items-center gap-3">
                              <input
                                type="range"
                                min={1}
                                max={24}
                                value={creditDeferredMonths || 1}
                                onChange={(e) =>
                                  setCreditDeferredMonths(parseInt(e.target.value) || 1)
                                }
                                className="flex-1"
                              />
                              <input
                                type="number"
                                min={1}
                                max={24}
                                value={creditDeferredMonths || 1}
                                onChange={(e) =>
                                  setCreditDeferredMonths(
                                    Math.min(24, Math.max(1, parseInt(e.target.value) || 1))
                                  )
                                }
                                className="w-16 px-2 py-1 bg-slate-900 border border-slate-600 rounded-lg text-white text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
                              />
                              <span className="text-slate-400 text-xs sm:text-sm">mois</span>
                            </div>
                            {creditMetrics && creditMetrics.monthlyDeferredCost > 0 && (
                              <div className="mt-3 p-2.5 bg-amber-500/10 border border-amber-500/30 rounded-lg">
                                <div className="flex items-center justify-between">
                                  <span className="text-[10px] sm:text-xs text-slate-300 font-semibold">
                                    Coût mensuel estimé pendant le différé :
                                  </span>
                                  <span className="text-sm sm:text-base font-bold text-amber-400">
                                    {creditMetrics.monthlyDeferredCost.toLocaleString('fr-FR', {
                                      maximumFractionDigits: 0
                                    })}€ / mois
                                  </span>
                                </div>
                                <p className="mt-1.5 text-[9px] sm:text-[10px] text-slate-400">
                                  {creditDeferred === 'partial'
                                    ? 'Intérêts + assurance (capital non remboursé)'
                                    : 'Assurance uniquement (intérêts capitalisés)'}
                                </p>
                              </div>
                            )}
                            <p className="mt-2 text-[10px] sm:text-xs text-slate-500">
                              {creditDeferred === 'partial'
                                ? 'Pendant le différé partiel, vous ne remboursez que les intérêts et l\'assurance. Le capital est remboursé après la période de différé.'
                                : creditDeferred === 'total'
                                ? 'Pendant le différé total, vous ne remboursez ni le capital ni les intérêts. Seule l\'assurance est due. Les intérêts sont capitalisés et ajoutés au capital restant dû.'
                                : 'Le différé permet de décaler une partie ou la totalité de vos remboursements pendant les premiers mois. Le calcul détaillé sera affiné lors de l\'étude personnalisée avec un conseiller.'}
                            </p>
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {investmentMode === 'demembrement' && (
                    <div className="mb-4 sm:mb-6 grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
                      <div>
                        <label className="block text-[10px] sm:text-xs font-semibold text-slate-300 mb-1.5">
                          Type de démembrement
                        </label>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => setDemembrementType('nue-propriete')}
                            className={`flex-1 px-2 py-1.5 rounded-lg text-[10px] sm:text-xs font-semibold border ${
                              demembrementType === 'nue-propriete'
                                ? 'bg-emerald-600 text-white border-emerald-500'
                                : 'bg-slate-900 text-slate-300 border-slate-600 hover:bg-slate-700'
                            }`}
                          >
                            Nue-propriété
                          </button>
                          <button
                            type="button"
                            onClick={() => setDemembrementType('usufruit')}
                            className={`flex-1 px-2 py-1.5 rounded-lg text-[10px] sm:text-xs font-semibold border ${
                              demembrementType === 'usufruit'
                                ? 'bg-emerald-600 text-white border-emerald-500'
                                : 'bg-slate-900 text-slate-300 border-slate-600 hover:bg-slate-700'
                            }`}
                          >
                            Usufruit
                          </button>
                        </div>
                      </div>
                      <div>
                        <label className="block text-[10px] sm:text-xs font-semibold text-slate-300 mb-1.5">
                          Clé de démembrement (nue-propriété %)
                        </label>
                        <div className="flex items-center gap-2">
                          <input
                            type="range"
                            min={40}
                            max={90}
                            step={1}
                            value={demembrementCleNp}
                            onChange={(e) => setDemembrementCleNp(parseInt(e.target.value) || 0)}
                            className="flex-1"
                          />
                          <input
                            type="number"
                            min={40}
                            max={90}
                            value={demembrementCleNp}
                            onChange={(e) =>
                              setDemembrementCleNp(
                                Math.min(90, Math.max(40, parseInt(e.target.value) || 0))
                              )
                            }
                            className="w-16 px-2 py-1 bg-slate-900 border border-slate-600 rounded-lg text-white text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
                          />
                          <span className="text-slate-400 text-xs sm:text-sm">%</span>
                        </div>
                      </div>
                      <div>
                        <label className="block text-[10px] sm:text-xs font-semibold text-slate-300 mb-1.5">
                          Durée du démembrement (années)
                        </label>
                        <input
                          type="number"
                          min={5}
                          max={30}
                          value={demembrementDurationYears}
                          onChange={(e) =>
                            setDemembrementDurationYears(
                              Math.min(30, Math.max(5, parseInt(e.target.value) || 0))
                            )
                          }
                          className="w-full px-3 py-1.5 bg-slate-900 border border-slate-600 rounded-lg text-white text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] sm:text-xs font-semibold text-slate-300 mb-1.5">
                          Hypothèse de revalorisation annuelle (%)
                        </label>
                        <input
                          type="number"
                          min={-1}
                          max={2}
                          step={0.1}
                          value={demembrementRevalo}
                          onChange={(e) =>
                            setDemembrementRevalo(
                              Math.min(2, Math.max(-1, parseFloat(e.target.value) || 0))
                            )
                          }
                          className="w-full px-3 py-1.5 bg-slate-900 border border-slate-600 rounded-lg text-white text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
                        />
                      </div>
                    </div>
                  )}
                  
                  {/* Graphique de performance par SCPI */}
                  <div className="mb-4 sm:mb-6">
                    <h4 className="text-xs sm:text-sm font-bold text-white mb-2 sm:mb-3 flex items-center gap-1.5 sm:gap-2">
                      <BarChart3 className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-emerald-400" />
                      Revenus annuels par SCPI
                    </h4>
                    <div className="bg-slate-900 rounded-lg p-2 sm:p-4 border border-slate-700">
                      <ResponsiveContainer width="100%" height={150} className="sm:h-[200px]">
                        <BarChart data={portfolioAnalysis.scpiData}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#334155" />
                          <XAxis 
                            dataKey="name" 
                            tick={{ fill: '#94a3b8', fontSize: 10 }}
                            angle={-45}
                            textAnchor="end"
                            height={80}
                          />
                          <YAxis 
                            tick={{ fill: '#94a3b8', fontSize: 10 }}
                            label={{ value: '€', angle: -90, position: 'insideLeft', fill: '#94a3b8' }}
                          />
                          <Tooltip
                            contentStyle={{ backgroundColor: '#1e293b', border: '1px solid #334155', borderRadius: '8px' }}
                            formatter={(value: number) => [`${value.toLocaleString('fr-FR')}€`, 'Revenus annuels']}
                          />
                          <Bar dataKey="annualIncome" fill="#10b981" radius={[4, 4, 0, 0]} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </div>
                  
                  {/* Graphique camembert de répartition par SCPI */}
                  <div>
                    <h4 className="text-xs sm:text-sm font-bold text-white mb-2 sm:mb-3 flex items-center gap-1.5 sm:gap-2">
                      <PieChart className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-emerald-400" />
                      Répartition visuelle du portefeuille
                    </h4>
                    <div className="bg-slate-900 rounded-lg p-2 sm:p-4 border border-slate-700">
                      <div className="relative">
                        <ResponsiveContainer width="100%" height={200} className="sm:h-[300px]">
                          <RechartsPie>
                            <defs>
                              {portfolioAnalysis.scpiData.map((_, index) => {
                                const colors = ['#10b981', '#3b82f6', '#8b5cf6', '#f59e0b', '#ef4444', '#06b6d4'];
                                return (
                                  <linearGradient key={`grad-${index}`} id={`gradScpi-${index}`} x1="0" y1="0" x2="1" y2="1">
                                    <stop offset="0%" stopColor={colors[index % colors.length]} stopOpacity={1} />
                                    <stop offset="100%" stopColor={colors[index % colors.length]} stopOpacity={0.7} />
                                  </linearGradient>
                                );
                              })}
                            </defs>
                            <Pie
                              data={portfolioAnalysis.scpiData}
                              cx="50%"
                              cy="50%"
                              innerRadius="40%"
                              outerRadius="80%"
                              paddingAngle={2}
                              dataKey="percentage"
                              animationBegin={0}
                              animationDuration={800}
                            >
                              {portfolioAnalysis.scpiData.map((entry, index) => (
                                <Cell
                                  key={`cell-${entry.id}`}
                                  fill={`url(#gradScpi-${index})`}
                                  stroke="#1e293b"
                                  strokeWidth={2}
                                />
                              ))}
                            </Pie>
                            <Tooltip
                              content={({ active, payload }) => {
                                if (active && payload && payload.length) {
                                  const data = payload[0].payload;
                                  return (
                                    <div className="bg-slate-800 px-4 py-2 rounded-lg border border-slate-600 shadow-xl">
                                      <p className="text-white font-semibold text-sm">{data.name}</p>
                                      <p className="text-emerald-400 font-bold">{data.percentage.toFixed(1)}%</p>
                                      <p className="text-slate-300 text-xs mt-1">
                                        {data.amount.toLocaleString('fr-FR')}€ • {data.parts} part{data.parts > 1 ? 's' : ''}
                                      </p>
                                    </div>
                                  );
                                }
                                return null;
                              }}
                            />
                          </RechartsPie>
                        </ResponsiveContainer>
                        <div className="absolute top-1/2 left-1/2 transform -translate-x-1/2 -translate-y-1/2 text-center pointer-events-none">
                          <div className="text-xl sm:text-3xl font-bold text-white">{portfolioAnalysis.totalAmount.toLocaleString('fr-FR')}</div>
                          <div className="text-[10px] sm:text-xs text-slate-300">€ investis</div>
                        </div>
                      </div>
                      <div className="mt-3 sm:mt-4 grid grid-cols-1 sm:grid-cols-2 gap-1.5 sm:gap-2 max-h-32 sm:max-h-40 overflow-y-auto">
                        {portfolioAnalysis.scpiData.map((item, index) => {
                          const colors = ['#10b981', '#3b82f6', '#8b5cf6', '#f59e0b', '#ef4444', '#06b6d4'];
                          return (
                            <div key={item.id} className="flex items-center justify-between text-[10px] sm:text-xs">
                              <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 flex-1">
                                <div
                                  className="w-2 h-2 sm:w-3 sm:h-3 rounded-full flex-shrink-0"
                                  style={{ backgroundColor: colors[index % colors.length] }}
                                />
                                <span className="text-slate-300 truncate">{item.name}</span>
                              </div>
                              <span className="font-semibold text-white flex-shrink-0 ml-2">{item.percentage.toFixed(1)}%</span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                  
                  {/* Modifier la répartition du portefeuille */}
                  <details
                    className="group mt-4 sm:mt-6"
                    ref={(el) => {
                      if (el && Math.abs(portfolioAnalysis.totalPercentage - 100) > 0.1) {
                        el.open = true;
                      }
                    }}
                  >
                    <summary className="flex items-center justify-between mb-2 sm:mb-3 cursor-pointer hover:bg-slate-700/50 rounded-lg border border-slate-600 bg-slate-800/40 px-3 py-2 sm:px-4 sm:py-2.5 transition-colors list-none">
                      <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                        <PieChart className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-emerald-400 flex-shrink-0" />
                        <span className="text-xs sm:text-sm font-bold text-white truncate">
                          Modifier la répartition du portefeuille
                        </span>
                        <span className="text-[10px] sm:text-xs text-slate-400 flex-shrink-0">
                          &mdash; {selectedScpis.length} SCPI &mdash; Total : {portfolioAnalysis.totalPercentage.toFixed(1)} %
                        </span>
                      </div>
                      <div className="flex items-center gap-2 flex-shrink-0">
                        <span
                          onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            normalizePercentages();
                          }}
                          className="text-[10px] sm:text-xs px-2 sm:px-3 py-0.5 sm:py-1 bg-emerald-600/20 text-emerald-400 rounded-lg hover:bg-emerald-600/30 transition-colors"
                        >
                          Normaliser
                        </span>
                        <ChevronDown className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-slate-400 transition-transform group-open:rotate-180" />
                      </div>
                    </summary>
                    <div className="space-y-2 sm:space-y-3">
                      {portfolioAnalysis.scpiData.map((item, index) => {
                        const scpi = selectedScpis.find(s => s.id === item.id);
                        if (!scpi) return null;
                        
                        return (
                          <div key={item.id} className="bg-slate-900 rounded-lg p-2.5 sm:p-4 border border-slate-700">
                            <div className="flex items-center justify-between mb-1.5 sm:mb-2">
                              <div className="flex-1 min-w-0 pr-2">
                                <p className="text-xs sm:text-sm font-semibold text-white truncate">{scpi.name}</p>
                                <p className="text-[10px] sm:text-xs text-slate-400">
                                  {item.amount.toLocaleString('fr-FR', { maximumFractionDigits: 0 })}€ 
                                  {' • '}
                                  {item.parts} part{item.parts > 1 ? 's' : ''}
                                  {' • '}
                                  {item.yield.toFixed(2)}%
                                </p>
                              </div>
                              <div className="text-right flex-shrink-0">
                                <p className="text-base sm:text-lg font-bold text-emerald-400">{item.percentage.toFixed(1)}%</p>
                              </div>
                            </div>
                            <div className="flex items-center gap-2 sm:gap-3">
                              <input
                                type="range"
                                min="0"
                                max="100"
                                value={item.percentage}
                                onChange={(e) => {
                                  const newValue = parseFloat(e.target.value);
                                  updatePercentage(item.id, newValue);
                                }}
                                className="flex-1 h-1.5 sm:h-2 bg-slate-700 rounded-lg appearance-none cursor-pointer accent-emerald-500"
                              />
                              <input
                                type="number"
                                value={item.percentage.toFixed(1)}
                                onChange={(e) => {
                                  const newValue = parseFloat(e.target.value) || 0;
                                  updatePercentage(item.id, newValue);
                                }}
                                className="w-16 sm:w-20 px-1.5 sm:px-2 py-0.5 sm:py-1 bg-slate-800 border border-slate-600 rounded text-white text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
                                min="0"
                                max="100"
                                step="0.1"
                              />
                              <span className="text-slate-400 text-xs sm:text-sm w-4 sm:w-6">%</span>
                            </div>
                            <div className="mt-1.5 sm:mt-2 h-0.5 sm:h-1 bg-slate-700 rounded-full overflow-hidden">
                              <div
                                className="h-full bg-gradient-to-r from-emerald-500 to-emerald-400 transition-all duration-300"
                                style={{ width: `${item.percentage}%` }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                    {portfolioAnalysis.totalPercentage !== 100 && (
                      <div className="mt-2 sm:mt-3 p-2 sm:p-3 bg-yellow-500/10 border border-yellow-500/30 rounded-lg">
                        <p className="text-[10px] sm:text-xs text-yellow-400">
                          Total: {portfolioAnalysis.totalPercentage.toFixed(1)}%
                          {portfolioAnalysis.totalPercentage < 100 
                            ? ` (${(100 - portfolioAnalysis.totalPercentage).toFixed(1)}% non alloué)`
                            : ` (${(portfolioAnalysis.totalPercentage - 100).toFixed(1)}% en trop)`
                          }
                        </p>
                      </div>
                    )}
                  </details>
                </div>
              )}

              {/* ── Détail de votre sélection ── */}
              {selectedScpis.length > 0 && (
                <div className="bg-slate-800/50 rounded-lg border border-slate-700 overflow-hidden">
                  <p className="text-xs text-slate-300 px-4 pt-4 pb-3 font-semibold">Détail de votre sélection</p>
                  <div className="overflow-x-auto">
                    <table className="min-w-[780px] w-full text-xs">
                      <thead>
                        <tr className="border-b border-slate-700 text-[10px] uppercase tracking-wider text-slate-400">
                          <th className="text-left py-2.5 px-3">SCPI</th>
                          <th className="text-right py-2.5 px-2">Rendement</th>
                          <th className="text-right py-2.5 px-2">TOF</th>
                          <th className="text-right py-2.5 px-2">Prix part</th>
                          <th className="text-right py-2.5 px-2">Invest. min.</th>
                          <th className="text-right py-2.5 px-2">Capitalisation</th>
                          <th className="text-right py-2.5 px-2">Décote/Surcote</th>
                          <th className="text-center py-2.5 px-2">Détails</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-700/50">
                        {selectedScpis.map(scpi => {
                          const discountInfo = getScpiDiscountPremium(scpi);
                          const isExpanded = expandedScpiIds.has(scpi.id);
                          return (
                            <React.Fragment key={scpi.id}>
                              <tr
                                className="group hover:bg-slate-700/30 transition-colors cursor-pointer"
                                onClick={() => toggleExpandScpi(scpi.id)}
                              >
                                <td className="py-2.5 px-3">
                                  <div className="flex items-center gap-2">
                                    <div className="min-w-0 flex-1">
                                      <p className="font-semibold text-white truncate">{scpi.name}</p>
                                      <p className="text-[10px] text-slate-400 truncate">{scpi.managementCompany}</p>
                                    </div>
                                    <span className={`inline-block px-2 py-0.5 rounded text-[9px] font-semibold border flex-shrink-0 ${getCategoryColor(scpi.category)}`}>
                                      {scpi.category}
                                    </span>
                                  </div>
                                </td>
                                <td className="py-2.5 px-2 text-right">
                                  <span className="font-semibold text-violet-400">{scpi.yield.toFixed(2)}%</span>
                                </td>
                                <td className="py-2.5 px-2 text-right">
                                  <span className={`font-semibold ${(scpi.tof ?? 0) >= 95 ? 'text-emerald-400' : (scpi.tof ?? 0) >= 90 ? 'text-amber-400' : (scpi.tof ?? 0) > 0 ? 'text-red-400' : 'text-slate-500'}`}>
                                    {typeof scpi.tof === 'number' ? `${scpi.tof.toFixed(1)}%` : '—'}
                                  </span>
                                </td>
                                <td className="py-2.5 px-2 text-right text-white font-semibold tabular-nums">
                                  {scpi.price != null ? subscriptionPriceDisplay(scpi, (v) => `${v}€`) : '—'}
                                </td>
                                <td className="py-2.5 px-2 text-right text-slate-300 tabular-nums">
                                  {scpi.minInvestment != null
                                    ? scpi.minInvestment >= 1000
                                      ? `${(scpi.minInvestment / 1000).toFixed(0)}k€`
                                      : `${scpi.minInvestment}€`
                                    : '—'}
                                </td>
                                <td className="py-2.5 px-2 text-right text-slate-300">
                                  {scpi.capitalization || '—'}
                                </td>
                                <td className="py-2.5 px-2 text-right">
                                  {discountInfo.value == null ? (
                                    <span className="text-slate-500">—</span>
                                  ) : (
                                    <span className={getScpiDiscountPremiumClass(discountInfo.value)}>
                                      {discountInfo.formatted}
                                    </span>
                                  )}
                                </td>
                                <td className="py-2.5 px-2 text-center">
                                  <button
                                    onClick={(e) => { e.stopPropagation(); toggleExpandScpi(scpi.id); }}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-[10px] font-medium text-slate-400 hover:text-white hover:bg-slate-600/50 transition-colors"
                                  >
                                    {isExpanded ? 'Masquer' : 'Voir détails'}
                                    <ChevronDown className={`w-3 h-3 transition-transform ${isExpanded ? 'rotate-180' : ''}`} />
                                  </button>
                                </td>
                              </tr>
                              {isExpanded && (
                                <tr>
                                  <td colSpan={8} className="bg-slate-900/50 px-4 py-3 border-b border-slate-700/50">
                                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-x-6 gap-y-2 text-[11px]">
                                      <div>
                                        <p className="text-[10px] text-slate-500">Société de gestion</p>
                                        <p className="text-slate-300">{scpi.managementCompany}</p>
                                      </div>
                                      <div>
                                        <p className="text-[10px] text-slate-500">Horizon recommandé</p>
                                        <p className="text-slate-300">
                                          {scpi.dureeDetentionRecommandee ? `${scpi.dureeDetentionRecommandee} ans` : '≥ 8 ans'}
                                        </p>
                                      </div>
                                      <div>
                                        <p className="text-[10px] text-slate-500">Distribution</p>
                                        <p className="text-slate-300">
                                          {scpi.versementLoyers || 'Trimestrielle'}
                                        </p>
                                      </div>
                                      {scpi.reconstitutionValue != null && (
                                        <div>
                                          <p className="text-[10px] text-slate-500">Valeur reconstitution</p>
                                          <p className="text-slate-300">{scpi.reconstitutionValue}€</p>
                                        </div>
                                      )}
                                      {typeof scpi.ltv === 'number' && (
                                        <div>
                                          <p className="text-[10px] text-slate-500">Endettement</p>
                                          <p className="text-slate-300">{scpi.ltv}%</p>
                                        </div>
                                      )}
                                      <div>
                                        <p className="text-[10px] text-slate-500">Nombre d'immeubles</p>
                                        <p className="text-slate-300">
                                          {typeof scpi.assetsCount === 'number' ? scpi.assetsCount : 'N/A'}
                                        </p>
                                      </div>
                                      <div>
                                        <p className="text-[10px] text-slate-500">Secteur / Catégorie</p>
                                        <p className="text-slate-300">
                                          {scpi.category || 'N/A'}
                                        </p>
                                      </div>
                                    </div>
                                  </td>
                                </tr>
                              )}
                            </React.Fragment>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              <p className="text-xs text-slate-300">
                Ce récapitulatif est indicatif et ne constitue pas un conseil personnalisé. Votre projet sera
                analysé avec un conseiller avant toute décision.
              </p>
            </div>

            <div className="px-3 sm:px-6 py-3 sm:py-4 border-t border-slate-700 flex flex-col sm:flex-row gap-2 sm:gap-3 flex-shrink-0">
              <button
                onClick={() => setIsResultOpen(false)}
                className="flex-1 px-3 sm:px-4 py-2 sm:py-3 rounded-lg sm:rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-xs sm:text-sm font-semibold transition-colors"
              >
                Revenir au comparateur
              </button>
              <a
                href={CALENDLY_URL}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => setIsResultOpen(false)}
                className="flex-1 px-3 sm:px-4 py-2 sm:py-3 rounded-lg sm:rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-bold transition-colors flex items-center justify-center gap-1.5 sm:gap-2"
              >
                Valider ma sélection avec un expert
                <ArrowRight className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
              </a>
            </div>
          </div>
        </div>,
        document.body
      )}

    </div>
  );
};

export default SelectionSidebar;
