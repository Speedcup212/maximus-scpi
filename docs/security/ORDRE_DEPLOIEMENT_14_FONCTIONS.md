# Ordre de déploiement — 14 fonctions dépendant de `_shared/serviceKey.ts`

> Document **dérivé** par `scripts/security/keyMigrationDeployOrder.mjs`. Ne pas le modifier
> à la main : régénérer avec `node scripts/security/keyMigrationDeployOrder.mjs --write`.

Ce document est un **plan**, jamais une autorisation. Aucun déploiement, aucune fusion,
aucune révocation et aucun `db push` n'en découlent. Le déploiement Supabase appartient à
ChatGPT, en session interactive.

## Verdict

| Mesure | Valeur |
|---|---|
| Fonctions du lot | 14 |
| Rollback prouvé (identité pré-migration scellée) | 10 |
| **Rollback non prouvé** | **4** |
| Garde fail-closed démontrable | 9 |
| Sans aucune expression de garde | 4 |
| Garde présente mais **sans chemin de rejet** | 1 |
| Écrit dans les compteurs de non-régression | 5 |

**Le lot n'est pas déployable en l'état.** 4 fonction(s) n'ont aucune identité pré-migration scellée : les déployer détruirait le seul bundle auquel revenir, puisque le fournisseur n'offre aucun rollback par version `rollbackReady = 0/16`.

## Ordre

| # | Fonction | Version | `verify_jwt` | Garde | Écritures | Rollback |
|---|---|---|---|---|---|---|
| 1 | `scpi-backfill-discover-cron` | 6 → 7 | false | fail-closed | lecture seule | identité scellée |
| 2 | `scpi-product-page-discover` | 6 → 7 | false | fail-closed | lecture seule | identité scellée |
| 3 | `clever-endpoint` | 10 → 11 | true | fail-closed | contact_submissions | identité scellée |
| 4 | `scpi-parallel-discover-worker` | 11 → 12 | null | fail-closed | scpi_ingestion_events | **non prouvé** |
| 5 | `scpi-backfill-extract` | 6 → 7 | false | fail-closed | scpi_backfill_queue, scpi_bulletins, scpi_indicator_history **(compteurs)** | identité scellée |
| 6 | `scpi-norma-quarterly-ingest` | 11 → 12 | null | fail-closed | scpi_indicators, scpi_source_registry **(compteurs)** | **non prouvé** |
| 7 | `scpi-parallel-backfill-worker` | 8 → 9 | null | fail-closed | scpi_backfill_queue, scpi_bulletins, scpi_indicator_history **(compteurs)** | **non prouvé** |
| 8 | `scpi-quarterly-certify` | 6 → 7 | false | fail-closed | scpi_backfill_queue, scpi_indicator_history **(compteurs)** | identité scellée |
| 9 | `scpi-strict-tof-repair` | 8 → 9 | false | fail-closed | scpi_backfill_queue, scpi_indicator_history **(compteurs)** | identité scellée |
| 10 | `scpi-historical-backfill` | 6 → 7 | false | test sans rejet | lecture seule | identité scellée |
| 11 | `scpi-annual-external-discover` | 6 → 7 | false | sans garde | scpi_annual_reports, scpi_source_registry | identité scellée |
| 12 | `scpi-annual-novaxia-lite` | 6 → 7 | false | sans garde | scpi_annual_fundamentals | identité scellée |
| 13 | `scpi-annual-source-discover` | 9 → 10 | null | sans garde | scpi_annual_reports, scpi_source_registry | **non prouvé** |
| 14 | `scpi-annual-source-validate` | 10 → 11 | false | sans garde | scpi_annual_reports, scpi_source_registry | identité scellée |

### Règle d'ordre

1. Garde fail-closed démontrable d'abord : son test négatif (POST sans clé → refus
   nommé) est exécutable, et son succès prouve du même coup que `scpi_agents` résout.
2. Puis les fonctions en lecture seule, qui ne peuvent pas déplacer un compteur.
3. Enfin celles qui écrivent dans les compteurs de non-régression, après le contrôle
   69/69 du palier précédent.

Le nom départage les ex æquo, pour que l'ordre soit reproductible.

## Paliers et contrôles

### Palier 1 — `GUARDED/NO_COUNTER_WRITE`

- `scpi-backfill-discover-cron`
- `scpi-product-page-discover`
- `clever-endpoint`
- `scpi-parallel-discover-worker`

