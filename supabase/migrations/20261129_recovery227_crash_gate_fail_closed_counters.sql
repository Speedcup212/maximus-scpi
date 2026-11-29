-- RECOVERY-227 : le gate public ne rend plus PASS quand il ne peut rien vérifier.
--
-- DIAGNOSTIC CORRIGÉ le 29/11/2026 (contre-vérification privilégiée).
--
-- Le diagnostic précédent de cette branche était FAUX. Il affirmait que le CTE
-- `canon` de `public.scpi_crash_test_status` filtrait `source_confidence >= 0.95`
-- avant de compter les lignes sous le seuil, rendant le compteur structurellement
-- nul. Cette affirmation ne résiste pas à la définition versionnée dans le dépôt
-- (`supabase/migrations/20261028114000_scpi_crash_status_tof_quarantine_fail_closed.sql`) :
-- `canon` y filtre la période canonique, la borne `last_document_period` et les
-- invalidations, mais AUCUN filtre de confiance. Le comptage
-- `count(*) FILTER (WHERE COALESCE(canon.source_confidence, 0) < 0.95)` porte donc
-- bien sur un périmètre où des lignes sous le seuil subsistent. Exécuté sur
-- PostgreSQL avec la borne résolue, le corps déployé rend :
--   edissimo low_confidence=2 FAIL · iroko-zen=1 FAIL · rivoli-avenir-patrimoine=1 FAIL
--   kyaneos-pierre=0 PASS · témoin sain=PASS
-- ce qui reproduit exactement la mesure privilégiée. Il n'y a donc PAS de défaut
-- de comptage sous privilège, et ce lot ne change aucun verdict dans ce régime.
--
-- LE DÉFAUT RÉEL est ailleurs : le verdict dépend des droits du lecteur.
-- En lecture `anon`, `scpi_operational_status.last_document_period` et
-- `source_ready` sont NULL sur 54/54 lignes (mesuré ; `scpi_source_registry` et
-- `scpi_bulletins` ne rendent 0 ligne qu'à ce rôle). La jointure
-- `h.source_period <= b.last_document_period` vaut alors NULL pour toute ligne,
-- `canon` est vide, tous les `COALESCE(q.x, 0)` valent 0 et le gate rend PASS
-- sur les 54 fonds — y compris les trois qui portent un défaut réel.
-- Même corps, même données, deux verdicts : c'est une faille d'intégrité, et
-- c'est elle qui a été observée comme un « PASS malgré défaut masqué ».
--
-- Écart mesuré, reproduit en exécution réelle (fixtures, PostgreSQL 16) :
--   borne résolue   -> edissimo FAIL(2), iroko-zen FAIL(1), rivoli FAIL(1)
--   borne NULL      -> edissimo PASS(0), iroko-zen PASS(0), rivoli PASS(0)
-- Ce n'est donc pas la confiance qui était filtrée, c'est le périmètre entier
-- qui disparaissait.
--
-- Périmètre de cette migration :
--   * recrée UNIQUEMENT la vue `public.scpi_crash_test_status` (celle dont le
--     corps est intégralement présent et lisible dans le dépôt) ;
--   * ne touche ni à `scpi_operational_status` (absent du dépôt et non lisible
--     depuis la surface publique), ni à `scpi_crash_test_strict_v2`, ni à un
--     statut, une valeur financière, une quarantaine ou une certification ;
--   * n'écrit aucune donnée : elle recalcule.
--
-- Correction apportée : le garde fail-closed distingue explicitement les deux
-- causes d'un périmètre sans ligne mesurable, et refuse PASS dans les deux cas.
--   1. borne temporelle inconnue (`last_document_period IS NULL`) : le gate ne
--      peut rien vérifier, donc il n'affirme rien -> FAIL ;
--   2. borne connue mais aucune ligne mesurable : périmètre vide -> FAIL.
-- Un lecteur sans droit sur la borne obtient FAIL, jamais un PASS rassurant.
-- C'est l'application directe de la règle « aucune donnée NULL transformée en
-- valeur rassurante artificielle » : le NULL ne devient pas un vert.
--
-- Effet sur les décomptes :
--   * sous privilège, AUCUN changement : les trois fonds étaient déjà FAIL et
--     les 51 autres PASS. Ce lot ne produit donc ni 69/69 ni 66/69 ;
--   * sous `anon`, 54 PASS vides deviennent 54 FAIL « non vérifiable ».
--     `scpi_crash_test_strict_v2` est une vue distincte, non modifiée ici : le
--     décompte strict 68 PASS_100 / 1 FAIL_STRICT n'est PAS démontré par ce lot.
--
-- Cette migration n'est PAS appliquée par Cursor : aucun `db push`, aucun
-- déploiement. Application par la session Supabase interactive après revue.

CREATE OR REPLACE VIEW public.scpi_crash_test_status AS
WITH base AS (
  SELECT
    o.pilot_order,
    o.scpi_slug,
    o.last_document_period,
    o.quarterly_blockers,
    o.quarterly_qa_review,
    o.annual_blockers,
    o.annual_uncertified,
    o.annual_certified,
    o.source_ready,
    o.trajectory_ready,
    o.operational_status
  FROM public.scpi_operational_status o
),
-- Lignes mesurables : borne temporelle exigée explicitement, invalidations
-- exclues avec la seule exception de politique TOF déjà admise par le gate.
-- Aucun filtre de confiance n'est introduit ici : les lignes sous le seuil
-- doivent atteindre le comptage pour que `low_confidence` puisse les voir.
canon AS (
  SELECT
    h.*,
    (h.source_period ~ '^20[0-9]{2}-T[1-4]$') AS period_is_canonical
  FROM public.scpi_indicator_history h
  JOIN base b ON b.scpi_slug = h.scpi_slug
  WHERE b.last_document_period IS NOT NULL
    AND h.source_period ~ '^20[0-9]{2}-T[1-4]$'
    AND h.source_period <= b.last_document_period
    AND (
      COALESCE(h.qa_status, '') !~~ 'invalid%'
      OR h.qa_status = 'invalid_tof_bulletin_source_policy'
    )
),
q AS (
  SELECT
    c.scpi_slug,
    count(*) FILTER (
      WHERE c.tof IS NULL
        AND COALESCE(c.qa_status, '') !~~ '%tof_not_reported%'
        AND COALESCE(c.qa_status, '') !~~ '%tof_not_applicable%'
    ) AS missing_tof,
    count(*) FILTER (WHERE c.source_url IS NULL) AS missing_source,
    count(*) FILTER (WHERE COALESCE(c.source_confidence, 0) < 0.95) AS low_confidence,
    count(*) FILTER (
      WHERE c.capitalisation IS NOT NULL
        AND c.nombre_parts IS NOT NULL
        AND c.prix_souscription IS NOT NULL
        AND c.nombre_parts > 0
        AND c.prix_souscription > 0
        AND (
          (c.capitalisation / (c.nombre_parts::numeric * c.prix_souscription / 1000000.0)) < 0.75
          OR (c.capitalisation / (c.nombre_parts::numeric * c.prix_souscription / 1000000.0)) > 1.25
        )
    ) AS cap_inconsistency
  FROM canon c
  GROUP BY c.scpi_slug
),
-- Périodes hors format canonique : mesurées sur toute la table du fonds, et non
-- dans le périmètre déjà borné, où elles sont par construction absentes.
nc AS (
  SELECT
    h.scpi_slug,
    count(*) FILTER (WHERE COALESCE(h.qa_status, '') !~~ 'invalid%') AS active_noncanonical
  FROM public.scpi_indicator_history h
  JOIN base b ON b.scpi_slug = h.scpi_slug
  WHERE h.source_period IS NOT NULL
    AND h.source_period !~ '^20[0-9]{2}-T[1-4]$'
  GROUP BY h.scpi_slug
),
-- Fail-closed : deux causes distinctes de périmètre sans ligne, un seul refus.
--   * `perimeter_bound_known = false` : le lecteur ne voit pas la borne, donc
--     la vérification est impossible. Un PASS serait une affirmation sans objet.
--   * `has_measured_rows = false` avec borne connue : le fonds n'a réellement
--     aucune ligne mesurable. Indistinguable d'un fonds sain si l'on rend PASS.
coverage AS (
  SELECT
    b.scpi_slug,
    (b.last_document_period IS NOT NULL) AS perimeter_bound_known,
    EXISTS (SELECT 1 FROM canon c WHERE c.scpi_slug = b.scpi_slug) AS has_measured_rows
  FROM base b
)
SELECT
  b.pilot_order,
  b.scpi_slug,
  b.operational_status AS legacy_status,
  COALESCE(q.missing_tof, 0::bigint) AS missing_tof,
  COALESCE(q.missing_source, 0::bigint) AS missing_source,
  COALESCE(q.low_confidence, 0::bigint) AS low_confidence,
  COALESCE(q.cap_inconsistency, 0::bigint) AS cap_inconsistency,
  COALESCE(nc.active_noncanonical, 0::bigint) AS active_noncanonical,
  CASE
    WHEN COALESCE(cv.perimeter_bound_known, false) = false THEN 'FAIL'::text
    WHEN COALESCE(cv.has_measured_rows, false) = false THEN 'FAIL'::text
    WHEN COALESCE(q.missing_tof, 0::bigint) = 0
      AND COALESCE(q.missing_source, 0::bigint) = 0
      AND COALESCE(q.low_confidence, 0::bigint) = 0
      AND COALESCE(q.cap_inconsistency, 0::bigint) = 0
      AND COALESCE(nc.active_noncanonical, 0::bigint) = 0
      THEN 'PASS'::text
    ELSE 'FAIL'::text
  END AS crash_status
FROM base b
LEFT JOIN q USING (scpi_slug)
LEFT JOIN nc USING (scpi_slug)
LEFT JOIN coverage cv USING (scpi_slug)
ORDER BY b.pilot_order;

COMMENT ON VIEW public.scpi_crash_test_status IS
  'RECOVERY-227 : verdict indépendant des droits du lecteur. Une borne temporelle inconnue ou un périmètre mesuré vide rend FAIL, jamais PASS. Aucune valeur financière modifiée.';
