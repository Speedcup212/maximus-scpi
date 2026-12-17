import React, { useState, useEffect } from 'react';
import { functionHeaders } from '../utils/supabaseAuthHeaders';
import PgaMetricCard from './PgaMetricCard';
import {
  TrendingUp, Shield, Phone, Mail, User, Euro,
  ArrowRight, Award, Building2, Globe, BarChart3, Leaf,
  Target, Calculator, MessageCircle, Clock, FileText, Lock,
  ChevronRight, ChevronLeft, Zap, CheckCircle
} from 'lucide-react';
import { ScpiLandingData } from '../data/landingPagesData';
import { buildScpiLandingData } from '../utils/buildScpiLandingData';
import { createSlugFromName } from '../utils/scpiSlugMapper';
import SEOHead from './SEOHead';
import MaximusLogoFooter from './MaximusLogoFooter';
import EricAvatar from './EricAvatar';
import PieChart from './PieChart';
import ThematicSimulator from './ThematicSimulator';
import Logo from './Logo';
import Header from './Header';
import { scpiData } from '../data/scpiData';
import { CookieConsent } from './CookieConsent';
import LeadMagnetEmailForm from './LeadMagnetEmailForm';
import ScpiVisualAnalysis from './ScpiVisualAnalysis';
import ScpiDecisionHubPortal from './ScpiDecisionHubPortal';
import ScpiPublicationQualityNotice from './ScpiPublicationQualityNotice';
import ClosedSubscriptionNotice from './ClosedSubscriptionNotice';
import { isPrimaryMarketClosed, lastSubscriptionPriceLabel, CLOSED_SUBSCRIPTION_LABEL } from '../utils/primaryMarket';
import ScpiOfficialFacts from './ScpiOfficialFacts';
import { getScpiDatedDiscount } from '../utils/scpiDatedDiscount';
import {isPublishedWithReserves,isFeatureDisabled} from '../utils/scpiPublicationQuality';
import ScpiIndicatorHistory from './ScpiIndicatorHistory';
import { submitLead } from '../utils/leadSubmitter';
import { getLiveScpiData } from '../utils/scpiLiveData';
import { annualReferenceYear, distributionYearHelp, debtYearHelp, officialSourceHref } from '../utils/scpiFinancialProvenance';
import { feeStateOf, isProvenZeroFee } from '../utils/scpiFeeState';

interface OptimizedScpiLandingPageProps {
  scpiKey: string;
  onNavigateHome?: () => void;
  onNavigateToFaq?: () => void;
  onNavigateToAbout?: () => void;
  onNavigateToUnderstanding?: () => void;
  onNavigateToScpi?: (slug: string) => void;
  onContactClick?: () => void;
  onArticlesClick?: () => void;
  onComparateurClick?: () => void;
  onSimulateurClick?: (simulateurId: string) => void;
  isDarkMode?: boolean;
  toggleTheme?: () => void;
}

