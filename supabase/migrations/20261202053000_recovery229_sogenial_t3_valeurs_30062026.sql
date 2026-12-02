-- RECOVERY-229 (#311) : Coeur d'Europe et Coeur de Ville, valeurs par part
-- au 30/06/2026.
--
-- Constat du 02/12/2026 : l'indicateur courant et l'historique 2026-T3 portent
-- encore les valeurs au 31/12/2025 (provenance : bulletin T2). Le bulletin T3
-- publie les valeurs au 30/06/2026, deja presentes dans le certificat T3 et
-- dans l'extraction du bulletin T3 :
--   Coeur d'Europe : realisation 180,78 -> 181,19 ; reconstitution 219,47 -> 220,40
--   Coeur de Ville : realisation 178,63 -> 175,98 ; reconstitution 224,28 -> 222,47
--
-- Preuves exigees avant toute ecriture :
--  * bulletin T3 officiel (SHA enregistre dans scpi_bulletins), page 5 :
--    "Valeur de realisation X Valeur de reconstitution Y Au 30/06/2026" ;
--  * reconstitution : lecture double MuPDF/Poppler, page 3, meme valeur ;
--  * certificats T3 deja a ces valeurs.
--
-- Aucun garde modifie, aucune certification accordee. Crash test strict et
-- cohorte publique inchanges (verifie en fin de bloc).

DO $rec229$
DECLARE
  v_dry_run boolean := false;
  r record;
  v_url text;
  v_sha text;
  v_strict_before text;
  v_strict_after text;
  v_cohort_before boolean;
  v_cohort_after boolean;
  n integer;
  v_report text := '';
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('maximus:RECOVERY-229:sogenial:t3'));
  IF (SELECT count(*) FROM maximus_agents.scpi_universe WHERE lifecycle='existing')<>69
     OR (SELECT count(*) FROM public.scpi_crash_test_strict_v2)<>69 THEN
    RAISE EXCEPTION 'REC229_COHORT_DRIFT';
  END IF;

  FOR r IN SELECT * FROM (VALUES
      ('coeur-d-europe', 180.78::numeric, 219.47::numeric, 181.19::numeric, 220.40::numeric, '181,19', '220,40'),
      ('coeur-de-ville', 178.63::numeric, 224.28::numeric, 175.98::numeric, 222.47::numeric, '175,98', '222,47')
    ) AS t(slug, old_vr, old_vrc, new_vr, new_vrc, vr_txt, vrc_txt)
  LOOP
    SELECT crash_test_status INTO v_strict_before FROM public.scpi_crash_test_strict_v2 WHERE scpi_slug=r.slug;
    v_cohort_before := public.maximus_scpi_is_in_public_cohort(r.slug);

    -- Bulletin T3 et preuve de page 5 (les deux valeurs, datees du 30/06/2026).
    SELECT b.source_url, b.pdf_sha256 INTO v_url, v_sha FROM public.scpi_bulletins b
    WHERE b.scpi_slug=r.slug AND b.period='2026-T3'
      AND b.pdf_sha256 ~ '^[a-f0-9]{64}$'
      AND (b.extraction_json->'metrics'->>'valeur_realisation')::numeric=r.new_vr
      AND (b.extraction_json->'metrics'->>'prix_reconstitution')::numeric=r.new_vrc
      AND b.extraction_json->'evidence'->'valeur_realisation'->>'page'='5'
      AND b.extraction_json->'evidence'->'valeur_realisation'->>'text'
          LIKE '%Valeur de réalisation '||r.vr_txt||' € Valeur de reconstitution '||r.vrc_txt||' € Au 30/06/2026%';
    IF v_url IS NULL THEN RAISE EXCEPTION 'REC229_NO_PAGE5_PROOF %', r.slug; END IF;

    -- Lecture double de la reconstitution, meme document.
    SELECT count(*) INTO n FROM maximus_agents.scpi_bulletin_replay_documents d
    WHERE d.scpi_slug=r.slug AND d.source_period='2026-T3' AND d.pdf_sha256=v_sha
      AND d.status='extracted' AND d.result->>'identity_verified'='true' AND d.result->>'period_verified'='true'
      AND (d.result->'metrics'->>'prix_reconstitution')::numeric=r.new_vrc
      AND d.result->'evidence'->'prix_reconstitution'->>'method'='dual_pdf_geometry'
      AND d.result->'evidence'->'prix_reconstitution'->>'reference_date'='2026-06-30'
      AND d.result->'evidence'->'prix_reconstitution'->'independent_engines'='["MuPDF","Poppler"]'::jsonb;
    IF n<1 THEN RAISE EXCEPTION 'REC229_NO_DUAL_READER_VRC %', r.slug; END IF;

    -- Certificats T3 deja alignes.
    SELECT count(*) INTO n FROM public.scpi_metric_certifications c
    WHERE c.scpi_slug=r.slug AND c.source_period='2026-T3'
      AND ((c.metric='valeur_realisation' AND c.value_numeric=r.new_vr)
        OR (c.metric='prix_reconstitution' AND c.value_numeric=r.new_vrc));
    IF n<>2 THEN RAISE EXCEPTION 'REC229_CERTS_NOT_ALIGNED % %', r.slug, n; END IF;

    -- Pre-images.
    SELECT count(*) INTO n FROM public.scpi_indicators i
    WHERE i.scpi_slug=r.slug AND i.source_period='2026-T3'
      AND i.valeur_realisation=r.old_vr AND i.prix_reconstitution=r.old_vrc;
    IF n<>1 THEN RAISE EXCEPTION 'REC229_INDICATORS_PREIMAGE %', r.slug; END IF;

    UPDATE public.scpi_indicators i
    SET valeur_realisation=r.new_vr, prix_reconstitution=r.new_vrc,
        metric_provenance = jsonb_set(jsonb_set(coalesce(i.metric_provenance,'{}'::jsonb),
          '{valeur_realisation}', jsonb_build_object(
            'unit','EUR_PER_PART','sha256',v_sha,'source_url',v_url,'source_page',5,
            'reference_date','2026-06-30','document_period','2026-T3',
            'definition','reported_metric','prior_value',r.old_vr,'prior_reference_date','2025-12-31',
            'recovery','RECOVERY-229'), true),
          '{prix_reconstitution}', jsonb_build_object(
            'unit','EUR_PER_PART','sha256',v_sha,'source_url',v_url,'source_page',3,
            'reference_date','2026-06-30','document_period','2026-T3',
            'definition','reported_metric','verification_method','dual_pdf_geometry',
            'independent_engines',jsonb_build_array('MuPDF','Poppler'),
            'prior_value',r.old_vrc,'prior_reference_date','2025-12-31',
            'recovery','RECOVERY-229'), true)
    WHERE i.scpi_slug=r.slug AND i.source_period='2026-T3'
      AND i.valeur_realisation=r.old_vr AND i.prix_reconstitution=r.old_vrc;
    GET DIAGNOSTICS n=ROW_COUNT;
    IF n<>1 THEN RAISE EXCEPTION 'REC229_INDICATORS_WRITES %', r.slug; END IF;

    UPDATE public.scpi_indicator_history h
    SET valeur_realisation=r.new_vr, prix_reconstitution=r.new_vrc
    WHERE h.scpi_slug=r.slug AND h.source_period='2026-T3'
      AND h.valeur_realisation IN (r.old_vr, r.new_vr) AND h.prix_reconstitution IN (r.old_vrc, r.new_vrc);
    GET DIAGNOSTICS n=ROW_COUNT;
    IF n<>1 THEN RAISE EXCEPTION 'REC229_HISTORY_WRITES %', r.slug; END IF;

    INSERT INTO public.scpi_ingestion_events
      (scpi_slug,status,step,message,source_page_url,bulletin_url,
       source_period,extraction_confidence,metrics_count,ended_at)
    VALUES (r.slug,'completed','recovery229_t3_values_30062026',
      'RECOVERY-229 (#311) : valeurs au 30/06/2026 du bulletin T3 (p.5, reconstitution en lecture double p.3) :'||
      ' realisation '||r.old_vr||' -> '||r.new_vr||', reconstitution '||r.old_vrc||' -> '||r.new_vrc||'.',
      'https://www.sogenial.fr', v_url, '2026-T3', 0.98, 2, now());

    SELECT crash_test_status INTO v_strict_after FROM public.scpi_crash_test_strict_v2 WHERE scpi_slug=r.slug;
    v_cohort_after := public.maximus_scpi_is_in_public_cohort(r.slug);
    IF v_strict_after IS DISTINCT FROM v_strict_before OR v_cohort_after IS DISTINCT FROM v_cohort_before THEN
      RAISE EXCEPTION 'REC229_GATE_CHANGED % strict % -> %, cohort % -> %',
        r.slug, v_strict_before, v_strict_after, v_cohort_before, v_cohort_after;
    END IF;
    v_report := v_report || r.slug || ' ok strict=' || v_strict_after || ' cohort=' || v_cohort_after || '; ';
  END LOOP;

  IF v_dry_run THEN RAISE EXCEPTION 'REC229_DRYRUN_OK %', v_report; END IF;
END $rec229$;
