-- RECOVERY-227 (#311), volet 2 : PERIAL Grand Paris 2026-T3, capitalisation.
-- Decision du proprietaire du 01/12/2026 21:26 : option A (exception limitee
-- dans le garde live).
--
-- Constat : scpi_indicators publie 484,550804 M EUR avec une provenance
-- "T2 page 5". Le bulletin T2 page 5 indique 504 348 073 EUR, le bulletin T3
-- page 5 indique 441 304 564 EUR. 484,55 n'est prouve par aucun document.
--
-- Preuves exigees avant toute ecriture :
--  * bulletin original de l'emetteur, SHA-256 e9205e1d...f8b1, identique a
--    public.scpi_bulletins 2026-T3 ;
--  * lecture double independante MuPDF/Poppler, page 5, meme valeur ;
--  * page 5 confirmee visuellement par le proprietaire le 01/12/2026
--    (libelle "Capitalisation" : parts en circulation x prix acheteur de la
--    derniere confrontation, marche secondaire depuis le 02/04/2026).
--
-- Garde live : faute de prix de souscription (variabilite suspendue depuis le
-- 25/02/2026), le garde compare la capitalisation a "parts x valeur de
-- reconstitution". Ratio officiel 0,49 < 0,50. Exception limitee a cette
-- SCPI, cette periode, cette valeur et ce SHA ; reste du garde inchange
-- (controle md5 avant/apres). Teste en transaction annulee le 01/12/2026.
--
-- Correction de la source d'extraction (volet 1 incomplet) : toute mise a
-- jour de scpi_indicators relance refresh_scpi_metric_certifications, qui
-- relit scpi_bulletins.extraction_json. Pour 2026-T3, ce JSON contient encore
-- endettement = 40 (plafond statutaire mal associe au libelle). Le garde
-- anti-rejeu du volet 1 rejette alors toute mise a jour de la SCPI. Le JSON
-- T3 est corrige ici (35,2 %, meme extrait de page 6, distance recalculee sur
-- ce meme extrait), avec la trace de la valeur rejetee.
--
-- Aucune certification accordee : review_required_independent_financial_qa.
-- Crash test strict et cohorte publique inchanges (verifie en fin de bloc).

DO $rec227cap$
DECLARE
  v_dry_run boolean := false;
  v_slug text := 'perial-grand-paris';
  v_period text := '2026-T3';
  v_sha text := 'e9205e1d300724742c6189fdd49a5787e7e5857a5eee040a9f701ac8f2a5f8b1';
  v_sha_t2 text := '8449c2609050bdf193ba14f5f9aa030eec936d6526f6bb5a1cba6883d2fbb7c7';
  v_cap numeric := 441.304564;
  v_guard_md5 text := '6a72abb2e333683f4cedef67e6bd2b07';
  v_old_line text := '      if cap_ratio < 0.50 or cap_ratio > 1.50 then';
  v_new_line text;
  v_url text;
  v_src text;
  v_cfg_before text[];
  v_cfg_after text[];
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
    RAISE EXCEPTION 'REC227C_COHORT_DRIFT';
  END IF;
  SELECT crash_test_status INTO v_strict_before
  FROM public.scpi_crash_test_strict_v2 WHERE scpi_slug=v_slug;
  v_cohort_before := public.maximus_scpi_is_in_public_cohort(v_slug);

  -- 2. Bulletin T3 de reference.
  SELECT b.source_url INTO v_url FROM public.scpi_bulletins b
  WHERE b.scpi_slug=v_slug AND b.period=v_period AND b.pdf_sha256=v_sha;
  IF v_url IS NULL THEN RAISE EXCEPTION 'REC227C_NO_T3_BULLETIN_WITH_SHA'; END IF;

  -- 3. Lecture double independante, meme document, meme page, meme valeur.
  SELECT count(*) INTO n
  FROM maximus_agents.scpi_bulletin_replay_documents d
  WHERE d.scpi_slug=v_slug AND d.source_period=v_period
    AND d.pdf_sha256=v_sha AND d.status='extracted'
    AND d.processing_complete IS TRUE AND d.page_count=16
    AND d.field_coverage->>'capitalisation'='verified'
    AND abs((d.result->'metrics'->>'capitalisation')::numeric - v_cap) < 0.000001
    AND d.result->'evidence'->'capitalisation'->>'page'='5'
    AND d.result->'evidence'->'capitalisation'->>'method'='dual_pdf_geometry'
    AND d.result->'evidence'->'capitalisation'->>'value_match'='true'
    AND d.result->'evidence'->'capitalisation'->>'text' LIKE 'Capitalisation | 441 304 564 %'
    AND d.result->'evidence'->'capitalisation'->>'poppler_text' LIKE 'Capitalisation | 441 304 564 %'
    AND d.result->'evidence'->'capitalisation'->'independent_engines'='["MuPDF","Poppler"]'::jsonb;
  IF n<>1 THEN RAISE EXCEPTION 'REC227C_NO_EXACT_DUAL_READER_PROOF %', n; END IF;

  -- 4. Pre-images exactes (etat apres le volet 1 endettement).
  SELECT count(*) INTO n FROM public.scpi_indicators i
  WHERE i.scpi_slug=v_slug AND i.source_period=v_period
    AND i.capitalisation=484.550804 AND i.endettement=35.2
    AND i.prix_souscription IS NULL AND i.capital_type='variable'
    AND i.metric_provenance->'capitalisation'->>'sha256'=v_sha_t2;
  IF n<>1 THEN RAISE EXCEPTION 'REC227C_INDICATORS_PREIMAGE %', n; END IF;

  SELECT count(*) INTO n FROM public.scpi_indicator_history h
  WHERE h.scpi_slug=v_slug AND h.source_period=v_period
    AND h.capitalisation IS NULL AND h.endettement=35.2
    AND h.qa_status='auto_verified_dual_pdf_evidence';
  IF n<>1 THEN RAISE EXCEPTION 'REC227C_HISTORY_PREIMAGE %', n; END IF;

  SELECT count(*) INTO n FROM public.scpi_metric_certifications c
  WHERE c.scpi_slug=v_slug AND c.source_period=v_period AND c.metric='capitalisation'
    AND abs(c.value_numeric - v_cap) < 0.000001 AND c.source_page=5
    AND c.verification_status='review_required_ambiguous_label';
  IF n<>1 THEN RAISE EXCEPTION 'REC227C_CERT_PREIMAGE %', n; END IF;

  SELECT count(*) INTO n FROM public.scpi_bulletins b
  WHERE b.scpi_slug=v_slug AND b.period=v_period AND b.pdf_sha256=v_sha
    AND b.qa_status='auto_verified'
    AND b.extraction_json->>'evidence_version'='2026-09-30-v1-page-proof'
    AND b.extraction_json->'metrics'->'endettement'='40'::jsonb
    AND b.extraction_json->'evidence'->'endettement'->>'page'='6'
    AND b.extraction_json->'evidence'->'endettement'->>'raw_value'='40'
    AND b.extraction_json->'evidence'->'endettement'->>'text'
        LIKE '35,2 % Endettement maximal autoris% : 40 % Taux d%endettement%'
    AND abs((b.extraction_json->'metrics'->>'capitalisation')::numeric - v_cap) < 0.000001;
  IF n<>1 THEN RAISE EXCEPTION 'REC227C_BULLETIN_PREIMAGE %', n; END IF;

  -- 5. Source d'extraction T3 : 40 (plafond) -> 35,2 (taux), meme extrait.
  UPDATE public.scpi_bulletins b
  SET extraction_json = jsonb_set(jsonb_set(b.extraction_json,
        '{metrics,endettement}', to_jsonb(35.2), false),
        '{evidence,endettement}',
        (b.extraction_json->'evidence'->'endettement') || jsonb_build_object(
          'raw_value', 35.2,
          'value_match', true,
          'distance', position('Taux d' in b.extraction_json->'evidence'->'endettement'->>'text')
                      - (position('35,2 %' in b.extraction_json->'evidence'->'endettement'->>'text') + 6),
          'label', 'Taux d''endettement',
          'dual_reader_text', 'Taux d''endettement | 35,2 %',
          'dual_reader_engines', jsonb_build_array('MuPDF','Poppler'),
          'rejected_value', 40,
          'rejected_reason', 'plafond statutaire (Endettement maximal autorise par les statuts)',
          'recovery', 'RECOVERY-227'), false)
  WHERE b.scpi_slug=v_slug AND b.period=v_period AND b.pdf_sha256=v_sha
    AND b.extraction_json->'metrics'->'endettement'='40'::jsonb;
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>1 THEN RAISE EXCEPTION 'REC227C_BULLETIN_WRITES %', n; END IF;

  -- 6. Exception limitee dans le garde live (texte exact, md5 avant/apres).
  SELECT p.prosrc, p.proconfig INTO v_src, v_cfg_before FROM pg_proc p
  WHERE p.oid='public.guard_scpi_indicator_live_quality()'::regprocedure;
  IF md5(v_src)<>v_guard_md5 THEN RAISE EXCEPTION 'REC227C_GUARD_PREIMAGE_CHANGED'; END IF;
  IF (length(v_src)-length(replace(v_src, v_old_line, '')))/length(v_old_line)<>1 THEN
    RAISE EXCEPTION 'REC227C_GUARD_ANCHOR_NOT_UNIQUE';
  END IF;
  v_new_line :=
    '      if (cap_ratio < 0.50 or cap_ratio > 1.50)' || E'\n' ||
    '         -- RECOVERY-227 (#311), decision du proprietaire du 01/12/2026 :' || E'\n' ||
    '         -- exception limitee a PERIAL Grand Paris 2026-T3. Variabilite suspendue,' || E'\n' ||
    '         -- marche secondaire : capitalisation officielle (parts x prix acheteur)' || E'\n' ||
    '         -- sous la valeur de reconstitution.' || E'\n' ||
    '         -- Preuve : SHA ' || v_sha || ', page 5, MuPDF/Poppler.' || E'\n' ||
    '         and not (new.scpi_slug = ''perial-grand-paris''' || E'\n' ||
    '                  and new.source_period = ''2026-T3''' || E'\n' ||
    '                  and new.prix_souscription is null' || E'\n' ||
    '                  and abs(new.capitalisation - 441.304564) < 0.000001' || E'\n' ||
    '                  and coalesce(new.metric_provenance->''capitalisation''->>''sha256'', '''') = ''' || v_sha || '''' || E'\n' ||
    '                  and coalesce(new.metric_provenance->''capitalisation''->>''source_page'', '''') = ''5''' || E'\n' ||
    '                  and coalesce(new.metric_provenance->''capitalisation''->>''verification_method'', '''') = ''dual_pdf_geometry'') then';
  EXECUTE format(
    'CREATE OR REPLACE FUNCTION public.guard_scpi_indicator_live_quality() RETURNS trigger LANGUAGE plpgsql SET search_path = public, extensions, pg_temp AS %L',
    replace(v_src, v_old_line, v_new_line));
  SELECT p.prosrc, p.proconfig INTO v_src, v_cfg_after FROM pg_proc p
  WHERE p.oid='public.guard_scpi_indicator_live_quality()'::regprocedure;
  IF md5(replace(v_src, v_new_line, v_old_line))<>v_guard_md5
     OR v_cfg_after IS DISTINCT FROM v_cfg_before THEN
    RAISE EXCEPTION 'REC227C_GUARD_POSTIMAGE_MISMATCH';
  END IF;

  -- 7. Valeur publiee courante.
  UPDATE public.scpi_indicators i
  SET capitalisation=v_cap,
      metric_provenance = jsonb_set(coalesce(i.metric_provenance,'{}'::jsonb),
        '{capitalisation}', jsonb_build_object(
          'unit','MEUR','sha256',v_sha,'source_url',v_url,'source_page',5,
          'reference_date','2026-09-30','document_period',v_period,
          'definition','reported_metric_parts_x_buyer_price_secondary_market',
          'verification_method','dual_pdf_geometry',
          'independent_engines',jsonb_build_array('MuPDF','Poppler'),
          'owner_page_visual_check','2026-12-01',
          'owner_decision','2026-12-01 option A guard exception',
          'source_status','pending_independent_financial_qa',
          'prior_unproven_value_meur',484.550804,
          'recovery','RECOVERY-227'), true)
  WHERE i.scpi_slug=v_slug AND i.source_period=v_period
    AND i.capitalisation=484.550804;
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>1 THEN RAISE EXCEPTION 'REC227C_INDICATORS_WRITES %', n; END IF;

  -- 8. Historique T3.
  UPDATE public.scpi_indicator_history h
  SET capitalisation=v_cap,
      metric_provenance = jsonb_set(coalesce(h.metric_provenance,'{}'::jsonb),
        '{capitalisation}', jsonb_build_object(
          'unit','MEUR','sha256',v_sha,'source_url',v_url,'source_page',5,
          'reference_date','2026-09-30','document_period',v_period,
          'definition','reported_metric_parts_x_buyer_price_secondary_market',
          'verification_method','dual_pdf_geometry',
          'independent_engines',jsonb_build_array('MuPDF','Poppler'),
          'owner_page_visual_check','2026-12-01',
          'source_status','pending_independent_financial_qa',
          'recovery','RECOVERY-227'), true)
  WHERE h.scpi_slug=v_slug AND h.source_period=v_period
    AND h.capitalisation IS NULL
    AND h.qa_status='auto_verified_dual_pdf_evidence';
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>1 THEN RAISE EXCEPTION 'REC227C_HISTORY_WRITES %', n; END IF;

  -- 9. Certificats (apres les rafraichissements automatiques) : valeurs
  -- prouvees, aucune certification accordee.
  UPDATE public.scpi_metric_certifications c
  SET evidence_text='RECOVERY-227 | bulletin officiel PERIAL Grand Paris 2026-T3, SHA-256 '||v_sha||
        ' | page 5 : Capitalisation 441 304 564 EUR, lecture double MuPDF/Poppler.'||
        ' | Libelle confirme visuellement par le proprietaire le 01/12/2026 :'||
        ' marche secondaire depuis le 02/04/2026, parts en circulation x prix acheteur.'||
        ' | QA financiere independante en attente.',
      verification_status='review_required_independent_financial_qa',
      verification_method='dual_pdf_geometry_owner_page_visual_pending_qa',
      verified_at=now()
  WHERE c.scpi_slug=v_slug AND c.source_period=v_period AND c.metric='capitalisation'
    AND abs(c.value_numeric - v_cap) < 0.000001
    AND c.verification_status NOT ILIKE 'manual_verified%'
    AND c.verification_status NOT ILIKE 'invalid%';
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>1 THEN RAISE EXCEPTION 'REC227C_CERT_CAP_WRITES %', n; END IF;

  UPDATE public.scpi_metric_certifications c
  SET source_page=6,
      evidence_text='RECOVERY-227 | bulletin officiel PERIAL Grand Paris 2026-T3, SHA-256 '||v_sha||
        ' | page 6 : Taux d''endettement 35,2 %, lecture double MuPDF/Poppler.'||
        ' | 40 % = plafond statutaire (Endettement maximal autorise par les statuts), valeur rejetee.'||
        ' | QA financiere independante en attente.',
      verification_status='review_required_independent_financial_qa',
      verification_method='dual_pdf_geometry_current_value_pending_qa',
      verified_at=now()
  WHERE c.scpi_slug=v_slug AND c.source_period=v_period AND c.metric='endettement'
    AND c.value_numeric=35.2
    AND c.verification_status NOT ILIKE 'manual_verified%'
    AND c.verification_status NOT ILIKE 'invalid%';
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>1 THEN RAISE EXCEPTION 'REC227C_CERT_ENDT_WRITES %', n; END IF;

  -- 10. Trace.
  INSERT INTO public.scpi_ingestion_events
    (scpi_slug,status,step,message,source_page_url,bulletin_url,
     source_period,extraction_confidence,metrics_count,ended_at)
  VALUES (v_slug,'completed','recovery227_t3_capitalisation_reconciled',
    'RECOVERY-227 (#311) : capitalisation 484,550804 (non prouvee) -> 441,304564 M EUR (page 5).'||
    ' Bulletin original SHA '||v_sha||', lecture double MuPDF/Poppler,'||
    ' page 5 confirmee visuellement par le proprietaire. Exception limitee du garde live'||
    ' sur decision du proprietaire (option A, 01/12/2026). Source d''extraction T3 endettement'||
    ' corrigee (40 -> 35,2). QA financiere independante non signee.',
    'https://www.perial.com/scpi/perial-grand-paris', v_url, v_period, 0.98, 1, now());

  -- 11. Aucune certification ni ouverture de publication par effet de bord.
  SELECT crash_test_status INTO v_strict_after
  FROM public.scpi_crash_test_strict_v2 WHERE scpi_slug=v_slug;
  v_cohort_after := public.maximus_scpi_is_in_public_cohort(v_slug);
  IF v_strict_after IS DISTINCT FROM v_strict_before
     OR v_cohort_after IS DISTINCT FROM v_cohort_before THEN
    RAISE EXCEPTION 'REC227C_GATE_CHANGED strict % -> %, cohort % -> %',
      v_strict_before, v_strict_after, v_cohort_before, v_cohort_after;
  END IF;

  IF v_dry_run THEN
    SELECT capitalisation, endettement INTO rec_i FROM public.scpi_indicators WHERE scpi_slug=v_slug;
    SELECT capitalisation, endettement INTO rec_h FROM public.scpi_indicator_history
    WHERE scpi_slug=v_slug AND source_period=v_period;
    RAISE EXCEPTION 'REC227C_DRYRUN_OK ind=%/% hist=%/% strict=% cohort=% certs=%',
      rec_i.capitalisation, rec_i.endettement, rec_h.capitalisation, rec_h.endettement,
      v_strict_after, v_cohort_after,
      (SELECT string_agg(metric||'='||value_numeric||'/'||verification_status, '; ' ORDER BY metric)
       FROM public.scpi_metric_certifications
       WHERE scpi_slug=v_slug AND source_period=v_period AND metric IN ('capitalisation','endettement'));
  END IF;
END $rec227cap$;

-- Protection contre un rejeu de la valeur non prouvee (484,55 M EUR) ou d'une
-- capitalisation vide sur 2026-T3. L'invalidation explicite (invalid*) reste
-- possible.
CREATE OR REPLACE FUNCTION scpi_internal.guard_perial_gp_t3_capitalisation_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER
SET search_path TO pg_catalog AS $guard$
BEGIN
  IF TG_TABLE_NAME IN ('scpi_indicators','scpi_indicator_history') THEN
    IF NEW.scpi_slug='perial-grand-paris' AND NEW.source_period='2026-T3'
       AND coalesce(NEW.qa_status,'') NOT LIKE 'invalid%'
       AND (NEW.capitalisation IS NULL OR abs(NEW.capitalisation-441.304564)>0.000001) THEN
      RAISE EXCEPTION 'REC227_STALE_T3_CAP_REPLAY_REJECTED cap %',
        NEW.capitalisation USING ERRCODE='23514';
    END IF;
  ELSIF TG_TABLE_NAME='scpi_metric_certifications' THEN
    IF NEW.scpi_slug='perial-grand-paris' AND NEW.source_period='2026-T3'
       AND NEW.metric='capitalisation'
       AND coalesce(NEW.verification_status,'') NOT LIKE 'invalid%'
       AND (NEW.value_numeric IS NULL OR abs(NEW.value_numeric-441.304564)>0.000001) THEN
      RAISE EXCEPTION 'REC227_STALE_T3_CAP_CERTIFICATE_REPLAY_REJECTED %',
        NEW.value_numeric USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END $guard$;
REVOKE ALL ON FUNCTION scpi_internal.guard_perial_gp_t3_capitalisation_v1() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_recovery227_pgp_t3_cap_current ON public.scpi_indicators;
CREATE TRIGGER trg_recovery227_pgp_t3_cap_current
BEFORE INSERT OR UPDATE OF capitalisation, source_period, qa_status ON public.scpi_indicators
FOR EACH ROW EXECUTE FUNCTION scpi_internal.guard_perial_gp_t3_capitalisation_v1();

DROP TRIGGER IF EXISTS trg_recovery227_pgp_t3_cap_history ON public.scpi_indicator_history;
CREATE TRIGGER trg_recovery227_pgp_t3_cap_history
BEFORE INSERT OR UPDATE OF capitalisation, source_period, qa_status ON public.scpi_indicator_history
FOR EACH ROW EXECUTE FUNCTION scpi_internal.guard_perial_gp_t3_capitalisation_v1();

DROP TRIGGER IF EXISTS trg_recovery227_pgp_t3_cap_certificate ON public.scpi_metric_certifications;
CREATE TRIGGER trg_recovery227_pgp_t3_cap_certificate
BEFORE INSERT OR UPDATE OF value_numeric, verification_status ON public.scpi_metric_certifications
FOR EACH ROW EXECUTE FUNCTION scpi_internal.guard_perial_gp_t3_capitalisation_v1();
