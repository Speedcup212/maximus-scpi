# Dossier de preuve — Kyaneos Pierre T3 2026 et liaison libellé ↔ montant

Mandat : #459, commentaire `7261167953` du 29/11/2026 19:17Z.
« Priorité exécution : … puis dossier de preuve concret Kyaneos T3 (PDF officiel,
SHA, pages, QA et résolution registre/file), pas de nouveau module de diagnostic. »

Ce dossier ne contient aucun extrait de bulletin : le dépôt est public et le
document appartient à la société de gestion. Seules des empreintes, des
pointeurs et des valeurs de marché déjà publiées y figurent.

## 1. Document officiel — identité établie

| Élément | Valeur |
|---|---|
| URL | `https://kyaneosam.com/wp-content/uploads/2026/11/SCPI-KP-Bulletin-trimestriel-3T2026.pdf` |
| SHA-256 du fichier téléchargé | `4def42a528fa1b75372bc132607895169dbc75899c824a55756ddefdff69413c` |
| SHA-256 de la ligne `scpi_bulletins` | `4def42a5…413c` — **identique** |
| Pages | 9 (pagination imprimée 1 → 9) |
| Période | `2026-T3` |
| `qa_status` | `auto_partial_review` |
| `extraction_confidence` | `0.30` |
| `found_at` | `2026-11-28T03:30:53.286+00:00` |
| `run_id` | `netlify-2026-11-28T03:30:53.286Z` |

Le serveur de l'émetteur répond `403` à un agent autre qu'un navigateur ; le
téléchargement de preuve utilise un en-tête navigateur. L'empreinte obtenue est
celle enregistrée par la chaîne d'ingestion : le fichier publié et le fichier lu
sont bien le même.

## 2. Le défaut : un décalage d'une ligne dans les valeurs de part

Le bulletin dispose chaque montant **après** son libellé, sur sa propre ligne :

```
Valeur IFI*            184,42 €
Valeur de réalisation* 186,49 €
Valeur de reconstitution* 225,02 €
Valeur de retrait*     199,36 €
```

L'extracteur `scpi-ingestion/src/extractor.ts` ne testait l'ordre « montant puis
libellé » que sur son **premier** motif. Les replis « libellé puis montant »
n'ayant pas de correspondance (l'astérisque de renvoi n'était pas toléré), le
motif générique happait le montant de la ligne précédente. Résultat mesuré :

| Champ | Publié avant correction | Valeur réelle du document | Nature de l'erreur |
|---|---|---|---|
| `valeur_realisation` | 184,42 € | 186,49 € | montant de la **valeur IFI** |
| `prix_retrait` | 225,02 € | 199,36 € | montant de la **valeur de reconstitution** |
| `prix_reconstitution` | 186,49 € | 225,02 € | montant de la **valeur de réalisation** |

Trois défauts voisins, même classe :

| Champ | Avant | Après |
|---|---|---|
| `capitalisation` | 224 (le prix de part) | 458 000 000 |
| `nombre_parts` | 1,96586719897092 × 10²⁷ | refusé — colonnes non alignables |
| `taux_occupation_financier` | absent | 0,885 |
| `taux_distribution` | absent | 0,0428 |

### Pourquoi aucun test existant ne l'a vu

Chaque valeur produite était un montant plausible du même document. Le défaut
est silencieux par construction : il ne lève rien et ne sort de l'intervalle
attendu d'aucun champ. Seule une comparaison à une lecture humaine du PDF le
révèle.

## 3. Effet en production — mesuré, pas supposé

- `scpi_indicator_history` et `scpi_indicators` ne portent **aucune** ligne
  `kyaneos-pierre` en `2026-T3` : les valeurs décalées n'ont jamais été publiées.
  La dernière ligne publiée est `2026-T2`, à `source_confidence = 1`.
- `extraction_confidence = 0.30` place la ligne sous le seuil de toute
  certification : le décalage n'a pas pu atteindre une surface publique.
