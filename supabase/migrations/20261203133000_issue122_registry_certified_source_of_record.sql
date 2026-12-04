-- #122 (03/12/2026) — séparation « source certifiée publiée » / « document plus récent en attente ».
--
-- Constat (03/12, vérifié) : le collecteur écrit dans scpi_source_registry l'état du DERNIER document
-- trouvé (période, URL, verification_status, confidence_level). Le crash test strict lit ce registre
-- (scpi_operational_status : source_ready + trimestres <= last_document_period chargés). Un bulletin
-- T3 trouvé mais pas encore certifié faisait donc échouer une SCPI dont les données publiées (T2) restent
-- certifiées : 58/69 puis 68/69 le 03/12, rétablis à la main (#523).
--
-- Règle : le registre décrit la source certifiée PUBLIÉE. Ses champs de référence (période, URL,
-- statut, confiance, date de vérification) ne passent à un trimestre P que si P est publié en live
-- (scpi_indicators.source_period >= P) ET chargé dans la file trimestrielle (already_loaded /
-- not_applicable, ou aucune ligne). Sinon, ces champs gardent leur valeur ; le reste de l'écriture
-- (page de découverte, horodatages, prochaine vérification, erreurs) passe normalement.
-- Le document plus récent reste suivi par scpi_bulletins (en attente), scpi_ingestion_events
-- et l'alerte SCPI_PUBLICATION_LAG.
--
-- Ce que la règle NE fait PAS : aucun critère du crash test n'est modifié ; aucune donnée financière,
-- certification, ligne live ou historique n'est touchée ; une source dont le trimestre PUBLIÉ change
-- ou se dégrade reste traitée comme avant.
--
-- Dérogation (migration volontaire uniquement) : set local maximus.registry_force = 'on';
-- Rollback : drop trigger zzzzz_registry_certified_source_of_record on public.scpi_source_registry;
--            drop function scpi_internal.registry_certified_source_of_record();

create or replace function scpi_internal.registry_certified_source_of_record()
returns trigger
language plpgsql
set search_path to ''
as $fn$
declare
  v_live text;
  v_live_key integer;
  v_new_key integer;
  v_old_key integer;
  v_loaded boolean;
begin
  -- Périmètre : uniquement les SCPI de la cohorte stricte (scpi_trajectory_pilot active).
  -- Les SCPI candidates (#309) et hors pilote ne sont pas concernées.
  -- Dérogation explicite pour une migration volontaire : set local maximus.registry_force = 'on'.
  if new.last_document_period is null or new.last_document_period !~ '^20[0-9]{2}-T[1-4]$'
     or coalesce(current_setting('maximus.registry_force', true), '') = 'on'
     or not exists (select 1 from public.scpi_trajectory_pilot p where p.scpi_slug = new.scpi_slug and p.enabled) then
    return new;
  end if;

  select i.source_period into v_live from public.scpi_indicators i where i.scpi_slug = new.scpi_slug;
  v_live_key := case when v_live ~ '^20[0-9]{2}-T[1-4]$'
                     then substring(v_live,1,4)::integer*10 + right(v_live,1)::integer end;
  v_new_key := substring(new.last_document_period,1,4)::integer*10 + right(new.last_document_period,1)::integer;
  v_old_key := case when old.last_document_period ~ '^20[0-9]{2}-T[1-4]$'
                    then substring(old.last_document_period,1,4)::integer*10 + right(old.last_document_period,1)::integer end;

  select not exists (
    select 1 from public.scpi_backfill_queue q
    where q.scpi_slug = new.scpi_slug and q.source_kind = 'bulletin'
      and q.source_period = new.last_document_period
      and q.status not in ('already_loaded','not_applicable')
  ) into v_loaded;

  -- Cas 1 : avance vers un trimestre plus récent non publié ou non chargé -> la référence ne bouge pas.
  if v_old_key is not null and v_new_key > v_old_key
     and (v_live_key is null or v_live_key < v_new_key or not v_loaded) then
    new.last_document_period := old.last_document_period;
    new.bulletin_url := old.bulletin_url;
    new.verification_status := old.verification_status;
    new.confidence_level := old.confidence_level;
    new.last_verified_at := old.last_verified_at;
    if new.last_error is null then
      new.last_error := 'PENDING_NEWER_DOCUMENT ' || (v_new_key/10)::text || '-T' || (v_new_key%10)::text
        || ' : en attente de certification ; registre maintenu sur la source publiée ' || old.last_document_period;
    end if;
    return new;
  end if;

  -- Cas 2 : même trimestre, encore non publié en live, statut vérifié dégradé par une nouvelle
  -- mise en attente du document -> le statut vérifié de la référence est conservé.
  if old.verification_status = 'verified'
     and new.verification_status in ('incomplete','manual_review_required')
     and new.last_document_period is not distinct from old.last_document_period
     and (v_live_key is null or v_live_key < v_new_key) then
    new.verification_status := old.verification_status;
    new.confidence_level := old.confidence_level;
    new.last_verified_at := old.last_verified_at;
    new.bulletin_url := coalesce(old.bulletin_url, new.bulletin_url);
  end if;

  return new;
end
$fn$;

revoke all on function scpi_internal.registry_certified_source_of_record() from public, anon, authenticated;

drop trigger if exists zzzzz_registry_certified_source_of_record on public.scpi_source_registry;
create trigger zzzzz_registry_certified_source_of_record
  before update on public.scpi_source_registry
  for each row execute function scpi_internal.registry_certified_source_of_record();

-- Levée de la suspension de collecte posée le 03/12 (#523) sur 11 SCPI : avec cette règle, un T3
-- trouvé mais non certifié ne dégrade plus le registre. La collecte reprend à la prochaine échéance.
update public.scpi_source_registry set next_check_at = now() + interval '30 minutes'
where scpi_slug in ('activimmo','aestiam-agora','coeur-de-region','credit-mutuel-pierre-1','epargne-fonciere',
  'lf-avenir-sante','lf-europimmo','lf-grand-paris-patrimoine','patrimmo-croissance-impact','selectinvest-1','remake-uk-2025')
  and next_check_at > now() + interval '5 days';

-- Garde-fou d'application : la cohorte stricte doit rester à 69/69.
do $chk$
begin
  if (select count(*) filter (where crash_test_status = 'PASS_100') from public.scpi_crash_test_strict_v2) <> 69 then
    raise exception 'ISSUE122_SOR_STRICT_DRIFT';
  end if;
end $chk$;
