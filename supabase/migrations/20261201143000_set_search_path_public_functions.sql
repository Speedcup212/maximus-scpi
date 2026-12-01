-- SEC-20261201-05 : fixer le search_path des 17 fonctions signalées par l'advisor
-- (function_search_path_mutable, ticket #269).
--
-- Valeur choisie = chemin effectif actuel des rôles appelants (public, extensions),
-- pg_temp en dernier : aucun changement de résolution des noms pour le code existant.
--
-- Non-régression testée avant application (transaction annulée) : mises à jour neutres
-- sur scpi_indicators, scpi_indicator_history, scpi_source_registry, scpi_bulletins,
-- scpi_backfill_queue et contact_submissions (déclencheurs exécutés), et appel de
-- scpi_period_key / scpi_quarter_end : résultats identiques avant / après.
--
-- Rollback : alter function <signature> reset search_path;

do $$
declare r record;
begin
  for r in
    select p.oid::regprocedure as sig
    from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.proname in (
        'set_updated_at', 'protect_manual_verified_scpi_indicator', 'guard_scpi_indicator_live_quality',
        'update_scpi_source_registry_updated_at', 'handle_new_cgp', 'scpi_source_registry_monitoring_guard',
        'scpi_quarter_end', 'scpi_live_interquarter_guard', 'protect_verified_scpi_registry_same_period',
        'scpi_period_key', 'preserve_verified_scpi_snapshot_on_discovery_failure',
        'protect_manual_verified_scpi_bulletin', 'scpi_backfill_product_family_guard',
        'scpi_live_indicator_guard', 'scpi_cross_quarter_volume_guard',
        'guard_scpi_manual_metric_integrity', 'guard_scpi_indicator_history_auto_quality'
      )
  loop
    execute format('alter function %s set search_path = public, extensions, pg_temp', r.sig);
  end loop;
end $$;
