# Dossier de clôture sécurité — migration des clés Supabase

> **Statut : OUVERT — 16 bloqueurs.** Ce dossier est un **constat**, jamais une autorisation.
> Il ne déploie pas, ne fusionne pas, ne révoque pas, n'écrit rien en base.
>
> **Ne pas lire ce document comme la source de vérité.** Il est rendu par
> `scripts/security/securityClosureDossier.mjs` à partir du registre machine
> (`scripts/security/edgeFunctionDeploymentManifest.json`), des sources du dépôt et du diff de
> la branche. Les chiffres ci-dessous sont recalculables ; si ce document diverge du registre,
> **c'est ce document qui a tort**. Regénérez-le.

```bash
# Propriétés (attribution, replis, bloqueurs, secrets) sur le registre
node scripts/security/securityClosureDossier.mjs --check

# Dossier complet avec diff isolé mesuré contre une référence
node scripts/security/securityClosureDossier.mjs --base origin/main

# Version machine, pour un contrôle indépendant
node scripts/security/securityClosureDossier.mjs --base origin/main --json
```

Le script sort en **code 1** tant que des bloqueurs existent. C'est voulu : un `exit 0` serait
lu comme « migration terminée ». La CI le traite comme un constat, pas comme un échec de build.

---

## 1. Verdict

| Propriété | Valeur |
|---|---|
| État | **OPEN_BLOCKERS** |
| `revocationAllowed` | **false** |
| Bloqueurs de révocation | **16** |
| `rollbackReady` | **0/16** |
| Périmètre | 6 déployée(s) + 7 restante(s) + 1 patch clé-seule + 2 lot coordonné = **16** |
| Opérations restantes attribuées | **30** (3 Cursor, 27 ChatGPT) |

Motifs : `REVOCATION_BLOCKERS_PRESENT`, `ROLLBACK_NOT_READY`.

**Aucune clé legacy n'est révoquée, et rien ne doit l'être dans cet état.** Une empreinte n'est
pas une sauvegarde ; une source récupérée n'est pas une fonction déployée ; un bundle lu n'est
pas une restauration exercée.

---

## 2. Diff isolé

Le générateur classe **chaque** fichier du diff contre une liste fermée de préfixes autorisés
et refuse le dossier dès qu'une surface protégée apparaît. Ce n'est pas un avertissement :
c'est un refus (`DOSSIER_DIFF_TOUCHES_PROTECTED_SURFACE`).

**Surfaces protégées** — aucun de ces préfixes ne peut entrer dans un lot de sécurité :

| Préfixe | Ce qu'il protège |
|---|---|
| `src/components/` | le rendu public (fiches SCPI, comparateur, simulateurs) |
| `src/data/` | les données SCPI certifiées |
| `src/utils/` | les utilitaires partagés du comparateur |
| `public/` | assets et pages statiques servies |
| `supabase/migrations/` | tout changement de schéma — et donc tout `db push` déguisé |

**Préfixes autorisés** : `scripts/security/`, `supabase/functions/`, `netlify/functions/`,
`src/tests/`, `scripts/agents/`, `scripts/scpi-candidates/`,
`plugins/maximus-scpi-native-release/`, `.github/workflows/`, `docs/security/`.

Un fichier hors de ces deux listes est un refus, **même inoffensif**. C'est ce qui empêche un
lot « sécurité » de devenir un lot produit sans que personne ne le remarque.

> Le résultat mesuré sur cette branche (75 fichiers, aucune surface protégée touchée) est
> imprimé par le générateur, pas recopié ici.

---

## 3. Consommateurs de clé — mesurés, y compris par transitivité

Le défaut corrigé dans ce lot : ne mesurer que les *entrypoints* faisait conclure « ne lit
aucune clé » pour 14 fonctions sur 16. La lecture est portée par un **helper partagé**, et
c'est la dépendance la plus lourde du lot — la casser casserait 12 endpoints d'un coup.

| Mode | Signification | Nombre |
|---|---|---|
| `NAMED_KEY_VIA_SHARED` | importe `_shared/serviceKey.ts`, qui lit `SUPABASE_SECRET_KEYS[name]` puis `["default"]` | **12** |
| `NAMED_KEY_INLINE` | résolution dans la source (contrats exécutés en VM) | **2** |
| `GUARD_ONLY` | garde `apikey` seulement, aucune clé de service résolue | **2** |
| `NO_KEY_READ` | aucune lecture | 0 |

