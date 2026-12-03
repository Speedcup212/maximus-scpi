-- #122 SCPI_PUBLICATION_LAG (03/12/2026) — deux blocages de collecte des bulletins T3.
--
-- 1. Six SCPI gardent comme « page de découverte » le PDF de leur bulletin T1/T2. Le
--    collecteur repartait de ce PDF à chaque passage et ne retrouvait pas le T3.
--    La découverte repart de la page HTML du connecteur (ou de la page officielle).
--    Le code du collecteur ne mémorise plus de PDF à cet endroit (même ticket).
-- 2. Le bulletin T3 2026 de Novapierre 1 (URL « BTI-T3-2026-Novapierre-1.pdf ») avait été
--    rangé sous novapierre-residentiel puis marqué invalid_wrong_scpi_document. Sa ligne
--    garde l'empreinte SHA-256 unique : Novapierre 1 ne peut plus jamais l'enregistrer
--    (PDF_SHA256_PERIOD_OR_PRODUCT_COLLISION, 7 erreurs). La ligne mal attribuée est
--    archivée intégralement dans scpi_ingestion_events puis supprimée.
--
-- Aucune valeur financière, certification, ligne live ou ligne d'historique n'est modifiée.
-- Les SCPI concernées repassent par toutes les portes existantes (hôte émetteur, identité
-- pages 1-2, période, SHA-256, preuve page, promotion certifiée).
--
-- Rollback :
--   1. update public.scpi_source_registry set discovered_page_url = <valeur d'origine>
--      (valeurs d'origine archivées dans scpi_ingestion_events, step issue122_discovery_seed_reset) ;
--   2. réinsérer la ligne archivée (step issue122_misattributed_bulletin_released, message = ligne JSON).

do $issue122$
declare
  r record;
  n integer;
  v_row jsonb;
begin
  perform pg_advisory_xact_lock(hashtext('maximus:issue122:discovery'));
  if (select count(*) filter (where crash_test_status = 'PASS_100') from public.scpi_crash_test_strict_v2) <> 69 then
    raise exception 'ISSUE122_COHORT_DRIFT';
  end if;

  -- 1. Graines de découverte périmées (PDF d'un trimestre antérieur au T3 2026).
  for r in
    select g.scpi_slug, g.discovered_page_url as old_url,
           case when c.discovery_url is not null and c.discovery_url !~* '\.pdf($|[/?#])'
                then c.discovery_url else g.official_scpi_page_url end as new_url
    from public.scpi_source_registry g
    join public.scpi_source_connectors c using (scpi_slug)
    where g.scpi_slug in ('activimmo','aestiam-agora','altixia-cadence-12','coeur-de-region',
                          'esg-pierre-capital','patrimmo-croissance-impact')
      and g.ingestion_driver = 'generic' and g.automation_enabled
      and g.discovered_page_url ~* '\.pdf($|[/?#])'
      and g.last_document_period < '2026-T3'
  loop
    if r.new_url is null or r.new_url ~* '\.pdf($|[/?#])' then
      raise exception 'ISSUE122_NO_HTML_DISCOVERY_PAGE %', r.scpi_slug;
    end if;
    insert into public.scpi_ingestion_events
      (scpi_slug, status, step, message, source_page_url, ended_at)
    values (r.scpi_slug, 'completed', 'issue122_discovery_seed_reset',
      'Ancienne page de découverte (PDF périmé) : ' || r.old_url, r.new_url, now());
    update public.scpi_source_registry
      set discovered_page_url = r.new_url, next_check_at = now(), updated_at = now()
    where scpi_slug = r.scpi_slug;
  end loop;

  -- 2. Bulletin T3 de Novapierre 1 rangé par erreur sous novapierre-residentiel.
  select to_jsonb(b.*) into v_row
  from public.scpi_bulletins b
  where b.scpi_slug = 'novapierre-residentiel' and b.period = '2026-T3'
    and b.qa_status = 'invalid_wrong_scpi_document'
    and b.pdf_sha256 = 'e421b3128173c23c26998c0975087c6c202d3b17d7e20cf1e8c7ba9a958e7042'
    and b.source_url = 'https://paref-gestion.com/wp-content/uploads/2026/10/fbc6e38d-220a-46d2-b471-c7be98cb7d5c-BTI-T3-2026-Novapierre-1.pdf';
  if v_row is null then
    raise exception 'ISSUE122_NOVAPIERRE_PREIMAGE_MISMATCH';
  end if;
  if exists (select 1 from public.scpi_metric_certifications where bulletin_id = (v_row->>'id')::uuid)
     or exists (select 1 from public.scpi_indicators where bulletin_id = (v_row->>'id')::uuid) then
    raise exception 'ISSUE122_NOVAPIERRE_ROW_REFERENCED';
  end if;

  insert into public.scpi_ingestion_events
    (scpi_slug, status, step, message, bulletin_url, source_period, ended_at)
  values ('novapierre-residentiel', 'completed', 'issue122_misattributed_bulletin_released',
    v_row::text, v_row->>'source_url', '2026-T3', now());
  delete from public.scpi_bulletins where id = (v_row->>'id')::uuid;
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'ISSUE122_DELETE_NOT_ONE %', n; end if;

  update public.scpi_source_registry
    set error_count = 0, last_error = null, next_check_at = now(), updated_at = now()
  where scpi_slug = 'novapierre-1'
    and last_error like 'PDF_SHA256_PERIOD_OR_PRODUCT_COLLISION%';

  if (select count(*) filter (where crash_test_status = 'PASS_100') from public.scpi_crash_test_strict_v2) <> 69 then
    raise exception 'ISSUE122_COHORT_DRIFT_AFTER';
  end if;
end
$issue122$;
