// ============================================================================
// Supabase Edge Function: run-audit
// Runs Google PageSpeed Insights audit with SSRF protection and timeouts
// ============================================================================

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

// SSRF Defense: Check for forbidden private/internal targets
function isForbiddenTarget(urlString: string): boolean {
  try {
    const parsed = new URL(urlString);
    if (!["http:", "https:"].includes(parsed.protocol)) return true;
    const host = parsed.hostname.toLowerCase();
    if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".internal") || host.endsWith(".local")) {
      return true;
    }
    // Match private IP ranges: 127.*, 10.*, 192.168.*, 169.254.*, 172.16-31.*
    if (
      /^127\./.test(host) ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^169\.254\./.test(host) ||
      /^172\.(1[6-9]|2[0-9]|3[0-1])\./.test(host) ||
      host === "0.0.0.0" ||
      host === "::1"
    ) {
      return true;
    }
    return false;
  } catch {
    return true;
  }
}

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

    const { audit_request_id } = await req.json();
    if (!audit_request_id) {
      return new Response(JSON.stringify({ error: "audit_request_id is required" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Retrieve request details
    const { data: request, error: reqErr } = await serviceClient
      .from("audit_requests")
      .select("*, websites(*)")
      .eq("id", audit_request_id)
      .single();

    if (reqErr || !request) {
      return new Response(JSON.stringify({ error: "Audit request not found" }), {
        status: 404,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Enforce authorization: user must own request or be staff
    const { data: callerProfile } = await serviceClient
      .from("users")
      .select("role")
      .eq("id", user.id)
      .single();

    const isStaff = ["support", "admin", "super_admin"].includes(callerProfile?.role || "");
    if (!isStaff && request.user_id !== user.id) {
      return new Response(JSON.stringify({ error: "Forbidden" }), {
        status: 403,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const targetUrl = request.websites.url;
    if (isForbiddenTarget(targetUrl)) {
      await serviceClient
        .from("audit_requests")
        .update({
          status: "failed",
          error: "Target URL rejected: internal/private addresses are forbidden.",
          completed_at: new Date().toISOString(),
        })
        .eq("id", audit_request_id);

      return new Response(JSON.stringify({ error: "Target URL is not permitted." }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Mark in_progress
    await serviceClient
      .from("audit_requests")
      .update({ status: "in_progress", started_at: new Date().toISOString() })
      .eq("id", audit_request_id);

    const psiKey = Deno.env.get("PAGESPEED_API_KEY");
    const psiUrl = `https://www.googleapis.com/pagespeedonline/v5/runPagespeed?url=${encodeURIComponent(
      targetUrl
    )}&category=performance&category=accessibility&category=best-practices&category=seo&strategy=mobile${
      psiKey ? `&key=${psiKey}` : ""
    }`;

    // 60-second AbortController timeout
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 60000);

    let psiRes: Response;
    try {
      psiRes = await fetch(psiUrl, { signal: controller.signal });
    } catch (e: any) {
      clearTimeout(timeoutId);
      const isTimeout = e.name === "AbortError";
      const errorMsg = isTimeout ? "PageSpeed Insights call timed out after 60s." : e.message;
      await serviceClient
        .from("audit_requests")
        .update({ status: "failed", error: errorMsg, completed_at: new Date().toISOString() })
        .eq("id", audit_request_id);

      return new Response(JSON.stringify({ status: "failed", error: errorMsg }), {
        status: 504,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    clearTimeout(timeoutId);

    if (!psiRes.ok) {
      const errText = await psiRes.text();
      await serviceClient
        .from("audit_requests")
        .update({
          status: "failed",
          error: `PageSpeed Insights error (${psiRes.status}): ${errText.slice(0, 300)}`,
          completed_at: new Date().toISOString(),
        })
        .eq("id", audit_request_id);

      return new Response(JSON.stringify({ status: "failed", error: errText }), {
        status: 502,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const psiData = await psiRes.json();
    const categories = psiData.lighthouseResult?.categories || {};
    const perf = Math.round((categories.performance?.score || 0) * 100);
    const acc = Math.round((categories.accessibility?.score || 0) * 100);
    const bp = Math.round((categories["best-practices"]?.score || 0) * 100);
    const seo = Math.round((categories.seo?.score || 0) * 100);
    const overall = Math.round((perf + acc + bp + seo) / 4);

    // Insert audit report
    const { data: report, error: repErr } = await serviceClient
      .from("audit_reports")
      .insert({
        audit_request_id,
        website_id: request.website_id,
        user_id: request.user_id,
        customer_id: request.customer_id,
        status: "completed",
        url: targetUrl,
        strategy: "mobile",
        performance: perf,
        accessibility: acc,
        best_practices: bp,
        seo: seo,
        overall,
        metrics: psiData.lighthouseResult?.audits || {},
        findings: [],
        audited_at: new Date().toISOString(),
      })
      .select()
      .single();

    if (repErr) throw repErr;

    // Mark request completed
    await serviceClient
      .from("audit_requests")
      .update({
        status: "completed",
        completed_at: new Date().toISOString(),
      })
      .eq("id", audit_request_id);

    return new Response(JSON.stringify({ status: "completed", report_id: report.id }), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err.message || "Internal error" }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
