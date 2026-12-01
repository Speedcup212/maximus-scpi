-- RECOVERY-228 (#311) : Patrimmo Commerce, taux de distribution 2025.
--
-- Constat du 01/12/2026 : le site publie un "rendement" de 5,71 % (meta
-- description et fiche, donnees live). Or 5,71 % est la valeur absolue de la
-- PERFORMANCE GLOBALE ANNUELLE 2025 (-5,71 %), pas le taux de distribution.
-- Le taux de distribution 2025 publie par l'emetteur est 3,38 %.
--
-- Preuves exigees avant toute ecriture (lecture double MuPDF/Poppler, meme
-- libelle "Taux de distribution 2025(2) | 3,38 %", dans quatre bulletins
-- officiels distincts de l'emetteur) :
--   2025-T4 p.1, 2026-T1 p.2, 2026-T2 p.2, 2026-T3 p.2.
-- Coherent avec le prix de souscription de 176 EUR au 01/01/2025 et une
-- distribution 2025 de 5,95 EUR par part (5,95 / 176 = 3,38 %).
--
-- Aucun garde n'est modifie. Aucune certification n'est accordee :
-- review_required_independent_financial_qa. Crash test strict et cohorte
-- publique inchanges (verifie en fin de bloc).

DO $rec228$
DECLARE
  v_dry_run boolean := false;
  v_slug text := 'patrimmo-commerce';
  v_td numeric := 3.38;
  v_sha_t3 text := '6f685b4657e12f246a209ce30bb11c246051d2c43276922420844db7d43f65b5';
  v_url_t3 text;
  v_strict_before text;
  v_strict_after text;
  v_cohort_before boolean;
  v_cohort_after boolean;
  n integer;
  rec_i record;
  rec_h record;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('maximus:RECOVERY-228:patrimmo-commerce:td-2025'));

  -- 1. Cohorte publiee inchangee.
  IF (SELECT count(*) FROM maximus_agents.scpi_universe WHERE lifecycle='existing')<>69
     OR (SELECT count(*) FROM public.scpi_crash_test_strict_v2)<>69
     OR NOT EXISTS (SELECT 1 FROM maximus_agents.scpi_universe
                    WHERE scpi_slug=v_slug AND lifecycle='existing') THEN
    RAISE EXCEPTION 'REC228_COHORT_DRIFT';
  END IF;
  SELECT crash_test_status INTO v_strict_before
  FROM public.scpi_crash_test_strict_v2 WHERE scpi_slug=v_slug;
  v_cohort_before := public.maximus_scpi_is_in_public_cohort(v_slug);

  -- 2. Quatre lectures doubles independantes, meme libelle, meme valeur.
  SELECT count(*) INTO n
  FROM maximus_agents.scpi_bulletin_replay_documents d
  WHERE d.scpi_slug=v_slug
    AND d.source_period IN ('2025-T4','2026-T1','2026-T2','2026-T3')
    AND d.status='extracted' AND d.processing_complete IS TRUE
    AND d.pdf_sha256 ~ '^[a-f0-9]{64}$'
    AND d.result->>'identity_verified'='true'
    AND d.result->>'period_verified'='true'
    AND d.field_coverage->>'td'='verified'
    AND (d.result->'metrics'->>'td')::numeric = v_td
    AND d.result->'evidence'->'td'->>'method'='dual_pdf_geometry'
    AND d.result->'evidence'->'td'->>'value_match'='true'
    AND d.result->'evidence'->'td'->>'text' LIKE 'Taux de distribution 2025%| 3,38 %'
    AND d.result->'evidence'->'td'->>'poppler_text' LIKE 'Taux de distribution 2025%| 3,38 %'
    AND d.result->'evidence'->'td'->'independent_engines'='["MuPDF","Poppler"]'::jsonb;
  IF n<>4 THEN RAISE EXCEPTION 'REC228_DUAL_READER_PROOFS_NOT_FOUR %', n; END IF;

  SELECT b.source_url INTO v_url_t3 FROM public.scpi_bulletins b
  WHERE b.scpi_slug=v_slug AND b.period='2026-T3' AND b.pdf_sha256=v_sha_t3;
  IF v_url_t3 IS NULL THEN RAISE EXCEPTION 'REC228_NO_T3_BULLETIN'; END IF;
  SELECT count(*) INTO n FROM maximus_agents.scpi_bulletin_replay_documents d
  WHERE d.scpi_slug=v_slug AND d.source_period='2026-T3' AND d.pdf_sha256=v_sha_t3
    AND d.status='extracted' AND (d.result->'metrics'->>'td')::numeric=v_td
    AND d.result->'evidence'->'td'->>'page'='2';
  IF n<>1 THEN RAISE EXCEPTION 'REC228_T3_PROOF_NOT_ON_REGISTERED_BULLETIN %', n; END IF;

  -- 3. Pre-images exactes.
  SELECT count(*) INTO n FROM public.scpi_indicators i
  WHERE i.scpi_slug=v_slug AND i.source_period='2026-T2'
    AND i.td=5.71 AND i.td_annee=2025;
  IF n<>1 THEN RAISE EXCEPTION 'REC228_INDICATORS_PREIMAGE %', n; END IF;
  SELECT count(*) INTO n FROM public.scpi_indicator_history h
  WHERE h.scpi_slug=v_slug AND h.source_period='2026-T2' AND h.td=5.71;
  IF n<>1 THEN RAISE EXCEPTION 'REC228_HISTORY_PREIMAGE %', n; END IF;
  SELECT count(*) INTO n FROM public.scpi_metric_certifications c
  WHERE c.scpi_slug=v_slug AND c.source_period='2026-T2' AND c.metric='td'
    AND c.value_numeric=5.71 AND c.verification_status='source_verified_no_field_evidence';
  IF n<>1 THEN RAISE EXCEPTION 'REC228_CERT_PREIMAGE %', n; END IF;
  SELECT count(*) INTO n FROM public.scpi_bulletins b
  WHERE b.scpi_slug=v_slug AND b.period='2026-T3' AND b.pdf_sha256=v_sha_t3
    AND b.extraction_json->'metrics'->'td'='5.71'::jsonb
    AND b.extraction_json->'metrics'->'td_annee'='2025'::jsonb;
  IF n<>1 THEN RAISE EXCEPTION 'REC228_BULLETIN_PREIMAGE %', n; END IF;

  -- 4. Source d'extraction T3 : 5,71 (PGA) -> 3,38 (TD), trace de la valeur rejetee.
  UPDATE public.scpi_bulletins b
  SET extraction_json = jsonb_set(jsonb_set(b.extraction_json,
        '{metrics,td}', to_jsonb(v_td), false),
        '{td_rejected_value}', jsonb_build_object(
          'value', 5.71,
          'reason', 'valeur absolue de la performance globale annuelle 2025 (-5,71 %), pas le taux de distribution',
          'dual_reader_text', 'Taux de distribution 2025(2) | 3,38 %',
          'dual_reader_page', 2,
          'recovery', 'RECOVERY-228'), true)
  WHERE b.scpi_slug=v_slug AND b.period='2026-T3' AND b.pdf_sha256=v_sha_t3
    AND b.extraction_json->'metrics'->'td'='5.71'::jsonb;
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>1 THEN RAISE EXCEPTION 'REC228_BULLETIN_WRITES %', n; END IF;

  -- 5. Valeur publiee courante.
  UPDATE public.scpi_indicators i
  SET td=v_td,
      metric_provenance = jsonb_set(coalesce(i.metric_provenance,'{}'::jsonb),
        '{td}', jsonb_build_object(
          'unit','%','sha256',v_sha_t3,'source_url',v_url_t3,'source_page',2,
          'reference_date','2025-12-31','document_period','2026-T3',
          'definition','taux_de_distribution_annuel_2025',
          'verification_method','dual_pdf_geometry',
          'independent_engines',jsonb_build_array('MuPDF','Poppler'),
          'corroborating_documents',jsonb_build_array('2025-T4 p.1','2026-T1 p.2','2026-T2 p.2'),
          'source_status','pending_independent_financial_qa',
          'prior_value_rejected',5.71,
          'prior_value_reason','valeur absolue de la PGA 2025 (-5,71 %)',
          'recovery','RECOVERY-228'), true)
  WHERE i.scpi_slug=v_slug AND i.source_period='2026-T2' AND i.td=5.71;
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>1 THEN RAISE EXCEPTION 'REC228_INDICATORS_WRITES %', n; END IF;

  -- 6. Historique T2 (deja aligne par le declencheur de capture de l'etape 5 ;
  -- on y attache la provenance et on verifie la valeur finale).
  UPDATE public.scpi_indicator_history h
  SET td=v_td,
      metric_provenance = jsonb_set(coalesce(h.metric_provenance,'{}'::jsonb),
        '{td}', jsonb_build_object(
          'unit','%','sha256',v_sha_t3,'source_url',v_url_t3,'source_page',2,
          'reference_date','2025-12-31','document_period','2026-T3',
          'definition','taux_de_distribution_annuel_2025',
          'verification_method','dual_pdf_geometry',
          'independent_engines',jsonb_build_array('MuPDF','Poppler'),
          'source_status','pending_independent_financial_qa',
          'prior_value_rejected',5.71,
          'recovery','RECOVERY-228'), true)
  WHERE h.scpi_slug=v_slug AND h.source_period='2026-T2' AND h.td IN (5.71, v_td);
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>1 THEN RAISE EXCEPTION 'REC228_HISTORY_WRITES %', n; END IF;

  -- 7. Certificat T2 (apres rafraichissements) : valeur prouvee, non certifiee.
  UPDATE public.scpi_metric_certifications c
  SET value_numeric=v_td,
      source_url=v_url_t3,
      source_page=2,
      evidence_text='RECOVERY-228 | Taux de distribution 2025(2) : 3,38 %, lecture double MuPDF/Poppler'||
        ' dans quatre bulletins officiels (2025-T4 p.1, 2026-T1 p.2, 2026-T2 p.2, 2026-T3 p.2, SHA T3 '||v_sha_t3||').'||
        ' | 5,71 rejete : valeur absolue de la performance globale annuelle 2025 (-5,71 %).'||
        ' | QA financiere independante en attente.',
      verification_status='review_required_independent_financial_qa',
      verification_method='dual_pdf_geometry_four_documents_pending_qa',
      verified_at=now()
  WHERE c.scpi_slug=v_slug AND c.source_period='2026-T2' AND c.metric='td'
    AND c.value_numeric=5.71
    AND c.verification_status NOT ILIKE 'manual_verified%'
    AND c.verification_status NOT ILIKE 'invalid%';
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>1 THEN RAISE EXCEPTION 'REC228_CERT_WRITES %', n; END IF;

  -- 8. Trace.
  INSERT INTO public.scpi_ingestion_events
    (scpi_slug,status,step,message,source_page_url,bulletin_url,
     source_period,extraction_confidence,metrics_count,ended_at)
  VALUES (v_slug,'completed','recovery228_td_2025_reconciled',
    'RECOVERY-228 (#311) : taux de distribution 2025 5,71 % -> 3,38 %. 5,71 = valeur absolue de la'||
    ' performance globale annuelle 2025 (-5,71 %). Preuve : lecture double MuPDF/Poppler, quatre'||
    ' bulletins officiels. QA financiere independante non signee.',
    'https://www.praemiareim.fr', v_url_t3, '2026-T2', 0.99, 1, now());

  -- 9. Aucune certification ni ouverture de publication par effet de bord.
  SELECT crash_test_status INTO v_strict_after
  FROM public.scpi_crash_test_strict_v2 WHERE scpi_slug=v_slug;
  v_cohort_after := public.maximus_scpi_is_in_public_cohort(v_slug);
  IF v_strict_after IS DISTINCT FROM v_strict_before
     OR v_cohort_after IS DISTINCT FROM v_cohort_before THEN
    RAISE EXCEPTION 'REC228_GATE_CHANGED strict % -> %, cohort % -> %',
      v_strict_before, v_strict_after, v_cohort_before, v_cohort_after;
  END IF;

  IF v_dry_run THEN
    SELECT td, td_annee INTO rec_i FROM public.scpi_indicators WHERE scpi_slug=v_slug;
    SELECT td INTO rec_h FROM public.scpi_indicator_history
    WHERE scpi_slug=v_slug AND source_period='2026-T2';
    RAISE EXCEPTION 'REC228_DRYRUN_OK ind=%/% hist=% strict=% cohort=% cert=%',
      rec_i.td, rec_i.td_annee, rec_h.td, v_strict_after, v_cohort_after,
      (SELECT value_numeric||'/'||verification_status FROM public.scpi_metric_certifications
       WHERE scpi_slug=v_slug AND source_period='2026-T2' AND metric='td');
  END IF;
END $rec228$;

-- Protection contre un rejeu de 5,71 comme taux de distribution 2025.
-- L'invalidation explicite (invalid*) reste possible.
CREATE OR REPLACE FUNCTION scpi_internal.guard_patrimmo_commerce_td_2025_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER
SET search_path TO pg_catalog AS $guard$
BEGIN
  IF TG_TABLE_NAME='scpi_indicators' THEN
    IF NEW.scpi_slug='patrimmo-commerce' AND NEW.td_annee=2025
       AND coalesce(NEW.qa_status,'') NOT LIKE 'invalid%'
       AND NEW.td IS NOT NULL AND abs(NEW.td-3.38)>0.0001 THEN
      RAISE EXCEPTION 'REC228_TD_2025_REPLAY_REJECTED td %', NEW.td USING ERRCODE='23514';
    END IF;
  ELSIF TG_TABLE_NAME='scpi_indicator_history' THEN
    IF NEW.scpi_slug='patrimmo-commerce'
       AND NEW.source_period IN ('2025-T4','2026-T1','2026-T2','2026-T3')
       AND coalesce(NEW.qa_status,'') NOT LIKE 'invalid%'
       AND NEW.td IS NOT NULL AND abs(NEW.td-3.38)>0.0001 THEN
      RAISE EXCEPTION 'REC228_TD_2025_HISTORY_REPLAY_REJECTED td %', NEW.td USING ERRCODE='23514';
    END IF;
  ELSIF TG_TABLE_NAME='scpi_metric_certifications' THEN
    IF NEW.scpi_slug='patrimmo-commerce' AND NEW.metric='td'
       AND NEW.source_period IN ('2025-T4','2026-T1','2026-T2','2026-T3')
       AND coalesce(NEW.verification_status,'') NOT LIKE 'invalid%'
       AND NEW.value_numeric IS NOT NULL AND abs(NEW.value_numeric-3.38)>0.0001 THEN
      RAISE EXCEPTION 'REC228_TD_2025_CERTIFICATE_REPLAY_REJECTED %', NEW.value_numeric USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END $guard$;
REVOKE ALL ON FUNCTION scpi_internal.guard_patrimmo_commerce_td_2025_v1() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_recovery228_patrimmo_td_current ON public.scpi_indicators;
CREATE TRIGGER trg_recovery228_patrimmo_td_current
BEFORE INSERT OR UPDATE OF td, td_annee, qa_status ON public.scpi_indicators
FOR EACH ROW EXECUTE FUNCTION scpi_internal.guard_patrimmo_commerce_td_2025_v1();

DROP TRIGGER IF EXISTS trg_recovery228_patrimmo_td_history ON public.scpi_indicator_history;
CREATE TRIGGER trg_recovery228_patrimmo_td_history
BEFORE INSERT OR UPDATE OF td, source_period, qa_status ON public.scpi_indicator_history
FOR EACH ROW EXECUTE FUNCTION scpi_internal.guard_patrimmo_commerce_td_2025_v1();

DROP TRIGGER IF EXISTS trg_recovery228_patrimmo_td_certificate ON public.scpi_metric_certifications;
CREATE TRIGGER trg_recovery228_patrimmo_td_certificate
BEFORE INSERT OR UPDATE OF value_numeric, verification_status ON public.scpi_metric_certifications
FOR EACH ROW EXECUTE FUNCTION scpi_internal.guard_patrimmo_commerce_td_2025_v1();
