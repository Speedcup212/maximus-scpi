-- SEC-20261201-03 — Passer 4 vues publiques de trajectoire en security_invoker
-- (advisor Supabase : security_definer_view, niveau ERROR).
--
-- Test préalable dans une transaction annulée (rôle anon), 01/12/2026 :
--                                     definer  invoker
--   scpi_trajectory_metric_status        201      201
--   scpi_trajectory_pilot_latest          54       54
--   scpi_trajectory_pilot_tof             54       54
--   scpi_trajectory_breaks                17        8   (9 lignes hors cohorte publique
--                                                         n'étaient visibles que via le
--                                                         contournement de la RLS)
--   vues publiques consommatrices (signal_gate, pilot_dashboard, valuation_debt,
--   operational_status) : 54 lignes, empreinte md5 identique avant/après.
--
-- Exception documentée : scpi_annual_fundamentals_certified reste SECURITY DEFINER
-- (324 lignes publiques en definer, 0 en invoker : la RLS des tables annuelles ne prévoit
-- pas de lecture anon ; la conversion exige d'abord une politique RLS dédiée).
--
-- ROLLBACK : ALTER VIEW <vue> SET (security_invoker = off);

alter view public.scpi_trajectory_breaks set (security_invoker = on);
alter view public.scpi_trajectory_metric_status set (security_invoker = on);
alter view public.scpi_trajectory_pilot_latest set (security_invoker = on);
alter view public.scpi_trajectory_pilot_tof set (security_invoker = on);
