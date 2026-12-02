\set ON_ERROR_STOP on
-- RECOVERY-227 : preuve d'exécution réelle, hors production.
--
-- Ce harnais crée un schéma minimal reproduisant les seules colonnes lues par
-- le gate, charge les situations mesurées en production, applique le corps du
-- correctif, puis compare trois régimes :
--   1. corps DÉPLOYÉ, borne temporelle résolue -> reproduit la mesure privilégiée ;
--   2. corps DÉPLOYÉ, borne NULL (ce que voit `anon`) -> PASS vacue ;
--   3. corps CORRIGÉ, borne NULL -> FAIL, jamais PASS.
--
-- Aucune donnée de production n'est copiée : les lignes sont des fixtures
-- construites à partir des valeurs publiées (slug, période, confiance).

DROP SCHEMA IF EXISTS public CASCADE;
CREATE SCHEMA public;

CREATE TABLE public.scpi_indicator_history (
  id bigserial PRIMARY KEY,
  scpi_slug text NOT NULL,
  source_period text,
  source_type text,
  source_document text,
  source_url text,
  td numeric,
  tof numeric,
  capitalisation numeric,
  prix_souscription numeric,
  prix_reconstitution numeric,
  prix_retrait numeric,
  valeur_realisation numeric,
  endettement numeric,
  walt numeric,
  walb numeric,
  collecte_nette numeric,
  nb_cessions_trimestre integer,
  distribution_par_part numeric,
  nombre_locataires integer,
  nombre_immeubles integer,
  parts_attente_retrait integer,
  created_at timestamptz DEFAULT now(),
  nombre_parts numeric,
  nombre_associes integer,
  retraits_executes_trimestre integer,
  capital_type text,
  qa_status text,
  source_confidence numeric,
  liquidity_basis text,
  liquidity_sell_orders integer,
  liquidity_buy_orders integer
);

-- `scpi_operational_status` n'existe pas dans le dépôt ; ce harnais en pose une
-- forme minimale uniquement pour rendre le corps du gate exécutable.
CREATE TABLE public.scpi_operational_status (
  pilot_order integer,
  scpi_slug text,
  last_document_period text,
  quarterly_blockers integer,
  quarterly_qa_review integer,
  annual_blockers integer,
  annual_uncertified integer,
  annual_certified integer,
  source_ready boolean,
  trajectory_ready boolean,
  operational_status text
);

-- Fonds sain de référence.
INSERT INTO public.scpi_operational_status VALUES
  (1,'sain','2026-T3',0,0,0,0,0,true,true,'DONE'),
  (2,'edissimo','2026-T3',0,0,0,0,0,true,true,'DONE'),
  (3,'iroko-zen','2026-T3',0,0,0,0,0,true,true,'DONE'),
  (4,'rivoli-avenir-patrimoine','2026-T3',0,0,0,0,0,true,true,'DONE'),
  -- Fonds dont AUCUNE ligne ne tombe dans le périmètre mesuré.
  (5,'perimetre-vide','2026-T3',0,0,0,0,0,true,true,'DONE');

INSERT INTO public.scpi_indicator_history (scpi_slug,source_period,source_url,tof,source_confidence,qa_status) VALUES
  -- sain : deux lignes conformes
  ('sain','2026-T2','https://issuer.example/a.pdf',88.0,1,'manual_verified'),
  ('sain','2026-T3','https://issuer.example/b.pdf',89.0,1,'manual_verified'),
  -- edissimo : deux lignes à confiance nulle (mesuré en production)
  ('edissimo','2026-T1','https://issuer.example/c.pdf',84.73,0,'manual_verified_original_amundi_t1_2026_full_sha256_fields'),
  ('edissimo','2026-T2','https://issuer.example/d.pdf',83.84,0,'manual_verified_amundi_official_s1_2026_and_aug_price_provenance'),
  -- iroko-zen : une ligne à 0,667 (mesuré en production)
  ('iroko-zen','2026-T3','https://issuer.example/e.pdf',96.61,0.6666666666666666,'auto_verified'),
  -- rivoli : une ligne à confiance nulle (mesuré en production)
  ('rivoli-avenir-patrimoine','2026-T2','https://issuer.example/f.pdf',85.01,0,'manual_verified'),
  -- période hors format canonique, sous le seuil : doit rester un défaut actif
  ('rivoli-avenir-patrimoine','3T 2026','https://issuer.example/g.pdf',85.01,0,'manual_verified'),
  -- perimetre-vide : uniquement une ligne postérieure à la période cible
  ('perimetre-vide','2026-T4','https://issuer.example/h.pdf',90.0,1,'manual_verified');

