# RECOVERY-227 — Le verdict du gate ne dépend plus des droits du lecteur

Mesures du 29/11/2026, surface publique de production `ygvsddcpohsnaowofuwc`,
lecture `anon` avec la clé publishable déjà servie par le bundle du site, et
exécution réelle du SQL sur PostgreSQL 16 local. Aucune écriture, aucun
déploiement, aucune révocation, aucune fusion.

## 0. Correction du diagnostic précédent — mon premier rapport était faux

Le rapport initial de cette branche affirmait que le CTE `canon` de
`public.scpi_crash_test_status` filtrait `source_confidence >= 0.95` **avant** de
compter les lignes sous le seuil, rendant `low_confidence` structurellement nul.
**C'est faux**, et je le réfute avec les deux sources que j'ai sous la main :

1. **La définition versionnée dans le dépôt.** La seule migration qui crée la vue
   est `supabase/migrations/20261028114000_scpi_crash_status_tof_quarantine_fail_closed.sql`.
   Son CTE `canon` filtre la période canonique, la borne `last_document_period`
   et les invalidations — **aucune condition de confiance**.
2. **L'exécution réelle de ce corps.** Rejoué sur PostgreSQL 16 avec la borne
   résolue, il rend `edissimo low_confidence=2 FAIL`, `iroko-zen=1 FAIL`,
   `rivoli-avenir-patrimoine=1 FAIL`, `kyaneos-pierre=0 PASS`. C'est exactement
   la mesure privilégiée communiquée par ChatGPT (`2`, `1`, `1`, `PASS`).

Le compteur `low_confidence` est donc **déjà effectif** en lecture privilégiée.
Il n'y a pas de défaut de comptage sous privilège, et ce lot ne change aucun
verdict dans ce régime.

## 1. Le défaut réel : le verdict dépend du rôle du lecteur

Le même corps, exécuté sur les mêmes données, rend deux verdicts opposés selon
les droits du lecteur.

| Colonne de `scpi_operational_status` | Visible en `anon` | Conséquence |
|---|---|---|
| `quarterly_blockers`, `annual_*`, `trajectory_ready`, `operational_status` | 54/54 | lus normalement |
| `last_document_period` | **0/54** (NULL) | la borne temporelle disparaît |
| `source_ready` | **0/54** (NULL) | idem |

`scpi_source_registry` et `scpi_bulletins` renvoient **0 ligne** à ce rôle, alors
que `scpi_indicator_history` (1061 lignes) et `scpi_metric_certifications` sont
bien lisibles. La cause n'est pas un filtre du gate : c'est la RLS qui masque la
borne dont le gate a besoin.

Mécanisme, en une ligne de SQL : `h.source_period <= b.last_document_period`
avec une borne `NULL` vaut `NULL` pour **toute** ligne. Le CTE `canon` est donc
vide, tous les `COALESCE(q.x, 0)` valent `0`, et le gate rend `PASS`.

Reproduit en exécution réelle (fixtures, PostgreSQL 16) :

| Régime | `edissimo` | `iroko-zen` | `rivoli-avenir` | `sain` |
|---|---|---|---|---|
| corps déployé, borne **résolue** | FAIL (2) | FAIL (1) | FAIL (1) | PASS |
| corps déployé, borne **NULL** | **PASS (0)** | **PASS (0)** | FAIL | PASS |
| corps corrigé, borne **NULL** | FAIL | FAIL | FAIL | FAIL |

`rivoli-avenir-patrimoine` reste FAIL dans le régime sans borne uniquement parce
qu'il porte en plus une période hors format canonique, comptée hors du périmètre
borné. Ce détail explique pourquoi le défaut ne se voyait pas sur lui : ce n'est
pas une preuve que le gate fonctionne, c'est un second défaut qui en masque un
premier.

Mesure de production, avec le contrôle livré :

```
Fonds mesurés : 54 · lignes publiées : 54
Borne temporelle visible : 0/54 · PÉRIMÈTRE NON VÉRIFIABLE
PASS malgré défaut masqué : 0
Périmètre non vérifiable : 3
Gate honnête : NON
  - edissimo [PERIMETER_UNVERIFIABLE] statut=PASS
      low_confidence : publié=0 mesuré=2
  - iroko-zen [PERIMETER_UNVERIFIABLE] statut=PASS
      low_confidence : publié=0 mesuré=1
  - rivoli-avenir-patrimoine [PERIMETER_UNVERIFIABLE] statut=PASS
      low_confidence : publié=0 mesuré=1
```

Le rapport distingue désormais explicitement `PASS_ON_HIDDEN_DEFECTS` (défaut
réellement masqué, borne connue) de `PERIMETER_UNVERIFIABLE` (le lecteur ne peut
rien vérifier). C'est la distinction RLS / privilège que demandait la
contre-vérification.

## 2. Correction livrée (non appliquée par Cursor)

`supabase/migrations/20261129_recovery227_crash_gate_fail_closed_counters.sql`

- recrée **uniquement** `public.scpi_crash_test_status` ;
- exige explicitement `b.last_document_period IS NOT NULL` dans le périmètre,
  pour que l'absence de borne soit une décision et non un effet de bord ;
- distingue deux causes de périmètre vide et refuse `PASS` dans les deux :
  borne inconnue (`perimeter_bound_known = false`) et périmètre réellement vide
  (`has_measured_rows = false`) ;
- mesure `active_noncanonical` sur toute la table du fonds, plus seulement dans
  un périmètre où ces lignes sont par construction absentes ;
