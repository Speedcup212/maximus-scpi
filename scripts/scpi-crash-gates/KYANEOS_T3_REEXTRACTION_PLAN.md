# Kyaneos Pierre 2026-T3 — paquet de ré-extraction (lecture seule)

Paquet demandé par le mandat #459 du 29/11 19:46Z. **Aucune écriture, aucun
déploiement, aucune ré-extraction en production n'est effectuée ou autorisée
par ce document.** Il calcule un plan vérifiable ; l'exécution reste une
décision séparée.

Le dépôt est public : ce document ne reproduit aucun extrait du bulletin. Il ne
cite que des empreintes, des pages, des unités et des valeurs déjà publiques
dans le rapport de preuve.

## 1. Identité du document

| Élément | Valeur |
|---|---|
| `scpi_slug` | `kyaneos-pierre` |
| Période | `2026-T3` |
| SHA-256 du PDF | `4def42a528fa1b75372bc132607895169dbc75899c824a55756ddefdff69413c` |
| Taille | 1 401 858 octets |
| Pages | 9 |
| Émetteur | `kyaneosam.com` (403 sans User-Agent navigateur) |
| `qa_status` en base | `auto_partial_review` |
| `extraction_confidence` en base | `0.30` |

L'empreinte du PDF est vérifiée avant tout calcul (`assertOfficialDocument`) :
un document différent fait échouer le paquet (`DOCUMENT_NOT_OFFICIAL`) plutôt
que de produire une preuve sur un autre fichier.

## 2. Alignement indépendant du nombre de parts

Le rendu par défaut de `pdf-parse` concatène les fragments d'une même ligne de
base. Sur le tableau « Évolution du capital », les quatre cellules de
« Nombre de parts » forment alors une seule chaîne sans séparateur : aucune
période ne peut plus être rattachée à sa valeur, et c'est exactement pourquoi
l'extracteur refuse la série.

La reconstruction (`kyaneosT3LayoutText.mjs`) rétablit un séparateur là où le
PDF change de position, puis rattache chaque cellule à l'en-tête de période le
plus proche **en abscisse**. La décision ne lit aucune valeur : elle ne dépend
donc pas de l'ordre de grandeur du nombre de parts.

| Période (en-tête) | x en-tête | x cellule | Écart | Cellule |
|---|---|---|---|---|
| 2025-T4 | 377,65 | 379,70 | 2,05 pt | `1 965 867` |
| 2026-T1 | 429,20 | 430,06 | 0,86 pt | `1 989 709` |
| 2026-T2 | 477,76 | 479,26 | 1,50 pt | `2 022 738` |
| 2026-T3 | 530,31 | 530,81 | 0,50 pt | `2 045 350` |

Tolérance d'affectation : 12 pt. Au-delà, la cellule est déclarée
`unassigned`, la série n'est plus `alignable`, et aucune valeur n'est publiée.

## 3. Contrôle parts × prix

Prix de souscription retenu : **224 €**. La capitalisation publiée est arrondie
au millier d'euros ; l'écart accepté est donc de 1 000 € par colonne.

| Période | Parts | Capitalisation publiée | Parts × 224 € | Écart |
|---|---|---|---|---|
| 2025-T4 | 1 965 867 | 440 354 000 € | 440 354 208 € | +208 € |
| 2026-T1 | 1 989 709 | 445 694 000 € | 445 694 816 € | +816 € |
| 2026-T2 | 2 022 738 | 453 093 000 € | 453 093 312 € | +312 € |
| 2026-T3 | 2 045 350 | 458 158 000 € | 458 158 400 € | +400 € |

Les quatre colonnes concordent sous 1 000 €. Les quatre périodes sont
distinctes : aucun appariement n'est utilisé deux fois. C'est ce qui rend
l'alignement démontrable autrement que par la lecture d'une seule cellule.

## 4. Dates effectives — deux dates distinctes, à ne jamais confondre

Le bloc « Valeurs de part » est explicitement daté **au 30/06/2026** dans le
document. Cette date n'est **pas** la fin du trimestre T3 (30/09/2026).

| Métrique | Page | Unité | Date effective |
|---|---|---|---|
| Prix de souscription | 4 | EUR/part | **2026-06-30** |
| Valeur de réalisation | 4 | EUR/part | **2026-06-30** |
| Valeur de reconstitution | 4 | EUR/part | **2026-06-30** |
| Valeur de retrait | 4 | EUR/part | **2026-06-30** |
| TOF | 3 | décimal | 2026-09-30 |
| Taux de distribution | 3 | décimal | 2026-09-30 |
| Nombre de parts | 3 | parts | 2026-09-30 |
| Capitalisation | 3 | EUR | 2026-09-30 |

Un chiffre de juin publié sous la période T3 serait une donnée fausse : le plan
porte `effectiveDates.partsBlockEffectiveDate = 2026-06-30` et
`conflated = false`, et un test verrouille cette distinction.