-- Projection sans borne temporelle : c'est exactement ce que la RLS laisse
-- voir d'un lecteur `anon` (last_document_period et source_ready NULL sur
-- 54/54 lignes, mesuré le 29/11/2026 sur la surface publique).
CREATE TABLE public.operational_status_unbounded (LIKE public.scpi_operational_status);
INSERT INTO public.operational_status_unbounded
SELECT pilot_order, scpi_slug, NULL, quarterly_blockers, quarterly_qa_review,
       annual_blockers, annual_uncertified, annual_certified, NULL,
       trajectory_ready, operational_status
FROM public.scpi_operational_status;

-- Ancien corps du gate, tel que déployé : la borne temporelle est jointe sans
-- garde, donc une borne NULL élimine silencieusement tout le périmètre.
CREATE OR REPLACE VIEW public.gate_old AS
WITH base AS (
  SELECT o.pilot_order, o.scpi_slug, o.last_document_period, o.operational_status FROM public.scpi_operational_status o
), canon AS (
  SELECT h.* FROM public.scpi_indicator_history h JOIN base b USING (scpi_slug)
  WHERE h.source_period ~ '^20[0-9]{2}-T[1-4]$' AND h.source_period <= b.last_document_period
    AND (COALESCE(h.qa_status,'') !~~ 'invalid%')
    AND COALESCE(h.source_confidence,0) >= 0.95
), q AS (
  SELECT c.scpi_slug,
    count(*) FILTER (WHERE COALESCE(c.source_confidence,0) < 0.95) AS low_confidence,
    count(*) FILTER (WHERE c.source_url IS NULL) AS missing_source
  FROM canon c GROUP BY c.scpi_slug
), nc AS (
  SELECT h.scpi_slug, count(*) FILTER (WHERE COALESCE(h.qa_status,'') !~~ 'invalid%') AS active_noncanonical
  FROM public.scpi_indicator_history h JOIN base b USING (scpi_slug)
  WHERE h.source_period IS NOT NULL AND h.source_period !~ '^20[0-9]{2}-T[1-4]$' GROUP BY h.scpi_slug
)
SELECT b.pilot_order,
  b.scpi_slug,
  b.operational_status AS legacy_status,
  0 AS missing_tof,
  COALESCE(q.missing_source,0) AS missing_source,
  COALESCE(q.low_confidence,0) AS low_confidence,
  0 AS cap_inconsistency,
  COALESCE(nc.active_noncanonical,0) AS active_noncanonical,
  CASE WHEN COALESCE(q.missing_source,0)=0 AND COALESCE(q.low_confidence,0)=0
        AND COALESCE(nc.active_noncanonical,0)=0 THEN 'PASS' ELSE 'FAIL' END AS crash_status
FROM base b LEFT JOIN q USING (scpi_slug) LEFT JOIN nc USING (scpi_slug);

-- Corps DÉPLOYÉ réel : versionné dans
-- supabase/migrations/20261028114000_scpi_crash_status_tof_quarantine_fail_closed.sql.
-- Aucun filtre de confiance dans `canon`, contrairement à ce que la branche
-- affirmait d'abord ; les lignes sous le seuil atteignent donc le comptage.
CREATE OR REPLACE VIEW public.gate_deployed AS
WITH base AS (
  SELECT o.pilot_order, o.scpi_slug, o.last_document_period, o.operational_status
  FROM public.scpi_operational_status o
), canon AS (
  SELECT h.* FROM public.scpi_indicator_history h JOIN base b USING (scpi_slug)
  WHERE h.source_period ~ '^20[0-9]{2}-T[1-4]$' AND h.source_period <= b.last_document_period
    AND (COALESCE(h.qa_status,'') !~~ 'invalid%'
         OR h.qa_status = 'invalid_tof_bulletin_source_policy')
), q AS (
  SELECT c.scpi_slug,
    count(*) FILTER (WHERE c.tof IS NULL
      AND COALESCE(c.qa_status,'') !~~ '%tof_not_reported%'
      AND COALESCE(c.qa_status,'') !~~ '%tof_not_applicable%') AS missing_tof,
    count(*) FILTER (WHERE c.source_url IS NULL) AS missing_source,
    count(*) FILTER (WHERE COALESCE(c.source_confidence, 0) < 0.95) AS low_confidence,
    count(*) FILTER (WHERE c.capitalisation IS NOT NULL AND c.nombre_parts IS NOT NULL
      AND c.prix_souscription IS NOT NULL AND c.nombre_parts > 0 AND c.prix_souscription > 0
      AND ((c.capitalisation / (c.nombre_parts::numeric * c.prix_souscription / 1000000.0)) < 0.75
        OR (c.capitalisation / (c.nombre_parts::numeric * c.prix_souscription / 1000000.0)) > 1.25)) AS cap_inconsistency
  FROM canon c GROUP BY c.scpi_slug
), nc AS (
  SELECT h.scpi_slug, count(*) FILTER (WHERE COALESCE(h.qa_status,'') !~~ 'invalid%') AS active_noncanonical
  FROM public.scpi_indicator_history h JOIN base b USING (scpi_slug)
  WHERE h.source_period IS NOT NULL AND h.source_period !~ '^20[0-9]{2}-T[1-4]$' GROUP BY h.scpi_slug
)
SELECT b.pilot_order, b.scpi_slug, b.operational_status AS legacy_status,
  COALESCE(q.missing_tof,0::bigint) AS missing_tof,
  COALESCE(q.missing_source,0::bigint) AS missing_source,
  COALESCE(q.low_confidence,0::bigint) AS low_confidence,
  COALESCE(q.cap_inconsistency,0::bigint) AS cap_inconsistency,
  COALESCE(nc.active_noncanonical,0::bigint) AS active_noncanonical,
  CASE WHEN COALESCE(q.missing_tof,0::bigint)=0 AND COALESCE(q.missing_source,0::bigint)=0
       AND COALESCE(q.low_confidence,0::bigint)=0 AND COALESCE(q.cap_inconsistency,0::bigint)=0
       AND COALESCE(nc.active_noncanonical,0::bigint)=0 THEN 'PASS'::text
       ELSE 'FAIL'::text END AS crash_status
