# AGENTS.md — Règles opérationnelles MaximusSCPI

## Mode actif : CHANTIERS PARALLÈLES, VERROUS DE PUBLICATION PAR CHANTIER (décision du propriétaire, 01/12/2026 15:03)

Le gel généralisé est levé : un blocage documentaire ou technique ne doit plus immobiliser
tout le projet. Les chantiers avancent **en parallèle** ; chacun a **son propre verrou de
publication**. Règles communes, inchangées :

- **`main` est la seule référence de release.** La production est construite depuis `main`
  uniquement (jeton `[deploy]`, `[release]` ou `[hotfix]`, cf. `scripts/netlify-ignore.mjs`).
  Publier en production une preview de PR ou une branche hors `main` est interdit.
- Toute modification passe par une PR vers `main` avec CI verte ; aucun commit direct sur `main`.
- Toute modification appartient à un ticket GitHub. Orchestrateur unique : Claude.

### Chantiers et verrous de publication

| Chantier | Ticket pilote | Avance librement | Verrou de publication |
|---|---|---|---|
| Sécurité | registre `docs/security/` | oui | migration testée avant/après, rollback écrit, contrôle post-application |
| Collecte des 245 SCPI | #309 | oui, en parallèle (sources, empreintes, extraction privée) | aucune donnée candidate visible publiquement |
| Certification (exigences strictes maintenues, #311) | #311 | oui | une SCPI n'est publiée que si **toutes** les conditions sont vraies : crash test strict `PASS_100`, `strict_pass`, `analysis_certified`, `publication_authorized`, surfaces prêtes (`full_surface_ready`) |
| Évolutions commerciales / UI | ticket par évolution | oui | publication **isolée** (une évolution par release), CI + tests navigateur verts, preview contrôlée, **texte validé par le propriétaire** (conformité CIF) |

- **Publication de nouvelles SCPI** : uniquement après levée des verrous obligatoires du
  chantier Certification. Aucune exception, aucun abaissement de critère pour débloquer.
- **Intégration standard** : toute nouvelle SCPI passe par le même chemin que les 69
  premières (catalogue certifié, cohorte, composants existants) — pas de traitement manuel
  au cas par cas. Le chemin est validé par un pilote documenté avant toute publication en série.
- Un blocage sur un chantier se traite dans son ticket ; il ne gèle pas les autres chantiers.

## Rôle du superviseur IA

Piloter les chantiers en parallèle, tenir chaque ticket à jour avec preuves, ne publier
qu'à travers le verrou du chantier concerné, vérifier la production après chaque release.

---

## Règles absolues

### Périmètre d'intervention
- Toute modification doit appartenir à une tâche écrite (ticket GitHub).
- Aucun commit direct sur `main`.
- Aucun refactoring global.
- Aucun changement de route, Supabase, logique SCPI ou UI hors périmètre exact du ticket traité.
- Aucun déploiement Netlify depuis une branche de travail non validée.

### WIP
- **Une release de production à la fois** (pas deux pushes concurrents sur `main`).
- Plusieurs chantiers peuvent avancer en parallèle ; chacun respecte son verrou de publication.

### Cycle obligatoire
1. Identifier le ticket et son chantier.
2. Lister le périmètre exact des fichiers.
3. Exécuter la correction ciblée.
4. Exécuter les tests nommés.
5. Documenter les preuves et limites.
6. Clôturer la tâche.
7. Publier uniquement à travers le verrou du chantier.

### Définition de « terminé »
Une correction est terminée uniquement si :
- elle est fusionnée dans `main` par PR ;
- les tests ciblés sont PASS ;
- le build production est PASS lorsque du code exécutable est touché ;
- les consommateurs réellement montés ont été vérifiés ;
- aucune donnée `NULL` n'a été transformée en valeur rassurante artificielle ;
- si une publication est nécessaire, la tâche reste non résolue jusqu'à contrôle post-release.

### Commits
- Un commit = une correction cohérente.
- Messages explicites.
- Pas de fichiers générés du build.
- Ne pas commiter `THEMATIC_PAGES_OPTIMIZED.md`, `public/sitemap.xml`, `dist/` ou `.netlify/`.

---

## Contraintes SCPI/CIF — non négociables

- Pas de promesse de rendement.
- Pas de recommandation personnalisée sans recueil préalable.
- Distinguer information générale, pédagogie et conseil personnalisé.
- Rappeler les risques lorsque des performances sont citées.
- Données SCPI sourcées : DIC, note d'information, bulletin, rapport annuel, ASPIM, société de gestion.
- Aucune extrapolation présentée comme donnée certaine.
- Les changements de régime de liquidité doivent être explicitement pris en compte ; une ancienne file de retraits ne peut pas être présentée comme comparable après passage au marché secondaire.

---

## Agents disponibles

| ID | Fichier | Rôle |
|----|---------|------|
| 00 | `agents/00-superviseur.md` | Orchestration, arbitrage, validation |
| 01 | `agents/01-seo-maximusscpi.md` | SEO éditorial |
| 02 | `agents/02-contenu-video.md` | Scripts et contenus vidéo |
| 03 | `agents/03-data-scpi.md` | Data SCPI sourcée |
| 04 | `agents/04-conformite-cif.md` | Conformité CIF/AMF |
| 05 | `agents/05-crm-relance.md` | CRM, relances, RGPD |

Le superviseur ne délègue que des tâches rattachées à un ticket et à un chantier.

## Règle durable — une nouvelle SCPI n'est terminée que lorsqu'elle fonctionne partout

Cette règle s'applique aux **225 SCPI cibles**, sans exception, y compris aux quatre CORUM et aux futures SCPI de BNP Paribas REIM. Elle complète les règles de Recovery ; elle n'autorise **aucun** déploiement hors du processus de release.

**Définition de Done produit = Done financier + Done application + Done publication.**
Une extraction OCR, un rapport annuel identifié, des métriques `qa_pass` ou le franchissement d'un seuil SQL ne constituent **jamais** une SCPI intégrée.

- **Données :** identité et statut juridique vérifiés ; DIC, note, statuts, rapport annuel et bulletin actuel officiels, horodatés et hachés ; chaque métrique publiée avec sa période, unité, page, empreinte et validation ; aucune confusion année/trimestre, rendement brut/net, TOF ponctuel/moyen, retraits exécutés/en attente.
- **SEO :** page `/{slug}/` générée et rendue, titre/H1/méta description/canonical et structured data exacts, maillage interne, sitemap, lien 200 ; sans page factice, promesse de rendement ni fausse année.
- **Comparateur :** recherche, filtres, sélection multiple, grille/cartes, classements, données live et déclenchement des analyses ; même SCPI et mêmes chiffres que la page SEO.
- **Liquidité :** régime de capital, nombre daté de parts en attente, fonctionnement de la file ou du marché secondaire et avertissement officiel sur la liquidité limitée ; aucune garantie de retrait, de prix ou de délai. Le texte contractuel détaillé de retrait est **facultatif pour une fiche comparative**, obligatoire à vérifier si un outil calcule précisément une sortie ou affirme un délai/une clause de rachat ; lien vers la note officielle.
- **Simulateurs :** direct, revente, démembrement, crédit et autres simulateurs qui sélectionnent une SCPI ; prix, distribution, jouissance, frais, revente et hypothèses correctement raccordés. Un outil incapable de traiter la SCPI doit être bloqué avec explication, jamais alimenté par un faux zéro.
- **Analyse et espace client :** scoring, radar, trajectoire, patrimoine/secteurs/pays, historique, risque, portefeuille et sources ; validation de l'affichage et du parcours client.
- **Go/No-Go proportionné :** contrôles automatiques sourcés sur les chiffres, les périodes, les frais, la dette, les risques, la liquidité et les documents officiels ; **une campagne navigateur réelle par lot** avec rapport CI GitHub et artefact authentifié couvrant tous les parcours utilisés ; **une décision responsable sur le lot** traçant chaque SCPI et chaque exception. L'exigence arbitraire de 4 audits EXTERNES distincts et 40 documents de preuve manuels ne s'applique pas. Les 4 lignes techniques par SCPI dans Supabase ne sont PAS quatre signatures indépendantes ; le contrôle final reste effectif, avec identification du responsable, sources et empreinte. Le verrou privé `scpi_candidate_final_release_v1.final_release_ready` ne peut passer que sur preuves avérées. Publication atomique après un déploiement testé ; aucune affirmation d'approbation sans décision vérifiable.
- **Un seul point d'entrée :** le catalogue public certifié et ses sources de provenance alimentent toutes les surfaces. Éviter les listes parallèles et modifications manuelles SCPI par SCPI. Une nouvelle SCPI est promue **atomiquement** : catalogue, cohorte, comparateur, SEO, sitemap, liquidité, simulateurs et espace client.
- **Travail non terminé :** si une seule surface échoue ou une donnée critique n'est pas certifiée, la fiche reste `candidate`/hors ligne ; enregistrer précisément le blocage et continuer les vérifications, sans conclure au `100 %`.

Les quatre CORUM servent de **lot pilote** ; leurs valeurs QA initiales sont stockées dans `data-import/corum_candidates_prepublication_20261015.json` et contrôlées par `scripts/scpi-candidates/auditCorumE2e.mjs`. Ce fichier est une preuve de préparation, jamais un catalogue public.


## Référentiel d'intégration : l'ensemble des SCPI déjà publiées, et non Iroko Atlas seule

**Iroko Atlas a été citée comme un EXEMPLE de fiche existante, jamais comme modèle unique obligatoire.**
Le périmètre de non-régression est **l'ensemble des 61 SCPI certifiées et de leurs parcours effectivement montés**.
Préserver les comportements partagés ET les variantes fonctionnelles/éditoriales existantes, sans exiger
que toutes les fiches aient le texte, le contenu ou une mise en page identique à une SCPI particulière.

- L'application dispose déjà du routage réutilisable `OptimizedScpiLandingPage` /
  `buildScpiLandingData`. Il gère des fiches **éditoriales spécifiques** (exemples :
  **Comète, Transitions Europe, Iroko Zen**) et des fiches **générées à partir des
  données certifiées** (exemple : **Iroko Atlas**). La différence de contenu n'est
  pas une anomalie : elle est conservée lorsque les données sont exactes et sourcées.
- CORUM et les futures SCPI doivent s'intégrer au fonctionnement **déjà existant**
  du catalogue, des fiches et de tous les outils, pas reproduire servilement
  la seule fiche Iroko Atlas. Une SCPI ne doit pas avoir un microsite, une page
  HTML parallèle ou un circuit de données détaché des parcours existants.
- L'activation atomique via `scpi_complet.json` + `certified_scpi_cohort.json`
  distribue la même identité aux fiches, comparateur et simulateurs. Les données
  privées ou non validées ne doivent pas être visibles dans la cohorte publique.
- Les systèmes `scpi_indicators`, `scpi_bulletin_analysis`,
  `scpi_trajectory_pilot_history`, `scpi_trajectory_pilot_liquidity`
  alimentent les indicateurs, analyses, trajectoires et informations de liquidité :
  vérification concrète des consommateurs, par SCPI, sans données simulées.
- Les références à tester sont **pluralisées** : exemples de fiche éditoriale,
  de fiche générée et de SCPI aux régimes ou frais différents. Contrôler les
  fiches, comparateur, simulateurs, radar, trajectoire, espace client, SEO,
  liens, responsive et cas d'indisponibilité. Ne pas forcer l'égalité de
  données entre SCPI différentes.
- `scpi_candidate_tool_readiness.full_surface_ready` et l'audit final restent
  obligatoires avant publication. Garder le verrou de publication atomique :
  aucune correction d'interface n'est une autorisation financière ou Netlify.
- Test historique de câblage (nom de fichier conservé pour compatibilité CI) :
  `node --test scripts/scpi-candidates/irokoAtlasTemplateParity.test.mjs`.
  Il contrôle désormais plusieurs exemples de SCPI et ne remplace ni les
  tests navigateur ni les contrôles en production par SCPI.
