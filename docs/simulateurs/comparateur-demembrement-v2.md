# Comparateur démembrement SCPI — V2 (ticket #532)

Page : `/comparateur-demembrement-scpi/` · Composant : `src/components/ComparateurDemembrementScpi.tsx`
Moteur : `src/utils/demembrementComparatorEngine.ts` · Tests : `src/tests/demembrementComparatorEngine.test.ts`
Date de vérification des règles fiscales : **9 décembre 2026**.

## 1. Anomalies de la version 1

| # | Anomalie | Impact |
|---|---|---|
| 1 | Si horizon = durée du démembrement, le capital de sortie de la nue-propriété n'est jamais ajouté aux flux (boucle post-remembrement non exécutée) | TRI « N/A » dans le scénario standard |
| 2 | Délai de jouissance réappliqué la 1re année après remembrement | Revenus NP sous-estimés |
| 3 | Revenus européens taxés à la TMI ; impôt étranger ignoré | Fiscalité européenne fausse (sur-imposition française, omission de l'impôt source) |
| 4 | Libellés TMI « 11 % - 1ère tranche », « 30 % - 2ème tranche »… | Libellés inexacts (la 1re tranche est à 0 %) |
| 5 | Badge « Aligné avec vos besoins » sur une réponse oui/non | Orientation prescriptive : usufruit à TRI négatif mis en avant |
| 6 | Comparaison uniquement à valeur PP identique | Stratégies mobilisant des capitaux différents |
| 7 | Plus-value à la revente non traitée | Capital net surestimé en cas de revalorisation |
| 8 | Classes Tailwind construites dynamiquement (`bg-${c}-900/30`) | Couleurs des cartes non compilées |
| 9 | Saisie `Number(e.target.value)` | Champ vide = 0, pas de virgule décimale |
| 10 | Durée et clé d'usufruit indépendantes par défaut | Clés NP/US non complémentaires pour une même opération |

## 2. Corrections

- Moteur pur et testé, unique source pour cartes, tableau et graphiques.
- Deux modes : **A — capital investi identique (défaut)**, **B — valeur de pleine propriété identique** ; libellé du montant dynamique.
- TRI par encadrement + bissection sur flux datés ; statuts explicites (perte totale, horizon antérieur au remembrement, usufruit en cours, flux invalides). Plus aucun « N/A » muet.
- Fiscalité : France (TMI + PS 17,2 % − CSG déductible), Europe (pas d'IR/PS français, impôt étranger paramétrable, avertissement si non renseigné), plus-value immobilière (abattements, surtaxe), tolérance BOFiP pour la nue-propriété.
- Usufruit lié par défaut (même durée, clé = 100 − clé NP) ; paramétrage séparé possible avec alerte.
- Badges supprimés ; « objectif patrimonial correspondant » descriptif.
- Mention réglementaire obligatoire placée juste au-dessus des cartes de résultats.
- `<div>` à la place de `<header>` dans les cartes : `index.html` applique une règle critique globale `header{position:sticky;height:64px}`.

## 3. Formules

Notations : M montant saisi, k_NP / k_US clés, d taux de distribution, g revalorisation, e écart souscription/retrait, H horizon, D durée du démembrement, δ délai de jouissance (mois).

| Grandeur | Mode A | Mode B |
|---|---|---|
| Capital investi | M (les trois) | PP : M · NP : M × k_NP · US : M × k_US |
| Équivalent pleine propriété V₀ | PP : M · NP : M / k_NP · US : M / k_US | M (les trois) |

- Revenu brut année t = V₀ × (1+g)^(t−1) × d ; année 1 × (1 − δ/12) pour PP et US ; NP : 0 pendant D ans, puis revenus sans délai.
- Fiscalité annuelle = part France × (TMI + PS − 6,8 % × TMI) + part Europe × impôt étranger.
- Valeur théorique à l'horizon = V₀ × (1+g)^H ; capital net de revente = valeur théorique × (1 − e) ; usufruit : 0.
- Gain net global = revenus nets cumulés + capital net de revente − capital investi.
- Plus-value = capital net de revente − prix d'acquisition (PP : capital investi ; NP : V₀ par tolérance BOFiP, alternative stricte : capital investi) ; IR 19 % et PS 17,2 % après abattements art. 150 VC ; surtaxe art. 1609 nonies G sur la PV nette imposable à l'IR.
- TRI : taux r tel que Σ CF_t / (1+r)^t = 0, avec CF₀ = −capital, CF_t = revenus nets, CF_H += capital net de sortie.

## 4. Résultats chiffrés (scénario mission : 200 000 €, 10 ans, clé NP 65 %, TD 4,91 %, g 0 %, e 10 %, TMI 30 %, 100 % France, délai 6 mois)

### Mode A — capital investi identique

| Critère | Pleine propriété | Nue-propriété | Usufruit |
|---|---:|---:|---:|
| Capital investi | 200 000 € | 200 000 € | 200 000 € |
| Équivalent pleine propriété | 200 000 € | 307 692 € | 571 429 € |
| Valeur théorique au terme | 200 000 € | 307 692 € | 0 € |
| Capital net si revente | 180 000 € | 276 923 € | 0 € |
| Revenus nets cumulés | 51 160 € | 0 € | 146 172 € |
| Gain net global | +31 160 € | +76 923 € | −53 828 € |
| TRI | 1,62 % | 3,31 % | −5,14 % |

### Mode B — valeur de pleine propriété identique

| Critère | Pleine propriété | Nue-propriété | Usufruit |
|---|---:|---:|---:|
| Capital investi | 200 000 € | 130 000 € | 70 000 € |
| Équivalent pleine propriété | 200 000 € | 200 000 € | 200 000 € |
| Valeur théorique au terme | 200 000 € | 200 000 € | 0 € |
| Capital net si revente | 180 000 € | 180 000 € | 0 € |
| Revenus nets cumulés | 51 160 € | 0 € | 51 160 € |
| Gain net global | +31 160 € | +50 000 € | −18 840 € |
| TRI | 1,62 % | 3,31 % | −5,14 % |

Impôt de plus-value NP sans la tolérance BOFiP : 14 541 € (mode B) / 23 139 € (mode A).

## 5. Règles fiscales vérifiées (statut)

| Règle | Statut | Source |
|---|---|---|
| Barème IR 2026 (revenus 2025) : 0 / 11 / 30 / 41 / 45 % | Certain | LF 2026 (loi n° 2026-103 du 19/02/2026) ; service-public.gouv.fr A18045 |
| PS 17,2 % sur revenus fonciers et PV immobilières (exclus de la hausse CSG LFSS 2026) | Certain | LFSS 2026 ; synthèses bancaires et presse spécialisée concordantes |
| CSG déductible 6,8 points | Certain | CGI art. 154 quinquies |
| Revenus fonciers européens : crédit d'impôt égal à l'impôt français ou exemption avec taux effectif ; pas de PS français | Probable (selon convention) | BOI-INT-DG-20-20-100 ; impots.gouv.fr (revenus de source étrangère, notice 2044) |
| Prix de l'usufruit non déductible / non amortissable (personne physique) | Certain | CGI art. 31 (liste limitative) |
| PV immobilière : 19 % + 17,2 %, abattements 6e–22e / 30e année | Certain | CGI art. 150 VC, 200 B |
| Surtaxe PV > 50 000 € (2 % à 6 %, lissage) applicable aux titres de sociétés à prépondérance immobilière | Certain | CGI art. 1609 nonies G ; BOI-RFPI-TPVIE-20 |
| NP + usufruit éteint : prix d'acquisition = valeur PP à l'entrée de la NP | Probable | BOI-RFPI-PVI-20-10-20-10 § 220 ; RM Lequiller, JO AN 30/06/2015 |
| Réforme PV immobilières (PLF 2027, amendement Sénat I-294 rect., applicable 2028 si adoptée) | À vérifier | Legifiscal, 27/11/2026 |
| Base imposable = distribution brute (≠ revenu foncier IFU) | À vérifier par SCPI | — |

Non modélisés (affiché dans l'outil) : micro-foncier, déficit foncier, emprunt, CEHR/CDHR, IFI, société à l'IS, non-résidents, effet de taux effectif sur les autres revenus.

## 6. Tests

- `src/tests/demembrementComparatorEngine.test.ts` : 63 tests (cas mission A/B, TRI de référence et cas limites, fiscalité FR/Europe/mixte, PV et surtaxe, délai de jouissance, horizon < = > durée, taux nul, revalorisation −5/0/+5 %, écart 0/10 %, usufruit désactivé, valeurs invalides, complémentarité des clés, matrice 800 combinaisons montants × clés × durées × TMI × modes, cohérence cartes/tableau/graphiques, invariant Σ flux = gain, VAN(TRI) = 0, formatage sans NaN/Infinity).
- `npm test` : 52 fichiers, 531 tests PASS.
- `tsc -p tsconfig.app.json` : 0 erreur dans les fichiers du périmètre (dette existante du projet : 1 032 erreurs avant, 1 028 après).
- `vite build` : PASS.
- Contrôle navigateur réel (Chrome headless) desktop 1440, tablette 820, mobile 390 : valeurs modes A/B, bascule de mode, saisie 1 000 000 € / clé 90 %, horizon court, absence de NaN/Infinity/N/A, absence de débordement horizontal, alignement des 11 lignes des cartes, 0 erreur console.

## 7. Publication

Verrou « Évolutions commerciales / UI » (AGENTS.md) : CI verte + preview contrôlée + **validation des textes par le propriétaire** avant fusion dans `main`, puis release `[deploy]` isolée et contrôle en production.
