\set ON_ERROR_STOP on

CREATE OR REPLACE VIEW public.gate_new AS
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
-- Lignes retenues pour la mesure du contenu : même périmètre temporel que le
-- gate historique, mais SANS le filtre de confiance qui rendait le compteur
-- muet. Les invalidations restent exclues, avec la seule exception de politique
-- TOF déjà admise par le gate.
canon AS (
  SELECT
    h.*,
    (h.source_period ~ '^20[0-9]{2}-T[1-4]$') AS period_is_canonical
  FROM public.scpi_indicator_history h
  JOIN base b ON b.scpi_slug = h.scpi_slug
  WHERE h.source_period ~ '^20[0-9]{2}-T[1-4]$'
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
    -- Le défaut est mesuré sur toutes les lignes retenues, y compris celles
    -- sous le seuil : c'est exactement ce que l'ancien corps ne pouvait pas voir.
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
-- Périodes hors format canonique : mesurées sur TOUTE la table, plus seulement
-- sur les lignes assez fiables pour entrer dans le périmètre précédent.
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
-- Fail-closed : un fonds sur lequel aucune ligne n'a pu être mesurée n'est pas
-- « sans défaut ». L'ancien corps rendait PASS un fonds dont le périmètre
-- mesuré était vide, ce qui est indistinguable d'un fonds sain.
coverage AS (
  SELECT
    b.scpi_slug,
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
