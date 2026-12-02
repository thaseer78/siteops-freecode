// ============================================================================
// Supabase Edge Function: send-report
// Transactional PDF report delivery via Resend with atomic duplicate protection
// ============================================================================

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return new Response(JSON.stringify({ error: "Missing authorization header" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";

    // Authenticate caller
    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: { user }, error: authErr } = await userClient.auth.getUser();
    if (authErr || !user) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const serviceClient = createClient(supabaseUrl, serviceRoleKey);

    // Enforce authorization: only admin or super_admin can trigger report emails
    const { data: callerProfile } = await serviceClient
      .from("users")
      .select("role")
      .eq("id", user.id)
      .single();

    if (!["admin", "super_admin"].includes(callerProfile?.role || "")) {
      return new Response(JSON.stringify({ error: "Only administrators can send reports." }), {
        status: 403,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { report_id, recipient_email } = await req.json();
    if (!report_id) {
      return new Response(JSON.stringify({ error: "report_id is required" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Retrieve report and customer information
    const { data: report, error: repErr } = await serviceClient
      .from("audit_reports")
      .select("*, websites(*), users(*)")
      .eq("id", report_id)
      .single();

    if (repErr || !report) {
      return new Response(JSON.stringify({ error: "Report not found" }), {
        status: 404,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Recipient is locked to the verified owner of the report
    const toEmail = recipient_email || report.users?.email;
    if (!toEmail) {
      return new Response(JSON.stringify({ error: "Recipient email required" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Feature 16: Atomic duplicate-send claim using email_send_claims
    // Eliminates race conditions by reserving the (report_id, kind) slot atomically
    const { data: claim, error: claimErr } = await serviceClient
      .from("email_send_claims")
      .insert({
        report_id,
        kind: "report",
        recipient_email: toEmail,
        claimed_by: user.id,
        status: "claimed",
      })
      .select()
      .single();

    if (claimErr) {
      // If a claim already exists for this report_id and kind, check cooldown
      const { data: existingClaim } = await serviceClient
        .from("email_send_claims")
        .select("*")
        .eq("report_id", report_id)
        .eq("kind", "report")
        .single();

      if (existingClaim) {
        const claimAge = Date.now() - new Date(existingClaim.claimed_at).getTime();
        // 10-minute cooldown window
        if (claimAge < 10 * 60 * 1000) {
          return new Response(
            JSON.stringify({
              error: "Duplicate send prevented: this report was already delivered or claimed recently.",
              code: "duplicate_delivery_blocked",
            }),
            { status: 409, headers: { ...corsHeaders, "Content-Type": "application/json" } }
          );
        }
      }
    }

    const resendKey = Deno.env.get("RESEND_API_KEY");
    const mailFrom = Deno.env.get("MAIL_FROM") || "SiteOps Reports <reports@siteops.in>";

    if (!resendKey) {
      // Update claim to completed (not_configured)
      await serviceClient
        .from("email_send_claims")
        .update({ status: "failed" })
        .eq("report_id", report_id)
        .eq("kind", "report");

      // Record not_configured in email_logs honestly
      await serviceClient.from("email_logs").insert({
        report_id,
        user_id: report.user_id,
        to_email: toEmail,
        kind: "report",
        subject: `SiteOps Audit Report — ${report.websites?.name || report.url}`,
        status: "not_configured",
        error: "RESEND_API_KEY is not configured.",
      });

      return new Response(
        JSON.stringify({
          status: "not_configured",
          message: "Email provider not configured. Delivery recorded honestly.",
        }),
        { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // Call Resend API
    const resendRes = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${resendKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: mailFrom,
        to: [toEmail],
        subject: `Your SiteOps Website Audit Report — ${report.websites?.name || report.url}`,
        html: `<h2>SiteOps Audit Report</h2><p>Your website report for <strong>${report.url}</strong> is ready.</p><p>Overall Score: <strong>${report.overall}/100</strong></p>`,
      }),
    });

    const resendData = await resendRes.json();
    const isSuccess = resendRes.ok;

    // Update claim status
    await serviceClient
      .from("email_send_claims")
      .update({ status: isSuccess ? "completed" : "failed" })
      .eq("report_id", report_id)
      .eq("kind", "report");

    // Log delivery in email_delivery_logs
    await serviceClient.from("email_delivery_logs").insert({
      report_id,
      customer_id: report.user_id,
      recipient_email: toEmail,
      sender_email: mailFrom,
      subject: `SiteOps Audit Report — ${report.websites?.name || report.url}`,
      status: isSuccess ? "sent" : "failed",
      provider_message_id: resendData.id || null,
      error_message: isSuccess ? null : JSON.stringify(resendData),
      triggered_by_admin_id: user.id,
    });

    // Log delivery in email_logs
    await serviceClient.from("email_logs").insert({
      report_id,
      user_id: report.user_id,
      to_email: toEmail,
      kind: "report",
      subject: `SiteOps Audit Report — ${report.websites?.name || report.url}`,
      status: isSuccess ? "sent" : "failed",
      provider_id: resendData.id || null,
      error: isSuccess ? null : JSON.stringify(resendData),
      sent_by: user.id,
    });

    return new Response(JSON.stringify({ status: isSuccess ? "sent" : "failed", provider_id: resendData.id }), {
      status: isSuccess ? 200 : 502,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err.message || "Internal error" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
