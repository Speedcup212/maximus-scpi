import React, { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import Header from './components/Header';
import SEOHead from './components/SEOHead';
import InvestorQuiz from './components/InvestorQuiz';
import { CookieConsent } from './components/CookieConsent';
import certifiedScpiCohort from './data/certified_scpi_cohort.json';
import { trackFunnelEvent } from './utils/funnelAnalytics';
import type { QuizData } from './types/quiz';
import HomeHeroVideo from './components/home/HomeHeroVideo';
import HomeToolsShowcase from './components/home/HomeToolsShowcase';
import { HOME_VIDEO } from './config/homeVideo';
import { buildHomeVideoObject, resolveHomeHeroMode } from './utils/homeVideo';

const loadHomeBelowFold = () => import('./HomeBelowFold');
const HomeBelowFold = lazy(loadHomeBelowFold);
const FloatingButton = lazy(() => import('./components/FloatingButton'));
const RdvModal = lazy(() => import('./components/RdvModal'));

const go = (path: string) => {
  window.location.href = path;
};

const HomeApp: React.FC = () => {
  const [isDarkMode, setIsDarkMode] = useState(() => {
    const savedTheme = localStorage.getItem('theme');
    return savedTheme ? savedTheme === 'dark' : true;
  });
  const [isRdvModalOpen, setIsRdvModalOpen] = useState(false);
  const [showFloatingButton, setShowFloatingButton] = useState(false);
  const [showBelowFold, setShowBelowFold] = useState(false);
  const [quizCompleted, setQuizCompleted] = useState(false);
  const [isAnalysisModalOpen, setIsAnalysisModalOpen] = useState(false);

  // Vidéo de présentation : les quatre blocs restent affichés tant que la vidéo
  // n'est ni fournie ni activée, et reviennent automatiquement si le fichier échoue.
  const [heroMode] = useState(() =>
    resolveHomeHeroMode(HOME_VIDEO, typeof window === 'undefined' ? '' : window.location.search),
  );
  const [heroVideoFailed, setHeroVideoFailed] = useState(false);
  const showHeroVideo = heroMode.mode === 'video' && !heroVideoFailed;
  const heroVideoSchema = useMemo(() => buildHomeVideoObject(HOME_VIDEO), []);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDarkMode);
    localStorage.setItem('theme', isDarkMode ? 'dark' : 'light');
  }, [isDarkMode]);

  useEffect(() => {
    const onScroll = () => setShowFloatingButton(window.scrollY > 300);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    if (showBelowFold) return;

    const preloadBelowFold = () => {
      void loadHomeBelowFold();
    };
    const revealBelowFold = () => {
      preloadBelowFold();
      setShowBelowFold(true);
    };
    const onScroll = () => {
      if (window.scrollY > 20) revealBelowFold();
    };

    window.addEventListener('scroll', onScroll, { passive: true });
    const preloadTimer = window.setTimeout(preloadBelowFold, 180);
    const revealTimer = window.setTimeout(revealBelowFold, 850);

    return () => {
      window.removeEventListener('scroll', onScroll);
      window.clearTimeout(preloadTimer);
      window.clearTimeout(revealTimer);
    };
  }, [showBelowFold]);

  useEffect(() => {
    if (!isAnalysisModalOpen) return;

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setIsAnalysisModalOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isAnalysisModalOpen]);

  useEffect(() => {
    const quiz = document.getElementById('quiz-section');
    if (!quiz) return;

    const onQuizClick = (event: MouseEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target) return;

      const summary = target.closest('summary');
      if (summary && quiz.contains(summary)) {
        const details = summary.parentElement as HTMLDetailsElement | null;
        if (details && !details.open) {
          const scpiName = summary.querySelector('p')?.textContent?.trim() || undefined;
          trackFunnelEvent('scpi_detail_opened', {
            scpi_name: scpiName,
            source: 'portfolio_analysis',
          });
        }
        return;
      }

      const button = target.closest('button');
      if (!button || !quiz.contains(button)) return;

      const isAnswer =
        button.classList.contains('group') &&
        button.classList.contains('w-full') &&
        button.classList.contains('text-left');
      if (!isAnswer) return;

      const stepMatch = (quiz.textContent || '').match(/Étape\s+(\d)\s+sur\s+4/i);
      if (!stepMatch) return;

      const step = Number(stepMatch[1]);
      if (step === 1) {
        trackFunnelEvent('quiz_started', { step: 1 });
        trackFunnelEvent('quiz_step_1_completed', { step: 1 });
      } else if (step === 2) {
        trackFunnelEvent('quiz_step_2_completed', { step: 2 });
      } else if (step === 3) {
        trackFunnelEvent('quiz_step_3_completed', { step: 3 });
      } else if (step === 4) {
        trackFunnelEvent('quiz_completed', { step: 4 });
      }
    };

    quiz.addEventListener('click', onQuizClick);
    return () => quiz.removeEventListener('click', onQuizClick);
  }, []);

  const handleQuizComplete = (data: QuizData) => {
    try {
      sessionStorage.setItem('maximus_quiz_context', JSON.stringify({ quiz: data }));
    } catch {
      // Le parcours reste fonctionnel si le stockage navigateur est indisponible.
    }

    trackFunnelEvent('analysis_opened', { source: 'quiz_completion' });
    setQuizCompleted(true);
    setIsAnalysisModalOpen(true);
  };

  const scrollToPortfolioBuilder = (source = 'home_hero') => {
    trackFunnelEvent('hero_portfolio_clicked', { source });
    document.getElementById('quiz-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const trackComparatorClick = (source: string) => {
    trackFunnelEvent('hero_comparator_clicked', { source });
  };

  const openRdv = (source: string) => {
    trackFunnelEvent('rdv_click', { source });
    setIsRdvModalOpen(true);
  };

  const openRdvFromQuiz = () => {
    trackFunnelEvent('portfolio_validation_clicked', { source: 'analysis' });
    setIsAnalysisModalOpen(false);
    setIsRdvModalOpen(true);
  };

  const reopenAnalysis = () => {
    trackFunnelEvent('analysis_opened', { source: 'reopen' });
    setIsAnalysisModalOpen(true);
  };

  return (
    <div className={`min-h-screen bg-slate-900 transition-colors duration-300 ${isDarkMode ? 'dark' : ''}`}>
      <SEOHead
        title="Comparateur SCPI : analyse, rendements et risques | MaximusSCPI"
        description="Analysez et comparez les SCPI avant d'investir : rendement, frais, risques, liquidité et trajectoire. Consultez les fiches et simulez votre investissement."
        canonical="https://maximusscpi.com/"
        schemaData={heroVideoSchema ?? undefined}
      />

      <Header
        isDarkMode={isDarkMode}
        toggleTheme={() => setIsDarkMode(v => !v)}
        onContactClick={() => openRdv('home_header')}
        onAboutClick={() => go('/qui-sommes-nous/')}
        onLogoClick={() => go('/')}
        onScpiPageClick={(slug) => go(`/${slug}/`)}
        onFaqClick={() => go('/faq/')}
        onUnderstandingClick={() => go('/comprendre-les-scpi/')}
        onAboutSectionClick={() => go('/qui-sommes-nous/')}
        onAboutNavigation={(path) => go(path.startsWith('/') ? path : `/${path}`)}
        onComparateurClick={() => go('/comparateur-scpi/')}
        onSimulateurClick={() => go('/simulateurs/')}
        onArticlesClick={() => go('/articles/')}
        onActualitesClick={() => go('/actualites/')}
        onProClick={() => go('/professionnels')}
        currentView="home"
      />

      <main>
        <section className="relative overflow-hidden border-b border-slate-800 bg-[#0D1117]">
          <div
            className="pointer-events-none absolute inset-0"
            style={{
              background:
                'radial-gradient(55% 55% at 10% 8%, rgba(0,200,150,0.13) 0%, transparent 62%), radial-gradient(48% 48% at 92% 16%, rgba(0,86,179,0.18) 0%, transparent 62%), radial-gradient(40% 40% at 70% 92%, rgba(244,114,182,0.08) 0%, transparent 65%)',
            }}
          />

          <div className="relative mx-auto max-w-7xl px-4 py-12 sm:px-6 sm:py-16 lg:px-8 lg:py-20">
            <div className="grid items-center gap-12 lg:grid-cols-[0.92fr_1.08fr] lg:gap-14">
              <div>
                <span className="inline-flex items-center gap-2 rounded-full border border-emerald-400/30 bg-emerald-400/10 px-3 py-1 text-xs font-semibold tracking-wide text-emerald-300">
                  Outil d’analyse et de comparaison de SCPI
                </span>

                <h1 className="mt-4 mb-4 overflow-visible sm:mt-5 sm:mb-5 md:mb-6">
                  <span className="block text-[clamp(2rem,4.1vw,3rem)] font-bold leading-[1.12] text-slate-100">
                    Analysez et comparez
                  </span>
                  <span className="mt-2 block text-[clamp(1.8rem,3.4vw,2.6rem)] font-bold leading-[1.14] text-slate-100">
                    les <span className="text-emerald-400">SCPI</span> avant d'investir.
                  </span>
                </h1>

                <p className="max-w-xl text-base font-medium leading-relaxed text-slate-200 sm:text-lg">
                  Ne choisissez pas une SCPI sur son seul rendement. Comparez ses performances, ses risques, sa liquidité et sa trajectoire grâce à des analyses documentées et des simulateurs.
                </p>

                <p className="mt-3 max-w-xl text-base leading-relaxed text-slate-300 sm:text-lg">
                  Au-delà du rendement : examinez les frais, la diversification et l'évolution des indicateurs avant toute décision.
                </p>

                <a
                  href="/comparateur-scpi/"
                  onClick={() => trackComparatorClick('home_hero_count')}
                  aria-label={`Voir les ${certifiedScpiCohort.count} SCPI analysées dans le comparateur`}
                  className="mt-6 inline-flex w-full max-w-xl flex-col gap-3 rounded-xl border border-emerald-400/25 bg-slate-900/50 px-4 py-3.5 text-left transition-colors hover:border-emerald-400/60 hover:bg-slate-900/80 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 sm:w-auto"
                >
                  <span className="flex items-center gap-4">
                    <span className="shrink-0 text-4xl font-extrabold tabular-nums leading-none text-emerald-400 sm:text-5xl">
                      {certifiedScpiCohort.count}
                    </span>
                    <span className="flex flex-col">
                      <span className="text-sm font-semibold text-slate-100 sm:text-base">SCPI analysées</span>
                      <span className="text-xs leading-relaxed text-slate-300 sm:text-sm">Rendements • Frais • Risques • Radar</span>
                    </span>
                  </span>
                  <span className="flex items-center gap-2.5 border-t border-emerald-400/20 pt-3">
                    <svg viewBox="0 0 24 24" className="h-6 w-6 shrink-0 text-emerald-400" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11Z" />
                      <path d="m9 12 2 2 4-4" />
                    </svg>
                    <span className="flex min-w-0 flex-col">
                      <span className="text-sm font-semibold leading-snug text-emerald-400">Données issues des documents officiels, contrôlées automatiquement</span>
                      <span className="text-xs leading-relaxed text-slate-300">Sources officielles • Contrôles automatisés • Traçabilité</span>
                    </span>
                  </span>
                </a>

                <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-4">
                  <a
                    href="/comparateur-scpi/"
                    onClick={() => trackComparatorClick('home_hero')}
                    className="inline-flex items-center justify-center rounded-xl bg-emerald-500 px-6 py-3.5 text-sm font-bold text-slate-950 shadow-2xl shadow-emerald-500/20 transition hover:-translate-y-0.5 hover:bg-emerald-400"
                  >
                    Comparer les SCPI
                  </a>
                  <button
                    type="button"
                    onClick={() => scrollToPortfolioBuilder('home_hero')}
                    className="inline-flex items-center justify-center rounded-xl border border-slate-600 bg-slate-800/70 px-6 py-3.5 text-sm font-bold text-slate-100 transition hover:border-emerald-500/50 hover:bg-slate-800"
                  >
                    Construire mon portefeuille
                  </button>
                </div>
                <p className="mt-3 max-w-xl text-xs leading-relaxed text-slate-500">
                  Analyse gratuite et informative. Si vous souhaitez aller plus loin, votre allocation peut ensuite être vérifiée avant souscription et suivie dans le temps.
                </p>
              </div>

              {showHeroVideo ? (
                <HomeHeroVideo
                  config={HOME_VIDEO}
                  scpiCount={certifiedScpiCohort.count}
                  trackingEnabled={heroMode.mode === 'video' && !heroMode.preview}
                  onFailure={() => setHeroVideoFailed(true)}
                  onCompareClick={trackComparatorClick}
                  onPortfolioClick={scrollToPortfolioBuilder}
                  onRdvClick={openRdv}
                />
              ) : (
                <HomeToolsShowcase variant="hero" />
              )}
            </div>
          </div>
        </section>

        {showHeroVideo && (
          <section
            id="outils-analyse"
            aria-labelledby="outils-analyse-title"
            className="border-b border-slate-800 bg-[#0D1117] py-10 sm:py-12"
          >
            <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
              <div className="max-w-3xl">
                <p className="text-xs font-semibold uppercase tracking-[0.16em] text-emerald-400">Nos outils d’analyse</p>
                <h2 id="outils-analyse-title" className="mt-3 text-3xl font-bold text-white sm:text-4xl">
                  Allez au-delà du rendement.
                </h2>
                <p className="mt-3 text-base leading-relaxed text-slate-400">
                  Comparez, analysez et simulez vos investissements en SCPI grâce à des outils d’aide à la décision.
                </p>
              </div>
              <div className="mt-7">
                <HomeToolsShowcase
                  variant="section"
                  onComparatorClick={() => trackComparatorClick('home_tools_section')}
                />
              </div>
            </div>
          </section>
        )}

        <section id="quiz-section" className="border-b border-slate-800 bg-slate-900 py-12 sm:py-16">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="grid gap-8 lg:grid-cols-[0.72fr_1.28fr] lg:items-start">
              <div className="lg:sticky lg:top-24">
                <p className="text-xs font-semibold uppercase tracking-[0.16em] text-emerald-400">Votre projet</p>
                <h2 className="mt-3 text-3xl font-bold text-white sm:text-4xl">Construisez votre sélection multi-SCPI</h2>
                <p className="mt-4 max-w-lg text-base leading-relaxed text-slate-400">
                  Répondez aux 4 questions pour obtenir une première analyse de répartition. Cette étape pédagogique ne remplace pas un conseil personnalisé.
                </p>
              </div>

              <div className="lg:pl-2">
                {quizCompleted && !isAnalysisModalOpen && (
                  <div className="rounded-3xl border border-emerald-400/25 bg-slate-900/85 p-6 shadow-2xl shadow-emerald-500/10 backdrop-blur-xl sm:p-7">
                    <div className="flex items-center gap-2">
                      <span className="h-2.5 w-2.5 rounded-full bg-emerald-400" />
                      <span className="text-sm font-semibold text-slate-100">Analyse MaximusSCPI</span>
                    </div>
                    <div className="mt-5 rounded-2xl border border-emerald-400/20 bg-emerald-400/5 p-5 text-center">
                      <p className="text-xs font-semibold uppercase tracking-wider text-emerald-300">Analyse conservée</p>
                      <h3 className="mt-2 text-xl font-bold text-white">Votre stratégie SCPI est prête</h3>
                      <p className="mt-2 text-sm leading-relaxed text-slate-400">
                        Retrouvez votre allocation, les indicateurs pondérés, les vigilances et le Radar MaximusSCPI.
                      </p>
                      <button
                        type="button"
                        onClick={openRdvFromQuiz}
                        className="mt-5 w-full rounded-xl bg-emerald-400 px-5 py-3.5 text-sm font-bold text-slate-950 transition hover:opacity-90"
                      >
                        Faire valider et suivre mon portefeuille
                      </button>
                      <button
                        type="button"
                        onClick={reopenAnalysis}
                        className="mt-2.5 w-full rounded-xl border border-slate-700 bg-slate-900/60 px-5 py-3 text-sm font-semibold text-slate-200 transition hover:border-slate-500"
                      >
                        Revoir mon analyse
                      </button>
                    </div>
                  </div>
                )}

                <div
                  className={quizCompleted
                    ? (isAnalysisModalOpen
                      ? 'fixed inset-0 z-[10000] flex items-stretch justify-center bg-slate-950/85 backdrop-blur-sm md:items-center md:p-6'
                      : 'hidden')
                    : ''}
                >
                  <div className={quizCompleted && isAnalysisModalOpen
                    ? 'relative h-full w-full overflow-y-auto bg-[#0D1117] md:h-auto md:max-h-[92vh] md:max-w-5xl md:rounded-3xl md:border md:border-slate-700/70 md:shadow-2xl'
                    : 'w-full'}>
                    {quizCompleted && isAnalysisModalOpen && (
                      <div className="sticky top-0 z-20 flex items-center justify-between border-b border-slate-700/70 bg-[#0D1117]/95 px-4 py-3 backdrop-blur md:rounded-t-3xl md:px-6">
                        <div>
                          <p className="text-xs font-semibold uppercase tracking-wider text-emerald-300">Résultat personnalisé</p>
                          <p className="text-sm font-bold text-white">Analyse MaximusSCPI</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setIsAnalysisModalOpen(false)}
                          className="flex h-10 w-10 items-center justify-center rounded-full border border-slate-700 bg-slate-800/80 text-xl leading-none text-slate-300 transition hover:border-slate-500 hover:text-white"
                          aria-label="Fermer l’analyse"
                        >
                          ×
                        </button>
                      </div>
                    )}

                    <div className={quizCompleted && isAnalysisModalOpen ? 'mx-auto w-full max-w-4xl p-3 sm:p-5 md:p-7' : ''}>
                      <InvestorQuiz
                        onComplete={handleQuizComplete}
                        onRdvClick={openRdvFromQuiz}
                      />
                    </div>

                    {quizCompleted && isAnalysisModalOpen && (
                      <div className="sticky bottom-0 z-20 border-t border-emerald-400/20 bg-[#0D1117]/95 px-4 py-3 backdrop-blur md:rounded-b-3xl md:px-6">
                        <div className="mx-auto flex max-w-4xl flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                          <div>
                            <p className="text-sm font-bold text-white">Votre allocation est prête à être vérifiée</p>
                            <p className="mt-0.5 text-xs leading-relaxed text-slate-400">
                              Vérification de l’adéquation, de la disponibilité et de la répartition avant souscription, puis suivi des SCPI dans le temps.
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={openRdvFromQuiz}
                            className="shrink-0 rounded-xl bg-emerald-400 px-5 py-3 text-sm font-bold text-slate-950 transition hover:opacity-90"
                          >
                            Faire valider et suivre
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>
      </main>

      {showBelowFold && (
        <Suspense fallback={<div className="min-h-[240px] bg-slate-900" aria-hidden="true" />}>
          <HomeBelowFold
            isDarkMode={isDarkMode}
            onContactClick={() => openRdv('home_below_fold')}
            onNavigate={go}
          />
        </Suspense>
      )}

      {showFloatingButton && (
        <Suspense fallback={null}>
          <FloatingButton
            isVisible={showFloatingButton}
            onClick={() => openRdv('home_floating')}
          />
        </Suspense>
      )}

      {isRdvModalOpen && (
        <Suspense fallback={null}>
          <RdvModal
            isOpen={isRdvModalOpen}
            onClose={() => setIsRdvModalOpen(false)}
          />
        </Suspense>
      )}

      <CookieConsent />
    </div>
  );
};

export default HomeApp;