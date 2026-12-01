-- SEC-20261201-01 — Fermer l'exécution anonyme des fonctions SECURITY DEFINER qui modifient les données.
--
-- Constat (advisor Supabase 0028/0029 + audit SQL du 2026-12-01) :
--   9 fonctions SECURITY DEFINER du schéma public contiennent INSERT/UPDATE/DELETE,
--   n'ont aucune garde auth.uid()/is_admin(), et sont exécutables par PUBLIC, anon et
--   authenticated via /rest/v1/rpc/<fonction>. La clé anon étant publique (bundle),
--   n'importe qui pouvait déclencher ces mutations.
--
-- Appelants légitimes vérifiés (aucun ne dépend de anon/authenticated) :
--   - pg_cron « scpi-health-history-hourly » (rôle postgres) -> capture_scpi_chantier_health()
--   - triggers SECURITY DEFINER trg_refresh_scpi_bulletin_analysis,
--     trg_recheck_candidate_analysis_after_history_qa, trg_refresh_analysis_on_scpi_evidence
--   - aucun appel .rpc() dans src/, netlify/, plugins/ (main et branche de production)
--
-- Les fonctions en lecture seule utilisées par les politiques RLS
-- (maximus_scpi_is_in_public_cohort, scpi_metric_is_*, scpi_metric_proof_json,
--  is_admin, is_partner_active, current_org_id) ne sont PAS modifiées : les révoquer
-- casserait la lecture publique du comparateur.
--
-- ACL avant : {=X/postgres,postgres=X/postgres,anon=X/postgres,authenticated=X/postgres,service_role=X/postgres}
-- ACL après : {postgres=X/postgres,service_role=X/postgres}
--
-- ROLLBACK (si régression constatée) :
--   GRANT EXECUTE ON FUNCTION <fonction> TO PUBLIC, anon, authenticated;

do $$
declare
  fn text;
begin
  foreach fn in array array[
    'public.apply_scpi_reporting_cadence_v6(text)',
    'public.capture_scpi_chantier_health()',
    'public.enforce_scpi_certification_v4_1(text)',
    'public.enforce_scpi_liquidity_doctrine_v5(text)',
    'public.enforce_scpi_metric_evidence_v4_2(text)',
    'public.enforce_scpi_metric_evidence_v4_3(text)',
    'public.enforce_scpi_public_risk_cleanup_v5(text)',
    'public.mark_scpi_changed(text)',
    'public.release_stale_scpi_backfill_jobs(integer)'
  ] loop
    execute format('revoke execute on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end $$;
