import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...cors, "Content-Type": "application/json" },
});


Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);
  const url = Deno.env.get("SUPABASE_URL");
  const anon = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const authorization = req.headers.get("Authorization") ?? "";
  if (!url || !anon || !service) return json({ error: "Server configuration incomplete." }, 503);
  if (!authorization.startsWith("Bearer ")) return json({ error: "Authentication required." }, 401);

  const userClient = createClient(url, anon, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  // Verify the signed access token locally through the project's cached JWKS.
  // Avoid an Auth network lookup before each driver delivery action.
  const { data: claimsData, error: authError } = await userClient.auth.getClaims(authorization.slice(7));
  const claims = claimsData?.claims;
  const userId = typeof claims?.sub === "string" ? claims.sub : null;
  const sessionId = typeof claims?.session_id === "string" ? claims.session_id : null;
  if (authError || !userId || !sessionId) return json({ error: "Invalid or expired session." }, 401);

  try {
    const body = await req.json();
    const orderId = String(body.order_id ?? "");
    const action = String(body.action ?? "");
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    if (!uuid.test(orderId)) return json({ error: "A valid order_id is required." }, 400);
    const transitions: Record<string, string> = {
      arrive: "at_pickup",
      picked_up: "picked_up",
      start_delivery: "in_transit",
      delivered: "delivered",
    };
    const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: validSession, error: sessionError } = await admin.rpc("ober_validate_driver_session", {
      p_user_id: userId,
      p_session_id: sessionId,
    });
    if (sessionError || validSession !== true) return json({ error: "Invalid or expired session." }, 401);
    if (action === "accept" || action === "decline") {
      const { data, error } = await admin.rpc("ober_respond_external_delivery_offer", {
        p_delivery_id: orderId,
        p_driver_user_id: userId,
        p_action: action,
      });
      if (error) {
        console.error("External delivery acceptance rejected", error.code, error.message);
        const status = error.code === "42501" ? 403 : error.code === "40001" ? 409 : 400;
        return json({ error: error.message || "Delivery offer is no longer available." }, status);
      }

    return json({ result: data });
    }
    if (action === "payment_received") {
      const { data, error } = await admin.rpc("ober_confirm_external_delivery_payment", {
        p_delivery_id: orderId,
        p_driver_user_id: userId,
      });
      if (error) {
        console.error("External delivery payment confirmation rejected", error.code, error.message);
        const status = error.code === "42501" ? 403 : error.code === "40001" ? 409 : 400;
        return json({ error: error.message || "Delivery payment could not be confirmed." }, status);
      }
      return json({ result: data });
    }
    const nextStatus = transitions[action];
    if (!nextStatus) return json({ error: "Unsupported delivery action." }, 400);
    const { data, error } = await admin.rpc("ober_transition_external_delivery", {
      p_order_id: orderId,
      p_driver_user_id: userId,
      p_next_status: nextStatus,
      p_details: {},
    });
    if (error) {
      console.error("External delivery transition rejected", error.code, error.message);
      const status = error.code === "42501" ? 403 : error.code === "40001" ? 409 : 400;
      return json({ error: error.message || "Delivery status could not be changed." }, status);
    }

    return json({ result: data });
  } catch (error) {
    console.error("Invalid external delivery action", error);
    return json({ error: "Invalid request body." }, 400);
  }
});
