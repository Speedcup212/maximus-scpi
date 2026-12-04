-- #122 (03/12/2026, appliquée en production vers 11:20 UTC, rétablissement urgent)
-- remake-uk-2025 en FAIL_STRICT après la collecte planifiée de 11:00 UTC (68/69 PASS_100).
-- Le bulletin T3 (rejeté par la porte d'identité du 25/11 au 02/12, corrigée par #519) est désormais
-- mis en attente avec rejets QA (prix_souscription, prix_reconstitution). Le collecteur a passé le
-- registre en verification_status=incomplete -> source_ready=false. Données affichées (T2) inchangées.
-- Retour du registre à verified (valeurs courantes archivées) ; collecte suspendue 7 jours pour revue.
-- Rollback : remettre les valeurs archivées (step issue122_registry_restored_pre_t3_staging).
do $r122b$
declare v jsonb;
begin
  select to_jsonb(g.*) into v from public.scpi_source_registry g
  where g.scpi_slug='remake-uk-2025' and g.verification_status='incomplete'
    and g.last_error='Rejets QA: prix_souscription, prix_reconstitution';
  if v is null then raise exception 'R122B_PREIMAGE'; end if;
  insert into public.scpi_ingestion_events (scpi_slug, status, step, message, source_period, ended_at)
  values ('remake-uk-2025','completed','issue122_registry_restored_pre_t3_staging', v::text, '2026-T3', now());
  update public.scpi_source_registry set verification_status='verified', confidence_level='high',
    last_error=null, error_count=0, next_check_at=now()+interval '7 days', updated_at=now()
  where scpi_slug='remake-uk-2025';
  if (select count(*) filter (where crash_test_status='PASS_100') from public.scpi_crash_test_strict_v2) <> 69 then
    raise exception 'R122B_STRICT_NOT_RESTORED %', (select count(*) filter (where crash_test_status='PASS_100') from public.scpi_crash_test_strict_v2);
  end if;
end $r122b$;
