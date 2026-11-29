-- RECOVERY-227 : preuve d'exécution réelle, hors production.
--
-- Ce harnais crée un schéma minimal reproduisant les seules colonnes lues par
-- le gate, charge les trois situations mesurées en production, applique le
-- corps du correctif, puis compare l'ancien et le nouveau comportement.
--
-- Aucune donnée de production n'est copiée : les lignes sont des fixtures
-- construites à partir des valeurs publiées (slug, période, confiance).

\set ON_ERROR_STOP on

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

-- Ancien corps du gate, tel que déployé (comptage dans le périmètre déjà filtré).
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
