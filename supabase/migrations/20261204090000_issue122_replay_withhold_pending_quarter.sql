-- #122 (04/12/2026) — le rejeu d'archive ne crée plus de ligne d'historique ACTIVE sans TOF pour un
-- trimestre non publié.
--
-- Constat (certain) : public.scpi_bulletin_replay_record crée une ligne scpi_indicator_history dès
-- qu'un champ est prouvé (qa auto_partial_review si le TOF manque, confiance 0,98). Pour un trimestre
-- plus récent que le trimestre publié en live, cette ligne sans TOF fait échouer le crash test strict
-- (missing_tof) alors que les données publiées restent certifiées : 61/69 le 04/12 au matin.
--
-- Règle (cohorte stricte uniquement) : une insertion de rejeu (source_type official_bulletin_historical,
-- qa auto_partial_review = sans TOF) pour un trimestre > trimestre live est enregistrée EXCLUE
-- (qa_status invalid_withheld_pending_quarter_no_tof). Rien n'est perdu : la ligne existe, le rejeu y
-- écrit ses champs prouvés, les certifications de champ sont créées normalement. À la publication du
-- trimestre, capture_scpi_indicator_history réécrit qa_status (sauf source_type
-- official_bulletin_extended, non capturé : réactivation à vérifier lors de la promotion).
--
-- Inchangé : critères du crash test, lignes avec TOF, trimestres passés, SCPI hors cohorte stricte,
-- données live, certifications.
--
-- Preuve en production (transaction annulée, 04/12) : 6 insertions T3 sans TOF des SCPI exposées au
-- rejeu (coeur-de-region, edr-europa, epargne-pierre-europe, lf-grand-paris-patrimoine,
-- patrimmo-croissance-impact, urban-coeur-de-commerce) -> 6 exclues ; trimestre passé inchangé ;
-- crash test 69 -> 69.
--
-- Rollback : drop trigger trg_aaa_withhold_pending_quarter_partial_history on public.scpi_indicator_history;
--            drop function scpi_internal.withhold_pending_quarter_partial_history();

create or replace function scpi_internal.withhold_pending_quarter_partial_history()
returns trigger
language plpgsql
set search_path to ''
as $fn$
declare
  v_live text;
begin
  if new.source_type = 'official_bulletin_historical' and new.qa_status = 'auto_partial_review'
     and new.source_period ~ '^20[0-9]{2}-T[1-4]$'
     and exists (select 1 from public.scpi_trajectory_pilot p where p.scpi_slug = new.scpi_slug and p.enabled) then
    select i.source_period into v_live from public.scpi_indicators i where i.scpi_slug = new.scpi_slug;
    if v_live is null or v_live !~ '^20[0-9]{2}-T[1-4]$'
       or substring(new.source_period,1,4)::integer*10 + right(new.source_period,1)::integer
          > substring(v_live,1,4)::integer*10 + right(v_live,1)::integer then
      new.qa_status := 'invalid_withheld_pending_quarter_no_tof';
    end if;
  end if;
  return new;
end
$fn$;

create trigger trg_aaa_withhold_pending_quarter_partial_history
  before insert on public.scpi_indicator_history
  for each row execute function scpi_internal.withhold_pending_quarter_partial_history();

do $chk$
begin
  if (select count(*) filter (where crash_test_status = 'PASS_100') from public.scpi_crash_test_strict_v2) <> 69 then
    raise exception 'ISSUE122_REPLAY_STRICT_DRIFT';
  end if;
end $chk$;
