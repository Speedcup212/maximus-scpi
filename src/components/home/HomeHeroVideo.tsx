import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { HomeVideoConfig } from '../../config/homeVideo';
import { trackFunnelEvent } from '../../utils/funnelAnalytics';
import {
  createHomeVideoProgressTracker,
  formatVideoDuration,
  pickHomeVideoSource,
} from '../../utils/homeVideo';

interface HomeHeroVideoProps {
  config: HomeVideoConfig;
  scpiCount: number;
  /** Faux en aperçu (?apercu-video=1) : aucune statistique n'est envoyée. */
  trackingEnabled: boolean;
  /** Fichier illisible : la page revient immédiatement aux quatre blocs actuels. */
  onFailure: () => void;
  onCompareClick: (source: string) => void;
  onPortfolioClick: (source: string) => void;
  onRdvClick: (source: string) => void;
}

type PlayerStatus = 'idle' | 'playing' | 'ended';

const SMALL_SCREEN_QUERY = '(max-width: 767px)';

const isSmallScreen = () =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia(SMALL_SCREEN_QUERY).matches
    : false;

const prefersDataSaving = () => {
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  return connection?.saveData === true;
};

type LockableOrientation = ScreenOrientation & {
  lock?: (orientation: 'landscape') => Promise<void>;
  unlock?: () => void;
};

const PlayIcon = () => (
  <svg viewBox="0 0 24 24" className="ml-1 h-7 w-7 sm:h-8 sm:w-8" fill="currentColor" aria-hidden="true">
    <path d="M8 5.14v13.72a1 1 0 0 0 1.52.85l10.6-6.86a1 1 0 0 0 0-1.7L9.52 4.29A1 1 0 0 0 8 5.14Z" />
  </svg>
);

/** Évocation abstraite de l'interface (comparateur + radar), sans donnée chiffrée. */
const ThumbnailBackdrop = () => (
  <svg viewBox="0 0 640 360" preserveAspectRatio="xMidYMid slice" className="absolute inset-0 h-full w-full" aria-hidden="true">
    <defs>
      <linearGradient id="hv-row" x1="0" x2="1">
        <stop offset="0" stopColor="#34d399" stopOpacity="0.55" />
        <stop offset="1" stopColor="#34d399" stopOpacity="0" />
      </linearGradient>
    </defs>
    <g opacity="0.22">
      <rect x="28" y="34" width="330" height="200" rx="14" fill="#0f172a" stroke="#475569" />
      <rect x="28" y="34" width="330" height="34" rx="14" fill="#111c2e" />
      {[86, 118, 150, 182, 214].map((y, index) => (
        <g key={y}>
          <rect x="44" y={y} width="70" height="8" rx="4" fill="#94a3b8" />
          <rect x="132" y={y} width={150 - index * 18} height="8" rx="4" fill="url(#hv-row)" />
          <rect x="300" y={y} width="40" height="8" rx="4" fill="#64748b" />
        </g>
      ))}
      <rect x="392" y="60" width="220" height="190" rx="14" fill="#0f172a" stroke="#475569" />
      <polygon points="502,86 570,132 546,214 458,214 434,132" fill="none" stroke="#475569" strokeWidth="1.5" />
      <polygon points="502,108 548,138 532,198 472,196 456,140" fill="rgba(16,185,129,.25)" stroke="#34d399" strokeWidth="2" />
      <path d="M44 312 C120 300 170 296 230 286 C300 274 340 262 420 258 C480 255 540 244 604 228" fill="none" stroke="#34d399" strokeWidth="3" strokeLinecap="round" />
    </g>
  </svg>
);

