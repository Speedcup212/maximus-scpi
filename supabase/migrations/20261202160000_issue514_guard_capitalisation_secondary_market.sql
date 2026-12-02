-- #514 (02/12/2026) : reference marche secondaire prouve pour le ratio de capitalisation des
-- SCPI a souscription fermee. Decision prise sur delegation explicite du proprietaire.
-- Bande 0,50-1,50 inchangee ; sans prix secondaire prouve (SHA-256, page, dual_pdf_geometry),
-- la reference historique s'applique et le controle reste bloquant. Exception PGP T3 conservee.
-- Preimage du garde : md5 7c1a4459d27c4dbd1c271c1b659aa9e5 ; apres : b61510897375b3b699cc484eac15a510.
-- Tests integres (6 cas + 69 lignes reelles acceptees). Dry-run PASS avant application.
-- Rollback : reappliquer la definition de preimage (supabase/migrations/20261201213000_recovery227_perial_grand_paris_t3_capitalisation.sql).

DO $rec514$
DECLARE
  v_dry_run boolean := false;
  v_def text;
  v_new text;
  v_anchor text := 'ref_price := coalesce(new.prix_souscription, new.prix_retrait, new.prix_reconstitution, new.valeur_realisation);';
  v_repl text := $repl$-- #514 (decision du 02/12/2026, delegation du proprietaire) : pour une SCPI dont la
    -- souscription est fermee (preuve RECOVERY-200 frais_souscription.value_state = not_applicable),
    -- la reference du ratio est le prix d'execution du marche secondaire, prouve par lecture
    -- double (SHA-256, page, dual_pdf_geometry). Bande 0,50-1,50 inchangee ; sans preuve, la
    -- reference historique s'applique et le controle reste bloquant.
    if coalesce(new.metric_provenance->'frais_souscription'->>'value_state', '') = 'not_applicable'
       and new.prix_souscription is null
       and coalesce(new.metric_provenance->'capitalisation'->>'secondary_market_price', '') ~ '^[0-9]+(\.[0-9]+)?$'
       and (new.metric_provenance->'capitalisation'->>'secondary_market_price')::numeric > 0
       and coalesce(new.metric_provenance->'capitalisation'->>'sha256', '') ~ '^[0-9a-f]{64}$'
       and coalesce(new.metric_provenance->'capitalisation'->>'source_page', '') ~ '^[1-9][0-9]*$'
       and coalesce(new.metric_provenance->'capitalisation'->>'verification_method', '') = 'dual_pdf_geometry' then
      ref_price := (new.metric_provenance->'capitalisation'->>'secondary_market_price')::numeric;
    else
      ref_price := coalesce(new.prix_souscription, new.prix_retrait, new.prix_reconstitution, new.valeur_realisation);
    end if;$repl$;
  v_err text;
  v_prov jsonb;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('maximus:514:guard-capitalisation'));
  v_def := pg_get_functiondef('public.guard_scpi_indicator_live_quality()'::regprocedure);
  IF md5(v_def) <> '7c1a4459d27c4dbd1c271c1b659aa9e5' THEN
    RAISE EXCEPTION 'REC514_GUARD_PREIMAGE_CHANGED %', md5(v_def);
  END IF;
  IF (length(v_def) - length(replace(v_def, v_anchor, ''))) / length(v_anchor) <> 1 THEN
    RAISE EXCEPTION 'REC514_ANCHOR_NOT_UNIQUE';
  END IF;
  v_new := replace(v_def, v_anchor, v_repl);
  EXECUTE v_new;
  IF position('#514' in pg_get_functiondef('public.guard_scpi_indicator_live_quality()'::regprocedure)) = 0 THEN
    RAISE EXCEPTION 'REC514_NOT_INSTALLED';
  END IF;

  -- Tests sur table temporaire portant uniquement ce garde.
  CREATE TEMP TABLE rec514_t (LIKE public.scpi_indicators INCLUDING DEFAULTS) ON COMMIT DROP;
  CREATE TRIGGER rec514_guard BEFORE INSERT OR UPDATE ON rec514_t
    FOR EACH ROW EXECUTE FUNCTION public.guard_scpi_indicator_live_quality();
  v_prov := jsonb_build_object(
    'frais_souscription', jsonb_build_object('value_state','not_applicable'),
    'capitalisation', jsonb_build_object('secondary_market_price', 200, 'sha256', repeat('a',64),
      'source_page', '5', 'verification_method', 'dual_pdf_geometry'));

  -- T1 : fermee + prix secondaire prouve, capitalisation = parts x 200 (reconstitution 400) -> accepte.
  INSERT INTO rec514_t (scpi_slug, source_period, source_type, capital_type, capitalisation, nombre_parts, prix_reconstitution, metric_provenance)
  VALUES ('t1-closed-proven', '2026-T4', 'manual', 'variable', 200, 1000000, 400, v_prov);

  -- T2 : fermee sans preuve de prix secondaire -> bloque (reference reconstitution, ratio 0,375).
  BEGIN
    INSERT INTO rec514_t (scpi_slug, source_period, source_type, capital_type, capitalisation, nombre_parts, prix_reconstitution, metric_provenance)
    VALUES ('t2-closed-unproven', '2026-T4', 'manual', 'variable', 150, 1000000, 400,
            jsonb_build_object('frais_souscription', jsonb_build_object('value_state','not_applicable')));
    RAISE EXCEPTION 'REC514_T2_SHOULD_BLOCK';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS v_err = MESSAGE_TEXT;
    IF position('capitalisation incoh' in v_err) = 0 THEN RAISE EXCEPTION 'REC514_T2_WRONG_BLOCK %', v_err; END IF;
  END;

  -- T3 : preuve presente mais SCPI non fermee -> regle generique non appliquee -> bloque.
  BEGIN
    INSERT INTO rec514_t (scpi_slug, source_period, source_type, capital_type, capitalisation, nombre_parts, prix_reconstitution, metric_provenance)
    VALUES ('t3-open-proven', '2026-T4', 'manual', 'variable', 150, 1000000, 400,
            jsonb_build_object('capitalisation', v_prov->'capitalisation'));
    RAISE EXCEPTION 'REC514_T3_SHOULD_BLOCK';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  -- T4 : preuve sans methode double lecture -> bloque.
  BEGIN
    INSERT INTO rec514_t (scpi_slug, source_period, source_type, capital_type, capitalisation, nombre_parts, prix_reconstitution, metric_provenance)
    VALUES ('t4-weak-proof', '2026-T4', 'manual', 'variable', 150, 1000000, 400,
            jsonb_set(v_prov, '{capitalisation,verification_method}', '"pdf_page_text_match"'));
    RAISE EXCEPTION 'REC514_T4_SHOULD_BLOCK';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  -- T5 : prix secondaire prouve mais capitalisation incoherente avec lui (ratio 2,5) -> bloque.
  BEGIN
    INSERT INTO rec514_t (scpi_slug, source_period, source_type, capital_type, capitalisation, nombre_parts, prix_reconstitution, metric_provenance)
    VALUES ('t5-proven-inconsistent', '2026-T4', 'manual', 'variable', 500, 1000000, 400, v_prov);
    RAISE EXCEPTION 'REC514_T5_SHOULD_BLOCK';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  -- T6 : SCPI ouverte classique coherente (prix 200, cap 200) -> accepte (non-regression).
  INSERT INTO rec514_t (scpi_slug, source_period, source_type, capital_type, capitalisation, nombre_parts, prix_souscription, metric_provenance)
  VALUES ('t6-open-ok', '2026-T4', 'manual', 'variable', 200, 1000000, 200, '{}'::jsonb);

  -- Non-regression sur les 69 lignes reelles : le garde reecrit accepte l'etat courant.
  INSERT INTO rec514_t SELECT * FROM public.scpi_indicators;

  IF v_dry_run THEN
    RAISE EXCEPTION 'REC514_DRYRUN_OK tests=6 live_rows=%', (SELECT count(*) FROM rec514_t WHERE scpi_slug NOT LIKE 't_-%');
  END IF;
END $rec514$;