`GUARD_ONLY` = `send-lead-notification` et `sender-add-contact`. Les confondre avec des
consommateurs de clé de service ferait croire à une dépendance qui n'existe pas.

> `scpi-scoring` importe aussi le helper, mais **n'est pas dans le périmètre des 16** et n'est
> pas déployée. Le compter aurait donné 13 : c'est un comptage du dépôt, pas du périmètre.

### 3.1 Lectures legacy subsistantes — chacune prouvée **repli**

La preuve est **positionnelle** : `SUPABASE_SECRET_KEYS` doit être lu **avant**
`SUPABASE_SERVICE_ROLE_KEY`. Une lecture directe, même commentée « transitoire », laisserait un
endpoint sans credential le jour où la clé nommée manque — exactement ce que la migration doit
empêcher. Le générateur refuse (`DOSSIER_RESIDUAL_READ_NOT_A_FALLBACK`) dans les deux autres
cas : lecture legacy seule, ou lecture legacy avant la clé nommée.

| Emplacement | Motif |
|---|---|
| `_shared/serviceKey.ts` | repli après `SUPABASE_SECRET_KEYS` — **le plus critique** : 12 fonctions en dépendent |
| `maximus-agent-audit-oidc` | repli après `SUPABASE_SECRET_KEYS` (helper top-level `serviceKey()`) |
| `maximus-scpi-ocr-oidc` | repli après `SUPABASE_SECRET_KEYS` (résolution inline, bloc exécuté en VM) |

Une résiduelle **déclarée mais disparue du code** est aussi un refus
(`DOSSIER_MANIFEST_INCONSISTENT`) : une déclaration qui survit à la suppression ferait croire à
une protection qui n'est plus là.

---

## 4. Preuves de migration par lot

| Lot | État | Preuve |
|---|---|---|
| `edge-functions-named-key` | `CODE_PRESENT` | 16/16 sources lisent la clé nommée (12 via helper, 2 inline, 2 garde seule) |
| `netlify-key-source` | `CODE_PRESENT` | `_keySource.ts`, `lead-fallback.ts`, `funnel-event.ts` + 2 suites Vitest |
| `ingest-hmac-separation` | `CODE_PRESENT_NOT_DEPLOYED` | `_ingest-hmac.ts` + `ingestHmacSeparation.test.ts` (9 tests) ; `INGEST_HMAC_SECRET` non créé |
| `frontend-publishable-apikey` | `CODE_PRESENT` | `restHeaders`/`functionHeaders` sur `apikey` uniquement |
| `orphan-sources-recovered` | `SOURCE_PRESENT_LEGACY_READ_PENDING_MIGRATION` (10) | sources versionnées et vérifiées contre 2 références indépendantes ; elles lisent **encore** la clé legacy, aucune n'est déployée |

### 4.1 Restant à déployer (ChatGPT — session interactive)

`calendly-webhook`, `send-simulation-email`, `scpi-release-certification-oidc`,
`scpi-corum-document-oidc`, `scpi-bulletin-replay-oidc`, `maximus-agent-audit-oidc`,
`maximus-scpi-ocr-oidc`.

### 4.2 Patch clé-seule (ChatGPT)

`scpi-certified-promote` v12 — le drift métier est **exclu** du patch ; seul le chemin de clé
change (`applyKeyOnlyPatch.mjs`, 17 tests, refuse toute autre édition).

### 4.3 Lot coordonné (ChatGPT)

`send-lead-notification` (v17, `verify_jwt=false`) et `sender-add-contact` (v7,
`verify_jwt=true`) — `verify_jwt` et garde `apikey` basculent **ensemble**, jamais l'un sans
l'autre.

### 4.4 Sources récupérées : présence ≠ migration

Le registre a longtemps conservé dix sources en `SOURCE_ABSENT_FROM_REPO` alors que leurs
octets étaient déjà versionnés. Le contrôle indépendant du 30/11 l'a relevé : le dossier dérivé
propageait donc un état obsolète, et laissait croire à une récupération à refaire.

