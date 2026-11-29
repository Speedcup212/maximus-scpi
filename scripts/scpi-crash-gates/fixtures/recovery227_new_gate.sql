\set ON_ERROR_STOP on
-- Corps du correctif, strictement identique à la migration livrée (le test
-- crashGateFailClosedExecute le compare caractère par caractère). Ne pas éditer
-- à la main : régénérer depuis la migration.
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

-- Le même corps corrigé, exécuté sur la projection dont la borne est masquée.
-- Il doit refuser de conclure : FAIL partout, jamais PASS.
CREATE OR REPLACE VIEW public.gate_new_unbounded AS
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
  FROM public.operational_status_unbounded o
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
