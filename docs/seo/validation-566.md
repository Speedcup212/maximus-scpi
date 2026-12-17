# MaximusSCPI • Validation publique du 17 décembre 2026

La [PR 566](https://github.com/Speedcup212/maximus-scpi/pull/566) complète la [PR 565](https://github.com/Speedcup212/maximus-scpi/pull/565). [Commit 44e69109](https://github.com/Speedcup212/maximus-scpi/commit/44e69109e4aeff4712649637cbd65161b779a152) mis en production à 11 h 28 min 56 s, heure de Paris. [Déploiement Netlify](https://app.netlify.com/projects/maximusscpi/deploys/6b23b8d6ac54ff3d96e46aba). Version antérieure 6b23b47c844d74946559ddd3.

## Résultats après publication

[Recette de la prévisualisation](https://github.com/Speedcup212/maximus-scpi/actions/runs/50030375945) · [Test du domaine public](https://github.com/Speedcup212/maximus-scpi/actions/runs/50031338402) · [Build du commit publié](https://github.com/Speedcup212/maximus-scpi/actions/runs/50031333893)

| Contrôle | Constat sur maximusscpi.com |
|---|---|
| Sitemap | 515 adresses uniques relues. 515 réponses finales HTTP 200 avec chemin conservé et URL attendue dans la balise canonical. |
| Pages prioritaires et outils | 21 vérifications approfondies, un H1, canonical unique conforme, JSON-LD présent et syntaxiquement valide. 12 liens directs dans le hub. |
| Redirections | 4 alias sans barre finale renvoient 301 vers la forme avec barre. |
| Pages absentes | /page-introuvable-qa-565/ et /articles/guide-introuvable-qa-565/ renvoient désormais 404, avec noindex présent dans le HTML. PDF WordPress manquant en 404, PDF légal valide en 200. |
| Routes de l’application | 15 accès HTTP 200, dont app/client, pro, espace-client et expert-comptable. Les sessions authentifiées ne sont pas couvertes par ce test. |
| Références | Les guides 50 000 €, 1 000 €/mois, durée et SCPI ou ETF renvoient à la [documentation SCPI de l’AMF](https://www.amf-france.org/fr/espace-epargnants/comprendre-les-produits-financiers/placements-collectifs/scpi-un-autre-moyen-dinvestir-dans-limmobilier). Le comparatif renvoie aussi à la [fiche ETF](https://www.amf-france.org/fr/espace-epargnants/comprendre-les-produits-financiers/placements-collectifs/trackers-etf). Deux réponses 200. |
| Conversion | Le clic depuis le guide SCPI ou ETF affiche le rendez-vous stratégique sur Calendly. Aucune réservation. |
| Cohorte | 69 pages HTTP 200. Requête après publication dans public.scpi_crash_test_strict_v2 sur les slugs de la cohorte, 69 lignes distinctes PASS_100. Aucune modification du calcul ou des statuts. |

Le build de production est vert. Le contrôle distant valide 68 analyses de référence, dont 55 certifiées et 13 sans historique vérifié. Sofidynamic reste sous revue, hors de ces 68 analyses.

## Stabilité mobile

Chromium, fenêtre de 390 × 844, observation courte sans bridage. La hauteur réservée durant le chargement React évite de faire apparaître puis descendre le pied de page.

| Page | Décalage avant | Décalage après | LCP observé après |
|---|---:|---:|---:|
| Simulateurs | 0,678 | 0 | 1,480 s |
| Revenus nets | 0,678 | 0 | 0,488 s |
| AMF | 0,678 | 0 | 0,500 s |
| Comparateur | 0 | 0 | 0,428 s |
| Sept guides | 0 | 0 | 0,136 à 0,180 s |

La somme des décalages mesurés sans interaction est nulle sur cet essai. Les résultats ne mesurent ni l’INP réel ni le 75e percentile CrUX. La règle 404 est limitée aux slugs simples à la racine et sous /articles/ et aux anciens fichiers WordPress. Les parcours imbriqués dynamiques gardent le comportement SPA. Refaire le test des routes lors de toute nouvelle route React non statique.

## Suivi

[Benchmark des 30 requêtes et référence Search Console](./benchmark-565.md) · [Historique de la première publication](./recette-565.md)

Au 24 décembre puis au 14 janvier, comparer des fenêtres de même durée avec les données disponibles, en tenant compte du délai de Search Console. Vérifier séparément la canonical retenue, les positions, clics, rendez-vous et citations IA. Le gain de visibilité reste à mesurer.
