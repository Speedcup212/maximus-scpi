import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { readServiceKey } from "../_shared/serviceKey.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const body = await req.json().catch(() => ({}));
    const request_id = body?.request_id;

    if (!request_id) {
      return new Response(
        JSON.stringify({ ok: false, error: "request_id missing" }),
        {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        },
      );
    }

    const SUPABASE_URL = Deno.env.get("SUPABASE_URL");
    const SERVICE_ROLE_KEY = readServiceKey((k) => Deno.env.get(k), "scpi_agents");
    if (!SUPABASE_URL || !SERVICE_ROLE_KEY) {
      throw new Error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
    }

    const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);

    // 1) Lire le lead en base
    const { data: lead, error: leadErr } = await supabase
      .from("contact_submissions")
      .select(
        [
          "id",
          "created_at",
          "form_type",
          "context_slug",
          "page_url",
          "email",
          "prenom",
          "nom",
          "telephone",
          "utm_source",
          "utm_medium",
          "utm_campaign",
          "gclid",
          "answers",
          "notified_at",
        ].join(","),
      )
      .eq("request_id", request_id)
      .maybeSingle();

    if (leadErr) throw new Error(leadErr.message);
    if (!lead) throw new Error("Lead not found for request_id");

    // 2) Anti-doublon: déjà notifié => stop
    if (lead.notified_at) {
      return new Response(JSON.stringify({ ok: true, skipped: true }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const ADMIN_EMAIL = Deno.env.get("ADMIN_EMAIL");
    const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY");

    if (!ADMIN_EMAIL) throw new Error("Missing ADMIN_EMAIL secret");
    if (!RESEND_API_KEY) throw new Error("Missing RESEND_API_KEY secret");

    const fullName = `${lead.prenom ?? ""} ${lead.nom ?? ""}`.trim();

    const subject = `Nouveau lead — ${lead.form_type || "n/a"} (${lead.context_slug || "n/a"})`;

    const text = [
      `Date: ${lead.created_at}`,
      `Email: ${lead.email}`,
      `Nom: ${fullName || "n/a"}`,
      `Téléphone: ${lead.telephone ?? "n/a"}`,
      `Page: ${lead.page_url ?? "n/a"}`,
      `Form: ${lead.form_type ?? "n/a"}`,
      `Context: ${lead.context_slug ?? "n/a"}`,
      `UTM: ${lead.utm_source ?? ""} / ${lead.utm_medium ?? ""} / ${lead.utm_campaign ?? ""}`,
      `gclid: ${lead.gclid ?? ""}`,
      `Answers: ${JSON.stringify(lead.answers ?? {})}`,
      `request_id: ${request_id}`,
    ].join("\n");

    // 3) Envoi email via Resend
    const resendResp = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${RESEND_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        // IMPORTANT: adapte "from" selon ton compte Resend (domaine vérifié recommandé)
        from: "MaximusSCPI <onboarding@resend.dev>",
        to: [ADMIN_EMAIL],
        subject,
        text,
      }),
    });

    if (!resendResp.ok) {
      const errText = await resendResp.text();

      // log d'erreur en base
      await supabase
        .from("contact_submissions")
        .update({ notified_error: errText })
        .eq("request_id", request_id);

      throw new Error(`Resend error: ${errText}`);
    }

    // 4) Marquer comme notifié
    await supabase
      .from("contact_submissions")
      .update({ notified_at: new Date().toISOString(), notified_error: null })
      .eq("request_id", request_id);

    return new Response(JSON.stringify({ ok: true }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (e) {
    return new Response(JSON.stringify({ ok: false, error: String(e) }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
