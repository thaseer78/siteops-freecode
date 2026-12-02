// ============================================================================
// Supabase Edge Function: send-notification
// In-app and push notification dispatcher with auth enforcement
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

    const { user_id, title, message, action_url, type = "info" } = await req.json();
    if (!user_id || !title) {
      return new Response(JSON.stringify({ error: "user_id and title are required" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Authorization: User can only dispatch notifications to themselves unless they are staff
    const { data: callerProfile } = await serviceClient
      .from("users")
      .select("role")
      .eq("id", user.id)
      .single();

    const isStaff = ["support", "admin", "super_admin"].includes(callerProfile?.role || "");
    if (!isStaff && user_id !== user.id) {
      return new Response(JSON.stringify({ error: "Forbidden: Cannot send notifications to other users." }), {
        status: 403,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Insert in-app notification
    const { data: notification, error: notifErr } = await serviceClient
      .from("notifications")
      .insert({
        user_id,
        title: String(title).slice(0, 150),
        body: String(message || "").slice(0, 1000),
        message: String(message || "").slice(0, 1000),
        action_url: action_url ? String(action_url).slice(0, 500) : null,
        type: String(type).slice(0, 50),
      })
      .select()
      .single();

    if (notifErr) throw notifErr;

    // Optional push delivery
    const { data: pushTokens } = await serviceClient
      .from("push_tokens")
      .select("token")
      .eq("user_id", user_id);

    const expoToken = Deno.env.get("EXPO_ACCESS_TOKEN");
    if (pushTokens && pushTokens.length > 0 && expoToken) {
      const messages = pushTokens.map((p) => ({
        to: p.token,
        sound: "default",
        title,
        body: message,
        data: { url: action_url },
      }));

      await fetch("https://exp.host/--/api/v2/push/send", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${expoToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(messages),
      }).catch((e) => console.error("Push dispatch error:", e));
    }

    return new Response(JSON.stringify({ ok: true, id: notification.id }), {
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