## 5. Raccordement de la série géométrique — livré, fail-closed

La revue du mandat #459 (29/11 21:04Z) demandait de « raccorder la série
géométrique au pipeline en mode fail-closed, d'abord sur Kyaneos T3, avec tests
de non-régression sur les autres formats et preuve 8/8 indépendante ». C'est
livré, dans le code de production, sans changer le comportement des bulletins
qui n'ont pas ce tableau.

| Module | Rôle |
|---|---|
| `scpi-ingestion/src/columnSeries.ts` | lecture géométrique + décision fail-closed |
| `scpi-ingestion/src/pdfLayout.ts` | lecture PDF en une passe (texte *et* géométrie) |
| `scpi-ingestion/src/extractWithLayout.ts` | point d'entrée : extraction + alignement |
| `netlify/functions/utils/scpi-bulletin-ingestion.ts` | consommateur réellement monté |

Trois propriétés sont vérifiées par test, pas seulement affirmées :

1. **Le texte est inchangé.** Le rendu reproduit à l'identique la boucle de
   `pdf-parse` ; un test compare octet pour octet au rendu par défaut sur le PDF
   officiel. Sans cela, l'extraction de TOUS les bulletins changerait.
2. **L'alignement ne lit aucune valeur.** Une cellule est rattachée à l'en-tête
   le plus proche en abscisse ; un test rejoue le même tableau avec des valeurs
   absurdes et obtient exactement les mêmes affectations.
3. **La décision est fail-closed.** Série incomplète, cellules `unassigned`,
   couverture de périodes différente, contrôle parts × prix en échec, prix
   illisible, ou désaccord avec une valeur déjà extraite : rien n'est adopté, et
   l'extraction rendue est *la même référence objet* que celle de l'extracteur.

Le consommateur Netlify consomme ce parcours et conserve la décision dans
`extraction_json.column_alignment` ainsi que dans le message de l'événement
d'ingestion : un `applied: false` est une information traçable, jamais un échec
silencieux.

### QA indépendante après raccordement — 8/8

Sur le PDF officiel (empreinte vérifiée), le parcours raccordé rend les huit
grandeurs relevées à la main sur le document :

| Métrique | Attendu (lecture humaine) | Parcours raccordé | Verdict |
|---|---|---|---|
| Prix de souscription | 224 | 224 | MATCH |
| Valeur de réalisation | 186,49 | 186,49 | MATCH |
| Valeur de reconstitution | 225,02 | 225,02 | MATCH |
| Valeur de retrait | 199,36 | 199,36 | MATCH |
| TOF | 0,885 | 0,885 | MATCH |
| Taux de distribution | 0,0428 | 0,0428 | MATCH |
| Capitalisation (tableau, p.3) | 458 158 000 | 458 158 000 | MATCH |
| Nombre de parts (2026-T3) | 2 045 350 | 2 045 350 | MATCH |

**La preuve reste non vacuous.** Le même harnais, appliqué au seul extracteur
ligne à ligne, rend **6/8** : `nombreParts:ABSENT` et
`capitalisationEur:MISMATCH` (l'encart arrondi 458 M€ au lieu du tableau
458 158 k€). Une preuve qui passerait aussi bien avant qu'après ne prouverait
rien ; les deux mesures sont donc produites sur le même document.

**Ce 8/8 ne certifie pas Kyaneos.** Il établit que l'extraction est conforme aux
valeurs du document. La certification reste une décision séparée, qui exige la
vérification indépendante de ChatGPT et l'application du plan atomique.

## 6. Sémantique temporelle du taux de distribution

Le mandat demandait de « vérifier la sémantique temporelle du TD ». Le glossaire
du bulletin (p.7) définit le TD comme le dividende brut versé au titre de
**l'année n**, divisé par le prix de souscription **au 1er janvier de l'année n**
(définition ASPIM).

| Constat | Conséquence |
|---|---|
| La période du bulletin est **trimestrielle** (`2026-T3`) | — |
| La définition du TD porte sur **l'année** | `tdPeriodicityYearly = true` |
| La base est le prix au **1er janvier de l'année n** | base annuelle, pas trimestrielle |
| Bulletin T3 2026 | millésime retenu : `2026` |

**Un TD annuel ne doit donc pas être présenté comme un TD du seul T3.** Le plan
porte `conflationWithQuarter = false` et `tdReferenceYear = '2026'`.

**Limite nommée :** le document ne détaille pas explicitement le millésime de la
distribution retenue pour ce graphique. Le contrôle porte sur ce qui est lisible
(définition, base « au 1er janvier », période du bulletin) et n'anticipe pas la
politique de distribution.

## 7. Capitalisation : valeur précise, provenance et dates

Le bulletin publie la même grandeur à deux granularités :

| Source | Valeur | Page | Précision |
|---|---|---|---|
| Encart de synthèse | 458 M€ | 1 | arrondie au million |
| Tableau « Évolution du capital » | 458 158 k€ | 3 | au millier d'euros |

