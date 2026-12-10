-- #122 (10/12/2026) — mécanique de collecte : relances bornées, protection du circuit certifié,
-- alerte de retard ventilée par étape bloquante.
--
-- Constat en production (10/12, 18 h) :
--   * claim_scpi_backfill_job reprend une ligne qa_review 5 minutes après chaque échec, sans
--     compteur : Cœur de Région 2026-T3 relancée 48 fois en 6 h (tof_not_found_or_not_period_bound),
--     Efimmo 1 et Sofiprime 19 fois chacune. Les workers tournent à vide.
--   * scpi-parallel-backfill-worker fait un upsert sur scpi_bulletins (scpi_slug, period) : s'il
--     réussissait sur un trimestre déjà vérifié par le circuit certifié (bulletin-watch ->
--     evidence-certify -> certified-promote), il écraserait la ligne porteuse des preuves de page
--     (qa auto_verified -> auto_verified_product_alias_period_tof, que la promotion ignore).
--     Cœur de Région et Aestiam Agora sont exposées.
--   * L'incident SCPI_PUBLICATION_LAG liste les SCPI en retard sans dire où elles bloquent.
--
-- Changements :
--   1. scpi_backfill_queue : attempts + next_attempt_at ; trigger de relance bornée
--      (1 h, puis 6 h, puis statut needs_human) ; la découverte ne rouvre pas une ligne arrêtée
--      pour la même URL (elle la rouvre si l'URL change).
--   2. claim_scpi_backfill_job : respecte next_attempt_at / attempts et ne prend jamais une
--      période dont scpi_bulletins porte déjà une ligne auto_verified avec preuves de page.
--   3. Les 3 lignes en boucle (coeur-de-region, efimmo-1, sofiprime 2026-T3) passent en
--      needs_human (déjà des dizaines d'échecs identiques).
--   4. Vue maximus_agents.scpi_publication_blockers_v1 + publication_lag_tick enrichi
--      (étape bloquante par SCPI et décompte par étape dans l'évidence de l'incident).
--
-- Inchangé : critères du crash test, portes de certification et de promotion, registre,
-- scpi_indicators, historique, statuts already_loaded / not_applicable. needs_human comme
-- qa_review est « non chargé » pour scpi_internal.registry_certified_source_of_record : le
-- registre se comporte exactement comme avant.
--
-- Rollback :
--   drop trigger if exists trg_backfill_queue_bounded_retry on public.scpi_backfill_queue;
--   drop function if exists scpi_internal.backfill_queue_bounded_retry();
--   restaurer claim_scpi_backfill_job et publication_lag_tick depuis
--   20261210180000 (blocs « version précédente » ci-dessous) ;
--   drop view if exists maximus_agents.scpi_publication_blockers_v1;
--   update public.scpi_backfill_queue set status='qa_review' where status='needs_human'
--     and verification_status='needs_human_max_attempts' and source_period='2026-T3';
--   alter table public.scpi_backfill_queue drop column attempts, drop column next_attempt_at;

do $pre$
begin
  if (select count(*) filter (where crash_test_status = 'PASS_100') from public.scpi_crash_test_strict_v2) <> 69 then
    raise exception 'ISSUE122_QUEUE_PRE_STRICT_DRIFT';
  end if;
  if (select count(*) from public.scpi_backfill_queue
      where source_period = '2026-T3' and source_kind = 'bulletin' and status = 'qa_review'
        and scpi_slug in ('coeur-de-region','efimmo-1','sofiprime')) <> 3 then
    raise exception 'ISSUE122_QUEUE_PRE_LOOP_ROWS_CHANGED';
  end if;
end
$pre$;

-- 1. Relances bornées
alter table public.scpi_backfill_queue
  add column if not exists attempts integer not null default 0,
  add column if not exists next_attempt_at timestamptz;

create or replace function scpi_internal.backfill_queue_bounded_retry()
returns trigger
language plpgsql
set search_path to ''
as $fn$
begin
  if old.status in ('processing','running') and new.status = 'qa_review' then
    new.attempts := coalesce(old.attempts, 0) + 1;
    if new.attempts >= 3 then
      new.status := 'needs_human';
      new.verification_status := 'needs_human_max_attempts';
      new.next_attempt_at := null;
      new.last_error := left('[3 tentatives] ' || coalesce(new.last_error, ''), 500);
    else
      new.next_attempt_at := now() + case new.attempts when 1 then interval '1 hour' else interval '6 hours' end;
    end if;
  elsif old.status = 'needs_human' and new.status = 'discovered' then
    if new.source_url is not distinct from old.source_url then
      new.status := 'needs_human';
      new.verification_status := old.verification_status;
      new.last_error := old.last_error;
    else
      new.attempts := 0;
      new.next_attempt_at := null;
    end if;
  elsif new.status in ('already_loaded','not_applicable','quarantined') then
    new.next_attempt_at := null;
  end if;
  return new;
end
$fn$;

revoke all on function scpi_internal.backfill_queue_bounded_retry() from public, anon, authenticated;

drop trigger if exists trg_backfill_queue_bounded_retry on public.scpi_backfill_queue;
create trigger trg_backfill_queue_bounded_retry
  before update on public.scpi_backfill_queue
  for each row execute function scpi_internal.backfill_queue_bounded_retry();

-- 2. Distribution du travail
-- Version précédente (rollback) : identique, sans les deux conditions marquées « #122 ».
create or replace function public.claim_scpi_backfill_job()
returns table(id uuid, scpi_slug text, source_period text, source_url text, source_document text)
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
 return query
 with picked as (
   select q.id
   from public.scpi_backfill_queue q
   join public.scpi_source_connectors c on c.scpi_slug=q.scpi_slug and c.enabled
   where c.ingestion_driver='generic' and q.source_kind='bulletin'
     and q.source_url is not null
     and coalesce(q.verification_status,'') not like 'invalid%'
     and lower(split_part(split_part(q.source_url,'://',2),'/',1)) = any(c.allowed_hosts)
     and (
       q.status='discovered'
       -- #122 : relance bornée (1 h, 6 h, puis needs_human via trigger)
       or (q.status='qa_review' and q.attempts < 3
           and coalesce(q.next_attempt_at, q.updated_at + interval '5 minutes') <= now())
     )
     -- #122 : ne jamais écraser une ligne du circuit certifié (preuves de page)
     and not exists (
       select 1 from public.scpi_bulletins b
       where b.scpi_slug = q.scpi_slug and b.period = q.source_period
         and b.qa_status = 'auto_verified' and b.extraction_json ? 'evidence_version'
     )
   order by q.priority asc,
            case when q.status='discovered' then 0 else 1 end,
            q.source_period desc,
            q.updated_at asc
   for update of q skip locked
   limit 1
 ), upd as (
   update public.scpi_backfill_queue q
   set status='processing', updated_at=now()
   from picked
   where q.id=picked.id
   returning q.id,q.scpi_slug,q.source_period,q.source_url,q.source_document
 )
 select * from upd;
end $function$;

-- 3. Les trois lignes en boucle
update public.scpi_backfill_queue
set status = 'needs_human',
    verification_status = 'needs_human_max_attempts',
    attempts = 3,
    next_attempt_at = null,
    last_error = left('[#122 10/12 : relancée en boucle, même erreur] ' || coalesce(last_error, ''), 500),
    updated_at = now()
where source_period = '2026-T3' and source_kind = 'bulletin' and status = 'qa_review'
  and scpi_slug in ('coeur-de-region','efimmo-1','sofiprime');

-- 4. Où bloque chaque SCPI en retard
create or replace view maximus_agents.scpi_publication_blockers_v1
with (security_invoker = true) as
with lag as (
  select l.scpi_slug, l.cadence, l.shown_period, l.expected_period
  from maximus_agents.scpi_publication_lag_v1 l
  where l.shown_period is null or l.shown_period < l.expected_period
), b as (
  select distinct on (x.scpi_slug, x.period)
         x.scpi_slug, x.period, x.qa_status, x.extraction_confidence,
         x.extraction_json -> 'evidence_stats' as stats
  from public.scpi_bulletins x
  order by x.scpi_slug, x.period, x.found_at desc
), ev as (
  select distinct on (e.scpi_slug) e.scpi_slug, e.step, e.message, e.started_at
  from public.scpi_ingestion_events e
  where e.started_at > now() - interval '14 days' and coalesce(e.step, '') not like 'parallel_%'
  order by e.scpi_slug, e.started_at desc
)
select lag.scpi_slug, lag.cadence, lag.shown_period, lag.expected_period,
       case
         when b.scpi_slug is null then 'collecte'
         when b.qa_status ~ '^(invalid|needs_review)' then 'collecte_document_rejete'
         when b.qa_status in ('auto_partial', 'auto_partial_review') then 'extraction'
         when b.qa_status like '%verified%' then 'promotion'
         else 'autre'
       end as stage,
       b.qa_status,
       nullif(b.stats ->> 'coverage', '')::numeric as evidence_coverage,
       b.extraction_confidence,
       ev.step as last_step,
       left(ev.message, 200) as last_message,
       ev.started_at as last_run_at
from lag
left join b on b.scpi_slug = lag.scpi_slug and b.period = lag.expected_period
left join ev on ev.scpi_slug = lag.scpi_slug;

revoke all on maximus_agents.scpi_publication_blockers_v1 from public, anon, authenticated;

-- Version précédente (rollback) : 20261202150000_scpi_publication_lag_alert.sql
create or replace function maximus_agents.publication_lag_tick()
returns jsonb
language plpgsql
set search_path to 'pg_catalog', 'maximus_agents', 'public'
as $function$
declare
  v_lagging jsonb;
  v_count integer;
  v_by_stage jsonb;
  v_details jsonb;
begin
  perform pg_advisory_xact_lock(hashtext('maximus_agents:publication_lag'));
  select coalesce(jsonb_agg(jsonb_build_object(
           'scpi_slug', l.scpi_slug, 'cadence', l.cadence,
           'shown', l.shown_period, 'expected', l.expected_period,
           'stage', l.stage, 'qa_status', l.qa_status,
           'evidence_coverage', l.evidence_coverage, 'last_message', l.last_message)
           order by l.stage, l.scpi_slug), '[]'::jsonb),
         count(*)
    into v_lagging, v_count
  from maximus_agents.scpi_publication_blockers_v1 l;

  select coalesce(jsonb_object_agg(s.stage, s.n), '{}'::jsonb) into v_by_stage
  from (select stage, count(*) n from maximus_agents.scpi_publication_blockers_v1 group by stage) s;

  v_details := jsonb_build_object('checked_at', now(), 'lagging_count', v_count,
                                  'by_stage', v_by_stage, 'lagging', v_lagging);

  if v_count > 0 then
    insert into maximus_agents.watchdog_incidents(incident_code, evidence)
    values ('SCPI_PUBLICATION_LAG', v_details)
    on conflict (incident_code) do update
      set active = true, last_seen = now(),
          occurrences = maximus_agents.watchdog_incidents.occurrences + 1,
          evidence = excluded.evidence, resolved_at = null;
  else
    update maximus_agents.watchdog_incidents
      set active = false, resolved_at = now(), last_seen = now(), evidence = v_details
    where incident_code = 'SCPI_PUBLICATION_LAG' and active;
  end if;
  return v_details;
end
$function$;

revoke all on function maximus_agents.publication_lag_tick() from public, anon, authenticated;

do $post$
begin
  if (select count(*) filter (where crash_test_status = 'PASS_100') from public.scpi_crash_test_strict_v2) <> 69 then
    raise exception 'ISSUE122_QUEUE_POST_STRICT_DRIFT';
  end if;
  if exists (select 1 from public.scpi_backfill_queue where status = 'qa_review'
             and scpi_slug in ('coeur-de-region','efimmo-1','sofiprime') and source_period = '2026-T3') then
    raise exception 'ISSUE122_QUEUE_POST_LOOP_NOT_STOPPED';
  end if;
  if (select count(*) from maximus_agents.scpi_publication_blockers_v1)
     <> (select count(*) from maximus_agents.scpi_publication_lag_v1 l
         where l.shown_period is null or l.shown_period < l.expected_period) then
    raise exception 'ISSUE122_QUEUE_POST_BLOCKERS_MISMATCH';
  end if;
end
$post$;
