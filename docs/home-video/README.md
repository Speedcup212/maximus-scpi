# Vidéo de présentation — page d'accueil

## Architecture

| Interrupteur (`src/config/homeVideo.ts`) | Hero, colonne droite | Sous le hero |
|---|---|---|
| OFF (état actuel, aucune vidéo fournie) | 4 blocs outils, rendu identique à la production | rien |
| ON (fichier + sous-titres déclarés) | Vidéo « Découvrez MaximusSCPI en 3 minutes » | Section « Nos outils d'analyse » : les 4 mêmes blocs, cliquables |

- Un seul composant pour les 4 blocs : `src/components/home/HomeToolsShowcase.tsx` (variantes `hero` et `section`).
- Lecteur : `src/components/home/HomeHeroVideo.tsx`. Miniature composée en CSS/SVG (aucune image lourde),
  aucun octet vidéo chargé avant le clic, 720p sur mobile / 1080p sur grand écran, plein écran au clic sur mobile.
- Sans fichier ni sous-titres déclarés, la vidéo ne peut pas s'afficher (même avec le paramètre d'aperçu).
- Fichier illisible au clic : retour automatique aux 4 blocs dans le hero + événement `home_video_error`.

## Activation (une fois le fichier OBS fourni)

1. Encodage (H.264, `faststart` obligatoire pour la lecture progressive) :
   ```bash
   ffmpeg -i source.mkv -c:v libx264 -preset slow -crf 26 -pix_fmt yuv420p -r 30 \
     -c:a aac -b:a 96k -movflags +faststart maximusscpi-presentation-v1-1080p.mp4
   ffmpeg -i source.mkv -vf scale=-2:720 -c:v libx264 -preset slow -crf 27 -pix_fmt yuv420p -r 30 \
     -c:a aac -b:a 96k -movflags +faststart maximusscpi-presentation-v1-720p.mp4
   ```
2. Sous-titres : `maximusscpi-presentation-v1.fr.vtt` (relu par le propriétaire), servi depuis `public/videos/`.
3. Renseigner `sources`, `captions`, `durationSeconds` (durée réelle), puis contrôler avec `/?apercu-video=1`.
4. Passer `enabled: true` dans une PR dédiée (texte validé par le propriétaire, CI verte, release isolée).
5. VideoObject : uniquement avec une miniature image réelle (`posterSrc`), une date et une description.
   La page d'accueil n'étant pas une « watch page », Google n'affichera probablement pas de résultat vidéo enrichi.

## Version en ligne : presentation_v1 (enregistrement OBS du 08/12/2026)

| Fichier (`public/videos/`) | Contenu | Poids |
|---|---|---|
| `maximusscpi-presentation-v1-1080p.mp4` | 1920×1080, H.264 CRF 29, AAC mono 64 kbit/s, faststart | 13,6 Mo |
| `maximusscpi-presentation-v1-720p.mp4` | 1280×720, H.264 CRF 30, AAC mono 64 kbit/s, faststart | 7,5 Mo |
| `maximusscpi-presentation-v1.fr.vtt` | 53 sous-titres, transcription Whisper relue | 5 Ko |
| `maximusscpi-presentation-v1-vignette.webp` | vignette conçue 1280×720 (« Tous les outils pour choisir vos SCPI », 4 outils, photo studio, logo ; aucun chiffre de performance), `posterDesigned: true` | 43 Ko |

- Source : MP4 OBS de 3 min 19 s (106 Mo), coupé à 197 s (fin de la prise de parole), fondu audio de 0,6 s.
- Le cache de `/videos/*` est immuable : toute nouvelle prise doit changer de nom (`-v2-`), jamais écraser un fichier v1.
- Les chiffres visibles à l'écran (69 SCPI, cartes du comparateur, données 2026-T2) datent du tournage.

## Hébergement (coût)

- Par défaut : fichiers dans `public/videos/` (Netlify, même origine, cache immuable via `public/_headers`).
  La bande passante consomme des crédits Netlify (barème public au 07/12/2026 : 20 crédits/Go).
- Si l'audience grossit : déplacer uniquement les MP4 vers Cloudflare R2 (sortie gratuite, 10 Go stockés gratuits)
  et mettre les URL absolues dans `sources`. Garder le `.vtt` sur le site (aucun réglage CORS nécessaire).
- Exclus : stockage Supabase, Cloudflare Stream (payant), YouTube (publicités possibles avant la présentation,
  sortie vers YouTube, CSP `frame-src` à ouvrir, transfert de données à Google).

## Retour arrière

- Immédiat, sans build : Netlify > Deploys > déploiement précédent > « Publish deploy ».
- Par le code : `enabled: false` (les 4 blocs reviennent dans le hero, la section disparaît).
- Vérifier la page sans vidéo : `/?apercu-video=0`.

## Suivi (table existante `funnel_events`, endpoint `/api/funnel-event`)

| Événement | Métadonnées |
|---|---|
| `home_video_impression` | miniature visible à 50 % pendant 1 s, une fois par page |
| `home_video_started` | première lecture effective |
| `home_video_progress` | `threshold` = 25, 50, 75, 100 |
| `home_video_error` | `step` = code d'erreur média |
| `hero_comparator_clicked` | `source` = home_hero, home_hero_count, home_tools_section, home_video_endcard |
| `hero_portfolio_clicked` | `source` = home_hero, home_video_endcard |
| `rdv_click` | `source` = home_header, home_floating, home_below_fold, home_video_endcard |

```sql
select event_name, metadata->>'threshold' as palier, metadata->>'source' as source,
       count(distinct session_id) as sessions
from funnel_events
where path = '/' and created_at >= now() - interval '30 days'
  and event_name in ('home_video_impression','home_video_started','home_video_progress',
                     'hero_comparator_clicked','hero_portfolio_clicked','rdv_click','lead_form_opened')
group by 1, 2, 3
order by 1, 2, 3;
```
