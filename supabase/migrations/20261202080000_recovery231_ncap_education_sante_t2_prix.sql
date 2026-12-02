-- RECOVERY-231 (#311) : NCap Education Sante 2026-T2, prix de souscription.
--
-- Constat du 02/12/2026 : le bulletin T2 (SHA-256 69f26393...) porte dans
-- extraction_json.metrics.prix_souscription la valeur 2,26, sans preuve de champ.
-- Le certificat T2 en derive (2,26, source_verified_no_field_evidence). La valeur
-- affichee (indicateur courant et historique T2) est deja 202 EUR.
-- Preuves concordantes :
--   1. lecture double MuPDF/Poppler du meme PDF, page 3 : "Prix de la part | 202 EUR",
--      identite et periode verifiees (scpi_bulletin_replay_documents) ;
--   2. indicateur courant et historique T2 verifies manuellement a 202.
-- 2,26 n'est pas un prix de part : valeur mal extraite.
--
-- Le bulletin est en manual_verified_current_lineage : la protection
-- protect_manual_verified_scpi_bulletin interdit au pipeline automatique (run_id edge-%)
-- de modifier ses metriques. Cette correction manuelle prouvee s'identifie donc par son
-- propre run_id (recovery231-...) et conserve l'ancien run_id. La protection reste
-- active pour tout passage futur du pipeline.
--
-- Aucun garde modifie, aucune certification accordee, valeur affichee inchangee.
-- Crash test strict et cohorte publique verifies inchanges en fin de bloc.

DO $rec231$
DECLARE
  v_dry_run boolean := false;
  v_slug text := 'ncap-education-sante';
  v_period text := '2026-T2';
  v_sha text := '69f2639372a6bf601e3de42718ed29a7a1c4b321e72a052f674a21bb8deab855';
  v_price numeric := 202;
  v_run text := 'recovery231-manual-dual-proof-2026-12-02';
  v_url text;
  v_prev_run text;
  v_strict_before text;
  v_strict_after text;
  v_cohort_before boolean;
  v_cohort_after boolean;
  n integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('maximus:RECOVERY-231:ncap-education-sante:t2'));
  IF (SELECT count(*) FROM maximus_agents.scpi_universe WHERE lifecycle='existing')<>69
     OR (SELECT count(*) FROM public.scpi_crash_test_strict_v2)<>69 THEN
    RAISE EXCEPTION 'REC231_COHORT_DRIFT';
  END IF;
  SELECT crash_test_status INTO v_strict_before FROM public.scpi_crash_test_strict_v2 WHERE scpi_slug=v_slug;
  v_cohort_before := public.maximus_scpi_is_in_public_cohort(v_slug);

  -- Preuve 1 : lecture double, meme document, meme page.
  SELECT count(*) INTO n FROM maximus_agents.scpi_bulletin_replay_documents d
  WHERE d.scpi_slug=v_slug AND d.source_period=v_period AND d.pdf_sha256=v_sha
    AND d.status='extracted' AND d.result->>'identity_verified'='true' AND d.result->>'period_verified'='true'
    AND (d.result->'metrics'->>'prix_souscription')::numeric=v_price
    AND d.result->'evidence'->'prix_souscription'->>'page'='3'
    AND d.result->'evidence'->'prix_souscription'->>'text'='Prix de la part | 202 €'
    AND d.result->'evidence'->'prix_souscription'->>'poppler_text'='Prix de la part | 202 €'
    AND d.result->'evidence'->'prix_souscription'->>'reference_date'='2026-06-30'
    AND d.result->'evidence'->'prix_souscription'->'independent_engines'='["MuPDF","Poppler"]'::jsonb;
  IF n<>1 THEN RAISE EXCEPTION 'REC231_NO_DUAL_READER_PROOF %', n; END IF;

  -- Preuve 2 : valeurs affichees deja verifiees a 202.
  SELECT count(*) INTO n FROM public.scpi_indicators i
  WHERE i.scpi_slug=v_slug AND i.source_period=v_period AND i.prix_souscription=v_price;
  IF n<>1 THEN RAISE EXCEPTION 'REC231_INDICATOR_NOT_202 %', n; END IF;
  SELECT count(*) INTO n FROM public.scpi_indicator_history h
  WHERE h.scpi_slug=v_slug AND h.source_period=v_period AND h.prix_souscription=v_price;
  IF n<>1 THEN RAISE EXCEPTION 'REC231_HISTORY_NOT_202 %', n; END IF;

  -- Pre-images exactes.
  SELECT b.source_url, b.run_id INTO v_url, v_prev_run FROM public.scpi_bulletins b
  WHERE b.scpi_slug=v_slug AND b.period=v_period AND b.pdf_sha256=v_sha
    AND b.qa_status='manual_verified_current_lineage'
    AND b.run_id LIKE 'edge-%'
    AND b.extraction_json->'metrics'->'prix_souscription'='2.26'::jsonb;
  IF v_url IS NULL THEN RAISE EXCEPTION 'REC231_BULLETIN_PREIMAGE'; END IF;
  SELECT count(*) INTO n FROM public.scpi_metric_certifications c
  WHERE c.scpi_slug=v_slug AND c.source_period=v_period AND c.metric='prix_souscription'
    AND c.value_numeric=2.26 AND c.verification_status='source_verified_no_field_evidence';
  IF n<>1 THEN RAISE EXCEPTION 'REC231_CERT_PREIMAGE %', n; END IF;

  -- Source d'extraction : prix de part prouve, preuve de champ ajoutee, ancien run conserve.
  UPDATE public.scpi_bulletins b
  SET run_id = v_run,
      extraction_json = jsonb_set(jsonb_set(jsonb_set(b.extraction_json,
        '{metrics,prix_souscription}', to_jsonb(v_price), false),
        '{evidence}', coalesce(b.extraction_json->'evidence','{}'::jsonb) || jsonb_build_object(
          'prix_souscription', jsonb_build_object(
            'page',3,'unit','EUR_PER_PART','value',v_price,
            'text','Prix de la part | 202 €','poppler_text','Prix de la part | 202 €',
            'method','dual_pdf_geometry','association','adjacent_caption','value_match',true,
            'definition','reported_metric','reference_date','2026-06-30',
            'independent_engines',jsonb_build_array('MuPDF','Poppler'),
            'rejected_value',2.26,'rejected_reason','valeur mal extraite : pas un prix de part',
            'recovery','RECOVERY-231')), true),
        '{recovery231}', jsonb_build_object('previous_run_id', v_prev_run, 'previous_prix_souscription', 2.26), true)
  WHERE b.scpi_slug=v_slug AND b.period=v_period AND b.pdf_sha256=v_sha
    AND b.extraction_json->'metrics'->'prix_souscription'='2.26'::jsonb;
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>1 THEN RAISE EXCEPTION 'REC231_BULLETIN_WRITES %', n; END IF;
  -- La protection renverrait l'ancienne ligne en silence : verifier l'ecriture effective.
  SELECT count(*) INTO n FROM public.scpi_bulletins b
  WHERE b.scpi_slug=v_slug AND b.period=v_period AND b.pdf_sha256=v_sha AND b.run_id=v_run
    AND b.qa_status='manual_verified_current_lineage'
    AND (b.extraction_json->'metrics'->>'prix_souscription')::numeric=v_price;
  IF n<>1 THEN RAISE EXCEPTION 'REC231_BULLETIN_NOT_PERSISTED %', n; END IF;

  UPDATE public.scpi_metric_certifications c
  SET value_numeric=v_price,
      source_url=v_url,
      source_page=3,
      evidence_text='RECOVERY-231 | bulletin officiel NCap Education Sante 2026-T2, SHA-256 '||v_sha||
        ' | page 3 : "Prix de la part | 202 EUR" (lecture double MuPDF/Poppler, au 30/06/2026).'||
        ' 2,26 rejete : valeur mal extraite. | QA financiere independante en attente.',
      verification_status='review_required_independent_financial_qa',
      verification_method='dual_pdf_geometry_pending_qa',
      verified_at=now()
  WHERE c.scpi_slug=v_slug AND c.source_period=v_period AND c.metric='prix_souscription'
    AND c.value_numeric IN (2.26, v_price)
    AND c.verification_status NOT ILIKE 'manual_verified%'
    AND c.verification_status NOT ILIKE 'invalid%';
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>1 THEN RAISE EXCEPTION 'REC231_CERT_WRITES %', n; END IF;

  INSERT INTO public.scpi_ingestion_events
    (scpi_slug,status,step,message,source_page_url,bulletin_url,
     source_period,extraction_confidence,metrics_count,ended_at)
  VALUES (v_slug,'completed','recovery231_t2_prix_souscription',
    'RECOVERY-231 (#311) : prix de souscription T2 2,26 (mal extrait) -> 202 EUR dans le bulletin et le'||
    ' certificat (lecture double p.3, concordante avec l''indicateur verifie). Valeur affichee inchangee.',
    'https://www.normacapital.fr', v_url, v_period, 0.98, 1, now());

  SELECT crash_test_status INTO v_strict_after FROM public.scpi_crash_test_strict_v2 WHERE scpi_slug=v_slug;
  v_cohort_after := public.maximus_scpi_is_in_public_cohort(v_slug);
  IF v_strict_after IS DISTINCT FROM v_strict_before OR v_cohort_after IS DISTINCT FROM v_cohort_before THEN
    RAISE EXCEPTION 'REC231_GATE_CHANGED strict % -> %, cohort % -> %',
      v_strict_before, v_strict_after, v_cohort_before, v_cohort_after;
  END IF;

  IF v_dry_run THEN
    RAISE EXCEPTION 'REC231_DRYRUN_OK bulletin=% cert=% ind=% strict=% cohort=%',
      (SELECT extraction_json->'metrics'->>'prix_souscription' FROM public.scpi_bulletins
        WHERE scpi_slug=v_slug AND period=v_period AND pdf_sha256=v_sha),
      (SELECT value_numeric||'/'||verification_status FROM public.scpi_metric_certifications
        WHERE scpi_slug=v_slug AND source_period=v_period AND metric='prix_souscription'),
      (SELECT prix_souscription FROM public.scpi_indicators WHERE scpi_slug=v_slug),
      v_strict_after, v_cohort_after;
  END IF;
END $rec231$;

-- Protection contre un rejeu de 2,26 comme prix de souscription T2.
CREATE OR REPLACE FUNCTION scpi_internal.guard_ncap_es_t2_prix_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER
SET search_path TO pg_catalog AS $guard$
BEGIN
  IF NEW.scpi_slug='ncap-education-sante' AND NEW.source_period='2026-T2' AND NEW.metric='prix_souscription'
     AND coalesce(NEW.verification_status,'') NOT LIKE 'invalid%'
     AND NEW.value_numeric IS NOT NULL AND abs(NEW.value_numeric-2.26)<0.0001 THEN
    RAISE EXCEPTION 'REC231_PRIX_MISREAD_CERTIFICATE_REPLAY_REJECTED %', NEW.value_numeric USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $guard$;
REVOKE ALL ON FUNCTION scpi_internal.guard_ncap_es_t2_prix_v1() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_recovery231_ncap_es_prix_certificate ON public.scpi_metric_certifications;
CREATE TRIGGER trg_recovery231_ncap_es_prix_certificate
BEFORE INSERT OR UPDATE OF value_numeric, verification_status ON public.scpi_metric_certifications
FOR EACH ROW EXECUTE FUNCTION scpi_internal.guard_ncap_es_t2_prix_v1();