Contrôle après le palier : SQL strict public.scpi_crash_test_strict_v2 : strict_pass=69 et strict_fail=0 avant le palier suivant.

### Palier 2 — `GUARDED/COUNTER_WRITE`

- `scpi-backfill-extract`
- `scpi-norma-quarterly-ingest`
- `scpi-parallel-backfill-worker`
- `scpi-quarterly-certify`
- `scpi-strict-tof-repair`

Contrôle après le palier : SQL strict public.scpi_crash_test_strict_v2 : strict_pass=69 et strict_fail=0 avant le palier suivant.

### Palier 3 — `UNGUARDED/NO_COUNTER_WRITE`

- `scpi-historical-backfill`
- `scpi-annual-external-discover`
- `scpi-annual-novaxia-lite`
- `scpi-annual-source-discover`
- `scpi-annual-source-validate`

Contrôle après le palier : SQL strict public.scpi_crash_test_strict_v2 : strict_pass=69 et strict_fail=0 avant le palier suivant.

## Préconditions par fonction

Chaque précondition est mesurée, pas supposée. Une précondition fausse n'est pas un
avertissement : c'est un refus.

### `scpi-backfill-discover-cron`

- Origine : `OUT_OF_PERIMETER_REINTEGRATED`
- Version prod constatée : **6** ; attendue après : **7**
- `verify_jwt` : **false** (champ de configuration : l'omettre retombe sur le défaut fournisseur `true`)
- Lecture de la clé : `inline`, nom demandé `scpi_agents`
- Garde fail-closed : fail-closed
- Écritures : aucune
- Rollback : identité pré-migration scellée — `aad165db75dfc8f49939a40a0a53c704053c67eaea1e55e23c8cd2fc884082fd`, 3540 octets, v6

### `scpi-product-page-discover`

- Origine : `OUT_OF_PERIMETER_REINTEGRATED`
- Version prod constatée : **6** ; attendue après : **7**
- `verify_jwt` : **false** (champ de configuration : l'omettre retombe sur le défaut fournisseur `true`)
- Lecture de la clé : `inline`, nom demandé `scpi_agents`
- Garde fail-closed : fail-closed
- Écritures : aucune ; RPC `record_scpi_backfill_candidate`
- Rollback : identité pré-migration scellée — `f5aab8580ecf3bd88fef17d4410dfdd034137e38d4a7fec63068973abd7f4300`, 2821 octets, v6

### `clever-endpoint`

- Origine : `OUT_OF_PERIMETER_REINTEGRATED`
- Version prod constatée : **10** ; attendue après : **11**
- `verify_jwt` : **true** (champ de configuration : l'omettre retombe sur le défaut fournisseur `true`)
- Lecture de la clé : `env_only`, nom demandé `scpi_agents`
- Garde fail-closed : fail-closed
- Écritures : `contact_submissions`
- Rollback : identité pré-migration scellée — `1c3620b6667e999a70c72b0c988ea7781c684cd083b8484359bcca573c60399d`, 4376 octets, v10

### `scpi-parallel-discover-worker`

- Origine : `OUT_OF_PERIMETER_REINTEGRATED`
- Version prod constatée : **11** ; attendue après : **12**
- `verify_jwt` : **inconnu — refus** (champ de configuration : l'omettre retombe sur le défaut fournisseur `true`)
- Lecture de la clé : `shared_helper_only`, nom demandé `scpi_agents`
- Garde fail-closed : fail-closed
- Écritures : `scpi_ingestion_events` ; RPC `record_scpi_backfill_candidate`
- Rollback : **non prouvé**. AUCUNE identité scellée : capturer les octets déployés AVANT le déploiement, sinon ils sont perdus
  - Sceau **déclaré** au registre : `30e83201faa1e17dbc32106c03a76ff9441e56398a203153e07ea204f063456f` — non recalculé par le dépôt, donc non compté comme preuve.

### `scpi-backfill-extract`

- Origine : `OUT_OF_PERIMETER_REINTEGRATED`
- Version prod constatée : **6** ; attendue après : **7**
- `verify_jwt` : **false** (champ de configuration : l'omettre retombe sur le défaut fournisseur `true`)
- Lecture de la clé : `inline`, nom demandé `scpi_agents`
- Garde fail-closed : fail-closed
- Écritures : `scpi_backfill_queue`, `scpi_bulletins`, `scpi_indicator_history` ; RPC `mark_scpi_changed`
- Rollback : identité pré-migration scellée — `30ea3689fb0e103c0888c600e7366524b34cc7210f64424c8f53a9dfa79e7a75`, 10682 octets, v6

### `scpi-norma-quarterly-ingest`

- Origine : `OUT_OF_PERIMETER_REINTEGRATED`
- Version prod constatée : **11** ; attendue après : **12**
- `verify_jwt` : **inconnu — refus** (champ de configuration : l'omettre retombe sur le défaut fournisseur `true`)
- Lecture de la clé : `shared_helper_only`, nom demandé `scpi_agents`
- Garde fail-closed : fail-closed
- Écritures : `scpi_indicators`, `scpi_source_registry`
- Rollback : **non prouvé**. AUCUNE identité scellée : capturer les octets déployés AVANT le déploiement, sinon ils sont perdus
  - Sceau **déclaré** au registre : `583cbadc4e021e5a646762b8b541b21485a72add6d21f7f40aeecc90ffb46038` — non recalculé par le dépôt, donc non compté comme preuve.

### `scpi-parallel-backfill-worker`

- Origine : `OUT_OF_PERIMETER_REINTEGRATED`
- Version prod constatée : **8** ; attendue après : **9**
- `verify_jwt` : **inconnu — refus** (champ de configuration : l'omettre retombe sur le défaut fournisseur `true`)
- Lecture de la clé : `shared_helper_only`, nom demandé `scpi_agents`
- Garde fail-closed : fail-closed
- Écritures : `scpi_backfill_queue`, `scpi_bulletins`, `scpi_indicator_history` ; RPC `claim_scpi_backfill_job`, `mark_scpi_changed`, `release_stale_scpi_backfill_jobs`
- Rollback : **non prouvé**. AUCUNE identité scellée : capturer les octets déployés AVANT le déploiement, sinon ils sont perdus
  - Sceau **déclaré** au registre : `cc5649910b6cfe475e8e97f02c12a9ec30d542ee5909c6565d520b4a27a6627d` — non recalculé par le dépôt, donc non compté comme preuve.

### `scpi-quarterly-certify`

- Origine : `OUT_OF_PERIMETER_REINTEGRATED`
- Version prod constatée : **6** ; attendue après : **7**
- `verify_jwt` : **false** (champ de configuration : l'omettre retombe sur le défaut fournisseur `true`)
- Lecture de la clé : `inline`, nom demandé `scpi_agents`
- Garde fail-closed : fail-closed
- Écritures : `scpi_backfill_queue`, `scpi_indicator_history` ; RPC `claim_scpi_review_job`, `mark_scpi_changed`
- Rollback : identité pré-migration scellée — `3eff058f4be616e0996cba9498720b9139d252e24158c12843270b829793833f`, 4791 octets, v6

### `scpi-strict-tof-repair`

- Origine : `OUT_OF_PERIMETER_REINTEGRATED`
- Version prod constatée : **8** ; attendue après : **9**
- `verify_jwt` : **false** (champ de configuration : l'omettre retombe sur le défaut fournisseur `true`)
- Lecture de la clé : `inline`, nom demandé `scpi_agents`
- Garde fail-closed : fail-closed
- Écritures : `scpi_backfill_queue`, `scpi_indicator_history`
- Rollback : identité pré-migration scellée — `6989b804baf82004389de7fb885c662f1fb421f80f923371edac2dfebb3fec5b`, 8876 octets, v8

### `scpi-historical-backfill`

- Origine : `OUT_OF_PERIMETER_REINTEGRATED`
- Version prod constatée : **6** ; attendue après : **7**
- `verify_jwt` : **false** (champ de configuration : l'omettre retombe sur le défaut fournisseur `true`)
- Lecture de la clé : `dedicated`, nom demandé `scpi_agents`
- Garde fail-closed : test sans rejet — `readServiceKey` rend `''`, donc la fonction échoue à l'appel, pas au démarrage ; le test existe mais **aucun chemin ne rejette** la requête
- Écritures : aucune
- Rollback : identité pré-migration scellée — `f3e5a7953be0b8ff30f643133aad446eeb2886cbeb4f1b3a9c7aae2ffcc558be`, 17458 octets, v6

### `scpi-annual-external-discover`

- Origine : `OUT_OF_PERIMETER_REINTEGRATED`
- Version prod constatée : **6** ; attendue après : **7**
- `verify_jwt` : **false** (champ de configuration : l'omettre retombe sur le défaut fournisseur `true`)
- Lecture de la clé : `inline`, nom demandé `scpi_agents`
- Garde fail-closed : sans garde — `readServiceKey` rend `''`, donc la fonction échoue à l'appel, pas au démarrage
- Écritures : `scpi_annual_reports`, `scpi_source_registry`
- Rollback : identité pré-migration scellée — `0524588541db35313b004da5f1d39865cbddf006d57ab76eba6681392ec1167d`, 5954 octets, v6

### `scpi-annual-novaxia-lite`

- Origine : `OUT_OF_PERIMETER_REINTEGRATED`
- Version prod constatée : **6** ; attendue après : **7**
- `verify_jwt` : **false** (champ de configuration : l'omettre retombe sur le défaut fournisseur `true`)
- Lecture de la clé : `inline`, nom demandé `scpi_agents`
- Garde fail-closed : sans garde — `readServiceKey` rend `''`, donc la fonction échoue à l'appel, pas au démarrage
- Écritures : `scpi_annual_fundamentals`
- Rollback : identité pré-migration scellée — `891acb4025bd87eb7a4e933e4e9bb1dc604fd1544ffe00695b685e0911a4d923`, 4582 octets, v6

### `scpi-annual-source-discover`

- Origine : `OUT_OF_PERIMETER_REINTEGRATED`
- Version prod constatée : **9** ; attendue après : **10**
- `verify_jwt` : **inconnu — refus** (champ de configuration : l'omettre retombe sur le défaut fournisseur `true`)
- Lecture de la clé : `shared_helper_only`, nom demandé `scpi_agents`
- Garde fail-closed : sans garde — `readServiceKey` rend `''`, donc la fonction échoue à l'appel, pas au démarrage
- Écritures : `scpi_annual_reports`, `scpi_source_registry`
- Rollback : **non prouvé**. AUCUNE identité scellée : capturer les octets déployés AVANT le déploiement, sinon ils sont perdus
  - Sceau **déclaré** au registre : `e889bc7e4238f94615d9fe64094f1c3472c51029758ee82b4378c470a12c20c9` — non recalculé par le dépôt, donc non compté comme preuve.

### `scpi-annual-source-validate`

- Origine : `OUT_OF_PERIMETER_REINTEGRATED`
- Version prod constatée : **10** ; attendue après : **11**
- `verify_jwt` : **false** (champ de configuration : l'omettre retombe sur le défaut fournisseur `true`)
- Lecture de la clé : `inline`, nom demandé `scpi_agents`
- Garde fail-closed : sans garde — `readServiceKey` rend `''`, donc la fonction échoue à l'appel, pas au démarrage
- Écritures : `scpi_annual_reports`, `scpi_source_registry`
- Rollback : identité pré-migration scellée — `cb9cc7fa890ba749a1e18e290f27177105df0c0540fbdee544e59b662a322306`, 5448 octets, v10

## Refus bloquants

| Code | Fonction |
|---|---|
| `ORDER_VERIFY_JWT_UNKNOWN` | `scpi-annual-source-discover` |
| `ORDER_VERIFY_JWT_UNKNOWN` | `scpi-norma-quarterly-ingest` |
| `ORDER_VERIFY_JWT_UNKNOWN` | `scpi-parallel-backfill-worker` |
| `ORDER_VERIFY_JWT_UNKNOWN` | `scpi-parallel-discover-worker` |
| `ORDER_ROLLBACK_TARGET_UNPROVEN` | `scpi-annual-source-discover` |
| `ORDER_ROLLBACK_TARGET_UNPROVEN` | `scpi-norma-quarterly-ingest` |
| `ORDER_ROLLBACK_TARGET_UNPROVEN` | `scpi-parallel-backfill-worker` |
| `ORDER_ROLLBACK_TARGET_UNPROVEN` | `scpi-parallel-discover-worker` |

## Ce que ce plan ne fait pas

- il ne déploie rien, n'appelle aucune API et ne lit aucune clé ;
- il ne déclare aucun succès : `--check` sort en **code 1** tant qu'un refus subsiste ;
- il ne remplace ni le readback fournisseur (`collectReadback.mjs`) ni l'attestation
  indépendante signée exigée par `prod-bundles/README.md` ;
- il n'autorise aucune révocation : `revocationAllowed` reste `false`.
