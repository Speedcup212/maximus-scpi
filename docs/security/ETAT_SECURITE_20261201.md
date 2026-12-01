# État de la sécurisation — 01/12/2026

Registre des preuves. Ticket de suivi : #459.

## Fait et vérifié

| Lot | Action | Preuve |
|---|---|---|
| Production = `main` | Fin de la publication d'une preview (#488) en production | Deploys Netlify `6b0e824d` (`5d8b0db`), `6b0e890e` (`cd2108e`), `6b0e8bea` (`226d8a9`) : contexte production, branche `main` |
| SEC-20261201-01 | `EXECUTE` retiré à PUBLIC/anon/authenticated sur 9 fonctions `SECURITY DEFINER` mutantes | ACL après : `{postgres=X, service_role=X}` ; `release_stale_scpi_backfill_jobs` via sb_secret : HTTP 200 ; 57 jobs cron, 0 échec |
| SEC-20261201-02 | Lecture anon/authenticated retirée sur 11 vues internes de pilotage | anon : 0 accès ; vues publiques trajectoire/radar : 54 lignes avant/après ; service_role : crash test 69/69 |
| Clé publique | `VITE_SUPABASE_ANON_KEY` = `sb_publishable_*` (tous contextes Netlify) | PostgREST 200, RLS clients `[]`, auth 200 ; navigateurs en sb_publishable HTTP 200 depuis 08:49 UTC |
| `functionHeaders` | Bearer conservé pour une clé legacy JWT seulement (#490) | vitest 381/381 |
| `sender-add-contact` v8 | Redéployée en `verify_jwt=false` + `requireApiKey` (v7 de février : code invalide, ne démarrait pas) | 401 sans clé ; 401 clé fausse ; 400 « Email is required » avec la clé publishable |
| Netlify | `SUPABASE_SERVICE_ROLE_KEY`, `BREVO_API_KEY`, `ORIAS_API_KEY` marquées secrètes, valeur Local development vidée | API Netlify : `is_secret=true` pour les 3 |
| Données clients | RLS active, anon en insertion seule, aucune lecture anon | Requête publishable sur `contact_submissions` : `[]` |
| SEC-20261201-03 | 4 vues de trajectoire en `security_invoker` ; 7 Edge Functions orphelines remplacées par un stub HTTP 410 (#493) | Lignes publiques identiques avant/après ; sources archivées dans `supabase/functions/_retired/` |
| Clés legacy | JWT `anon` et `service_role` désactivés le 01/12 à 10:21:02 UTC (dashboard, réversible) | Clé legacy : HTTP 401 « Legacy API keys are disabled » ; sb_publishable : 200 ; Edge Functions sb_secret : 200/204 ; cron : 0 échec ; crash test PASS_100 69/69 ; 0 incident watchdog ; Netlify 200/301 |
| SEC-20261201-04 | Écritures anon/authenticated retirées sur 2 vues `SECURITY DEFINER` auto-modifiables ; `scpi_annual_fundamentals_certified` passée en `security_invoker` | Avant : `UPDATE`/`DELETE` anon acceptés (RLS contournée, 324 exercices certifiés exposés en écriture). Après : `permission denied` ; service_role 324 lignes, crash test 69/69 identiques ; advisor : 0 ERROR |
| SEC-20261201-05 | `search_path` fixé (`public, extensions, pg_temp`) sur les 17 fonctions signalées | Déclencheurs et fonctions testés avant/après en transaction annulée : résultats identiques ; advisor : 0 `function_search_path_mutable` |
| Fonctions `SECURITY DEFINER` exécutables par anon | 8 restantes, toutes `STABLE` (helpers RLS et lecture de preuves) | Aucune ne peut écrire (une fonction `STABLE` ne peut pas exécuter d'écriture) |

## Inventaire des clés legacy (journaux Supabase, 27/11 → 01/12)

- JWT legacy `service_role` : **0 requête sur 4 jours**.
- Edge Functions : uniquement `sb_secret_*` (y compris celles qui lisent `SUPABASE_SERVICE_ROLE_KEY`).
- JWT legacy `anon` : front, build Netlify, contrôle CI du site en ligne → basculés en `sb_publishable_*` le 01/12.

## Reste à faire

1. Contrôle J+1 après désactivation des clés legacy (02/12).
2. Secrets GitHub `VITE_SUPABASE_ANON_KEY` / `SUPABASE_SERVICE_ROLE_KEY` : à remplacer par les nouvelles clés (workflows manuels ; les anciennes valeurs sont désormais refusées).
3. Rotation de la clé `sb_secret` stockée en clair dans Netlify jusqu'au 01/12 (utilisée aussi par les Edge Functions : rotation planifiée).
4. Suppression dans le dashboard des Edge Functions retirées (stubs 410) et de `scpi-pdf-text-test`.
5. WARN advisor non bloquants restants : `extension_in_public` (2), exposition pg_graphql des tables (lignes protégées par la RLS), protection des mots de passe compromis (Auth). `function_search_path_mutable` : traité (SEC-20261201-05).

## Rotation de la clé `secretkey` (`sb_secret_PArih…`, exposée dans Netlify jusqu'au 01/12)

Constat : la variable réservée `SUPABASE_SERVICE_ROLE_KEY` des Edge Functions fournit `secretkey`
et n'est pas modifiable. Les fonctions qui la lisent doivent passer sur une clé nommée avant la
suppression de `secretkey`. Clés créées le 01/12 : `default` (Edge Functions, lecture par défaut),
`rotation_20261201` (Netlify).

| Lot | Fonctions | État |
|---|---|---|
| #495 | 13 fonctions (workers, annual-*, backfill-*, historical, product-page, quarterly, strict-tof, norma) | Déployées 01/12, clé `scpi_agents`, démarrage vérifié |
| #496 | `scpi-certified-promote`, `scpi-bulletin-replay-oidc`, `scpi-release-certification-oidc`, `scpi-corum-document-oidc` | Déployées 01/12, démarrage vérifié |
| #499 | `maximus-scpi-ocr-oidc`, `calendly-webhook`, `send-simulation-email`, `send-lead-notification`, `client-surveillance` | Déployées 01/12 ; démarrage vérifié ; lecture base vérifiée (lead : 404 sur demande fictive, simulation : ignorée) |
| Netlify | `SUPABASE_SERVICE_ROLE_KEY` → `rotation_20261201` | Valeur remplacée par le propriétaire le 01/12 à 12:53 ; déploiement production `[deploy]` pour l'appliquer au build et aux fonctions Netlify |

Méthode de déploiement : point d'entrée d'une ligne important la source épinglée sur un commit de
`main` (contenu immuable). Preuve « clé uniquement » par empreinte SHA-256 ou par différence avec
le dépôt. Restauration : `supabase/functions/_prod_snapshots/20261201/`.

**Clôture (01/12)** : zéro appel `sb_secret_PArih` depuis 13:02 ; `secretkey` supprimée par le propriétaire vers 14:05 (avancé à sa demande, sans attendre 24 h).
Contrôle 14:05 → 14:21 : 132 appels Edge Functions en `scpi_agents` (2xx), Netlify en `rotation_20261201` (2xx), aucun 401/403/5xx,
9 tâches cron sans échec, crash test PASS_100 69/69, 0 incident, 0 erreur pg_net.
Fonctions retirées supprimées par le propriétaire : 7 stubs 410 + `scpi-pdf-text-test`. La fonction au nom parasite
(`send-lead-notificationimport---…`) est neutralisée (stub 410 sans accès aux clés) ; suppression facultative.

## Incident lié : « Plugin Error » des deploys `1c9eb71` et `cd2108e` (01/12, 09:44-09:49)

Deux pushes sur `main` à une minute d'intervalle. La CI « Build verification » de `1c9eb71` a été annulée par celle de `cd2108e` ; l'étape post-déploiement du plugin exige une CI verte pour le SHA exact et la correspondance du manifeste en ligne. Le deploy suivant (`226d8a9`) a exécuté le plugin sans erreur. Règle : un seul chemin vers `main`, par PR.

## Contrôle anticipé post-désactivation (01/12, 10:21 → 14:54 UTC)

Journaux edge : 0 requête avec un JWT legacy (hors test de refus de 10:25) ; clé exposée : dernière requête 12:00:26 UTC, puis 0 ;
2 661 requêtes en nouvelles clés secrètes, toutes en succès ; 0 erreur 5xx. Cron : 135 exécutions, 0 échec. Crash test PASS_100 69/69.
Lead de test 14:40 (Paris) : enregistré, alerte envoyée, `notified_error` vide. Le rappel du 02/12 08:30 reste un filet de sécurité.

