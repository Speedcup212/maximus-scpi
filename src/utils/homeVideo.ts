import type { HomeVideoConfig } from '../config/homeVideo';

export type HomeHeroMode =
  | { mode: 'video'; preview: boolean }
  | { mode: 'tools'; reason: 'no_source' | 'no_captions' | 'disabled' | 'forced_off' };

export const HOME_VIDEO_PREVIEW_PARAM = 'apercu-video';

const hasSource = (config: HomeVideoConfig) => Boolean(config.sources.hd || config.sources.sd);

/**
 * Décide si la colonne droite du hero affiche la vidéo ou les quatre blocs actuels.
 * Sans fichier vidéo ni sous-titres déclarés, les blocs actuels restent affichés,
 * même avec le paramètre d'aperçu : aucune vidéo factice ne peut être exposée.
 */
export const resolveHomeHeroMode = (config: HomeVideoConfig, search = ''): HomeHeroMode => {
  const param = new URLSearchParams(search).get(HOME_VIDEO_PREVIEW_PARAM);
  if (param === '0') return { mode: 'tools', reason: 'forced_off' };
  if (!hasSource(config)) return { mode: 'tools', reason: 'no_source' };
  if (!config.captions) return { mode: 'tools', reason: 'no_captions' };
  if (param === '1') return { mode: 'video', preview: !config.enabled };
  return config.enabled ? { mode: 'video', preview: false } : { mode: 'tools', reason: 'disabled' };
};

/**
 * Version 720p pour les petits écrans et le mode économie de données,
 * 1080p pour les écrans larges. Choix fait au clic, jamais au chargement.
 */
export const pickHomeVideoSource = (
  sources: HomeVideoConfig['sources'],
  context: { viewportWidth: number; saveData?: boolean },
): string | null => {
  const preferLight = context.viewportWidth < 1024 || context.saveData === true;
  if (preferLight) return sources.sd ?? sources.hd;
  return sources.hd ?? sources.sd;
};

export const HOME_VIDEO_PROGRESS_THRESHOLDS = [25, 50, 75, 100] as const;
export type HomeVideoProgressThreshold = (typeof HOME_VIDEO_PROGRESS_THRESHOLDS)[number];

/**
 * Renvoie les paliers de visionnage nouvellement franchis (25, 50, 75, 100 %),
 * chacun une seule fois par chargement de page. Un saut en avant émet les paliers
 * intermédiaires dans l'ordre ; 100 % n'est émis qu'en fin réelle de lecture.
 */
export const createHomeVideoProgressTracker = () => {
  const fired = new Set<HomeVideoProgressThreshold>();
  return (currentTime: number, duration: number, ended = false): HomeVideoProgressThreshold[] => {
    if (!Number.isFinite(duration) || duration <= 0) return [];
    const percent = (currentTime / duration) * 100;
    const crossed = HOME_VIDEO_PROGRESS_THRESHOLDS.filter((threshold) => {
      if (fired.has(threshold)) return false;
      if (threshold === 100) return ended || duration - currentTime <= 0.3;
      return percent >= threshold;
    });
    crossed.forEach((threshold) => fired.add(threshold));
    return crossed;
  };
};

export const formatVideoDuration = (seconds: number | null): string | null => {
  if (seconds == null || !Number.isFinite(seconds) || seconds <= 0) return null;
  const total = Math.round(seconds);
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  return `${minutes}:${String(rest).padStart(2, '0')}`;
};

const toIsoDuration = (seconds: number) => {
  const total = Math.round(seconds);
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  if (!minutes && !rest) return 'PT0S';
  return `PT${minutes ? `${minutes}M` : ''}${rest ? `${rest}S` : ''}`;
};

const absoluteUrl = (value: string, siteUrl: string) =>
  /^https?:\/\//i.test(value) ? value : `${siteUrl.replace(/\/$/, '')}/${value.replace(/^\//, '')}`;

/**
 * VideoObject schema.org, uniquement lorsque la vidéo est réellement en ligne et que
 * chaque champ requis par Google provient du fichier final (miniature image stable,
 * date de publication, durée, description). Sinon : null, aucune donnée inventée.
 */
export const buildHomeVideoObject = (
  config: HomeVideoConfig,
  siteUrl = 'https://maximusscpi.com',
): Record<string, unknown> | null => {
  const { structuredData } = config;
  const contentUrl = config.sources.hd ?? config.sources.sd;
  if (
    !config.enabled ||
    !structuredData.enabled ||
    !contentUrl ||
    !config.captions ||
    !config.posterSrc ||
    !structuredData.description ||
    !structuredData.uploadDate ||
    !/^\d{4}-\d{2}-\d{2}/.test(structuredData.uploadDate) ||
    !config.durationSeconds ||
    config.durationSeconds <= 0
  ) {
    return null;
  }

  return {
    '@context': 'https://schema.org',
    '@type': 'VideoObject',
    name: config.title,
    description: structuredData.description,
    thumbnailUrl: [absoluteUrl(config.posterSrc, siteUrl)],
    uploadDate: structuredData.uploadDate,
    duration: toIsoDuration(config.durationSeconds),
    contentUrl: absoluteUrl(contentUrl, siteUrl),
    inLanguage: 'fr-FR',
    publisher: { '@type': 'Organization', name: 'MaximusSCPI', url: siteUrl },
  };
};
