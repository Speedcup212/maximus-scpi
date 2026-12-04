-- #122 (03/12/2026, appliquée en production le 03/12 vers 10:46 UTC, rétablissement urgent)
-- Rétablissement du crash test strict 69/69 après la collecte T3 du matin.
--
-- Constat (certain) : la collecte T3 relancée après la PR #521 a fait passer
-- scpi_source_registry.last_document_period à 2026-T3 pour 11 SCPI. Le crash test strict
-- (scpi_operational_status) exige que chaque trimestre <= last_document_period soit chargé
-- dans l'historique certifié (scpi_backfill_queue = already_loaded). Résultat observé :
-- 58/69 PASS_100. Aucune fiche n'est sortie de la cohorte publique (scpi_universe inchangée).
--
-- 1. opportunite-immo : T3 réellement certifié (preuve page 12/12, promotion certifiée,
--    historique T3 auto_verified conf 1, TOF certifié). File de backfill T3 marquée
--    already_loaded, comme kyaneos-pierre.
-- 2. Les 10 SCPI dont le T3 n'est pas certifié : retour du registre à l'état antérieur
--    (T2, bulletin T2, verified/high). Les valeurs courantes sont archivées dans
--    scpi_ingestion_events (step issue122_registry_restored_pre_t3_staging). Les bulletins
--    T3 restent enregistrés, non publics. Collecte suspendue 7 jours pour ces 10 SCPI, le
--    temps de la revue champ par champ.
-- Aucune donnée financière, certification, ligne live ou historique modifiée ; aucun contrôle modifié.
--
-- Rollback : remettre les valeurs archivées (message JSON) dans scpi_source_registry ;
--   remettre la file opportunite-immo 2026-T3 en to_discover / pending.
do $r122$
declare
  r record; n integer; v_slugs text[] := array['activimmo','aestiam-agora','coeur-de-region','credit-mutuel-pierre-1',
    'epargne-fonciere','lf-avenir-sante','lf-europimmo','lf-grand-paris-patrimoine','patrimmo-croissance-impact','selectinvest-1'];
begin
  perform pg_advisory_xact_lock(hashtext('maximus:issue122:restore69'));

  if not exists (select 1 from public.scpi_indicators i where i.scpi_slug='opportunite-immo' and i.source_period='2026-T3'
                   and i.bulletin_id='b3ec7b74-7f91-4513-8448-6dee7a42da5a')
     or not exists (select 1 from public.scpi_indicator_history h where h.scpi_slug='opportunite-immo' and h.source_period='2026-T3'
                   and coalesce(h.source_confidence,0)>=0.95 and coalesce(h.qa_status,'') not like 'invalid%')
     or (select count(*) from public.scpi_metric_certifications c where c.bulletin_id='b3ec7b74-7f91-4513-8448-6dee7a42da5a'
           and c.verification_status='auto_verified_with_evidence') <> 12 then
    raise exception 'R122_OPPORTUNITE_PREIMAGE';
  end if;
  update public.scpi_backfill_queue set status='already_loaded',
    verification_status='certified_promotion_page_evidence_100pct', last_error=null, updated_at=now()
  where scpi_slug='opportunite-immo' and source_kind='bulletin' and source_period='2026-T3' and status='to_discover';
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'R122_OPPORTUNITE_QUEUE %', n; end if;

  for r in
    select g.scpi_slug, to_jsonb(g.*) cur,
      (select b.source_url from public.scpi_bulletins b where b.scpi_slug=g.scpi_slug and b.period='2026-T2') t2_url
    from public.scpi_source_registry g where g.scpi_slug = any(v_slugs)
  loop
    if (r.cur->>'last_document_period') <> '2026-T3' or r.t2_url is null then
      raise exception 'R122_REGISTRY_PREIMAGE %', r.scpi_slug;
    end if;
    insert into public.scpi_ingestion_events (scpi_slug, status, step, message, source_period, ended_at)
    values (r.scpi_slug, 'completed', 'issue122_registry_restored_pre_t3_staging', r.cur::text, '2026-T3', now());
    update public.scpi_source_registry set last_document_period='2026-T2', bulletin_url=r.t2_url,
      verification_status='verified', confidence_level='high', last_error=null, error_count=0,
      next_check_at=now()+interval '7 days', updated_at=now()
    where scpi_slug=r.scpi_slug;
  end loop;

  if (select count(*) filter (where crash_test_status='PASS_100') from public.scpi_crash_test_strict_v2) <> 69 then
    raise exception 'R122_STRICT_NOT_RESTORED %', (select count(*) filter (where crash_test_status='PASS_100') from public.scpi_crash_test_strict_v2);
  end if;
end $r122$;
