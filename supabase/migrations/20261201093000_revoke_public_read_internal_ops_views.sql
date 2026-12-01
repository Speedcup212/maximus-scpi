-- SEC-20261201-02 — Retirer la lecture publique (anon / authenticated) des 11 vues
-- internes de pilotage, signalées « security_definer_view » (ERROR) par l'advisor.
--
-- Ces vues SECURITY DEFINER exposaient à quiconque détient la clé publique l'état
-- interne des pipelines (backfill, garde-fous d'ingestion, file QA, crash test,
-- statut Netlify). Aucune ne contient de données clients.
--
-- Vérifications préalables (01/12/2026) :
--   - aucune lecture par le front (src/) ; lectures 24 h dans les journaux : sb_secret uniquement ;
--   - vues dépendantes : SECURITY DEFINER (contrôle des droits au propriétaire postgres)
--     ou dans maximus_agents (non exposé) ; fonctions appelantes exécutées par postgres
--     (pg_cron) ou service_role : non concernées par ce retrait.
--
-- Hors périmètre (lecture publique volontaire, consommée par des vues publiques en
-- security_invoker de la trajectoire et du radar) : scpi_annual_fundamentals_certified,
-- scpi_trajectory_breaks, scpi_trajectory_metric_status, scpi_trajectory_pilot_latest,
-- scpi_trajectory_pilot_tof.
--
-- Les vues restent SECURITY DEFINER : les passer en security_invoker changerait les
-- droits vérifiés pour service_role sur les tables sous-jacentes (maximus_agents).
--
-- ROLLBACK : GRANT SELECT ON <vue> TO anon, authenticated;

revoke select on
  public.scpi_backfill_progress,
  public.scpi_chantier_health,
  public.scpi_crash_test_status,
  public.scpi_crash_test_strict_v2,
  public.scpi_daily_publish_batch,
  public.scpi_ingestion_guardrail_extended,
  public.scpi_ingestion_guardrail_violations,
  public.scpi_netlify_daily_status,
  public.scpi_phase3_industrial_status,
  public.scpi_qa_guard_review_queue,
  public.scpi_surveillance_readiness_v1
from anon, authenticated;