const HomeHeroVideo: React.FC<HomeHeroVideoProps> = ({
  config,
  scpiCount,
  trackingEnabled,
  onFailure,
  onCompareClick,
  onPortfolioClick,
  onRdvClick,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const startedRef = useRef(false);
  const progressTracker = useMemo(() => createHomeVideoProgressTracker(), []);
  const [status, setStatus] = useState<PlayerStatus>('idle');
  const [activeSrc, setActiveSrc] = useState<string | null>(null);
  const [preferFullscreen] = useState(isSmallScreen);

  const duration = formatVideoDuration(config.durationSeconds);
  const baseMetadata = useMemo(() => ({ source: 'home_hero', action: config.version }), [config.version]);

  const track = useCallback(
    (eventName: Parameters<typeof trackFunnelEvent>[0], metadata: Record<string, string | number> = {}) => {
      if (trackingEnabled) trackFunnelEvent(eventName, { ...baseMetadata, ...metadata });
    },
    [baseMetadata, trackingEnabled],
  );

  // Impression : miniature visible à 50 % pendant au moins une seconde, une fois par page.
  useEffect(() => {
    const node = containerRef.current;
    if (!node || !trackingEnabled || typeof IntersectionObserver === 'undefined') return;
    let timer: number | undefined;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) {
          timer = window.setTimeout(() => {
            track('home_video_impression');
            observer.disconnect();
          }, 1000);
        } else if (timer) {
          window.clearTimeout(timer);
          timer = undefined;
        }
      },
      { threshold: 0.5 },
    );
    observer.observe(node);
    return () => {
      observer.disconnect();
      if (timer) window.clearTimeout(timer);
    };
  }, [track, trackingEnabled]);

  // Mobile : sortie du plein écran = déverrouillage de l'orientation.
  useEffect(() => {
    if (!preferFullscreen) return;
    const onFullscreenChange = () => {
      if (!document.fullscreenElement) {
        (screen.orientation as LockableOrientation | undefined)?.unlock?.();
      }
    };
    document.addEventListener('fullscreenchange', onFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', onFullscreenChange);
  }, [preferFullscreen]);

  const start = () => {
    const src = pickHomeVideoSource(config.sources, {
      viewportWidth: window.innerWidth,
      saveData: prefersDataSaving(),
    });
    if (!src) {
      onFailure();
      return;
    }

    // Le lecteur n'existe qu'après le clic : aucun octet vidéo n'est chargé avant.
    flushSync(() => {
      setActiveSrc(src);
      setStatus('playing');
    });

    const video = videoRef.current;
    if (!video) return;
    // Appel synchrone dans le geste utilisateur : lecture avec le son autorisée (iOS compris).
    void video.play().catch(() => undefined);
    video.focus({ preventScroll: true });

    if (preferFullscreen && typeof video.requestFullscreen === 'function') {
      // Android : démonstration d'écran lisible en plein écran paysage. iPhone : plein écran natif.
      video
        .requestFullscreen()
        .then(() => (screen.orientation as LockableOrientation | undefined)?.lock?.('landscape'))
        .catch(() => undefined);
    }
  };

  const replay = () => {
    const video = videoRef.current;
    if (!video) return;
    setStatus('playing');
    video.currentTime = 0;
    void video.play().catch(() => undefined);
  };

  const handlePlaying = () => {
    if (startedRef.current) return;
    startedRef.current = true;
    track('home_video_started');
  };

  const reportProgress = (ended = false) => {
    const video = videoRef.current;
    if (!video) return;
    progressTracker(video.currentTime, video.duration, ended).forEach((threshold) => {
      track('home_video_progress', { threshold });
    });
  };

  const handleEnded = () => {
    reportProgress(true);
    setStatus('ended');
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
  };

  const handleError = () => {
    const code = videoRef.current?.error?.code;
    track('home_video_error', code ? { step: code } : {});
    onFailure();
  };

  // Vignette conçue (titre, photo, nom déjà dans l'image) : le lecteur n'ajoute que lecture, CC et durée.
  const designedPoster = Boolean(config.posterSrc && config.posterDesigned);

  const chapters = [
    `Comparateur ${scpiCount} SCPI`,
    'Simulateurs',
    'Analyse & surveillance',
    'Actualités & guides',
  ];

  return (
    <div ref={containerRef} className="mx-auto w-full max-w-2xl lg:mx-0">
      <h2 className="text-xl font-bold leading-snug text-slate-100 sm:text-2xl">{config.title}</h2>
      <p className="mt-1.5 text-sm leading-relaxed text-slate-300 sm:text-base">{config.subtitle}</p>

      <div className="relative mt-4 aspect-video w-full overflow-hidden rounded-2xl border border-slate-700 bg-[#0B1220] shadow-2xl shadow-black/40 ring-1 ring-emerald-400/10">
        {status === 'idle' && designedPoster && config.posterSrc && (
          <button
            type="button"
            onClick={start}
            aria-label={`Lire la vidéo : ${config.title}${duration ? ` (${duration})` : ''}`}
            className="group absolute inset-0 block h-full w-full text-left focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-emerald-400"
          >
            <img
              src={config.posterSrc}
              alt=""
              width={1280}
              height={720}
              decoding="async"
              className="absolute inset-0 h-full w-full object-cover"
            />
            <span className="absolute right-2 top-2 rounded-md border border-slate-500/60 bg-slate-950/70 px-1.5 py-0.5 text-[10px] font-bold text-slate-200 backdrop-blur sm:right-3 sm:top-3 sm:text-xs">
              CC <span className="sr-only">Sous-titrée</span>
            </span>
            <span className="absolute left-1/2 top-1/2 flex h-12 w-12 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-emerald-500 text-slate-950 shadow-[0_0_0_8px_rgba(16,185,129,0.18),0_18px_40px_rgba(0,0,0,0.5)] transition duration-200 group-hover:scale-105 group-hover:bg-emerald-400 motion-reduce:transition-none sm:h-16 sm:w-16">
              <PlayIcon />
            </span>
            {duration && (
              <span className="absolute bottom-2 right-2 rounded-md bg-slate-950/85 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-slate-100 sm:bottom-3 sm:right-3 sm:text-xs">
                {duration}
              </span>
            )}
          </button>
        )}

        {status === 'idle' && !designedPoster && (
          <button
            type="button"
            onClick={start}
            aria-label={`Lire la vidéo : ${config.title}${duration ? ` (${duration})` : ''}`}
            className="group absolute inset-0 flex h-full w-full flex-col justify-between p-3 text-left focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-emerald-400 sm:p-5"
          >
            <span
              aria-hidden="true"
              className="absolute inset-0"
              style={{
                background:
                  'radial-gradient(60% 70% at 18% 12%, rgba(0,200,150,0.16) 0%, transparent 60%), radial-gradient(55% 65% at 88% 20%, rgba(0,86,179,0.30) 0%, transparent 62%), linear-gradient(160deg, #0B1424 0%, #0D1117 70%)',
              }}
            />
            {config.posterSrc ? (
              <img
                src={config.posterSrc}
                alt=""
                width={1280}
                height={720}
                decoding="async"
                className="absolute inset-0 h-full w-full object-cover"
              />
            ) : (
              <ThumbnailBackdrop />
            )}
            <span aria-hidden="true" className="absolute inset-0 bg-gradient-to-t from-[#0D1117]/90 via-[#0D1117]/25 to-transparent" />

            <span className="relative flex items-start justify-between gap-2">
              <span className="rounded-full border border-emerald-400/30 bg-slate-950/60 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-emerald-300 backdrop-blur sm:text-xs">
                Démonstration du site
              </span>
              <span className="rounded-md border border-slate-500/60 bg-slate-950/60 px-1.5 py-0.5 text-[10px] font-bold text-slate-200 backdrop-blur sm:text-xs">
                CC <span className="sr-only">Sous-titrée</span>
              </span>
            </span>

            <span className="relative flex flex-col items-center gap-2">
              <span className="flex h-14 w-14 items-center justify-center rounded-full bg-emerald-500 text-slate-950 shadow-[0_0_0_10px_rgba(16,185,129,0.16),0_18px_40px_rgba(0,0,0,0.45)] transition duration-200 group-hover:scale-105 group-hover:bg-emerald-400 motion-reduce:transition-none sm:h-20 sm:w-20">
                <PlayIcon />
              </span>
              <span className="hidden text-sm font-semibold text-slate-100 sm:block">
                Lancer la présentation{duration ? ` · ${duration}` : ''}
              </span>
              <span className="hidden max-w-[92%] flex-wrap justify-center gap-1.5 md:flex">
                {chapters.map((chapter) => (
                  <span key={chapter} className="rounded-md border border-slate-600/70 bg-slate-950/60 px-2 py-1 text-[10px] font-semibold text-slate-200 backdrop-blur">
                    {chapter}
                  </span>
                ))}
              </span>
            </span>

            <span className="relative flex items-end justify-between gap-3">
              <span className="flex min-w-0 items-center gap-2.5">
                <img
                  src="/images/eric-120.webp"
                  alt=""
                  width={40}
                  height={40}
                  decoding="async"
                  className="h-8 w-8 shrink-0 rounded-full border-2 border-emerald-400/60 object-cover sm:h-10 sm:w-10"
                />
                <span className="flex min-w-0 flex-col">
                  <span className="truncate text-xs font-semibold text-white sm:text-sm">Présentée par Eric Bellaiche</span>
                  <span className="truncate text-[10px] text-slate-300 sm:text-xs">Fondateur de MaximusSCPI</span>
                </span>
              </span>
              {duration && (
                <span className="shrink-0 rounded-md bg-slate-950/80 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-slate-100">
                  {duration}
                </span>
              )}
            </span>
          </button>
        )}

        {activeSrc && (
          <video
            ref={videoRef}
            src={activeSrc}
            className="absolute inset-0 h-full w-full bg-black"
            controls
            controlsList="nodownload"
            playsInline={!preferFullscreen}
            preload="auto"
            onPlaying={handlePlaying}
            onTimeUpdate={() => reportProgress(false)}
            onEnded={handleEnded}
            onError={handleError}
          >
            {config.captions?.kind === 'vtt' && (
              <track
                kind="captions"
                src={config.captions.src}
                srcLang={config.captions.srclang}
                label={config.captions.label}
                default
              />
            )}
          </video>
        )}

        {status === 'ended' && (
          <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2.5 bg-[#0D1117]/93 p-3 text-center backdrop-blur-sm sm:gap-4 sm:p-6">
            <p className="text-sm font-bold text-white sm:text-xl">À vous de comparer</p>
            <div className="flex w-full max-w-md flex-row gap-2 sm:gap-3">
              <a
                href="/comparateur-scpi/"
                onClick={() => onCompareClick('home_video_endcard')}
                className="inline-flex flex-1 items-center justify-center rounded-xl bg-emerald-500 px-3 py-2 text-xs font-bold text-slate-950 transition hover:bg-emerald-400 sm:px-5 sm:py-3 sm:text-sm"
              >
                Comparer les SCPI
              </a>
              <button
                type="button"
                onClick={() => onPortfolioClick('home_video_endcard')}
                className="inline-flex flex-1 items-center justify-center rounded-xl border border-slate-600 bg-slate-800/80 px-3 py-2 text-xs font-bold text-slate-100 transition hover:border-emerald-500/50 sm:px-5 sm:py-3 sm:text-sm"
              >
                Construire mon portefeuille
              </button>
            </div>
            <div className="flex items-center gap-4 text-xs sm:text-sm">
              <button
                type="button"
                onClick={() => onRdvClick('home_video_endcard')}
                className="font-semibold text-emerald-300 underline underline-offset-4 hover:text-emerald-200"
              >
                Échanger avec un conseiller
              </button>
              <button type="button" onClick={replay} className="text-slate-400 hover:text-slate-200">
                Revoir la vidéo
              </button>
            </div>
          </div>
        )}
      </div>

      <p className="mt-3 text-[11px] leading-relaxed text-slate-500">
        Vidéo de démonstration à caractère informatif, sans conseil personnalisé. Les simulations reposent sur des hypothèses ; l’investissement en SCPI comporte un risque de perte en capital, des revenus non garantis et une liquidité limitée.
      </p>
    </div>
  );
};

export default HomeHeroVideo;