Le parcours raccordé retient la valeur **précise du tableau**, et seulement après
deux contrôles : le produit parts × prix doit concorder (2 045 350 × 224 € =
458 158 400 €, écart 400 €, dans l'arrondi du millier), et l'écart avec la valeur
déjà extraite doit rester un arrondi (0,03 %, seuil 1 %). Au-delà, la valeur
existante est conservée.

La provenance est publiée avec la valeur : cellule d'origine, page, période,
libellé de tableau, date effective `period_end` (fin de trimestre), valeur
précédente et ratio d'accord. Une valeur sans provenance n'est pas adoptée.

Les **deux dates effectives restent distinctes** : le bloc « Valeurs de part »
est daté au **30/06/2026**, alors que le trimestre s'achève au **30/09/2026**.
Un test échoue si les deux sont fusionnées.

## 8. Plan atomique registre / file, et readback

`atomicWritePlan()` rend un plan `v2`, `executable: false`, exigeant un
déploiement Supabase explicite. Il corrige deux manques relevés par la revue :
aucune résolution explicite registre/file, et un rollback limité à
`extraction_json` alors que les indicateurs changent.

**Lignes réellement touchées** (`touchedRows`) : `scpi_bulletins`,
`scpi_indicators`, `scpi_indicator_history`, `scpi_source_registry`,
`scpi_backfill_queue` — chacune avec son filtre et ses colonnes à photographier.

**Résolution registre/file avant écriture** (`resolveBeforeWrite`) :

1. **RESOLVE_REGISTRY_ROW** — exactement 1 ligne attendue ; 0 ligne ou plus
   d'une ligne interrompt le lot.
2. **RESOLVE_QUEUE_ROW** — au plus 1 ligne ; **aucune création**. L'absence de
   ligne de file n'est pas un blocage, elle est consignée.

**Préconditions nommées** : empreinte du PDF inchangée, document relisible,
série alignable et contrôle parts×prix OK, QA complète, dates effectives
distinctes, sémantique du TD déclarée, valeurs précédentes photographiées.

**Étapes** : `SNAPSHOT_TOUCHED_ROWS` → `READ_PUBLIC_ROW` →
`RESOLVE_REGISTRY_AND_QUEUE` → `ARCHIVE_PREVIOUS_EXTRACTION` →
`UPSERT_BULLETIN` → `UPSERT_INDICATORS` → `UPDATE_REGISTRY` →
`UPDATE_QUEUE_IF_PRESENT` → `READBACK` → `STRICT_COUNTER_READBACK`.

**Rollback complet** : restauration de **toutes** les lignes photographiées —
bulletin (`extraction_json`, `qa_status`, `extraction_confidence`),
indicateurs, historique, registre, file — avec vérification par readback contre
le snapshot. Le `pdf_sha256` du bulletin n'est **jamais** restauré : il n'est
jamais modifié. Aucun statut de certification n'est forcé : Kyaneos ne devient
PASS que par une vérification indépendante ultérieure.

## 9. Ce que ce paquet ne fait pas

- Il ne télécharge rien : le PDF doit être fourni (`--pdf`).
- Il n'écrit ni en base ni dans Storage, et n'appelle aucune fonction Edge.
- Il ne certifie pas Kyaneos et ne fait pas bouger le compteur strict.
- Il ne remplace ni la QA indépendante de ChatGPT ni la décision de release.
- Il n'ouvre aucun chantier « typecheck racine » (interdit par le mandat).

## 10. Reproduire

```bash
# lecture seule ; exige le bulletin officiel local
node scripts/scpi-crash-gates/kyaneosT3ReextractionPackage.mjs --pdf /chemin/bulletin.pdf

# preuve d'extraction : 8/8 sur le parcours raccordé, 6/8 sur le seul extracteur
node scripts/scpi-crash-gates/kyaneosT3ExtractionProof.mjs --pdf /chemin/bulletin.pdf

# tests unitaires (aucun document requis)
node --test scripts/scpi-crash-gates/kyaneosT3ReextractionPackage.test.mjs
node --test scripts/scpi-crash-gates/kyaneosT3ExtractionProof.test.mjs

# tests de la série géométrique et du parcours raccordé
node --import tsx/esm --test scpi-ingestion/src/columnSeries.test.ts
node --import tsx/esm --test scpi-ingestion/src/pdfLayout.test.ts

# parité entre le paquet de preuve et l'implémentation de production
node --import tsx/esm --test scripts/scpi-crash-gates/kyaneosT3Parity.test.mjs

# tests d'intégration sur le document réel (SKIPPED si KYANEOS_T3_PDF absent)
KYANEOS_T3_PDF=/chemin/bulletin.pdf \
  node --test scripts/scpi-crash-gates/kyaneosT3ReextractionPackage.integration.test.mjs
```

Codes de sortie : `0` certification autorisée (jamais atteint aujourd'hui),
`1` preuve établie mais certification bloquée, `2` prérequis manquant.
