-- RECOVERY-230 (#311) : PAREF Evo 2026-T3, taux d'occupation financier global.
--
-- Constat du 02/12/2026 : l'indicateur courant, l'historique T3 et le
-- certificat T3 publient un TOF de 69,1 %. Page 5 du bulletin T3, le
-- graphique de decomposition du TOF se lit :
--   "TAUX D'OCCUPATION FINANCIER (TOF)* 69,1 % Locaux occupes 18,7 % Locaux
--    occupes sous franchise de loyer ou mis a disposition d'un futur locataire
--    0 % Locaux vacants ..."
-- 69,1 % est donc la composante "locaux occupes" ; le TOF global est
-- 69,1 + 18,7 = 87,8 %, valeur lue par la lecture double MuPDF/Poppler sur la
-- meme page ("TOF | 87,8 %", au 30/09/2026). La regle RECOVERY-193 interdit de
-- prendre une sous-composante (locaux occupes hors franchises) pour le TOF.
--
-- Aucun garde modifie, aucune certification accordee. Crash test strict et
-- cohorte publique inchanges (verifie en fin de bloc).

DO $rec230$
DECLARE
  v_dry_run boolean := false;
  v_slug text := 'paref-evo';
  v_period text := '2026-T3';
  v_sha text := '5cdc8f072448cb50e8f347a0ac0101a9e7ee4f32ef53a4404c1701ac0c47dfe1';
  v_tof numeric := 87.8;
  v_url text;
  v_strict_before text;
  v_strict_after text;
  v_cohort_before boolean;
  v_cohort_after boolean;
  n integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('maximus:RECOVERY-230:paref-evo:t3'));
  IF (SELECT count(*) FROM maximus_agents.scpi_universe WHERE lifecycle='existing')<>69
     OR (SELECT count(*) FROM public.scpi_crash_test_strict_v2)<>69 THEN
    RAISE EXCEPTION 'REC230_COHORT_DRIFT';
  END IF;
  SELECT crash_test_status INTO v_strict_before FROM public.scpi_crash_test_strict_v2 WHERE scpi_slug=v_slug;
  v_cohort_before := public.maximus_scpi_is_in_public_cohort(v_slug);

  -- Preuve 1 : decomposition de la page 5 (69,1 occupes + 18,7 sous franchise).
  SELECT b.source_url INTO v_url FROM public.scpi_bulletins b
  WHERE b.scpi_slug=v_slug AND b.period=v_period AND b.pdf_sha256=v_sha
    AND b.qa_status='auto_verified'
    AND b.extraction_json->'metrics'->'tof'='69.1'::jsonb
    AND b.extraction_json->'evidence'->'tof'->>'page'='5'
    AND b.extraction_json->'evidence'->'tof'->>'text'
        LIKE '%(TOF)* 69,1 % Locaux occupés 18,7 % Locaux occupés sous franchise de loyer%';
  IF v_url IS NULL THEN RAISE EXCEPTION 'REC230_NO_BREAKDOWN_PROOF'; END IF;
  IF 69.1 + 18.7 <> v_tof THEN RAISE EXCEPTION 'REC230_ARITHMETIC'; END IF;

  -- Preuve 2 : lecture double, meme document, meme page.
  SELECT count(*) INTO n FROM maximus_agents.scpi_bulletin_replay_documents d
  WHERE d.scpi_slug=v_slug AND d.source_period=v_period AND d.pdf_sha256=v_sha
    AND d.status='extracted' AND d.result->>'identity_verified'='true' AND d.result->>'period_verified'='true'
    AND (d.result->'metrics'->>'tof')::numeric=v_tof
    AND d.result->'evidence'->'tof'->>'page'='5'
    AND d.result->'evidence'->'tof'->>'text'='TOF | 87,8 %'
    AND d.result->'evidence'->'tof'->>'poppler_text'='TOF | 87,8 %'
    AND d.result->'evidence'->'tof'->>'reference_date'='2026-09-30'
    AND d.result->'evidence'->'tof'->'independent_engines'='["MuPDF","Poppler"]'::jsonb;
  IF n<>1 THEN RAISE EXCEPTION 'REC230_NO_DUAL_READER_PROOF %', n; END IF;

  -- Pre-images.
  SELECT count(*) INTO n FROM public.scpi_indicators i
  WHERE i.scpi_slug=v_slug AND i.source_period=v_period AND i.tof=69.1;
  IF n<>1 THEN RAISE EXCEPTION 'REC230_INDICATORS_PREIMAGE %', n; END IF;
  SELECT count(*) INTO n FROM public.scpi_indicator_history h
  WHERE h.scpi_slug=v_slug AND h.source_period=v_period AND h.tof=69.1;
  IF n<>1 THEN RAISE EXCEPTION 'REC230_HISTORY_PREIMAGE %', n; END IF;
  SELECT count(*) INTO n FROM public.scpi_metric_certifications c
  WHERE c.scpi_slug=v_slug AND c.source_period=v_period AND c.metric='tof' AND c.value_numeric=69.1
    AND c.verification_status NOT ILIKE 'manual_verified%';
  IF n<>1 THEN RAISE EXCEPTION 'REC230_CERT_PREIMAGE %', n; END IF;

  -- Source d'extraction : TOF global, decomposition conservee.
  UPDATE public.scpi_bulletins b
  SET extraction_json = jsonb_set(jsonb_set(b.extraction_json,
        '{metrics,tof}', to_jsonb(v_tof), false),
        '{evidence,tof}', jsonb_build_object(
          'page',5,'unit','%','value',v_tof,
          'text','TOF | 87,8 %','poppler_text','TOF | 87,8 %',
          'method','dual_pdf_geometry','association','adjacent_caption','value_match',true,
          'independent_engines',jsonb_build_array('MuPDF','Poppler'),
          'reference_date','2026-09-30',
          'component_breakdown_text', b.extraction_json->'evidence'->'tof'->>'text',
          'component_breakdown', jsonb_build_object('locaux_occupes',69.1,'sous_franchise_ou_mis_a_disposition',18.7),
          'rejected_value',69.1,
          'rejected_reason','sous-composante locaux occupes hors franchises (regle RECOVERY-193)',
          'recovery','RECOVERY-230'), false)
  WHERE b.scpi_slug=v_slug AND b.period=v_period AND b.pdf_sha256=v_sha
    AND b.extraction_json->'metrics'->'tof'='69.1'::jsonb;
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>1 THEN RAISE EXCEPTION 'REC230_BULLETIN_WRITES %', n; END IF;

  UPDATE public.scpi_indicators i
  SET tof=v_tof,
      metric_provenance = jsonb_set(coalesce(i.metric_provenance,'{}'::jsonb),
        '{tof}', jsonb_build_object(
          'unit','%','sha256',v_sha,'source_url',v_url,'source_page',5,
          'reference_date','2026-09-30','document_period',v_period,
          'definition','tof_global_aspim','verification_method','dual_pdf_geometry',
          'independent_engines',jsonb_build_array('MuPDF','Poppler'),
          'component_breakdown',jsonb_build_object('locaux_occupes',69.1,'sous_franchise_ou_mis_a_disposition',18.7),
          'source_status','pending_independent_financial_qa',
          'prior_value_rejected',69.1,'recovery','RECOVERY-230'), true)
  WHERE i.scpi_slug=v_slug AND i.source_period=v_period AND i.tof=69.1;
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>1 THEN RAISE EXCEPTION 'REC230_INDICATORS_WRITES %', n; END IF;

  UPDATE public.scpi_indicator_history h
  SET tof=v_tof
  WHERE h.scpi_slug=v_slug AND h.source_period=v_period AND h.tof IN (69.1, v_tof);
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>1 THEN RAISE EXCEPTION 'REC230_HISTORY_WRITES %', n; END IF;

  UPDATE public.scpi_metric_certifications c
  SET value_numeric=v_tof,
      source_url=v_url,
      source_page=5,
      evidence_text='RECOVERY-230 | bulletin officiel PAREF Evo 2026-T3, SHA-256 '||v_sha||
        ' | page 5 : TOF 87,8 % (lecture double MuPDF/Poppler) = 69,1 % locaux occupes + 18,7 % sous franchise'||
        ' ou mis a disposition. 69,1 rejete : sous-composante (regle RECOVERY-193).'||
        ' | QA financiere independante en attente.',
      verification_status='review_required_independent_financial_qa',
      verification_method='dual_pdf_geometry_component_reconciled_pending_qa',
      verified_at=now()
  WHERE c.scpi_slug=v_slug AND c.source_period=v_period AND c.metric='tof'
    AND c.value_numeric IN (69.1, v_tof)
    AND c.verification_status NOT ILIKE 'manual_verified%'
    AND c.verification_status NOT ILIKE 'invalid%';
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>1 THEN RAISE EXCEPTION 'REC230_CERT_WRITES %', n; END IF;

  INSERT INTO public.scpi_ingestion_events
    (scpi_slug,status,step,message,source_page_url,bulletin_url,
     source_period,extraction_confidence,metrics_count,ended_at)
  VALUES (v_slug,'completed','recovery230_t3_tof_global',
    'RECOVERY-230 (#311) : TOF T3 69,1 % (sous-composante locaux occupes) -> 87,8 % (TOF global,'||
    ' lecture double p.5 ; 69,1 + 18,7 sous franchise). QA financiere independante non signee.',
    'https://paref-gestion.com', v_url, v_period, 0.98, 1, now());

  SELECT crash_test_status INTO v_strict_after FROM public.scpi_crash_test_strict_v2 WHERE scpi_slug=v_slug;
  v_cohort_after := public.maximus_scpi_is_in_public_cohort(v_slug);
  IF v_strict_after IS DISTINCT FROM v_strict_before OR v_cohort_after IS DISTINCT FROM v_cohort_before THEN
    RAISE EXCEPTION 'REC230_GATE_CHANGED strict % -> %, cohort % -> %',
      v_strict_before, v_strict_after, v_cohort_before, v_cohort_after;
  END IF;

  IF v_dry_run THEN
    RAISE EXCEPTION 'REC230_DRYRUN_OK ind=% hist=% cert=% strict=% cohort=%',
      (SELECT tof FROM public.scpi_indicators WHERE scpi_slug=v_slug),
      (SELECT tof FROM public.scpi_indicator_history WHERE scpi_slug=v_slug AND source_period=v_period),
      (SELECT value_numeric||'/'||verification_status FROM public.scpi_metric_certifications
        WHERE scpi_slug=v_slug AND source_period=v_period AND metric='tof'),
      v_strict_after, v_cohort_after;
  END IF;
