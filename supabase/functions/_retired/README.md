# Edge Functions retirées le 01/12/2026 (sécurisation #459)

Sources d'origine archivées à l'identique depuis l'API Supabase avant remplacement par
un stub `410 retired`. Aucune n'était appelée (journaux `function_edge_logs` des 27-28/11,
29-30/11 et 30/11-01/12), aucune n'est référencée par `src/`, `scripts/`, `netlify/` ou
`.github/`. Toutes étaient en `verify_jwt=true`, donc appelables avec la clé publique
legacy `anon` (un JWT valide).

| Fonction | Version retirée | `ezbr_sha256` | Risque |
|---|---|---|---|
| `maximus-netlify-one-shot` | v10 | `53a04eb3…f9f` | Chemin de déploiement Netlify hors Git (archive zip d'une branche) |
| `clever-endpoint` | v10 | `7a9c2861…3aa6` | Envoi d'e-mail admin + écriture `contact_submissions` en service role (ancienne alerte lead) |
| `scpi-pdf-inspect` | v6 | `34ad2004…a5a2` | Récupération d'URL arbitraire (SSRF partiel : IP privées non filtrées) |
| `scpi-backfill-discover` | v6 | `cf5d6c10…1733` | Remplacée par `scpi-backfill-discover-cron` |
| `scpi-source-audit` | v6 | `38c0b07c…b534` | Lecture via clé legacy `SUPABASE_ANON_KEY` |
| `scpi-trajectory-qa` | v6 | `4c4d6041…94cf` | Lecture via clé legacy `SUPABASE_ANON_KEY` |
| `scpi-trajectory-read` | v6 | `ae90849c…cbd` | Lecture via clé legacy `SUPABASE_ANON_KEY` |

Rollback : redéployer `supabase/functions/_retired/<fonction>/index.ts` sous le même nom,
avec `verify_jwt=true`.

À supprimer définitivement dans le dashboard Supabase par le propriétaire (aucun outil de
suppression disponible côté orchestrateur) : ces 7 fonctions, `scpi-pdf-text-test` (déjà un
stub 410) et la fonction dont le slug contient le code source de l'ancienne
`send-lead-notification` (créée par erreur le 18/02/2026).
