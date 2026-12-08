/**
 * Vidéo de présentation de la page d'accueil (hero, colonne droite).
 *
 * INTERRUPTEUR DE PRODUCTION
 * - Tant qu'aucun fichier vidéo définitif n'est renseigné dans `sources`,
 *   la page d'accueil affiche les quatre blocs actuels (Comparateur, Analyse,
 *   Évolution & signaux, Simulateurs), quel que soit `enabled`.
 * - Retour immédiat à la présentation actuelle : passer `enabled` à `false`
 *   (ou annuler le déploiement dans Netlify > Deploys > Publish deploy).
 * - Aperçu sans activation : `/?apercu-video=1` ; forcer les blocs : `/?apercu-video=0`.
 *
 * Aucune vidéo, durée, date ou mention réglementaire ne doit être inventée ici :
 * chaque champ est renseigné uniquement à partir du fichier réellement fourni.
 */

export type HomeVideoCaptions =
  | { kind: 'vtt'; src: string; srclang: 'fr'; label: string }
  | { kind: 'burned_in' };

export interface HomeVideoConfig {
  /** Interrupteur global de mise en avant de la vidéo. */
  enabled: boolean;
  /** Identifiant de version, transmis au suivi analytique (ex. presentation_v1). */
  version: string;
  title: string;
  subtitle: string;
  /**
   * Fichiers MP4 H.264 (faststart). `hd` = 1920×1080, `sd` = 1280×720 pour mobile.
   * URL relative (hébergement Netlify, /videos/...) ou absolue (ex. Cloudflare R2).
   */
  sources: { hd: string | null; sd: string | null };
  /** Sous-titres obligatoires : fichier WebVTT servi depuis le site, ou incrustés dans l'image. */
  captions: HomeVideoCaptions | null;
  /** Durée réelle du fichier final, en secondes (affichage et données structurées). */
  durationSeconds: number | null;
  /** Miniature image optionnelle (WebP ≤ 60 Ko, 1280×720). Sans elle, miniature composée en CSS. */
  posterSrc: string | null;
  /**
   * true quand la miniature est une vignette conçue (titre, photo et nom intégrés à l'image) :
   * le lecteur n'affiche alors que le bouton lecture, le badge CC et la durée.
   */
  posterDesigned: boolean;
  /** Données structurées VideoObject : activées seulement si tous les champs requis sont réels. */
  structuredData: {
    enabled: boolean;
    description: string | null;
    /** Date ISO 8601 de première publication, ex. 2026-12-15. */
    uploadDate: string | null;
  };
}

export const HOME_VIDEO: HomeVideoConfig = {
  // Activée le 08/12/2026 après validation du propriétaire (vidéo, vignette, textes).
  enabled: true,
  version: 'presentation_v1',
  title: 'Découvrez MaximusSCPI en 3 minutes',
  subtitle: 'Comprendre, comparer et décider avant d’investir.',
  // Enregistrement OBS du 08/12/2026 (3 min 19 s), coupé à 197 s, encodé H.264 faststart.
  sources: {
    hd: '/videos/maximusscpi-presentation-v1-1080p.mp4',
    sd: '/videos/maximusscpi-presentation-v1-720p.mp4',
  },
  captions: {
    kind: 'vtt',
    src: '/videos/maximusscpi-presentation-v1.fr.vtt',
    srclang: 'fr',
    label: 'Français',
  },
  durationSeconds: 197,
  posterSrc: '/videos/maximusscpi-presentation-v1-vignette.webp',
  posterDesigned: true,
  structuredData: {
    enabled: true,
    description:
      'Présentation de MaximusSCPI par Eric Bellaiche, conseiller en investissements financiers : comparateur de 69 SCPI, analyse et surveillance, simulateurs, actualités et guides pour choisir ses SCPI avant d’investir.',
    uploadDate: '2026-12-08',
  },
};