Les trois états sont désormais **distincts et jamais additionnés** :

| État | Nombre | Ce qu'il reste à faire |
|---|---|---|
| Sources absentes du dépôt | 0 | plus rien : les dix sources perdues sont revenues au dépôt (`SOURCE_ABSENT_FROM_REPO` n'apparaît plus qu'à titre historique) |
| Sources présentes, lecture legacy | 0 | plus rien : le patch clé nommée est écrit sur les dix sources |
| Sources présentes et patchées | 14 | déploiement ChatGPT restant (les dix sources orphelines + les quatre workers réintégrés) |

La provenance de chaque source récupérée n'est pas déclarée mais **recalculée**. Deux preuves
distinctes, jamais interchangeables :

- **source non patchée** — le SHA-256 des octets du dépôt est comparé au manifeste de
  récupération (`recovered-orphan-provenance-20261129.json`) **et** au manifeste d'empreintes
  établi **avant** la récupération (`orphanSourceRecoveryExpected.json`) ;
- **source patchée** — les octets ont changé exprès (l'import ajouté, une ligne de résolution),
  donc la preuve porte sur l'**inverse exact** du patch : retirer l'import et restaurer la
  résolution legacy doit rendre, à l'octet près, l'empreinte d'avant récupération. L'empreinte
  d'origine n'est **jamais** réécrite pour convenir aux octets patchés — ce serait supprimer la
  preuve au lieu de la faire.

Projet, version et `verify_jwt` sont contrôlés dans les deux cas.
Une récupération revendiquée dont la provenance ne se vérifie pas fait **refuser** le registre
(`RECOVERED_SOURCE_*`, `PATCHED_SOURCE_*`) ; une source versionnée que le registre n'annonce pas est refusée aussi
(`RECOVERED_SOURCE_NOT_REGISTERED`). Les deux sens de l'erreur sont couverts.

| `clever-endpoint` | v10 | `DIRECT_LEGACY` | **oui** |
| `scpi-annual-external-discover` | v6 | `DIRECT_LEGACY` | **oui** |
| `scpi-annual-novaxia-lite` | v6 | `DIRECT_LEGACY` | **oui** |
| `scpi-annual-source-validate` | v10 | `DIRECT_LEGACY` | **oui** |
| `scpi-backfill-discover-cron` | v6 | `DIRECT_LEGACY` | **oui** |
| `scpi-backfill-extract` | v6 | `DIRECT_LEGACY` | **oui** |
| `scpi-historical-backfill` | v6 | `DIRECT_LEGACY` | **oui** |
| `scpi-product-page-discover` | v6 | `DIRECT_LEGACY` | **oui** |
| `scpi-quarterly-certify` | v6 | `DIRECT_LEGACY` | **oui** |
| `scpi-strict-tof-repair` | v8 | `DIRECT_LEGACY` | **oui** |

**Ce que cette preuve ne dit pas**, et qui reste bloquant : elle n'atteste ni une relecture
fournisseur fraîche, ni qu'un patch ait été écrit, ni qu'un déploiement ait eu lieu. Ces dix
sources lisent encore `SUPABASE_SERVICE_ROLE_KEY` **directement** : `blocksRevocation` reste
`true`.

---

## 5. Opérations restantes, attribuées

Chaque opération porte un acteur nommé. Un acteur inconnu, ou une opération sans acteur, est
un **refus** (`DOSSIER_WORK_UNATTRIBUTED` / `DOSSIER_ATTRIBUTION_ACTOR_UNKNOWN`) — jamais une
valeur par défaut silencieuse. Les attributions sont dérivées de l'état, pas déclarées à côté.

**Règle dure** : tout déploiement Supabase est côté ChatGPT. Cursor prépare, vérifie et
documente ; il ne déploie pas, ne révoque pas, n'écrit pas en base.

### 5.1 Cursor (13)

| Opération | Condition |
|---|---|
| Écrire le patch clé nommée des **10 sources récupérées** | source vérifiée à l'octet près ; la lecture directe de `SUPABASE_SERVICE_ROLE_KEY` est à remplacer, aucun déploiement côté Cursor |
| Réconcilier le drift de `client-surveillance` | source du dépôt ≠ octets déployés (prod v7 lit la clé en direct) ; diagnostic d'abord, déploiement ensuite côté ChatGPT |
| Retirer le repli legacy des deux fonctions OIDC | **seulement après** confirmation que la clé nommée est la source effective en prod |

### 5.2 ChatGPT (27)

| Famille | Nombre | Détail |
|---|---|---|
| Déployer les 7 fonctions en attente | 7 | Edge Functions, session interactive |
| Patch clé-seule `scpi-certified-promote` | 1 | bundle prod sauvegardé puis patché |
| Déployer le lot coordonné (2 fonctions) | 2 | `verify_jwt` + garde ensemble |
| Déployer les 4 orphelines réintégrées | 4 | source vérifiée dans le dépôt, prod encore legacy |
| Déployer les **10 sources récupérées** après patch | 10 | plus aucune récupération à faire : le patch est la seule inconnue |
| Produire l'évidence de rollback par fonction | 1 | readback fournisseur + attestation **signée** hors dépôt |
| Exercer une restauration sur projet jetable | 1 | coût et conditions à arbitrer par le propriétaire |
| Révoquer `anon`/`service_role` + rotation JWT | 1 | **dernier**, seulement à `rollbackReady=16/16` |

### 5.3 Bloqueurs par motif (registre, hors périmètre)

| Motif | Bloquantes | Non bloquantes |
|---|---|---|
| `SOURCE_PRESENT_LEGACY_READ_PENDING_MIGRATION` | 10 | 0 |
| `NO_SERVICE_KEY_READ` | 0 | 10 |
| `SOURCE_REINTEGRATED_PENDING_DEPLOY` | 4 | 0 |
| `PROD_DRIFT_PENDING_DEPLOY` | 2 | 0 |
| `USES_DB_URL_NOT_SERVICE_ROLE` | 0 | 1 |
| `NOT_DEPLOYED_NOT_CALLED` | 0 | 1 |
| `UNCHANGED_BY_MIGRATION` | 0 | 1 |
| `VERIFY_JWT_USER_SESSION` | 0 | 1 |

Ces deux familles ne s'additionnent pas : le périmètre est **mesuré** sur les sources, le
hors-périmètre est **déclaré** par le registre. Un total unique mélangerait une mesure et une
déclaration — c'est ainsi qu'un dossier enjolive un chiffre sans le vouloir.

### 5.4 Codes de refus propres à la réconciliation des sources

| Code | Situation qui le déclenche |
|---|---|
| `RECOVERED_SOURCE_NOT_IN_PROVENANCE` | une source revendiquée récupérée n'apparaît pas dans le manifeste de provenance |
| `RECOVERED_SOURCE_WRONG_PROJECT` | la provenance décrit un autre projet que la production |
| `RECOVERED_SOURCE_FILE_ABSENT` | la source est annoncée présente, le fichier ne l'est pas |
| `RECOVERED_SOURCE_FILE_SHA_MISMATCH` | les octets du dépôt ne produisent pas l'empreinte que la provenance déclare |
| `RECOVERED_SOURCE_EXPECTED_SHA_MISSING` | le manifeste d'empreintes établi avant récupération ne porte pas d'empreinte |
| `RECOVERED_SOURCE_UNEXPECTED_SHA` | les octets du dépôt diffèrent de l'empreinte établie **avant** la récupération |
| `RECOVERED_SOURCE_PROD_VERSION_MISMATCH` | la version de production du registre diffère de celle des octets récupérés |
| `RECOVERED_SOURCE_KEY_READ_UNDECLARED` | la ligne revendique une récupération sans dire quelle lecture de clé elle porte |
| `RECOVERED_SOURCE_LEGACY_READ_NOT_MEASURED` | une ligne « source présente, lecture legacy » ne mesure pas cette lecture |
| `RECOVERED_SOURCE_NOT_REGISTERED` | des octets sont versionnés mais le registre n'annonce aucune récupération |
| `PRESENT_LEGACY_READ_WITHOUT_REVOCATION_BLOCK` | une source présente qui lit encore la clé legacy ne bloque pas la révocation |

---

## 6. Tests négatifs — ce que le générateur refuse

Chaque garde a un test qui échoue si la garde est retirée. Les huit mutations vérifiées
produisent chacune au moins un test rouge : aucune de ces protections n'est vacante.

| Code de refus | Situation qui le déclenche |
|---|---|
| `DOSSIER_DIFF_TOUCHES_PROTECTED_SURFACE` | un fichier de `src/components/`, `src/data/`, `src/utils/`, `public/` ou `supabase/migrations/` dans le diff |
| `DOSSIER_DIFF_OUTSIDE_SECURITY_SCOPE` | un fichier hors préfixe connu, fût-il inoffensif |
| `DOSSIER_DIFF_UNAVAILABLE` | aucune référence de base, ou référence inexistante (clone superficiel) |
| `DOSSIER_RESIDUAL_READ_NOT_A_FALLBACK` | lecture legacy seule, ou lue **avant** la clé nommée |
| `DOSSIER_RESIDUAL_READ_UNKNOWN` | lecture legacy réelle non déclarée au registre des replis |
| `DOSSIER_MANIFEST_INCONSISTENT` | repli déclaré mais absent du code |
| `DOSSIER_WORK_UNATTRIBUTED` | opération sans acteur |
| `DOSSIER_ATTRIBUTION_ACTOR_UNKNOWN` | acteur hors `{cursor, chatgpt}` |
| `DOSSIER_BLOCKER_DROPPED` | bloqueur du registre sans opération correspondante (motif inconnu inclus) |
| `DOSSIER_SECRET_SHAPED_VALUE` | JWT, `sb_secret_*`, `sb_publishable_*`, `sbp_*`, Bearer littéral ou clé PEM dans le dossier |
| `DOSSIER_REVOCATION_CLAIM_WITH_BLOCKERS` | une revendication de révocation avec des bloqueurs encore présents |

**Non-vacuité mesurée** : 8 mutations appliquées une à une (refus de surface protégée, de
périmètre, de lecture avant clé nommée, de lecture sans clé nommée, d'opération sans acteur,
d'acteur inconnu, de bloqueur perdu, d'import transitif ignoré, de scan de secrets) → **8/8
tuées** par au moins un test rouge.

La mutation du scan de secrets a d'abord **survécu** : le dossier réel n'en contient aucun,
donc désactiver le scan ne changeait rien. Elle est tuée depuis par un cas qui injecte une
valeur d'allure JWT dans un nom de fonction. C'est le genre de test qu'il faut écrire exprès.

---

## 7. Rollback vérifiable

`rollbackReady = 0/16` est un **constat**, pas un oubli. Une fonction n'y accède que si quatre
pièces indépendantes concordent :

1. une évidence de prod committée (`scripts/security/prod-bundles/`) dont la garde d'artefact
   (`custody.holdsRestorableArtifact`) est démontrée ;
2. un **readback fournisseur** confirmant le registre, daté et frais (< 24 h), lié à la
   configuration signée ;
3. un exercice de restauration au résultat `PASS` vers une destination qui **prouve** une
   restauration — un rejeu local reconstruit le bundle sans traverser la plateforme, il ne
   compte pas ;
4. une **attestation signée** par un vérificateur distinct de l'opérateur, ancrée sur
   `rollbackVerifierTrustAnchor.json`.

Aucune de ces pièces n'est produite : d'où 0/16. `AUTHORIZED_RESTORE_PROJECT_REFS` reste
`Object.freeze([])` — **ne jamais la peupler sans décision nominative du propriétaire**.

---

## 8. Ce que ce lot ne fait pas

- Aucun déploiement Supabase, Netlify ou autre.
- Aucun `db push`, aucune migration appliquée.
- Aucune révocation de clé, aucune rotation de JWT secret.
- Aucune fusion de PR.
- Aucun nouveau chantier produit, aucune nouvelle SCPI, aucun orchestrateur.
- Aucune valeur de clé, aucun JWT, aucun contenu de source dans ce document ou ses logs.

Le périmètre des 69/69 PASS_100 n'est pas touché : `src/components/`, `src/data/` et
`src/utils/` sont des surfaces **protégées** au sens du §2, et le générateur refuse le dossier
s'il en voit une.