const OptimizedScpiLandingPage: React.FC<OptimizedScpiLandingPageProps> = ({
  scpiKey,
  onNavigateHome,
  onNavigateToFaq,
  onNavigateToAbout,
  onNavigateToUnderstanding,
  onNavigateToScpi,
  onContactClick,
  onArticlesClick,
  onComparateurClick,
  onSimulateurClick,
  isDarkMode = false,
  toggleTheme = () => {}
}) => {
  const built = buildScpiLandingData(scpiKey);

  if (!built) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <p className="text-red-600">SCPI non trouvée</p>
      </div>
    );
  }

  const landingData: ScpiLandingData = built.data;
  const isEditorial = built.isEditorial;

  const landingSlug = createSlugFromName(landingData.nom);
  const staticScpiData = scpiData.find(
    scpi => createSlugFromName(scpi.name) === landingSlug
  );
  const [realScpiData, setRealScpiData] = useState(staticScpiData);
  const subscriptionClosed = isPrimaryMarketClosed(realScpiData);
  const datedDiscount = realScpiData && !subscriptionClosed ? getScpiDatedDiscount(realScpiData) : null;

  useEffect(() => {
    let active = true;
    if (!staticScpiData) return () => { active = false; };

    void getLiveScpiData(staticScpiData).then((live) => {
      if (active) setRealScpiData(live);
    });

    return () => {
      active = false;
    };
  }, [landingSlug, staticScpiData]);

  const [formData, setFormData] = useState({
    nom: '',
    prenom: '',
    email: '',
    telephone: '',
    commentaire: ''
  });
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitStatus, setSubmitStatus] = useState<'idle' | 'success' | 'error'>('idle');

  useEffect(() => {
    const urlParams = new URLSearchParams(window.location.search);
    const utmSource = urlParams.get('utm_source');
    const utmMedium = urlParams.get('utm_medium');
    const utmCampaign = urlParams.get('utm_campaign');
    const gclid = urlParams.get('gclid');

    if (utmSource || utmMedium || utmCampaign || gclid) {
      console.log('📍 Paramètres Google Ads détectés et stockés:', { utmSource, utmMedium, utmCampaign, gclid });
      if (utmSource) sessionStorage.setItem('utm_source', utmSource);
      if (utmMedium) sessionStorage.setItem('utm_medium', utmMedium);
      if (utmCampaign) sessionStorage.setItem('utm_campaign', utmCampaign);
      if (gclid) sessionStorage.setItem('gclid', gclid);
    }
  }, []);

  const getColorScheme = (_key: string) => ({
    primary: 'from-[#0D1117] via-[#12372F] to-[#0D1117]',
    secondary: 'emerald',
    accent: 'teal',
  });

  const colors = getColorScheme(scpiKey);
  const useMaximusBrand = true;
  const isEmailLeadMagnet = scpiKey === 'iroko-zen' || scpiKey === 'novaxia-neo' || scpiKey === 'remake-live';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    setSubmitStatus('idle');

    try {
      const result = await submitLead({
        channel: 'scpi_page',
        form_type: 'lead_contact',
        context_type: 'scpi',
        context_slug: scpiKey,
        identity: {
          nom: formData.nom || '',
          prenom: formData.prenom || '',
          email: formData.email,
          telephone: formData.telephone || '',
        },
        message: formData.commentaire || '',
        answers: { scpi: landingData.nom },
      });

      if (!result.ok) {
        throw new Error(`SUPABASE_ERROR: ${result.error}`);
      }

      setSubmitStatus('success');

      const senderGroupId = 'LM_SCPI_SansFrais';
      try {
        console.log('📧 Ajout du contact à Sender, groupe:', senderGroupId);
        const senderResponse = await fetch(
          `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/sender-add-contact`,
          {
            method: 'POST',
            headers: functionHeaders(import.meta.env.VITE_SUPABASE_ANON_KEY),
            body: JSON.stringify({
              email: formData.email,
              group_id: senderGroupId,
              firstname: formData.prenom,
              lastname: formData.nom,
              fields: {
                scpi: landingData.nom,
                telephone: formData.telephone || ''
              }
            }),
          }
        );

        if (senderResponse.ok) {
          console.log('✅ Contact ajouté à Sender avec succès');
        } else {
          console.warn('⚠️ Erreur Sender (non bloquante):', await senderResponse.text());
        }
      } catch (senderError) {
        console.warn('⚠️ Erreur Sender (non bloquante):', senderError);
      }

      if (window.gtag) {
        console.log('📊 Envoi des événements de conversion Google Ads');
        window.gtag('event', 'conversion', {
          'send_to': `AW-CONVERSION_ID/${scpiKey.toUpperCase().replace(/-/g, '_')}`,
          'value': 1.0,
          'currency': 'EUR',
          'transaction_id': ''
        });

        window.gtag('event', 'generate_lead', {
          'event_category': `SCPI ${landingData.nom}`,
          'event_label': 'Formulaire Landing Page Simplifié',
          'value': 0
        });
      }

      console.log('✅ Redirection vers la page de remerciement');
      window.location.href = '/merci-landing-page.html';

      setFormData({
        nom: '',
        prenom: '',
        email: '',
        telephone: '',
        commentaire: ''
      });

    } catch (error: any) {
      console.error('❌ ERREUR CRITIQUE lors de la soumission:', error);

      if (error.message === 'CONFIGURATION_MANQUANTE') {
        console.error('🔧 Action requise: Vérifier les variables VITE_SUPABASE_URL et VITE_SUPABASE_ANON_KEY');
      } else if (error.message === 'IMPORT_SUPABASE_FAILED') {
        console.error('🔧 Action requise: Vérifier que supabaseClient.ts est accessible');
      } else if (error.message?.includes('SUPABASE_ERROR')) {
        console.error('🔧 Action requise: Vérifier la connexion à Supabase et les permissions de la table');
      } else if (error.message === 'INSERTION_FAILED') {
        console.error('🔧 Action requise: Vérifier la structure de la table et les règles RLS');
      }

      console.error('📋 Informations de diagnostic:', {
        url: window.location.href,
        userAgent: navigator.userAgent,
        timestamp: new Date().toISOString(),
        formData: { email: formData.email, hasPhone: !!formData.telephone },
        error: error.message || error
      });

      setSubmitStatus('error');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
    setFormData({
      ...formData,
      [e.target.name]: e.target.value
    });
  };

  const handleBackToHome = () => {
    if (onNavigateHome) {
      onNavigateHome();
    } else {
      window.location.href = '/';
    }
  };

  const handleContactClick = () => {
    if (onContactClick) {
      onContactClick();
    } else {
      window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' });
    }
  };

  const scrollToLeadForm = () => {
    document.getElementById('analyse-personnalisee')?.scrollIntoView({
      behavior: 'smooth',
      block: 'start'
    });
  };

  const annualDistributionYear = annualReferenceYear(realScpiData?.distributionReferencePeriod);
  const managementCompany = realScpiData?.company || landingData.societe_gestion;
  const creationYear = realScpiData?.creation || landingData.annee_creation;

  const formatCurrency = (amount: number): string => {
    if (!Number.isFinite(amount)) return 'Non disponible';
    if (amount >= 1000000000) {
      return (amount / 1000000000).toFixed(1) + ' Md€';
    } else if (amount >= 1000000) {
      return Math.round(amount / 1000000) + ' M€';
    }
    return Math.round(amount) + ' €';
  };

  const formatPercentage = (value: number): string => {
    return Number.isFinite(value) ? value.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' %' : 'Non disponible';
  };

  const canonicalUrl = `https://maximusscpi.com/${landingData.slug}/`;

  return (
    <div className="min-h-screen bg-[#F8FAFC]">
      <SEOHead
        title={`SCPI ${landingData.nom} : analyse, rendement et avis | MaximusSCPI`}
        description={landingData.description_courte || `Analyse complète de la SCPI ${landingData.nom} : rendement, capitalisation, frais, répartition et points de vigilance.`}
        canonical={canonicalUrl}
      />
      <Header
        isDarkMode={isDarkMode}
        toggleTheme={toggleTheme}
        onContactClick={onContactClick || (() => {})}
        onAboutClick={onNavigateToAbout || (() => {})}
        onLogoClick={onNavigateHome}
        onFaqClick={onNavigateToFaq}
        onScpiPageClick={onNavigateToScpi}
        onUnderstandingClick={onNavigateToUnderstanding}
        onAboutSectionClick={onNavigateToAbout}
        onComparateurClick={onComparateurClick}
        onSimulateurClick={onSimulateurClick}
        onArticlesClick={onArticlesClick}
        currentView="scpi-landing"
      />
      <div id="scpi-synthese" data-testid="scpi-premium-summary" className="bg-[#0D1117] bg-[radial-gradient(ellipse_at_top_left,_#173D34_0%,_#0D1117_55%)] text-white scroll-mt-24">
        <div className="max-w-7xl mx-auto px-4 sm:px-7 lg:px-10 pt-6 sm:pt-9 pb-10 sm:pb-14">
          <div className="flex items-center gap-2 text-xs sm:text-sm text-slate-300 mb-6 sm:mb-8">
            <a href="/comparateur-scpi/" className="font-medium text-emerald-200 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-emerald-300">Toutes les SCPI</a>
            <ChevronRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span className="min-w-0 break-words">{landingData.nom}</span>
          </div>
          <div className="grid lg:grid-cols-[minmax(0,1.65fr)_minmax(300px,0.85fr)] gap-6 lg:gap-9 items-start">
            <div className="min-w-0 space-y-5">
              <div>
                <p className="mb-2 text-xs font-semibold tracking-[0.12em] uppercase text-emerald-200">Analyse SCPI</p>
                <h1 className="text-[2.4rem] sm:text-5xl lg:text-[3.4rem] font-semibold tracking-tight leading-[1.08] break-words">
                  SCPI {landingData.nom}
                </h1>
                <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm sm:text-base text-slate-300">
                  {managementCompany && <span>Gérée par <span className="font-medium text-white">{managementCompany}</span></span>}
                  {creationYear > 0 && <span>Créée en {creationYear}</span>}
                </div>
                {realScpiData && isPublishedWithReserves(realScpiData) && (
                  <p className="mt-3 inline-flex rounded-md border border-amber-400/40 bg-amber-400/10 px-2.5 py-1.5 text-xs font-semibold text-amber-100">Données publiées avec réserves · {realScpiData.maximusSourcePeriode || 'période non renseignée'}</p>
                )}
              </div>

              <div data-testid="scpi-primary-risk" className="flex items-start gap-3 rounded-xl border border-amber-300/25 bg-amber-300/[0.07] p-3.5 sm:p-4">
                <Shield className="mt-0.5 h-5 w-5 shrink-0 text-amber-200" aria-hidden="true" />
                <p className="text-sm leading-relaxed text-slate-100">
                  <strong className="font-semibold text-amber-100">Risque de perte en capital.</strong>{' '}
                  Revenus non garantis, liquidité limitée. Les performances passées ne préjugent pas des performances futures.
                  {' '}<a href="#scpi-risques-frais" className="underline underline-offset-2 text-amber-100 hover:text-white">Risques et frais</a>
                </p>
              </div>

              {realScpiData ? (
                <div className="rounded-2xl border border-white/15 bg-[#111C22] p-3 sm:p-5">
                  <div className="flex flex-col sm:flex-row sm:items-baseline sm:justify-between gap-1 mb-4 px-1">
                    <h2 className="text-lg font-semibold text-white tracking-tight">Indicateurs essentiels</h2>
                    <div className="text-xs leading-relaxed text-slate-300">
                      Bulletin : {realScpiData.periodeBulletinTrimestriel || 'période non indiquée'}
                    </div>
                  </div>

                  {subscriptionClosed && (
                    <ClosedSubscriptionNotice scpi={realScpiData} className="mb-3" />
                  )}
                  <div className="grid grid-cols-2 gap-3 mb-3">
                    <section data-testid="scpi-td-metric"
                      className="min-w-0 rounded-xl border border-white/15 bg-[#17282E] p-3.5 sm:p-4 min-h-[132px]">
                      <div className="text-xs font-medium text-slate-200">
                        Taux de distribution (TD){annualDistributionYear !== null ? ` ${annualDistributionYear}` : ''}
                      </div>
                      <div className="mt-2 text-2xl sm:text-[32px] font-semibold text-white tabular-nums break-words">
                        {formatPercentage(realScpiData.yield)}
                      </div>
                      <p className="mt-2 text-xs sm:text-[13px] text-white/70">
                        {distributionYearHelp(realScpiData.distributionReferencePeriod)}
                      </p>
                      {officialSourceHref(realScpiData.distributionReferenceUrl) && (
                        <a href={officialSourceHref(realScpiData.distributionReferenceUrl)!} target="_blank"
                          rel="noopener noreferrer" className="mt-2 inline-block text-xs text-white/85 underline underline-offset-2">
                          Publication officielle
                        </a>
                      )}
                    </section>
                    <PgaMetricCard scpi={realScpiData} variant="hero" className="min-w-0 !bg-[#17282E] !p-3.5 sm:!p-4 [&>div:nth-child(2)]:!text-white [&>div:nth-child(2)]:!font-semibold [&>div:nth-child(2)]:break-words" />
                  </div>
                  <button type="button" onClick={scrollToLeadForm} className="lg:hidden mb-3 flex w-full items-center justify-center gap-2 rounded-xl bg-[#00C896] px-4 py-3.5 font-bold text-[#0D1117] hover:bg-[#00B789] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-emerald-200" data-testid="scpi-mobile-lead-cta">
                    Échanger sur mon projet <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </button>

                  <div className="grid grid-cols-2 xl:grid-cols-4 gap-2.5">
                    {[
                      {
                        label: 'Capitalisation',
                        value: formatCurrency(realScpiData.capitalization),
                        help: 'Taille de la SCPI'
                      },
                      subscriptionClosed ? {
                        label: 'Prix de la part',
                        value: CLOSED_SUBSCRIPTION_LABEL,
                        help: lastSubscriptionPriceLabel(realScpiData, formatCurrency) ?? 'Parts échangées sur le marché secondaire'
                      } : {
                        label: 'Prix de la part',
                        value: formatCurrency(realScpiData.price),
                        help: 'Prix de souscription'
                      },
                      subscriptionClosed ? {
                        label: 'Décote / surcote',
                        value: 'Non calculée',
                        help: 'Souscription fermée : pas de prix de souscription actuel'
                      } : {
                        label: datedDiscount ? datedDiscount.label : (realScpiData.discount <= 0 ? 'Décote' : 'Surcote'),
                        value: datedDiscount ? datedDiscount.formatted : realScpiData.discountQaStatus === 'publishable'
                          ? `${Math.abs(realScpiData.discount).toFixed(2).replace('.', ',')} %`
                          : 'À vérifier',
                        help: datedDiscount ? datedDiscount.comparisonLabel : realScpiData.valeurReconstitution
                          ? `${formatCurrency(realScpiData.price)} vs ${formatCurrency(realScpiData.valeurReconstitution)}`
                          : 'Vs valeur du patrimoine'
                      },
                      {
                        label: 'TOF',
                        value: formatPercentage(realScpiData.tof),
                        help: 'Occupation financière'
                      },
                      {
                        label: 'Endettement',
                        value: realScpiData.debt !== undefined ? formatPercentage(realScpiData.debt) : 'ND',
                        help: debtYearHelp(realScpiData.debtReferencePeriod),
                        sourceHref: officialSourceHref(realScpiData.debtReferenceUrl)
                      },
                      {
                        label: 'WALB / WALT',
                        value:
                          realScpiData.walb !== undefined && realScpiData.walt !== undefined
                            ? `${realScpiData.walb.toFixed(1).replace('.', ',')} / ${realScpiData.walt.toFixed(1).replace('.', ',')} ans`
                            : 'ND',
                        help: 'Sorties possibles / baux restants'
                      },
                      scpiKey === 'comete'
                        ? {
                            label: 'Revalorisation',
                            value: '+5,3 %',
                            help: '237,50 € → 250 €'
                          }
                        : {
                            label: "Frais d'entrée",
                            value: ['value', 'zero'].includes(feeStateOf(realScpiData)) ? formatPercentage(realScpiData.fees) : feeStateOf(realScpiData) === 'not_applicable' ? 'Non applicable' : 'ND',
                            help: isProvenZeroFee(realScpiData) ? 'Sans frais de souscription' : feeStateOf(realScpiData) === 'not_applicable' ? 'Souscription au marché primaire fermée' : feeStateOf(realScpiData) === 'unknown' ? 'Frais de souscription non communiqués' : 'Frais de souscription TTC'
                          },
                      {
                        label: 'Délai de jouissance',
                        value: realScpiData.delaiJouissance !== undefined
                          ? realScpiData.delaiJouissance === 0
                            ? 'Immédiat'
                            : `${realScpiData.delaiJouissance} mois`
                          : 'ND',
                        help: 'Avant le droit aux distributions'
                      }
                    ].map((metric) => (
                      <div
                        key={metric.label}
                        className="min-w-0 rounded-xl border border-white/10 bg-[#0F1A20] p-3.5 flex flex-col gap-2 justify-between"
                      >
                        <div className="text-xs font-medium text-slate-300 break-words">
                          {metric.label}
                        </div>

                        <div
                          className="font-semibold text-white leading-tight tabular-nums text-lg sm:text-xl break-words"
                        >
                          {metric.value}
                        </div>

                        <div className="text-xs leading-snug text-slate-300 break-words">
                          {metric.help}
                          {'sourceHref' in metric && metric.sourceHref && (
                            <a href={metric.sourceHref} target="_blank" rel="noopener noreferrer"
                              className="block mt-1 underline underline-offset-2 text-white/80">
                              Rapport officiel
                            </a>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>

                  <p className="mt-3 text-xs leading-relaxed text-slate-300 px-1">
                    Chaque indicateur conserve sa propre période de référence. <a href="#scpi-documents" className="font-medium text-emerald-200 underline underline-offset-2 hover:text-white">Consulter les sources officielles</a>.
                  </p>
                </div>
              ) : (
                <p className="rounded-xl border border-white/15 bg-white/5 p-4 text-sm text-slate-200">Les indicateurs financiers ne sont pas disponibles pour cette fiche.</p>
              )}

              {(landingData.avantages.length > 0 || landingData.points_attention.length > 0) && (
                <div className="grid sm:grid-cols-2 gap-3">
                  {landingData.avantages.length > 0 && (
                    <div className="rounded-xl border border-white/10 p-4">
                      <h2 className="font-semibold text-white text-sm mb-3">Caractéristiques de la SCPI</h2>
                      <ul className="space-y-2 text-sm text-slate-200">
                        {landingData.avantages.map((avantage, index) => (
                          <li key={index} className="flex items-start gap-2">
                            <span className="mt-2 h-1.5 w-1.5 rounded-full bg-emerald-300 shrink-0" aria-hidden="true" />
                            <span>{avantage.includes('capital investi à 100 %') ? '0 % de frais de souscription (autres frais possibles).' : avantage}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  <div className="rounded-xl border border-amber-300/20 p-4">
                    <h2 className="font-semibold text-amber-100 text-sm mb-3">Points de vigilance</h2>
                    {landingData.points_attention.length > 0 ? (
                      <ul className="space-y-2 text-sm text-slate-200">
                        {landingData.points_attention.map((point, index) => (
                          <li key={index} className="flex items-start gap-2">
                            <span className="mt-2 h-1.5 w-1.5 rounded-full bg-amber-200 shrink-0" aria-hidden="true" />
                            <span>{point}</span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-sm text-slate-200">Consultez le Radar, la trajectoire et les documents officiels. L’absence de point listé ne signifie pas absence de risque.</p>
                    )}
                  </div>
                </div>
              )}
            </div>

            <aside className="lg:sticky lg:top-24 min-w-0">
              <div className="rounded-2xl border border-slate-200 bg-[#F8FAFC] p-5 sm:p-7 text-slate-900 shadow-[0_20px_80px_rgba(0,0,0,0.25)]">
                <div className="flex items-center gap-3 pb-5 border-b border-slate-200">
                  <div className="rounded-full ring-2 ring-emerald-700/20 shrink-0">
                    <EricAvatar size={52} />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-slate-900">Éric Bellaiche</p>
                    <p className="text-xs leading-relaxed text-slate-600">CIF · ORIAS n° 13001580</p>
                  </div>
                </div>

                <h2 className="mt-5 text-2xl font-semibold tracking-tight leading-tight text-slate-950">
                  Cette SCPI a-t-elle sa place dans votre patrimoine ?
                </h2>
                <p className="mt-3 text-sm leading-relaxed text-slate-600">
                  Échangez avec un conseiller spécialisé en SCPI sur votre projet, votre horizon et vos besoins de liquidité.
                </p>
                <ul className="mt-4 space-y-2 text-sm text-slate-700">
                  {['Cohérence avec votre allocation', 'Coûts, fiscalité et risques', 'Alternative ou comparaison de SCPI'].map(item => (
                    <li key={item} className="flex items-start gap-2"><CheckCircle className="h-4 w-4 mt-0.5 shrink-0 text-emerald-700" aria-hidden="true" />{item}</li>
                  ))}
                </ul>

                <button
                  type="button"
                  onClick={scrollToLeadForm}
                  data-testid="scpi-primary-lead-cta"
                  className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#00C896] px-4 py-3.5 text-sm sm:text-base font-bold text-[#0D1117] transition hover:bg-[#00B789] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-emerald-700"
                >
                  Obtenir mon analyse personnalisée
                  <ArrowRight className="h-5 w-5 shrink-0" aria-hidden="true" />
                </button>
                <p className="mt-3 text-center text-xs text-slate-600">Gratuit · Sans engagement</p>
                <p className="mt-3 text-xs leading-relaxed text-slate-600">
                  Un conseil personnalisé nécessite au préalable un recueil de votre situation.
                </p>
                <a href="/comparateur-scpi/" className="mt-5 flex items-center justify-center gap-2 border-t border-slate-200 pt-4 text-sm font-semibold text-emerald-800 underline-offset-4 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-700">
                  Comparer les SCPI <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </a>
              </div>
            </aside>
          </div>
        </div>
      </div>

      <ScpiDecisionHubPortal
        scpiSlug={landingSlug}
        canSimulate={Boolean(landingData.simulator && !subscriptionClosed && !(realScpiData && isFeatureDisabled(realScpiData, 'suitability_recommendations')))}
      />

      <ScpiVisualAnalysis
        scpi={realScpiData}
        scpiSlug={landingSlug}
        landingData={landingData}
      />

      {useMaximusBrand && (
        <div
          aria-hidden="true"
          className="h-8 sm:h-10 bg-gradient-to-b from-[#0D1117] via-[#DFF3EC] to-[#F8FAFC]"
        />
      )}

      {realScpiData && isFeatureDisabled(realScpiData,'uncertified_history_comparison') ? (
        <div data-testid="scpi-history-restricted" className="mx-auto max-w-6xl rounded-lg border border-slate-200 bg-white p-4 text-sm text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300">Évolution historique détaillée : non calculée pour cette période. Les données officielles restent consultables avec leurs dates de référence.</div>
      ) : <ScpiIndicatorHistory scpiSlug={landingSlug} scpiName={landingData.nom} />}

      <div id="scpi-patrimoine" className={useMaximusBrand ? 'bg-[#F8FAFC] pb-12 sm:pb-14' : 'bg-white py-10 sm:py-12'}>
        <div className={`max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 ${useMaximusBrand ? 'pt-4 sm:pt-6' : ''}`}>
          <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3 mb-7">
            <div>
              <p className="text-sm font-semibold uppercase tracking-wide text-slate-500">Patrimoine</p>
              <h2 className="mt-1 text-2xl sm:text-3xl font-bold text-gray-900">
                Où investit {landingData.nom} ?
              </h2>
            </div>
            <p className="text-sm text-gray-500 max-w-xl">
              Répartition géographique et sectorielle du patrimoine à partir des dernières données structurées disponibles.
            </p>
          </div>

          <div className="grid md:grid-cols-2 gap-5">
            <div className={useMaximusBrand
              ? 'rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-sm'
              : 'rounded-2xl border border-slate-200 bg-slate-50 p-5 sm:p-6'
            }>
              <div className="flex items-center gap-2 mb-4">
                <Globe className="w-5 h-5 text-slate-700" />
                <h3 className="text-lg font-bold text-gray-900">Géographie</h3>
              </div>
              {Object.keys(landingData.geographie).length === 0 ? (
                <div className="flex items-center justify-center h-[220px] text-gray-500 text-center px-4">
                  Répartition géographique non disponible.
                </div>
              ) : (
                <div className="grid sm:grid-cols-[220px_1fr] gap-4 items-center">
                  <div className="flex justify-center">
                    <PieChart
                      data={Object.entries(landingData.geographie).map(([pays, pct], index) => ({
                        name: pays,
                        value: pct,
                        color: [
                          '#3b82f6', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6',
                          '#06b6d4', '#84cc16', '#f97316', '#ec4899', '#6366f1'
                        ][index % 10]
                      }))}
                      width={220}
                      height={220}
                      showLabels={true}
                    />
                  </div>
                  <div className="space-y-1.5 text-sm">
                    {Object.entries(landingData.geographie).map(([pays, pct], index) => (
                      <div key={pays} className="flex items-center gap-2">
                        <div
                          className="w-2.5 h-2.5 rounded-full"
                          style={{ backgroundColor: [
                            '#3b82f6', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6',
                            '#06b6d4', '#84cc16', '#f97316', '#ec4899', '#6366f1'
                          ][index % 10] }}
                        />
                        <span className="text-gray-700 truncate">{pays}</span>
                        <span className="ml-auto font-semibold text-gray-900">{pct}%</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className={useMaximusBrand
              ? 'rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-sm'
              : 'rounded-2xl border border-slate-200 bg-slate-50 p-5 sm:p-6'
            }>
              <div className="flex items-center gap-2 mb-4">
                <Building2 className="w-5 h-5 text-slate-700" />
                <h3 className="text-lg font-bold text-gray-900">Secteurs</h3>
              </div>
              {Object.keys(landingData.secteurs).length === 0 ? (
                <div className="flex items-center justify-center h-[220px] text-gray-500 text-center px-4">
                  Répartition sectorielle non disponible.
                </div>
              ) : (
                <div className="grid sm:grid-cols-[220px_1fr] gap-4 items-center">
                  <div className="flex justify-center">
                    <PieChart
                      data={Object.entries(landingData.secteurs).map(([secteur, pct], index) => ({
                        name: secteur,
                        value: pct,
                        color: [
                          '#1e40af', '#059669', '#d97706', '#dc2626', '#7c3aed',
                          '#0891b2', '#65a30d', '#ea580c', '#be185d', '#4f46e5'
                        ][index % 10]
                      }))}
                      width={220}
                      height={220}
                      showLabels={true}
                    />
                  </div>
                  <div className="space-y-1.5 text-sm">
                    {Object.entries(landingData.secteurs).map(([secteur, pct], index) => (
                      <div key={secteur} className="flex items-center gap-2">
                        <div
                          className="w-2.5 h-2.5 rounded-full"
                          style={{ backgroundColor: [
                            '#1e40af', '#059669', '#d97706', '#dc2626', '#7c3aed',
                            '#0891b2', '#65a30d', '#ea580c', '#be185d', '#4f46e5'
                          ][index % 10] }}
                        />
                        <span className="text-gray-700 truncate">{secteur}</span>
                        <span className="ml-auto font-semibold text-gray-900">{pct}%</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>


      {useMaximusBrand && (
        <div
          aria-hidden="true"
          className="h-8 sm:h-10 bg-gradient-to-b from-[#F8FAFC] via-[#E2F1EC] to-slate-950"
        />
      )}

      <section id="scpi-risques-frais" className="scroll-mt-36 bg-slate-950 text-white">
        <div className="mx-auto max-w-7xl px-4 pt-9 sm:px-6">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-emerald-300">Prudence et coûts</p>
          <h2 className="mt-2 text-2xl font-bold sm:text-3xl">Risques et frais de {landingData.nom}</h2>
          {realScpiData && isPublishedWithReserves(realScpiData) && (
            <details data-testid="scpi-financial-details" className="mt-5 rounded-xl border border-white/15 bg-white/5">
              <summary className="cursor-pointer px-5 py-4 text-sm font-semibold text-slate-100 hover:text-emerald-200">
                Consulter les données financières et patrimoniales détaillées
              </summary>
              <div className="border-t border-white/10 px-3 pb-4 pt-4 sm:px-5">
                <ScpiOfficialFacts scpi={realScpiData} />
              </div>
            </details>
          )}
        </div>

      <div className="bg-gradient-to-r from-gray-800 to-gray-900 text-white py-12">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex items-start gap-4">
            <Shield className="w-8 h-8 text-yellow-400 flex-shrink-0 mt-1" />
            <div>
              <h3 className="text-xl font-bold mb-4">Informations importantes</h3>
              <div className="space-y-3 text-gray-300 text-sm">
                <p>
                  <strong>Risques :</strong> L'investissement en SCPI présente des risques de perte en capital, des revenus non garantis et une liquidité limitée. Les performances passées ne préjugent pas des performances futures.
                </p>
                <p>
                  <strong>Durée recommandée :</strong> 8 à 10 ans minimum. Les SCPI sont des placements de long terme.
                </p>
                <p>
                  <strong>Frais :</strong> Frais de souscription : {landingData.frais_souscription}{/%$/.test(landingData.frais_souscription) ? ' TTC' : ''}.
                  {realScpiData?.fraisGestionDetails?.kind === 'geographic_tiers' && (
                    <span> Frais de gestion sur les loyers encaissés :
                      {' '}{realScpiData.fraisGestionDetails.euro_zone_percent.toFixed(2).replace('.', ',')} % HT (zone euro) /
                      {' '}{realScpiData.fraisGestionDetails.outside_euro_zone_percent.toFixed(2).replace('.', ',')} % HT (hors zone euro).
                      Aucun taux moyen unique ne peut être indiqué.
                    </span>
                  )}{' '}Consultez la note d'information complète avant tout investissement.
                </p>
                <p>
                  <strong>Conseiller :</strong> Eric Bellaiche - CIF enregistré à l'ORIAS sous le numéro 13001580.
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>

      </section>

      {landingData.simulator && !(realScpiData && isFeatureDisabled(realScpiData,'suitability_recommendations')) && (
        <div id="scpi-simulateur" className="bg-slate-50 py-8 scroll-mt-36">
          <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8">
            <details className="group rounded-2xl border border-slate-200 bg-white shadow-sm">
              <summary className="cursor-pointer list-none p-5 sm:p-6 flex items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-blue-50 flex items-center justify-center">
                    <Calculator className="w-5 h-5 text-blue-600" />
                  </div>
                  <div>
                    <div className="font-bold text-gray-900">Simuler mes revenus avec {landingData.nom}</div>
                    <div className="text-sm text-gray-500">Ouvrir le simulateur uniquement si vous en avez besoin</div>
                  </div>
                </div>
                <ChevronRight className="w-5 h-5 text-gray-400 transition-transform group-open:rotate-90" />
              </summary>
              <div className="border-t border-slate-200 p-4 sm:p-6">
                {subscriptionClosed ? (
                  <ClosedSubscriptionNotice scpi={realScpiData} variant="simulation" />
                ) : (
                  <ThematicSimulator
                    defaultInvestment={landingData.simulator.defaultInvestment}
                    defaultYield={landingData.simulator.defaultYield}
                    title={landingData.simulator.title}
                    subtitle={landingData.simulator.subtitle}
                    theme={landingData.simulator.theme}
                  />
                )}
              </div>
            </details>
          </div>
        </div>
      )}

      <section id="analyse-personnalisee" className="scroll-mt-36 bg-white py-12 sm:py-16">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="grid gap-8 lg:grid-cols-[0.85fr_1.15fr] lg:items-start">
            <div className="lg:sticky lg:top-24">
              <p className="text-sm font-bold uppercase tracking-[0.16em] text-emerald-700">Analyse personnalisée</p>
              <h2 className="mt-2 text-3xl sm:text-4xl font-extrabold leading-tight text-slate-950">
                Échangeons sur votre projet SCPI
              </h2>
              <p className="mt-4 text-base sm:text-lg leading-relaxed text-slate-600">
                Présentez votre projet concernant {landingData.nom}. Un échange avec le conseiller permettra de recueillir votre situation avant toute recommandation personnalisée.
              </p>

              <div className="mt-6 space-y-3 text-sm text-slate-700">
                <div className="flex items-start gap-3">
                  <CheckCircle className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
                  <span>Lecture de la SCPI dans votre allocation globale.</span>
                </div>
                <div className="flex items-start gap-3">
                  <CheckCircle className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
                  <span>Prise en compte de l'horizon, de la liquidité et de la fiscalité.</span>
                </div>
                <div className="flex items-start gap-3">
                  <CheckCircle className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
                  <span>Premier échange gratuit et sans engagement.</span>
                </div>
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-slate-50 p-5 sm:p-7 shadow-sm">
              {isEmailLeadMagnet ? (
                <LeadMagnetEmailForm />
              ) : (
                <>
                  <div className="mb-6 flex items-center gap-3">
                    <div className="rounded-full border-2 border-[#00C896] shadow-md">
                      <EricAvatar size={52} />
                    </div>
                    <div>
                      <p className="font-bold text-slate-900">Eric Bellaiche · MaximusSCPI</p>
                      <p className="text-sm text-slate-500">Demande d'analyse personnalisée</p>
                    </div>
                  </div>

                  {submitStatus === 'success' ? (
                    <div className="rounded-xl border-2 border-emerald-500 bg-emerald-50 p-6 text-center">
                      <CheckCircle className="mx-auto mb-4 h-14 w-14 text-emerald-600" />
                      <h3 className="text-xl font-bold text-gray-900 mb-2">Demande envoyée avec succès !</h3>
                      <p className="text-gray-700">Éric vous recontactera pour échanger sur votre projet.</p>
                    </div>
                  ) : (
                    <form onSubmit={handleSubmit} className="space-y-4">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label htmlFor="scpi-lead-prenom" className="block text-sm font-semibold text-gray-800 mb-2">Prénom *</label>
                          <input
                            type="text"
                            id="scpi-lead-prenom"
                            name="prenom"
                            required
                            value={formData.prenom}
                            onChange={handleChange}
                            className="w-full rounded-xl border-2 border-gray-300 bg-white px-4 py-3 text-gray-900 focus:border-transparent focus:ring-2 focus:ring-emerald-500"
                            placeholder="Jean"
                          />
                        </div>
                        <div>
                          <label htmlFor="scpi-lead-nom" className="block text-sm font-semibold text-gray-800 mb-2">Nom *</label>
                          <input
                            type="text"
                            id="scpi-lead-nom"
                            name="nom"
                            required
                            value={formData.nom}
                            onChange={handleChange}
                            className="w-full rounded-xl border-2 border-gray-300 bg-white px-4 py-3 text-gray-900 focus:border-transparent focus:ring-2 focus:ring-emerald-500"
                            placeholder="Dupont"
                          />
                        </div>
                      </div>

                      <div>
                        <label htmlFor="scpi-lead-email" className="block text-sm font-semibold text-gray-800 mb-2">Adresse e-mail *</label>
                        <input
                          type="email"
                          id="scpi-lead-email"
                            name="email"
                          required
                          value={formData.email}
                          onChange={handleChange}
                          className="w-full rounded-xl border-2 border-gray-300 bg-white px-4 py-3 text-gray-900 focus:border-transparent focus:ring-2 focus:ring-emerald-500"
                          placeholder="vous@exemple.com"
                        />
                      </div>

                      <div>
                        <label htmlFor="scpi-lead-telephone" className="block text-sm font-semibold text-gray-800 mb-2">Téléphone *</label>
                        <input
                          type="tel"
                          id="scpi-lead-telephone"
                            name="telephone"
                          required
                          value={formData.telephone}
                          onChange={handleChange}
                          className="w-full rounded-xl border-2 border-gray-300 bg-white px-4 py-3 text-gray-900 focus:border-transparent focus:ring-2 focus:ring-emerald-500"
                          placeholder="06 12 34 56 78"
                        />
                      </div>

                      <div>
                        <label htmlFor="scpi-lead-commentaire" className="block text-sm font-semibold text-gray-800 mb-2">Votre message (facultatif)</label>
                        <textarea
                          id="scpi-lead-commentaire"
                            name="commentaire"
                          value={formData.commentaire}
                          onChange={handleChange}
                          rows={3}
                          className="w-full resize-none rounded-xl border-2 border-gray-300 bg-white px-4 py-3 text-gray-900 focus:border-transparent focus:ring-2 focus:ring-emerald-500"
                          placeholder="Vos questions ou précisions..."
                        />
                      </div>

                      {submitStatus === 'error' && (
                        <div className="rounded-xl border-2 border-red-200 bg-red-50 p-4 text-center">
                          <p className="text-sm text-red-700">Une erreur est survenue. Veuillez réessayer.</p>
                        </div>
                      )}

                      <button
                        type="submit"
                        disabled={isSubmitting}
                        className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#00C896] px-6 py-4 font-bold text-[#0D1117] shadow-lg shadow-emerald-900/15 transition hover:bg-[#00B789] disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {isSubmitting ? (
                          <>
                            <div className="h-5 w-5 animate-spin rounded-full border-b-2 border-[#0D1117]" />
                            <span>Envoi en cours...</span>
                          </>
                        ) : (
                          <>
                            <Mail className="h-5 w-5" />
                            <span>Obtenir mon analyse personnalisée</span>
                          </>
                        )}
                      </button>

                      <div className="flex flex-wrap items-center justify-center gap-x-6 gap-y-2 pt-2 text-xs text-gray-600">
                        <div className="flex items-center gap-1"><CheckCircle className="h-4 w-4 text-emerald-600" /><span>Gratuit</span></div>
                        <div className="flex items-center gap-1"><Shield className="h-4 w-4 text-slate-600" /><span>Sans engagement</span></div>
                        
                      </div>
                    </form>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      </section>

      <section id="scpi-documents" data-testid="scpi-documents-section" className="scroll-mt-36 bg-[#EAF5F0] py-10 text-slate-900">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
          <p className="text-xs font-bold uppercase tracking-[0.14em] text-emerald-800">Traçabilité</p>
          <h2 className="mt-2 text-2xl font-extrabold sm:text-3xl">Documents et sources officielles</h2>
          <p className="mt-2 max-w-3xl text-sm text-slate-700">
            Les périodes et les sources restent consultables. Chaque indicateur conserve sa propre date de référence.
          </p>
          {realScpiData ? (
            <details data-testid="scpi-sources-details" className="mt-5 rounded-xl border border-emerald-900/15 bg-white shadow-sm">
              <summary className="cursor-pointer px-5 py-4 text-sm font-bold text-slate-900">
                Voir les références documentaires et dates de publication
              </summary>
              <div className="border-t border-slate-200 p-3 sm:p-5">
                <ScpiPublicationQualityNotice scpi={realScpiData} />
              </div>
            </details>
          ) : (
            <p className="mt-4 text-sm text-slate-700">Références détaillées non disponibles pour cette fiche.</p>
          )}
        </div>
      </section>

      <footer className="bg-gray-900 text-white py-12">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex justify-center mb-8">
            <MaximusLogoFooter className="h-12 w-auto" />
          </div>

          <div className="text-center space-y-4">
            <div className="flex flex-wrap justify-center gap-6 text-xs text-gray-400">
              <a href="/mentions-legales" className={`hover:text-${colors.secondary}-400 transition-colors`}>
                Mentions légales
              </a>
              <a href="/politique-confidentialite" className={`hover:text-${colors.secondary}-400 transition-colors`}>
                Politique de confidentialité
              </a>
              <a href="/conditions-utilisation" className={`hover:text-${colors.secondary}-400 transition-colors`}>
                Conditions d'utilisation
              </a>
            </div>
            <p className="text-xs text-gray-500">
              © {new Date().getFullYear()} MaximusSCPI. Tous droits réservés.
            </p>
          </div>
        </div>
      </footer>

      <CookieConsent />
    </div>
  );
};

export default OptimizedScpiLandingPage;