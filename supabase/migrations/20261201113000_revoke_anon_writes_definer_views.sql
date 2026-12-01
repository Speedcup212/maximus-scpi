-- SEC-20261201-04 : ecritures anonymes via vues SECURITY DEFINER auto-modifiables
--
-- Constat verifie le 01/12/2026 (transaction annulee, UPDATE/DELETE "where false"
-- executes avec le role anon) : deux vues SECURITY DEFINER auto-modifiables
-- acceptaient INSERT / UPDATE / DELETE du role anon. Une vue DEFINER s'execute
-- avec les droits de son proprietaire (postgres), donc la RLS de la table de
-- base est contournee :
--   - public.scpi_annual_fundamentals_certified -> table scpi_annual_fundamentals
--     (324 exercices certifies modifiables ou supprimables avec la cle publique)
--   - public.scpi_qa_guard_review_queue -> table scpi_source_registry
--     (SELECT deja retire le 01/12, ecritures encore ouvertes)
--
-- Consommateurs verifies :
--   - scpi_annual_fundamentals_certified : uniquement scripts/exportScpiAnnualHistory.ts
--     (build Netlify, cle serveur = role service_role, BYPASSRLS). Aucune lecture
--     front. 8 GET sur 24 h, tous "node" (build). Aucune ecriture REST sur 24 h.
--   - scpi_qa_guard_review_queue : aucun consommateur dans le code, aucune ecriture REST.
--
-- Non-regression testee avant application (transaction annulee) :
--   service_role : 324 lignes annuelles, scpi_operational_status 69,
--   scpi_crash_test_strict_v2 PASS_100:69, scpi_crash_test_status PASS:64/FAIL:5,
--   identiques avant/apres. postgres : PASS_100:69 avant/apres.
--
-- Effet attendu : disparition de la derniere ERROR advisor (security_definer_view).
--
-- Rollback (retablit l'etat anterieur, y compris la faille) :
--   alter view public.scpi_annual_fundamentals_certified set (security_invoker = off);
--   grant all on public.scpi_annual_fundamentals_certified to anon, authenticated;
--   grant insert, update, delete, truncate, references, trigger
--     on public.scpi_qa_guard_review_queue to anon, authenticated;

revoke all on public.scpi_annual_fundamentals_certified from anon, authenticated;
alter view public.scpi_annual_fundamentals_certified set (security_invoker = on);

revoke insert, update, delete, truncate, references, trigger
  on public.scpi_qa_guard_review_queue from anon, authenticated;
