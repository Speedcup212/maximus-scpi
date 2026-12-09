-- #122 (09/12/2026) — NCap Education Santé : rechute du 09/12 et garde-fou durable sur le pilote Norma.
-- Exécution : claude-session (Mr Bellaiche : « travaille sur ce qui coince sur netlify, supabase et autres »,
-- 09/12/2026 16:36 Paris ; accord explicite d'application « ok », 09/12/2026 18:42 Paris).
-- APPLIQUÉE EN PRODUCTION le 09/12/2026 à 17:42 UTC (schema_migrations 20261209174240, issue122_ncap_norma_hold).
-- Contrôle après application : live 2026-T2 (manual_verified_official_liquidity), analyse certified + source
-- courante certifiée en 2026-T2, crash test 69/69 PASS_100, cron 67 gardé (25 6 * * *, actif).
--
-- Constat (certain, requêtes du 09/12) :
--   - La correction du 08/12 (20261208140000, live remis en 2026-T2 certifié) a été annulée le 09/12 à
--     06:25:05 UTC par la tâche planifiée cron 67 « scpi-norma-quarterly-daily » (25 6 * * *).
--   - Cette tâche appelle scpi-norma-quarterly-ingest pour ncap-education-sante et ncap-regions. La fonction
--     republie le live dès que la période du registre (2026-T3) dépasse celle du live (2026-T2), sans tenir
--     compte du bulletin T3 (auto_partial_review, non fort) ni de la décision de retour arrière du 08/12.
--   - Conséquence : analyse review_required, contrôle de cohorte du build en échec
--     (EXISTING_STRICT_CERTIFICATIONS_INVALID:ncap-education-sante). Build main 2130ce9 (#531) en échec à
--     09:46 UTC ; production Netlify restée sur e824b88 (#528) ; aperçu de la PR #533 en échec.
--   - La rechute aurait lieu chaque matin à 06:25 UTC sans garde-fou.
--
-- Traitement :
--   A. Même méthode que le 08/12 (RECOVERY-200) : live remis sur le snapshot T2 vérifié manuellement
--      (historique 987e1554, bulletin T2 manual_verified_current_lineage). Ligne T3 live archivée dans
--      scpi_internal.indicator_live_rollbacks. Aucun critère, garde ou verrou de certification modifié.
--   B. Garde-fou sur la tâche cron 67 : le pilote Norma n'est plus appelé pour une SCPI quand
--      (1) une décision de retour arrière existe pour la période du registre, ou
--      (2) aucun bulletin de qualité forte (scpi_is_strong_qa) n'existe pour cette période.
--      Le pilote reprend seul dès qu'un bulletin fort est disponible pour une nouvelle période.
--      La fonction Edge elle-même n'est pas modifiée.
--
-- Contrôles en fin de bloc (annulation totale sinon) : analyse certified + source courante certifiée en 2026-T2 ;
-- crash test strict 69/69 PASS_100 ; commande cron 67 contenant les deux gardes.
--
-- Rollback :
--   A. réappliquer scpi_internal.indicator_live_rollbacks.rolled_back_row (ncap-education-sante, décision du 09/12)
--      sur public.scpi_indicators ;
--   B. select cron.alter_job(67, command := <commande d'origine>) — commande d'origine :
--        select net.http_post(url := 'https://ygvsddcpohsnaowofuwc.supabase.co/functions/v1/scpi-norma-quarterly-ingest',
--          headers := jsonb_build_object('Content-Type','application/json','x-cron-token',
--            (select decrypted_secret from vault.decrypted_secrets where name='scpi_bulletin_cron_token' limit 1)),
--          body := jsonb_build_object('slug',x.slug), timeout_milliseconds := 120000)
--        from (values ('ncap-education-sante'),('ncap-regions')) x(slug);

do $r122h$
declare
  s constant text := 'ncap-education-sante';
  cur public.scpi_indicators%rowtype;
  hh public.scpi_indicator_history%rowtype;
  bid uuid;
  verdict record;
  n_strict integer;
  guarded_command text;
  final_command text;
begin
  perform pg_advisory_xact_lock(hashtext('maximus:issue122:ncap-education-sante:norma-hold'));

  -- ---------------------------------------------------------------- A. retour au T2 certifié
  select * into cur from public.scpi_indicators where scpi_slug = s for update;
  if cur.source_period is distinct from '2026-T3' or cur.qa_status is distinct from 'auto_verified_norma_strict'
     or cur.source_type is distinct from 'norma_official_automated' then
    raise exception 'R122H_PREIMAGE % % %', cur.source_period, cur.qa_status, cur.source_type;
  end if;
  if (select certification_status from public.scpi_bulletin_analysis where scpi_slug = s) is distinct from 'review_required' then
    raise exception 'R122H_ANALYSIS_PREIMAGE';
  end if;

  select * into hh from public.scpi_indicator_history h
  where h.scpi_slug = s and h.source_period = '2026-T2' order by h.snapshot_at desc limit 1;
  if hh.id is distinct from '987e1554-95dd-4b10-b9d4-9a9df4d96c1d'::uuid
     or not public.scpi_is_strong_qa(hh.qa_status) or hh.source_type ~* '(automated|edge|ingest)' then
    raise exception 'R122H_T2_SNAPSHOT % % %', hh.id, hh.qa_status, hh.source_type;
  end if;

  select bb.id into bid from public.scpi_bulletins bb
  where bb.scpi_slug = s and bb.period = '2026-T2'
  order by case when public.scpi_is_strong_qa(bb.qa_status) then 1 else 0 end desc,
           coalesce(bb.extraction_confidence, 0) desc, bb.processed_at desc nulls last, bb.found_at desc
  limit 1;
  if bid is null then raise exception 'R122H_T2_BULLETIN'; end if;

  insert into scpi_internal.indicator_live_rollbacks
    (scpi_slug, rolled_back_period, restored_period, restored_from_history_id, reason, decided_by, rolled_back_row, restored_from_row)
  values (s, '2026-T3', '2026-T2', hh.id,
    'Rechute du 09/12/2026 06:25 UTC : la tâche cron 67 (pilote Norma) a republié le T3 automatisé non certifiable '
    || '(bulletin auto_partial_review) malgré la décision du 08/12. Retour au T2 certifié et garde-fou cron.',
    'Mr Bellaiche (accord 09/12/2026 18:42), exécution claude-session-issue122-ncap-norma-hold',
    to_jsonb(cur), to_jsonb(hh));

  update public.scpi_indicators i set
    source_period = hh.source_period, source_url = hh.source_url, source_document = hh.source_document,
    source_type = hh.source_type, qa_status = hh.qa_status, bulletin_id = bid,
    td = hh.td, tof = hh.tof, capitalisation = hh.capitalisation, prix_souscription = hh.prix_souscription,
    prix_reconstitution = hh.prix_reconstitution, prix_retrait = hh.prix_retrait,
    valeur_realisation = hh.valeur_realisation, endettement = hh.endettement, walt = hh.walt, walb = hh.walb,
    collecte_nette = hh.collecte_nette, nb_cessions_trimestre = hh.nb_cessions_trimestre,
    distribution_par_part = hh.distribution_par_part, nombre_locataires = hh.nombre_locataires,
    nombre_immeubles = hh.nombre_immeubles, nombre_parts = hh.nombre_parts, nombre_associes = hh.nombre_associes,
    parts_attente_retrait = hh.parts_attente_retrait, retraits_executes_trimestre = hh.retraits_executes_trimestre,
    capital_type = coalesce(hh.capital_type, i.capital_type), source_confidence = hh.source_confidence,
    metric_provenance = (select coalesce(jsonb_object_agg(k, v), '{}'::jsonb)
                         from jsonb_each(coalesce(i.metric_provenance, '{}'::jsonb)) e(k, v)
                         where k in ('frais_souscription', 'frais_gestion')),
    updated_at = now()
  where i.scpi_slug = s;

  select certification_status, current_source_certified, current_period into verdict
  from public.scpi_bulletin_analysis where scpi_slug = s;
  if verdict.certification_status is distinct from 'certified' or verdict.current_source_certified is not true
     or verdict.current_period is distinct from '2026-T2' then
    raise exception 'R122H_NOT_CERTIFIED % % %', verdict.certification_status, verdict.current_source_certified, verdict.current_period;
  end if;

  select count(*) filter (where crash_test_status = 'PASS_100') into n_strict from public.scpi_crash_test_strict_v2;
  if n_strict <> 69 then raise exception 'R122H_STRICT_DRIFT %', n_strict; end if;

  -- ---------------------------------------------------------------- B. garde-fou cron 67
  if not exists (select 1 from cron.job where jobid = 67 and jobname = 'scpi-norma-quarterly-daily') then
    raise exception 'R122H_CRON_MISSING';
  end if;

  guarded_command := $cmd$
      select net.http_post(
        url := 'https://ygvsddcpohsnaowofuwc.supabase.co/functions/v1/scpi-norma-quarterly-ingest',
        headers := jsonb_build_object('Content-Type','application/json','x-cron-token',(select decrypted_secret from vault.decrypted_secrets where name='scpi_bulletin_cron_token' limit 1)),
        body := jsonb_build_object('slug',x.slug),
        timeout_milliseconds := 120000
      )
      from (values ('ncap-education-sante'),('ncap-regions')) x(slug)
      join public.scpi_source_registry g on g.scpi_slug = x.slug
      -- #122 (09/12/2026) garde 1 : une période retirée du live par décision n'est jamais republiée automatiquement
      where not exists (select 1 from scpi_internal.indicator_live_rollbacks r
                        where r.scpi_slug = x.slug and r.rolled_back_period = g.last_document_period)
      -- #122 (09/12/2026) garde 2 : le pilote ne publie qu'une période dont le bulletin est de qualité forte
        and exists (select 1 from public.scpi_bulletins b
                    where b.scpi_slug = x.slug and b.period = g.last_document_period
                      and public.scpi_is_strong_qa(b.qa_status));
    $cmd$;

  perform cron.alter_job(job_id := 67, command := guarded_command);

  select command into final_command from cron.job where jobid = 67;
  if final_command not like '%indicator_live_rollbacks%' or final_command not like '%scpi_is_strong_qa%' then
    raise exception 'R122H_CRON_GUARD_NOT_APPLIED';
  end if;
end $r122h$;
