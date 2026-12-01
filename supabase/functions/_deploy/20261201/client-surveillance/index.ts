import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { readServiceKey } from "../../../_shared/serviceKey.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const allowOrigins = new Set(["https://maximusscpi.com", "https://www.maximusscpi.com"]);
const headersFor = (request: Request) => {
  const origin = request.headers.get("origin") || "";
  return {
    "Access-Control-Allow-Origin": allowOrigins.has(origin) ? origin : "https://maximusscpi.com",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
    "Content-Type": "application/json",
  };
};
const selectFields = [
  "scpi_slug", "latest_period", "tof", "niveau_tof", "trajectoire_tof", "delta_4obs",
  "niveau_liquidite", "trajectoire_liquidite", "liquidity_basis",
  "liquidity_pressure_pct", "retrait_attente_pct", "liquidity_regime_changed",
  "liquidity_signal_certification", "endettement", "endettement_delta_last",
  "prix_souscription", "prix_reconstitution", "prix_souscription_delta_last",
  "tof_gate", "tof_signal_eligible", "liquidity_gate", "liquidity_signal_eligible",
  "reconstitution_gate", "debt_gate", "market_signal_gate", "data_gate",
].join(",");

Deno.serve(async (request: Request) => {
  const headers = headersFor(request);
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers });

  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (request.method !== "POST") return json({ error: "Méthode non autorisée." }, 405);

  const authorization = request.headers.get("authorization") || "";
  const match = /^Bearer\s+(\S+)$/i.exec(authorization);
  if (!match) return json({ error: "Session requise." }, 401);

  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = readServiceKey((k) => Deno.env.get(k), "scpi_agents");
  if (!url || !anonKey || !serviceKey) {
    console.error("[client-surveillance] Missing Supabase runtime configuration");
    return json({ error: "Service de surveillance indisponible." }, 503);
  }

  try {
    // Authentification serveur explicite, compatible avec les JWT signés ES256.
    // La vérification plateforme est désactivée uniquement parce que celle-ci
    // refusait des requêtes pourtant munies d'un JWT utilisateur valide.
    const userClient = createClient(url, anonKey, {
      auth: { autoRefreshToken: false, persistSession: false },
      global: { headers: { Authorization: authorization } },
    });
    const { data: auth, error: authError } = await userClient.auth.getUser(match[1]);
    if (authError || !auth.user?.id) return json({ error: "Session invalide." }, 401);

    const { data: profile, error: profileError } = await userClient
      .from("profiles").select("status").eq("user_id", auth.user.id).maybeSingle();
    if (profileError || profile?.status !== "active") {
      return json({ error: "Accès non activé." }, 403);
    }

    // L'ID provient de la session vérifiée et non du corps de la requête.
    const { data: positions, error: positionsError } = await userClient
      .from("client_scpi_positions").select("scpi_slug").eq("user_id", auth.user.id);
    if (positionsError) {
      console.error("[client-surveillance] Positions query failed", positionsError.code);
      return json({ error: "Portefeuille inaccessible." }, 503);
    }

    const slugs = [...new Set((positions || []).map((p) => p.scpi_slug).filter(Boolean))];
    if (slugs.length === 0) return json({ data: [] });

    // La clef service ne quitte jamais le serveur. Les SCPI demandées sont
    // exclusivement celles autorisées pour le propriétaire du portefeuille.
    const adminClient = createClient(url, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data, error } = await adminClient
      .from("scpi_trajectory_pilot_dashboard")
      .select(selectFields)
      .in("scpi_slug", slugs);
    if (error) {
      console.error("[client-surveillance] Trajectory query failed", error.code);
      return json({ error: "Données de surveillance indisponibles." }, 503);
    }
    return json({ data: data || [] });
  } catch (error) {
    console.error("[client-surveillance] Unexpected error", error instanceof Error ? error.message : "unknown");
    return json({ error: "Surveillance temporairement indisponible." }, 503);
  }
});
