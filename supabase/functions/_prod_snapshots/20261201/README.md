# Instantanés de production des Edge Functions — 01/12/2026

Ticket : #459. Objet : rotation de la clé secrète `secretkey` (`sb_secret_PArih…`),
exposée en clair dans Netlify jusqu'au 01/12.

## Pourquoi

Ces 13 fonctions lisent `SUPABASE_SERVICE_ROLE_KEY`. C'est une variable réservée de
Supabase, non modifiable, qui fournit aujourd'hui la clé `secretkey`. Tant qu'elles la
lisent, `secretkey` ne peut pas être supprimée sans risque.

La version déployée le 01/12 (`supabase/functions/<nom>/index.ts`) ne diffère de la
production que par la lecture de la clé :
`readServiceKey((k)=>Deno.env.get(k),"scpi_agents")` au lieu de
`Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')||''`, plus l'import de `../_shared/serviceKey.ts`.

## Preuve (vérifiable)

Pour chaque fonction :
1. l'empreinte `ezbr_sha256` de production au 01/12 est identique à celle de la capture
   du 30/11 (`scripts/security/revocationBlockersVerification.json`, PR #486) ;
2. le fichier de ce dossier est la source patchée, débarrassée du patch de clé ; son
   SHA-256 est identique à l'`entrypointSha256` capturé en production.

Donc : version déployée = octets de production + patch de clé, rien d'autre.

## Restauration

Redéployer le fichier de ce dossier sous le même nom, `verify_jwt=false`, point d'entrée
unique `index.ts`. Ces fichiers n'ont aucune dépendance locale.

## Lot 2 (même jour)

| Fonction | Source déployée | Preuve |
|---|---|---|
| `scpi-bulletin-replay-oidc` | `supabase/functions/scpi-bulletin-replay-oidc/index.ts` (main) | diff main ↔ production : import + ligne de clé uniquement |
| `scpi-release-certification-oidc` | `supabase/functions/scpi-release-certification-oidc/index.ts` (main) | idem |
| `scpi-corum-document-oidc` | `supabase/functions/scpi-corum-document-oidc/index.ts` (main) | idem |
| `scpi-certified-promote` | `supabase/functions/_deploy/20261201/scpi-certified-promote/index.ts` | production + import + ligne de clé |

Les sources de production de ce lot ont été relevées le 01/12 et contrôlées par différence
avec les versions du dépôt : seules les lignes attendues diffèrent, ce qui valide le relevé.

`scpi-certified-promote` : la version du dépôt contient un contrôle supplémentaire
(`WITHDRAWAL_MISLABELLED_AS_SUBSCRIPTION`) qui n'a jamais été déployé. Il n'est pas
déployé ici (changement de clé uniquement) ; son déploiement reste une décision à part.

## Lot 3 (même jour) — fonctions rarement appelées

| Fonction | Référence de contrôle du relevé de production | Résultat |
|---|---|---|
| `calendly-webhook` | commit `0242ad8e` | identique |
| `send-simulation-email` | commit `d0024a16` | `logic.ts` identique ; `index.ts` : une seule ligne diffère (`json(200, { ok: true })` sans `origin`, version de production conservée) |
| `send-lead-notification` | PR #429 (`c3173f77`) | `index.ts` identique ; `logic.ts` repris de ce commit (version unique de l'historique, déployée avec cet `index.ts`) |
| `maximus-scpi-ocr-oidc` | commit `0a35bc99` | `index.ts` et `historicalIdentity.mjs` identiques |
| `client-surveillance` | aucune version identique dans l'historique | relevé simple, non contrôlé par différence |

Sources déployées : `supabase/functions/_deploy/20261201/<nom>/` = production + import + ligne de clé.
