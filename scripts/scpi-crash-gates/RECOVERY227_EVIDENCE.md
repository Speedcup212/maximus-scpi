# RECOVERY-227 — Le gate public ne rend plus PASS sur un défaut qu'il a masqué

Mesures du 29/11/2026, surface publique de production `ygvsddcpohsnaowofuwc`,
lecture `anon` avec la clé publishable déjà servie par le bundle du site.
Aucune écriture, aucun déploiement, aucune révocation, aucune fusion.

## 1. Défaut mesuré : le gate comptait dans un périmètre déjà filtré

`public.scpi_crash_test_status` définissait un CTE `canon` restreint à
`source_confidence >= 0.95` et à une période canonique, **puis** comptait dans ce
périmètre :

```
count(*) FILTER (WHERE COALESCE(canon.source_confidence, 0) < 0.95) AS low_confidence
```

Une ligne à confiance basse ne peut pas être comptée comme « ligne à confiance
basse » : elle est retirée avant le comptage. Le compteur vaut structurellement 0,
et le gate rend `PASS`. Les compteurs `missing_source` et `active_noncanonical`
présentent le même défaut de construction.

Mesure reproductible (`node scripts/scpi-crash-gates/crashGateCounterAudit.mjs`) :

| SCPI | `low_confidence` publié | mesuré | statut publié | défaut réel |
|---|---|---|---|---|
| `edissimo` | 0 | **2** | `PASS` | lignes 2026-T1 et 2026-T2 à `source_confidence = 0` |
| `iroko-zen` | 0 | **1** | `PASS` | ligne 2026-T3 à `source_confidence = 0,667` |
| `rivoli-avenir-patrimoine` | 0 | **1** | `PASS` | ligne 2026-T2 à `source_confidence = 0` |

Les trois fonds sont verts sur un défaut que le gate ne peut pas voir.

Contrôles structurels complémentaires sur les 1061 lignes d'historique visibles :
`source_url IS NULL` → 0 ligne ; `qa_status LIKE 'invalid%'` → 0 ligne ;
période non canonique → 0 ligne. Autrement dit, dans le corpus actuel, le seul
garde qui reste capable de faire échouer le gate est `low_confidence` — et c'est
précisément celui que le filtre neutralise.

## 2. Deuxième défaut : un périmètre vide valait PASS

Un fonds dont aucune ligne ne tombe dans le périmètre obtient
`COALESCE(q.x, 0) = 0` sur tous les compteurs, donc `PASS`. L'absence totale de
mesure est indistinguable d'un fonds sain. Reproduit dans les fixtures
(`perimetre-vide` : seulement une ligne postérieure à la période cible).

## 3. Effet attendu du correctif : 69/69 → 66/69

Le correctif ne supprime, ne réécrit et ne force aucune donnée. Il rend le gate
honnête, donc plus strict :

- `edissimo`, `iroko-zen`, `rivoli-avenir-patrimoine` passent `PASS` → `FAIL` ;
- le décompte `strict` doit mécaniquement devenir **66/69** tant que ces trois
  lignes ne sont pas traitées par la voie normale (ré-extraction ou revue QA) ;
- aucun fonds sain n'est bloqué.

**C'est le résultat correct.** 69/69 n'était pas un acquis : c'était un comptage
sur un périmètre amputé. Annoncer 66/69 est la seule formulation vérifiable.

## 4. Correction livrée (non appliquée par Cursor)

`supabase/migrations/20261129_recovery227_crash_gate_fail_closed_counters.sql`

- recrée **uniquement** `public.scpi_crash_test_status` ;
- supprime le filtre de confiance du périmètre de comptage ;
- mesure `active_noncanonical` sur toute la table, plus seulement sur les lignes
  assez fiables pour entrer dans l'ancien périmètre ;
- rend `FAIL` un fonds sans aucune ligne mesurée ;
- conserve **exactement** les neuf colonnes publiées, dans l'ordre observé en
  production : `pilot_order, scpi_slug, legacy_status, missing_tof,
  missing_source, low_confidence, cap_inconsistency, active_noncanonical,
  crash_status` ;
- ne touche ni `scpi_operational_status`, ni `scpi_crash_test_strict_v2`, ni une
  valeur financière, une quarantaine ou une certification.

### Périmètre volontairement exclu

`public.scpi_operational_status` n'a **aucune définition dans le dépôt** :
`git log --all -S "scpi_operational_status AS"` ne renvoie rien, et la surface
publique n'expose ni `pg_get_viewdef` ni `exec_sql`. Son corps ne peut pas être
recréé sans l'écraser à l'aveugle depuis un `pg_get_viewdef` privilégié.
Le correctif le **lit** sans le modifier.

Preuve de l'écart : sur 54 lignes, `last_document_period` et `source_ready` sont
`NULL` pour **54/54** en lecture anonyme, alors que la lecture privilégiée de
ChatGPT renseigne ces colonnes et des `quarterly_blockers` non nuls. La vue
dépend donc d'au moins une source non lisible par `anon`
(`scpi_source_registry` rend `*/0` ligne à `anon` alors que les autres tables
rendent leurs comptes complets).

## 5. Preuves exécutées

| Contrôle | Résultat |
|---|---|
| `node --test scripts/scpi-crash-gates/*.test.mjs` | **28/28 PASS** |
| Preuve PostgreSQL 16 réelle (fixtures) | **4/4 PASS** — ancien gate `PASS` sur 4 fonds, nouveau gate `FAIL` sur 3 + périmètre vide, `sain` reste `PASS` |
| Contrat de colonnes vs vue déployée | identique, 9/9 dans l'ordre |
| `node --test scripts/agents/*.test.mjs` | **117/117 PASS**, aucune régression |
| `CI=true npm run build` | **PASS**, 69 dossiers SCPI publiables, 403 URLs |
| Mutants sur le contrôle (5) | **5/5 tués** (seuil inversé, verdict toujours vrai, non-canonique ignoré, pagination supprimée, lecture vide tolérée) |
| Fuite de clé dans le rapport | aucune (test dédié) |

Deux défauts ont été trouvés et corrigés dans mon propre outillage pendant la
vérification : PostgREST plafonne à 1000 lignes (le corpus en compte 1061, ce qui
fabricait trois faux « fonds sans historique »), et une assertion de test
considérait `2026-T4` comme non canonique.

## 6. Ce qui reste à décider par la session interactive

1. Appliquer la migration après revue (Cursor ne l'applique pas).
2. Traiter les trois lignes : `edissimo` et `rivoli-avenir-patrimoine` ont
   `source_confidence = 0` avec un `qa_status` explicitement « manual_verified » ;
   `iroko-zen` est à 0,667. Forcer la confiance est interdit — la voie normale est
   une ré-extraction ou une revue QA qui **mesure** la confiance.
3. Décider du sort de `scpi_operational_status`, dont le corps n'est pas versionné.