- conserve **exactement** les neuf colonnes publiées, dans l'ordre observé en
  production : `pilot_order, scpi_slug, legacy_status, missing_tof,
  missing_source, low_confidence, cap_inconsistency, active_noncanonical,
  crash_status` ;
- n'écrit aucune donnée, ne force aucune confiance, ne touche ni
  `scpi_operational_status`, ni `scpi_crash_test_strict_v2`, ni une quarantaine,
  ni une certification.

Autrement dit : `NULL` ne devient jamais un vert. Un lecteur qui ne peut pas
vérifier obtient `FAIL`, ce qui est la seule réponse honnête.

## 3. Ce que ce lot ne démontre pas

- **`69/69` n'est pas revendiqué.** Ce lot ne le produit pas.
- **`66/69` n'est pas démontré.** Le décompte strict vient de
  `scpi_crash_test_strict_v2`, vue distincte que ce lot ne modifie pas. La
  contre-vérification privilégiée donne **68 PASS_100 / 1 FAIL_STRICT** ; c'est
  ce chiffre qui est nommé, pas un chiffre déduit du gate legacy.
- **Aucun verdict ne change sous privilège** sur les fonds mesurables (vérifié
  par test). Le seul basculement est un fonds à périmètre réellement vide, cas
  dont aucun des 54 fonds publiés ne relève aujourd'hui.
- Sous `anon`, les 54 `PASS` deviennent 54 `FAIL` « non vérifiable ». C'est
  volontaire et c'est le seul décompte que ce lot modifie.

## 4. Preuves exécutées

| Contrôle | Résultat |
|---|---|
| `node --test scripts/scpi-crash-gates/crashGateCounterAudit.test.mjs` | **18/18 PASS** |
| `node --test scripts/scpi-crash-gates/crashGateFailClosedMigration.test.mjs` | **13/13 PASS** |
| `FIXTURE_PG_URL=… node --test scripts/scpi-crash-gates/crashGateFailClosedExecute.test.mjs` | **8/8 PASS** (PostgreSQL 16 réel) |
| Contrat de colonnes vs vue déployée | identique, 9/9 dans l'ordre |
| Contrôle en lecture production (`anon`) | `PERIMETER_UNVERIFIABLE`, 3 fonds, `gateHonest = NON` |
| Fuite de clé dans le rapport | aucune (test dédié) |

Les trois régimes sont prouvés séparément : le corps déployé reproduit la mesure
privilégiée, le corps déployé sans borne reproduit le faux `PASS`, le corps
corrigé refuse `PASS` sans borne **et** ne réécrit aucun verdict sous privilège.

## 5. Ce qui reste à décider par la session interactive

1. Appliquer la migration après revue (Cursor ne l'applique pas).
2. Décider du sort de la RLS sur `last_document_period` : tant qu'un lecteur
   public ne voit pas la borne, tout verdict qu'il obtient est un `FAIL`
   indistinguable d'une vraie non-conformité. Si le gate doit être lisible par
   `anon`, c'est la RLS qu'il faut corriger, pas le gate.
3. Traiter les quatre lignes à confiance basse **uniquement** par la voie
   normale — voir §6.

## 6. Les quatre lignes à confiance basse : état des preuves

ChatGPT autorise un report de confiance **seulement** si une preuve originale
(SHA, page, champs, période) accompagnée d'une QA indépendante permet de
recalculer objectivement la confiance. Voici ce que la surface publique montre.

| SCPI / période | `source_confidence` | SHA du bulletin | Page PDF | Champs de provenance | Verdict |
|---|---|---|---|---|---|
| `edissimo` 2026-T1 | 0 | présent (64 hex) | 1 | 8 clés | preuve **complète** |
| `edissimo` 2026-T2 | 0 | **absent** de la ligne | **absent** | 1 clé (`tof_policy`) | insuffisant |
| `rivoli-avenir-patrimoine` 2026-T2 | 0 | **absent** de la ligne | **absent** | 3 clés | insuffisant |
| `iroko-zen` 2026-T3 | 0,6666667 | **absent** de la ligne | **absent** | 2 clés | insuffisant |

Le bulletin existe bien pourtant, avec un SHA, dans `scpi_bulletins` :
`edissimo` 2026-T2 = `37e2e887…`, `rivoli` 2026-T2 = `744c885c…`,
`iroko-zen` 2026-T3 = `6b42208f…`. Mais **`scpi_indicator_history` ne porte pas
ce SHA pour ces trois lignes**, alors que `edissimo` 2026-T1 le porte. On ne peut
donc pas recalculer la confiance depuis la ligne elle-même pour trois des quatre
cas.

**Conclusion motivée : aucun report n'est fondé en l'état, et il ne faut pas le
faire sur le seul libellé `manual_verified`** — c'est exactement ce que la
consigne interdit. `edissimo` 2026-T1 est le seul cas où le dossier de preuve
est complet ; les trois autres exigent une ré-écriture de provenance depuis le
bulletin officiel (SHA + page + champs), puis une QA indépendante, avant tout
recalcul. La voie normale reste donc la ré-extraction, ce qui recoupe le constat
de la 75ᵉ passe sur `iroko-zen` (bulletin T3 existant, `extraction_confidence`
trop faible).

## 7. Point de repère : Kyaneos

Registre : `verification_status = incomplete`, `confidence_level = low`,
`last_document_period = 2026-T3`. File bulletin T3 : `to_discover`. La ligne
d'historique existe (2026-T2, confiance 1) et le bulletin T3 existe avec
`extraction_confidence = 0.30` et un SHA. Ce n'est donc pas un déficit de
récupération documentaire mais un problème de qualité d'extraction — même
diagnostic que la 75ᵉ passe, non rouvert ici.