- Les valeurs décalées ne sont donc **pas** une régression publiée ; le risque
  était de les publier en certifiant la ligne à 0,30 par report de confiance.
  C'est exactement ce que le mandat interdit, et ce que ce correctif empêche.

Portée mesurée sur les 662 lignes `scpi_bulletins` lisibles : 3 lignes portent un
`maximus_indicators.prix_retrait`, dont les deux lignes Kyaneos à `0.30` et
`1.0`. Le défaut est donc circonscrit, mais il se déclenche sur toute mise en
page « libellé puis montant », disposition majoritaire chez les émetteurs.

## 4. Résolution registre / file — pourquoi T3 ne peut pas être certifiée ici

| Table | Lecture publique (`anon`) | Conclusion |
|---|---|---|
| `scpi_source_registry` | `[]`, `content-range: */0` | registre non lisible : `source_ready` indéterminable |
| `scpi_backfill_queue` | `[]`, `content-range: */0` | zéro ligne lisible ≠ zéro blocker |
| `scpi_operational_status` | 1 ligne, `last_document_period = null`, `source_ready = null`, `operational_status = INCOMPLETE` | borne invisible, donc `quarterly_blockers` indéterminable |
| `scpi_crash_test_status` | HTTP 500, `57014 statement timeout` | gate non mesurable depuis cette session |

`operationalStatusResolution.mjs` refuse explicitement de conclure dans cet état
(`REGISTRY_NOT_READABLE`, `QUEUE_NOT_READABLE`, `LAST_DOCUMENT_PERIOD_UNKNOWN`).
C'est le comportement attendu : ni PASS rassurant, ni blocker inventé.

La définition relevée par ChatGPT reste la référence et n'est pas contournée :
`source_ready` exige `verification_status = 'verified'` **et**
`confidence_level = 'high'`. Registre `incomplete` / `low` ⇒ `source_ready`
faux, quelle que soit la qualité de l'extraction. Ce correctif ne certifie donc
rien : il rend l'extraction exacte afin que la ré-extraction soit utilisable
quand la file sera débloquée.

## 5. Preuve reproductible

`scripts/scpi-crash-gates/kyaneosT3ExtractionProof.mjs`

```
node scripts/scpi-crash-gates/kyaneosT3ExtractionProof.mjs --pdf <bulletin>
```

Le script vérifie d'abord que l'empreinte du fichier lu est celle de la ligne de
bulletin publiée, puis applique l'extracteur et compare à des valeurs relevées à
la main. Résultats mesurés sur le document officiel :

| Exécution | Métriques concordantes |
|---|---|
| extracteur d'avant correction | **1 / 7** |
| extracteur après correction | **7 / 7** |

Une preuve qui passerait avant comme après ne prouverait rien : c'est pourquoi
`kyaneosT3ExtractionProof.test.mjs` impose que le harnais échoue sur la sortie
d'avant correction et refuse un document dont l'empreinte diffère.

## 6. Limites assumées

- `nombre_parts` reste **refusé** sur ce document. Le texte extrait par le
  parseur perd le séparateur de colonnes (`1 965 8671 989 709`) : l'alignement
  période/valeur est indémontrable. Publier la première colonne (1 965 867, soit
  le 4T 2025) aurait été une donnée fausse ; publier la concaténation, un entier
  à 22 chiffres. L'absence est le seul état honnête.
- `capitalisation` retient l'encart de synthèse « 458 M€ » et non le tableau
  « 458 158 k€ ». Les deux lectures sont exactes ; la seconde est plus précise.
  Ce choix est documenté dans le test de preuve, pas caché.
- Le correctif ne modifie aucune vue, aucune donnée, aucune migration. Il ne
  change donc aucun verdict de gate et ne touche ni `69/69`, ni la cohorte.
- Aucune ré-extraction n'a été lancée : elle écrit en base, ce qui reste du
  ressort de la session privilégiée.
