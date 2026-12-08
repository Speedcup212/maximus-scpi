-- #122 (08/12/2026) — NCap Education Santé : retour du live au T2 2026 certifié (méthode RECOVERY-200).
-- Exécution : claude-session (Mr Bellaiche : « fait le », 08/12/2026 14:34, après exposé du blocage).
-- APPLIQUÉE EN PRODUCTION le 08/12/2026 vers 13:35 UTC. Contrôle après application : live 2026-T2
-- (manual_verified_official_liquidity, TOF 97,4), analyse certified + comparaison certifiée, crash test 69/69.
--
-- Constat (certain, requêtes du 08/12) :
--   - Depuis le 04/12 06:25 UTC, le live est passé en 2026-T3 via le pilote automatisé Norma
--     (source_type norma_official_automated, qa auto_verified_norma_strict).
--   - Le bulletin T3 (sha256 cd81cb7e…, run edge-2026-12-04T04:30) est en auto_partial_review (non fort) :
--     certify_scpi_bulletin_analysis renvoie review_required / current_source_not_certified.
--   - Le contrôle de cohorte du build échoue donc (EXISTING_STRICT_CERTIFICATIONS_INVALID:ncap-education-sante) :
--     plus aucune release de production possible depuis le 04/12.
--   - Le T3 n'est PAS certifiable en l'état : valeurs live non concordantes avec les autres lectures du
--     même PDF (nombre de parts 595 651 en live contre 566 950 à la lecture double MuPDF/Poppler ;
--     associés 3 523 contre 3 330 ; endettement 0,56 contre 2,87 et prix de retrait 181,8 contre 162
--     à l'extraction du bulletin ; prix de souscription extrait à 2,36). Aucune preuve de champ pour le TOF.
--
-- Traitement : même méthode que les 10 SCPI de RECOVERY-200 / Iroko Atlas (toutes restées en T2 certifié
-- depuis). Le live reprend le snapshot T2 vérifié manuellement (historique 987e1554, source non automatisée,
-- bulletin T2 manual_verified_current_lineage). Ligne T3 live archivée dans
-- scpi_internal.indicator_live_rollbacks. Historique, bulletins, preuves et certifications inchangés.
-- Aucun critère, garde ou verrou modifié. Le T3 sera publié après une lecture complète prouvée du PDF.
--
-- Contrôles en fin de bloc (annulation totale sinon) : analyse certified + source courante certifiée en
-- 2026-T2 ; crash test strict 69/69 PASS_100 inchangé.
-- Rollback : réappliquer scpi_internal.indicator_live_rollbacks.rolled_back_row (scpi_slug ncap-education-sante,
--            décision du 08/12/2026) sur public.scpi_indicators.

do $r122n$
declare
  s constant text := 'ncap-education-sante';
  cur public.scpi_indicators%rowtype;
  hh public.scpi_indicator_history%rowtype;
  bid uuid;
  verdict record;
  n_strict integer;
begin
  perform pg_advisory_xact_lock(hashtext('maximus:issue122:ncap-education-sante:t2-restore'));

  select * into cur from public.scpi_indicators where scpi_slug = s for update;
  if cur.source_period is distinct from '2026-T3' or cur.qa_status is distinct from 'auto_verified_norma_strict'
     or cur.source_type is distinct from 'norma_official_automated' then
    raise exception 'R122N_PREIMAGE % % %', cur.source_period, cur.qa_status, cur.source_type;
  end if;
  if (select certification_status from public.scpi_bulletin_analysis where scpi_slug = s) is distinct from 'review_required' then
    raise exception 'R122N_ANALYSIS_PREIMAGE';
  end if;

  select * into hh from public.scpi_indicator_history h
  where h.scpi_slug = s and h.source_period = '2026-T2' order by h.snapshot_at desc limit 1;
  if hh.id is distinct from '987e1554-95dd-4b10-b9d4-9a9df4d96c1d'::uuid
     or not public.scpi_is_strong_qa(hh.qa_status) or hh.source_type ~* '(automated|edge|ingest)' then
    raise exception 'R122N_T2_SNAPSHOT % % %', hh.id, hh.qa_status, hh.source_type;
  end if;

  select bb.id into bid from public.scpi_bulletins bb
  where bb.scpi_slug = s and bb.period = '2026-T2'
  order by case when public.scpi_is_strong_qa(bb.qa_status) then 1 else 0 end desc,
           coalesce(bb.extraction_confidence, 0) desc, bb.processed_at desc nulls last, bb.found_at desc
  limit 1;
  if bid is null then raise exception 'R122N_T2_BULLETIN'; end if;

  insert into scpi_internal.indicator_live_rollbacks
    (scpi_slug, rolled_back_period, restored_period, restored_from_history_id, reason, decided_by, rolled_back_row, restored_from_row)
  values (s, '2026-T3', '2026-T2', hh.id,
    'T3 automatisé Norma non certifiable (bulletin auto_partial_review, valeurs live discordantes avec la lecture double du PDF) ; '
    || 'analyse review_required bloquant toute release de production depuis le 04/12/2026.',
    'Mr Bellaiche (accord 08/12/2026 14:34), exécution claude-session-issue122-ncap-es',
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
    -- seules les preuves de frais (indépendantes du trimestre) sont conservées
    metric_provenance = (select coalesce(jsonb_object_agg(k, v), '{}'::jsonb)
                         from jsonb_each(coalesce(i.metric_provenance, '{}'::jsonb)) e(k, v)
                         where k in ('frais_souscription', 'frais_gestion')),
    updated_at = now()
  where i.scpi_slug = s;

  select certification_status, current_source_certified, current_period into verdict
  from public.scpi_bulletin_analysis where scpi_slug = s;
  if verdict.certification_status is distinct from 'certified' or verdict.current_source_certified is not true
     or verdict.current_period is distinct from '2026-T2' then
    raise exception 'R122N_NOT_CERTIFIED % % %', verdict.certification_status, verdict.current_source_certified, verdict.current_period;
  end if;

  select count(*) filter (where crash_test_status = 'PASS_100') into n_strict from public.scpi_crash_test_strict_v2;
  if n_strict <> 69 then raise exception 'R122N_STRICT_DRIFT %', n_strict; end if;
end $r122n$;