FROM base b LEFT JOIN q USING (scpi_slug) LEFT JOIN nc USING (scpi_slug)
ORDER BY b.pilot_order;

-- Le MÊME corps déployé, exécuté sur la projection sans borne : c'est le
-- « PASS malgré défaut » observé. Rien d'autre ne change que la borne.
CREATE OR REPLACE VIEW public.gate_deployed_unbounded AS
WITH base AS (
  SELECT o.pilot_order, o.scpi_slug, o.last_document_period, o.operational_status
  FROM public.operational_status_unbounded o
), canon AS (
  SELECT h.* FROM public.scpi_indicator_history h JOIN base b USING (scpi_slug)
  WHERE h.source_period ~ '^20[0-9]{2}-T[1-4]$' AND h.source_period <= b.last_document_period
    AND (COALESCE(h.qa_status,'') !~~ 'invalid%'
         OR h.qa_status = 'invalid_tof_bulletin_source_policy')
), q AS (
  SELECT c.scpi_slug,
    count(*) FILTER (WHERE c.tof IS NULL
      AND COALESCE(c.qa_status,'') !~~ '%tof_not_reported%'
      AND COALESCE(c.qa_status,'') !~~ '%tof_not_applicable%') AS missing_tof,
    count(*) FILTER (WHERE c.source_url IS NULL) AS missing_source,
    count(*) FILTER (WHERE COALESCE(c.source_confidence, 0) < 0.95) AS low_confidence,
    count(*) FILTER (WHERE c.capitalisation IS NOT NULL AND c.nombre_parts IS NOT NULL
      AND c.prix_souscription IS NOT NULL AND c.nombre_parts > 0 AND c.prix_souscription > 0
      AND ((c.capitalisation / (c.nombre_parts::numeric * c.prix_souscription / 1000000.0)) < 0.75
        OR (c.capitalisation / (c.nombre_parts::numeric * c.prix_souscription / 1000000.0)) > 1.25)) AS cap_inconsistency
  FROM canon c GROUP BY c.scpi_slug
), nc AS (
  SELECT h.scpi_slug, count(*) FILTER (WHERE COALESCE(h.qa_status,'') !~~ 'invalid%') AS active_noncanonical
  FROM public.scpi_indicator_history h JOIN base b USING (scpi_slug)
  WHERE h.source_period IS NOT NULL AND h.source_period !~ '^20[0-9]{2}-T[1-4]$' GROUP BY h.scpi_slug
)
SELECT b.pilot_order, b.scpi_slug, b.operational_status AS legacy_status,
  COALESCE(q.missing_tof,0::bigint) AS missing_tof,
  COALESCE(q.missing_source,0::bigint) AS missing_source,
  COALESCE(q.low_confidence,0::bigint) AS low_confidence,
  COALESCE(q.cap_inconsistency,0::bigint) AS cap_inconsistency,
  COALESCE(nc.active_noncanonical,0::bigint) AS active_noncanonical,
  CASE WHEN COALESCE(q.missing_tof,0::bigint)=0 AND COALESCE(q.missing_source,0::bigint)=0
       AND COALESCE(q.low_confidence,0::bigint)=0 AND COALESCE(q.cap_inconsistency,0::bigint)=0
       AND COALESCE(nc.active_noncanonical,0::bigint)=0 THEN 'PASS'::text
       ELSE 'FAIL'::text END AS crash_status
FROM base b LEFT JOIN q USING (scpi_slug) LEFT JOIN nc USING (scpi_slug)
ORDER BY b.pilot_order;
