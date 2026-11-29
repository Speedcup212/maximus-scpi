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

## 5. QA indépendante — résultat honnête : 7/8, pas une certification

| Métrique | Attendu | Extrait | Verdict |
|---|---|---|---|
| Prix de souscription | 224 | 224 | MATCH |
| Valeur de réalisation | 186,49 | 186,49 | MATCH |
| Valeur de reconstitution | 225,02 | 225,02 | MATCH |
| Valeur de retrait | 199,36 | 199,36 | MATCH |
| TOF | 0,885 | 0,885 | MATCH |
| Taux de distribution | 0,0428 | 0,0428 | MATCH |
| Capitalisation | 458 000 000 | 458 000 000 | MATCH |
| Nombre de parts | 2 045 350 | `null` | **ABSENT** |

**`certificationAllowed = false`**, `blockedBy = ["nombreParts:ABSENT"]`.

Le nombre de parts est alignable par géométrie (section 2), mais l'extracteur
consomme le texte ligne à ligne, où la colonne T3 n'est plus séparée de sa
voisine. Le paquet nomme donc le blocage au lieu de le combler :
`alignedPartsValue = 2 045 350` est disponible et vérifié, mais il n'est pas
injecté dans l'extraction. Le raccordement de la série alignée à l'extracteur
est un changement de code distinct, non inclus ici.

**7/7 sur les autres métriques ne certifie rien** — c'est précisément la raison
d'être de la 8ᵉ ligne.

## 6. Plan atomique registre / file, et readback

`atomicWritePlan()` rend un plan à six étapes, `executable: false`, exigeant un
déploiement Supabase explicite :

1. **READ_PUBLIC_ROW** — lire `scpi_bulletins` (`kyaneos-pierre`, `2026-T3`) et
   exiger `pdf_sha256 = 4def42a5…413c` ; abort sinon.
2. **ARCHIVE_PREVIOUS_EXTRACTION** — conserver la sortie d'avant correction
   sous une clé versionnée de `extraction_json`.
3. **UPSERT_BULLETIN** — `unique(scpi_slug, period)` ; le `pdf_sha256` ne doit
   pas changer (le document n'est pas modifié, seule son extraction change).
4. **UPSERT_INDICATORS** — `2026-T3` dans `scpi_indicators` /
   `scpi_indicator_history`, en transaction unique : une métrique refusée par la
   QA annule le lot, aucune écriture partielle.
5. **READBACK** — relire les mêmes filtres ; valeurs lues = valeurs écrites,
   période `2026-T3`, dates effectives distinctes.
6. **STRICT_COUNTER_READBACK** — vérifier l'absence de régression du compteur
   strict. Kyaneos ne devient PASS qu'après vérification indépendante.

Annulation : restaurer l'`extraction_json` archivé à l'étape 2. L'empreinte du
document ne change jamais.

## 7. Ce que ce paquet ne fait pas

- Il ne télécharge rien : le PDF doit être fourni (`--pdf`).
- Il n'écrit ni en base ni dans Storage, et n'appelle aucune fonction Edge.
- Il ne modifie pas l'extracteur.
- Il ne certifie pas Kyaneos et ne fait pas bouger le compteur strict.
- Il ne remplace ni la QA indépendante de ChatGPT ni la décision de release.

## 8. Reproduire

```bash
# lecture seule ; exige le bulletin officiel local
node scripts/scpi-crash-gates/kyaneosT3ReextractionPackage.mjs --pdf /chemin/bulletin.pdf

# tests unitaires (aucun document requis)
node --test scripts/scpi-crash-gates/kyaneosT3ReextractionPackage.test.mjs

# test d'intégration sur le document réel (SKIPPED si KYANEOS_T3_PDF absent)
KYANEOS_T3_PDF=/chemin/bulletin.pdf \
  node --test scripts/scpi-crash-gates/kyaneosT3ReextractionPackage.integration.test.mjs
```

Codes de sortie : `0` certification autorisée (jamais atteint aujourd'hui),
`1` preuve établie mais certification bloquée, `2` prérequis manquant.