END $rec230$;

-- Protection contre un rejeu de la sous-composante 69,1 % comme TOF T3.
CREATE OR REPLACE FUNCTION scpi_internal.guard_paref_evo_t3_tof_global_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER
SET search_path TO pg_catalog AS $guard$
BEGIN
  IF TG_TABLE_NAME IN ('scpi_indicators','scpi_indicator_history') THEN
    IF NEW.scpi_slug='paref-evo' AND NEW.source_period='2026-T3'
       AND coalesce(NEW.qa_status,'') NOT LIKE 'invalid%'
       AND NEW.tof IS NOT NULL AND abs(NEW.tof-69.1)<0.0001 THEN
      RAISE EXCEPTION 'REC230_TOF_SUBCOMPONENT_REPLAY_REJECTED tof %', NEW.tof USING ERRCODE='23514';
    END IF;
  ELSIF TG_TABLE_NAME='scpi_metric_certifications' THEN
    IF NEW.scpi_slug='paref-evo' AND NEW.source_period='2026-T3' AND NEW.metric='tof'
       AND coalesce(NEW.verification_status,'') NOT LIKE 'invalid%'
       AND NEW.value_numeric IS NOT NULL AND abs(NEW.value_numeric-69.1)<0.0001 THEN
      RAISE EXCEPTION 'REC230_TOF_SUBCOMPONENT_CERTIFICATE_REPLAY_REJECTED %', NEW.value_numeric USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END $guard$;
