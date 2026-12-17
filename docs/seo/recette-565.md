# MaximusSCPI • Recette SEO et GEO du 17 décembre 2026

[PR 565](https://github.com/Speedcup212/maximus-scpi/pull/565) fusionnée. [Commit db656296](https://github.com/Speedcup212/maximus-scpi/commit/db656296f4ccd01c25c3e672faf3c0198864ebd9) publié à 11 h 11 min 44 s, heure de Paris. [Déploiement Netlify](https://app.netlify.com/projects/maximusscpi/deploys/6b23b47c844d74946559ddd3). La version précédente était 6b21012be427e6750d238f43, commit c853fc5d. Aucun moteur de calcul ni fichier de données SCPI dans les neuf fichiers modifiés.

## Contrôles et preuves

| Contrôle | Constat |
|---|---|
| [CI candidate](https://github.com/Speedcup212/maximus-scpi/actions/runs/50026900064) | 468 tests de la suite principale réussis. Les quatre workflows de la PR ont abouti. |
| [Première recette](https://github.com/Speedcup212/maximus-scpi/actions/runs/50026649167) | Deux H1 pour chacun des sept guides. Le générateur conserve désormais le H1 du bandeau et les identifiants des ancres. |
| [Recette corrigée](https://github.com/Speedcup212/maximus-scpi/actions/runs/50027459803) | Contrôles réussis sur le déploiement immuable 6b23b326870564b2eac845b4, Chromium 390 × 844. |
| [Comparaison avant publication](https://github.com/Speedcup212/maximus-scpi/actions/runs/50027741907) | Échec sur le double H1 de l’ancienne production pour SCPI ou ETF, corrigé sur la candidate. Même mouvement du pied de page dans les deux versions. |
| [CI main](https://github.com/Speedcup212/maximus-scpi/actions/runs/50027956000) | Certification distante et paquet de publication validés. 69 dossiers statiques, 59 comparaisons certifiées et 10 avec réserves selon le contrôle des pages. |
| [Première recette publique](https://github.com/Speedcup212/maximus-scpi/actions/runs/50028028477) | 69 fiches et 21 pages HTTP 200. Échec isolé sur le rendu Calendly après 3,5 s malgré la bonne URL. |
| Supabase | Requête en lecture sur public.scpi_crash_test_strict_v2, restreinte aux slugs du fichier certified_scpi_cohort.json. Avant et après déploiement, 69 lignes et 69 slugs distincts PASS_100. |
| Analyses de bulletins | Le contrôle distant inclut 55 analyses certifiées et 13 sans historique vérifié. Sofidynamic reste active sous revue et exclue du groupe des 68. Ces statuts et le crash test répondent à des questions différentes. Aucun changement de statut. |
| Suivi interne | La table de suivi scpi_universe présente 65 strict_pass sur 69. Ce décalage entre référentiels doit être rapproché séparément. |

[Recette finale en production](https://github.com/Speedcup212/maximus-scpi/actions/runs/50029018449) réussie. Le clic réel depuis le guide SCPI ou ETF affiche « Rendez-vous stratégique SCPI » sur Calendly. Le contrôle attend désormais le titre visible pendant au plus 30 secondes. Aucun créneau réservé. Les observations de performance et les deux URL fictives sont consignées hors assertions bloquantes.

## Rendu public et parcours

Le hub contient 12 liens directs. Les 21 pages contrôlées regroupent ce hub, ses 12 destinations, la page AMF et sept guides. Chaque page possède une canonical absolue vers elle-même, un H1 et au moins un bloc JSON-LD analysable. Ceci ne démontre ni l’éligibilité aux résultats enrichis ni la canonical choisie par Google. Les URL sans barre finale du hub, du comparateur, du simulateur de revenus et de la page AMF répondent 301 vers la forme avec barre.

Les six articles Supabase modifiés sont publiés. Le titre de chacun concorde avec le HTML servi. Le contrôle mobile retrouve Bellaiche et le lien de prise de rendez-vous dans chacun. La source éditoriale de l’article à 10 000 € est versionnée. Les liens depuis le comparateur couvrent AMF, WALT/WALB, durée et ETF. Ceux du simulateur de revenus mènent aux trois montants et à l’objectif mensuel. Aucun nouveau guide créé. Les liens sont vérifiés dans le HTML initial, sans garantie de persistance après chaque navigation React.

Le sitemap contient 515 entrées distinctes, dont la cohorte complète. robots.txt et llms.txt sont accessibles. Les assertions vérifient les autorisations de découverte et les liens outils. Le PDF des mentions légales répond 200 avec signature PDF. La ressource WordPress absente répond 404.

## Points restant ouverts

1. Les chemins de test /page-introuvable-qa-565/ et /articles/guide-introuvable-qa-565/ renvoient 200 sans noindex initial. Le fallback SPA sert aussi des routes valides non générées. Le remplacer globalement risquerait de couper ces parcours. Inventorier ces routes avant d’appliquer un 404 par défaut.
2. Sur mobile, la somme des décalages de mise en page sans interaction atteint 0,678 pour le hub, le simulateur de revenus et AMF. Le pied de page apparaît puis se déplace. Réserver la hauteur du contenu principal pendant le chargement React. Le premier test public observe un LCP de 2,06 s sur le hub et de 0,11 à 0,53 s sur les dix autres pages testées. Mesures ponctuelles sans bridage réseau, sans INP terrain ni percentile CrUX.
3. Le contrôle de présence de l’auteur ne vaut pas vérification du registre. Parmi les six corps HTML Supabase, les liens externes documentaires apparaissent sur WALT/WALB et 100 000 €. Compléter les références primaires des quatre autres. Aligner la promesse de rappel sous 24 h avec le créneau de visioconférence, après validation du texte commercial.
4. Le [benchmark et la référence Search Console](./benchmark-565.md) sont antérieurs à la publication. Comparer les périodes de même durée à partir des 24 décembre et 14 janvier, après prise en compte du délai de remontée des données. Suivre clics, impressions, CTR, position, prises de rendez-vous confirmées et citations IA séparément. La présence dans llms.txt ne prouve aucune citation.
