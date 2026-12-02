-- #311 (02/12/2026) : alerte de retard de publication par SCPI.
--
-- Une SCPI est « en retard » quand la période affichée (scpi_indicators.source_period)
-- est antérieure au dernier trimestre clos depuis au moins 60 jours (délai usuel de
-- publication des bulletins). Les SCPI semestrielles (aucun T1/T3 dans l'historique des
-- deux dernières années) sont comparées au dernier semestre clos.
-- L'alerte est un incident du watchdog existant (maximus_agents.watchdog_incidents,
-- code SCPI_PUBLICATION_LAG), levée automatiquement quand plus aucune SCPI n'est en retard.
-- Lecture seule sur les données SCPI ; aucune valeur affichée n'est modifiée.

create or replace view maximus_agents.scpi_publication_lag_v1
with (security_invoker = true) as
with expected as (
  select (date_trunc('quarter', now() - interval '60 days') - interval '1 day')::date as q_end
),
u as (
  select scpi_slug from maximus_agents.scpi_universe where lifecycle = 'existing'
),
cadence as (
  select u.scpi_slug,
    not exists (
      select 1 from public.scpi_indicator_history h
      where h.scpi_slug = u.scpi_slug
        and h.source_period ~ '^20[0-9]{2}-T[13]$'
        and h.source_period >= to_char(now() - interval '2 years', 'YYYY')
    ) as semestrial
  from u
)
select c.scpi_slug,
  case when c.semestrial then 'semestrielle' else 'trimestrielle' end as cadence,
  i.source_period as shown_period,
  case
    when not c.semestrial then to_char(e.q_end, 'YYYY') || '-T' || extract(quarter from e.q_end)
    when extract(month from e.q_end) >= 6 and extract(month from e.q_end) < 12 then to_char(e.q_end, 'YYYY') || '-T2'
    when extract(month from e.q_end) = 12 then to_char(e.q_end, 'YYYY') || '-T4'
    else to_char(e.q_end - interval '1 year', 'YYYY') || '-T4'
  end as expected_period
from cadence c
cross join expected e
left join public.scpi_indicators i on i.scpi_slug = c.scpi_slug;

revoke all on maximus_agents.scpi_publication_lag_v1 from public, anon, authenticated;

create or replace function maximus_agents.publication_lag_tick()
returns jsonb
language plpgsql
security invoker
set search_path to 'pg_catalog', 'maximus_agents', 'public'
as $fn$
declare
  v_lagging jsonb;
  v_count integer;
  v_details jsonb;
begin
  perform pg_advisory_xact_lock(hashtext('maximus_agents:publication_lag'));
  select coalesce(jsonb_agg(jsonb_build_object(
           'scpi_slug', l.scpi_slug, 'cadence', l.cadence,
           'shown', l.shown_period, 'expected', l.expected_period)
           order by l.shown_period nulls first, l.scpi_slug), '[]'::jsonb),
         count(*)
    into v_lagging, v_count
  from maximus_agents.scpi_publication_lag_v1 l
  where l.shown_period is null or l.shown_period < l.expected_period;

  v_details := jsonb_build_object('checked_at', now(), 'lagging_count', v_count, 'lagging', v_lagging);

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
$fn$;

revoke all on function maximus_agents.publication_lag_tick() from public, anon, authenticated;

-- Contrôle quotidien (07:23 UTC), après les ingestions de nuit.
select cron.schedule('maximus-publication-lag-daily', '23 7 * * *', $cron$ select maximus_agents.publication_lag_tick(); $cron$);

-- Rollback :
--   select cron.unschedule(jobid) from cron.job where jobname = 'maximus-publication-lag-daily';
--   drop function if exists maximus_agents.publication_lag_tick();
--   drop view if exists maximus_agents.scpi_publication_lag_v1;
--   delete from maximus_agents.watchdog_incidents where incident_code = 'SCPI_PUBLICATION_LAG';
