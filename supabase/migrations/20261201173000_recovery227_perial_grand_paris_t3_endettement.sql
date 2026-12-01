-- RECOVERY-227 (#311) : PERIAL Grand Paris 2026-T3, taux d'endettement.
--
-- Constat du 01/12/2026 : scpi_indicators et l'historique T3 publient un
-- endettement de 40 %. C'est le plafond statutaire ("Endettement maximal
-- autorise par les statuts : 40 %"), pas le taux d'endettement.
-- Bulletin T3 page 6 : "Taux d'endettement | 35,2 %" (bulletin T2 page 6 :
-- 35,7 %, deja publie correctement dans l'historique T2).
--
-- Preuves exigees ci-dessous avant toute ecriture :
--  * document original de l'emetteur, SHA-256 e9205e1d...f8b1, identique a
--    public.scpi_bulletins 2026-T3 ;
--  * lecture double independante MuPDF/Poppler, meme page, meme valeur
--    (maximus_agents.scpi_bulletin_replay_documents).
--
-- Aucun garde n'est modifie. Aucune certification n'est accordee : statut
-- review_required_independent_financial_qa. Le crash test strict et la
-- cohorte publique doivent rester inchanges (verifie en fin de bloc).
--
-- Hors perimetre : la capitalisation (484,55 M EUR publiee, 441,30 M EUR
-- prouvee page 5). Sa correction est bloquee par le garde live et demande une
-- decision du proprietaire (ticket #311).

DO $rec227$
DECLARE
  v_dry_run boolean := false;
  v_slug text := 'perial-grand-paris';
  v_period text := '2026-T3';
  v_sha text := 'e9205e1d300724742c6189fdd49a5787e7e5857a5eee040a9f701ac8f2a5f8b1';
  v_sha_t2 text := '8449c2609050bdf193ba14f5f9aa030eec936d6526f6bb5a1cba6883d2fbb7c7';
  v_endt numeric := 35.2;
  v_url text;
  v_strict_before text;
  v_strict_after text;
  v_cohort_before boolean;
  v_cohort_after boolean;
  n integer;
  rec_i record;
  rec_h record;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('maximus:RECOVERY-227:perial-grand-paris:2026-T3'));

  -- 1. Cohorte publiee inchangee.
  IF (SELECT count(*) FROM maximus_agents.scpi_universe WHERE lifecycle='existing')<>69
     OR (SELECT count(*) FROM public.scpi_crash_test_strict_v2)<>69
     OR NOT EXISTS (SELECT 1 FROM maximus_agents.scpi_universe
                    WHERE scpi_slug=v_slug AND lifecycle='existing') THEN
    RAISE EXCEPTION 'REC227_COHORT_DRIFT';
  END IF;
  SELECT crash_test_status INTO v_strict_before
  FROM public.scpi_crash_test_strict_v2 WHERE scpi_slug=v_slug;
  v_cohort_before := public.maximus_scpi_is_in_public_cohort(v_slug);

  -- 2. Bulletin T3 de reference.
  SELECT b.source_url INTO v_url FROM public.scpi_bulletins b
  WHERE b.scpi_slug=v_slug AND b.period=v_period AND b.pdf_sha256=v_sha;
  IF v_url IS NULL THEN RAISE EXCEPTION 'REC227_NO_T3_BULLETIN_WITH_SHA'; END IF;

  -- 3. Lecture double independante, meme document, meme page, meme valeur.
  SELECT count(*) INTO n
  FROM maximus_agents.scpi_bulletin_replay_documents d
  WHERE d.scpi_slug=v_slug AND d.source_period=v_period
    AND d.pdf_sha256=v_sha AND d.status='extracted'
    AND d.processing_complete IS TRUE AND d.page_count=16
    AND d.field_coverage->>'endettement'='verified'
    AND (d.result->'metrics'->>'endettement')::numeric = v_endt
    AND d.result->'evidence'->'endettement'->>'page'='6'
    AND d.result->'evidence'->'endettement'->>'method'='dual_pdf_geometry'
    AND d.result->'evidence'->'endettement'->>'value_match'='true'
    AND d.result->'evidence'->'endettement'->>'text' LIKE 'Taux d%endettement | 35,2 %'
    AND d.result->'evidence'->'endettement'->>'poppler_text' LIKE 'Taux d%endettement | 35,2 %'
    AND d.result->'evidence'->'endettement'->'independent_engines'='["MuPDF","Poppler"]'::jsonb;
  IF n<>1 THEN RAISE EXCEPTION 'REC227_NO_EXACT_DUAL_READER_PROOF %', n; END IF;

  -- 4. Pre-images exactes (refus si l'etat a change depuis le diagnostic).
  SELECT count(*) INTO n FROM public.scpi_indicators i
  WHERE i.scpi_slug=v_slug AND i.source_period=v_period AND i.endettement=40
    AND i.metric_provenance->'endettement'->>'sha256'=v_sha_t2;
  IF n<>1 THEN RAISE EXCEPTION 'REC227_INDICATORS_PREIMAGE %', n; END IF;

  SELECT count(*) INTO n FROM public.scpi_indicator_history h
  WHERE h.scpi_slug=v_slug AND h.source_period=v_period AND h.endettement=40
    AND h.qa_status='auto_verified_dual_pdf_evidence';
  IF n<>1 THEN RAISE EXCEPTION 'REC227_HISTORY_PREIMAGE %', n; END IF;

  SELECT count(*) INTO n FROM public.scpi_metric_certifications c
  WHERE c.scpi_slug=v_slug AND c.source_period=v_period AND c.metric='endettement'
    AND c.value_numeric=40 AND c.source_page=6
    AND c.verification_status='auto_verified_with_evidence';
  IF n<>1 THEN RAISE EXCEPTION 'REC227_CERT_PREIMAGE %', n; END IF;

  -- 5. Valeur publiee courante.
  UPDATE public.scpi_indicators i
  SET endettement=v_endt,
      metric_provenance = jsonb_set(coalesce(i.metric_provenance,'{}'::jsonb),
        '{endettement}', jsonb_build_object(
          'unit','%','sha256',v_sha,'source_url',v_url,'source_page',6,
          'reference_date','2026-09-30','document_period',v_period,
          'definition','reported_metric_taux_endettement',
          'verification_method','dual_pdf_geometry',
          'independent_engines',jsonb_build_array('MuPDF','Poppler'),
          'source_status','pending_independent_financial_qa',
          'prior_misparsed_value_statutory_cap',40,
          'recovery','RECOVERY-227'), true)
  WHERE i.scpi_slug=v_slug AND i.source_period=v_period AND i.endettement=40;
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>1 THEN RAISE EXCEPTION 'REC227_INDICATORS_WRITES %', n; END IF;

  -- 6. Historique T3.
  UPDATE public.scpi_indicator_history h
  SET endettement=v_endt,
      metric_provenance = jsonb_set(coalesce(h.metric_provenance,'{}'::jsonb),
        '{endettement}', jsonb_build_object(
          'unit','%','sha256',v_sha,'source_url',v_url,'source_page',6,
          'reference_date','2026-09-30','document_period',v_period,
          'definition','reported_metric_taux_endettement',
          'verification_method','dual_pdf_geometry',
          'independent_engines',jsonb_build_array('MuPDF','Poppler'),
          'source_status','pending_independent_financial_qa',
          'prior_misparsed_value_statutory_cap',40,
          'recovery','RECOVERY-227'), true)
  WHERE h.scpi_slug=v_slug AND h.source_period=v_period AND h.endettement=40
    AND h.qa_status='auto_verified_dual_pdf_evidence';
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>1 THEN RAISE EXCEPTION 'REC227_HISTORY_WRITES %', n; END IF;

  -- 7. Certificat : valeur prouvee, aucune certification accordee.
  UPDATE public.scpi_metric_certifications c
  SET value_numeric=v_endt,
      evidence_text='RECOVERY-227 | bulletin officiel PERIAL Grand Paris 2026-T3, SHA-256 '||v_sha||
        ' | page 6 : Taux d''endettement 35,2 %, lecture double MuPDF/Poppler.'||
        ' | 40 % = plafond statutaire (Endettement maximal autorise par les statuts), valeur rejetee.'||
        ' | QA financiere independante en attente.',
      verification_status='review_required_independent_financial_qa',
      verification_method='dual_pdf_geometry_current_value_pending_qa',
      verified_at=now()
  WHERE c.scpi_slug=v_slug AND c.source_period=v_period AND c.metric='endettement'
    AND c.value_numeric=40 AND c.source_page=6
    AND c.verification_status='auto_verified_with_evidence';
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>1 THEN RAISE EXCEPTION 'REC227_CERT_WRITES %', n; END IF;

  -- 8. Trace.
  INSERT INTO public.scpi_ingestion_events
    (scpi_slug,status,step,message,source_page_url,bulletin_url,
     source_period,extraction_confidence,metrics_count,ended_at)
  VALUES (v_slug,'completed','recovery227_t3_endettement_reconciled',
    'RECOVERY-227 (#311) : endettement 40 % (plafond statutaire) -> 35,2 % (page 6).'||
    ' Bulletin original SHA '||v_sha||', lecture double MuPDF/Poppler.'||
    ' QA financiere independante non signee. Capitalisation hors perimetre (decision proprietaire).',
    'https://www.perial.com/scpi/perial-grand-paris', v_url, v_period, 0.98, 1, now());

  -- 9. Aucune certification ni ouverture de publication par effet de bord.
  SELECT crash_test_status INTO v_strict_after
  FROM public.scpi_crash_test_strict_v2 WHERE scpi_slug=v_slug;
  v_cohort_after := public.maximus_scpi_is_in_public_cohort(v_slug);
  IF v_strict_after IS DISTINCT FROM v_strict_before
     OR v_cohort_after IS DISTINCT FROM v_cohort_before THEN
    RAISE EXCEPTION 'REC227_GATE_CHANGED strict % -> %, cohort % -> %',
      v_strict_before, v_strict_after, v_cohort_before, v_cohort_after;
  END IF;

  IF v_dry_run THEN
    SELECT endettement INTO rec_i FROM public.scpi_indicators WHERE scpi_slug=v_slug;
    SELECT endettement INTO rec_h FROM public.scpi_indicator_history
    WHERE scpi_slug=v_slug AND source_period=v_period;
    RAISE EXCEPTION 'REC227_DRYRUN_OK ind=% hist=% strict=% cohort=%',
      rec_i.endettement, rec_h.endettement, v_strict_after, v_cohort_after;
  END IF;
END $rec227$;

-- Protection contre un rejeu du plafond statutaire (40 %) comme taux
-- d'endettement 2026-T3. L'invalidation explicite (invalid*) reste possible.
CREATE OR REPLACE FUNCTION scpi_internal.guard_perial_gp_t3_endettement_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER
SET search_path TO pg_catalog AS $guard$
BEGIN
  IF TG_TABLE_NAME IN ('scpi_indicators','scpi_indicator_history') THEN
    IF NEW.scpi_slug='perial-grand-paris' AND NEW.source_period='2026-T3'
       AND coalesce(NEW.qa_status,'') NOT LIKE 'invalid%'
       AND (NEW.endettement IS NULL OR abs(NEW.endettement-35.2)>0.0001) THEN
      RAISE EXCEPTION 'REC227_STALE_T3_DEBT_REPLAY_REJECTED endt %',
        NEW.endettement USING ERRCODE='23514';
    END IF;
  ELSIF TG_TABLE_NAME='scpi_metric_certifications' THEN
    IF NEW.scpi_slug='perial-grand-paris' AND NEW.source_period='2026-T3'
       AND NEW.metric='endettement'
       AND coalesce(NEW.verification_status,'') NOT LIKE 'invalid%'
       AND (NEW.value_numeric IS NULL OR abs(NEW.value_numeric-35.2)>0.0001) THEN
      RAISE EXCEPTION 'REC227_STALE_T3_DEBT_CERTIFICATE_REPLAY_REJECTED %',
        NEW.value_numeric USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END $guard$;
REVOKE ALL ON FUNCTION scpi_internal.guard_perial_gp_t3_endettement_v1() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_recovery227_pgp_t3_debt_current ON public.scpi_indicators;
CREATE TRIGGER trg_recovery227_pgp_t3_debt_current
BEFORE INSERT OR UPDATE OF endettement, source_period, qa_status ON public.scpi_indicators
FOR EACH ROW EXECUTE FUNCTION scpi_internal.guard_perial_gp_t3_endettement_v1();

DROP TRIGGER IF EXISTS trg_recovery227_pgp_t3_debt_history ON public.scpi_indicator_history;
CREATE TRIGGER trg_recovery227_pgp_t3_debt_history
BEFORE INSERT OR UPDATE OF endettement, source_period, qa_status ON public.scpi_indicator_history
FOR EACH ROW EXECUTE FUNCTION scpi_internal.guard_perial_gp_t3_endettement_v1();

DROP TRIGGER IF EXISTS trg_recovery227_pgp_t3_debt_certificate ON public.scpi_metric_certifications;
CREATE TRIGGER trg_recovery227_pgp_t3_debt_certificate
BEFORE INSERT OR UPDATE OF value_numeric, verification_status ON public.scpi_metric_certifications
FOR EACH ROW EXECUTE FUNCTION scpi_internal.guard_perial_gp_t3_endettement_v1();