REVOKE ALL ON FUNCTION scpi_internal.guard_paref_evo_t3_tof_global_v1() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_recovery230_paref_evo_tof_current ON public.scpi_indicators;
CREATE TRIGGER trg_recovery230_paref_evo_tof_current
BEFORE INSERT OR UPDATE OF tof, source_period, qa_status ON public.scpi_indicators
FOR EACH ROW EXECUTE FUNCTION scpi_internal.guard_paref_evo_t3_tof_global_v1();

DROP TRIGGER IF EXISTS trg_recovery230_paref_evo_tof_history ON public.scpi_indicator_history;
CREATE TRIGGER trg_recovery230_paref_evo_tof_history
BEFORE INSERT OR UPDATE OF tof, source_period, qa_status ON public.scpi_indicator_history
FOR EACH ROW EXECUTE FUNCTION scpi_internal.guard_paref_evo_t3_tof_global_v1();

DROP TRIGGER IF EXISTS trg_recovery230_paref_evo_tof_certificate ON public.scpi_metric_certifications;
CREATE TRIGGER trg_recovery230_paref_evo_tof_certificate
BEFORE INSERT OR UPDATE OF value_numeric, verification_status ON public.scpi_metric_certifications
FOR EACH ROW EXECUTE FUNCTION scpi_internal.guard_paref_evo_t3_tof_global_v1();
