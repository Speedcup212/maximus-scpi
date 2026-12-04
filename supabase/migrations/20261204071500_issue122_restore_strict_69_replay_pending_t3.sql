-- #122 (04/12/2026, appliquée en production à 07:33 UTC, rétablissement urgent ; variante sans suppression)
-- Crash test strict à 61/69 au matin du 04/12, avant l'application de #524. Deux causes :
--
-- 1. Le rejeu programmé « All SCPI bulletins - complete archive replay » du 03/12 (13:48 UTC) a lu les
--    bulletins T3 collectés le 03/12 et a créé, via public.scpi_bulletin_replay_record, 6 lignes
--    d'historique T3 partielles SANS TOF (qa auto_partial_review, confiance 0,98) pour des trimestres
--    non publiés (live T2). Le crash test les compte -> missing_tof = 1.
--    Traitement : archivage intégral dans public.scpi_history_quarantine (procédure du 14/10 et du 10/11),
--    puis exclusion SANS suppression : qa_status = invalid_withheld_pending_quarter_no_tof (le crash test
--    ignore les lignes invalid%). Ligne conservée. À la publication du trimestre, capture_scpi_indicator_history
--    réécrit qa_status (ON CONFLICT) ; exception : source_type official_bulletin_extended, non capturé ->
--    réactivation à vérifier lors de la promotion. Bulletins, preuves et certifications intacts.
-- 2. Le collecteur planifié du 03/12 après-midi a dégradé le registre d'epsicap-nano (même trimestre)
--    et fait avancer ncap-continent à un T3 partiel. Registre remis à l'état antérieur (valeurs archivées).
--    À partir de #524, ces deux écritures sont neutralisées par le garde-fou du registre.
--
-- Aucune donnée financière publiée, certification, ligne live ou critère du crash test n'est modifié.
-- Rollback : update scpi_indicator_history set qa_status='auto_partial_review' where qa_status='invalid_withheld_pending_quarter_no_tof' ;
--            remettre les valeurs de registre archivées (step issue122_registry_restored_pre_t3_staging).
do $r122c$
declare
  v_ids uuid[] := array['7a7d2e95-23df-40ab-b8c0-a2cc5b78d578','69c3ca1d-8388-4d3c-a000-6196eadcd4ba',
    'f88c55b6-4c33-4f54-88f8-5ff1782a62bf','9fa89b89-9f53-443c-8ea2-240c6170c659',
    'd2b3a57c-bf4f-49be-a480-9b38f3727be6','1767c152-f97b-43c8-bc62-af4e1a9a7b2b']::uuid[];
  n integer; v jsonb;
begin
  perform pg_advisory_xact_lock(hashtext('maximus:issue122:restore69c'));

  select count(*) into n from public.scpi_indicator_history h
  where h.id = any(v_ids) and h.source_period='2026-T3' and h.tof is null
    and h.qa_status='auto_partial_review' and h.source_type='official_bulletin_historical'
    and exists (select 1 from public.scpi_indicators i where i.scpi_slug=h.scpi_slug and i.source_period='2026-T2');
  if n <> 6 then raise exception 'R122C_HISTORY_PREIMAGE %', n; end if;

  insert into public.scpi_history_quarantine (scpi_slug, source_table, original_row, reason, quarantined_at)
  select h.scpi_slug, 'scpi_indicator_history', to_jsonb(h),
    'ISSUE-122 2026-12-04 : ligne T3 partielle sans TOF créée par le rejeu programmé du 03/12 13:48 UTC '
    || 'pour un trimestre non publié (live T2) ; archivée intégralement et exclue de l''historique actif '
    || '(qa_status invalid_withheld_pending_quarter_no_tof, ligne conservée)', now()
  from public.scpi_indicator_history h where h.id = any(v_ids);
  update public.scpi_indicator_history set qa_status='invalid_withheld_pending_quarter_no_tof'
  where id = any(v_ids) and qa_status='auto_partial_review';
  get diagnostics n = row_count;
  if n <> 6 then raise exception 'R122C_WITHHOLD %', n; end if;

  select to_jsonb(g.*) into v from public.scpi_source_registry g
  where g.scpi_slug='epsicap-nano' and g.last_document_period='2026-T3' and g.verification_status='incomplete';
  if v is null then raise exception 'R122C_EPSICAP_PREIMAGE'; end if;
  insert into public.scpi_ingestion_events (scpi_slug, status, step, message, source_period, ended_at)
  values ('epsicap-nano','completed','issue122_registry_restored_pre_t3_staging', v::text, '2026-T3', now());
  update public.scpi_source_registry set verification_status='verified', confidence_level='high',
    last_error=null, error_count=0 where scpi_slug='epsicap-nano';

  select to_jsonb(g.*) into v from public.scpi_source_registry g
  where g.scpi_slug='ncap-continent' and g.last_document_period='2026-T3' and g.verification_status='incomplete';
  if v is null then raise exception 'R122C_NCAP_PREIMAGE'; end if;
  insert into public.scpi_ingestion_events (scpi_slug, status, step, message, source_period, ended_at)
  values ('ncap-continent','completed','issue122_registry_restored_pre_t3_staging', v::text, '2026-T3', now());
  update public.scpi_source_registry set last_document_period='2026-T2',
    bulletin_url=(select b.source_url from public.scpi_bulletins b where b.scpi_slug='ncap-continent' and b.period='2026-T2'),
    verification_status='verified', confidence_level='high', last_error=null, error_count=0
  where scpi_slug='ncap-continent';

  if (select count(*) filter (where crash_test_status='PASS_100') from public.scpi_crash_test_strict_v2) <> 69 then
    raise exception 'R122C_STRICT_NOT_RESTORED %', (select count(*) filter (where crash_test_status='PASS_100') from public.scpi_crash_test_strict_v2);
  end if;
end $r122c$;
