import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" },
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
  const { data: claimsData, error: authError } = await userClient.auth.getClaims(authorization.slice(7));
  const claims = claimsData?.claims;
  const userId = typeof claims?.sub === "string" ? claims.sub : null;
  const sessionId = typeof claims?.session_id === "string" ? claims.session_id : null;
  if (authError || !userId || !sessionId) return json({ error: "Invalid or expired session." }, 401);

  try {
    const body = await req.json();
    const deliveryId = String(body.delivery_id ?? "").trim();
    const latitude = Number(body.latitude);
    const longitude = Number(body.longitude);
    const heading = body.heading_degrees == null ? null : Number(body.heading_degrees);
    const speed = body.speed_mps == null ? null : Number(body.speed_mps);
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

    if (!uuid.test(deliveryId)) return json({ error: "Invalid delivery_id." }, 400);
    if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90 ||
        !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
      return json({ error: "Invalid GPS coordinates." }, 400);
    }
    if (heading !== null && (!Number.isFinite(heading) || heading < 0 || heading > 360)) {
      return json({ error: "Invalid heading." }, 400);
    }
    if (speed !== null && (!Number.isFinite(speed) || speed < 0 || speed > 150)) {
      return json({ error: "Invalid speed." }, 400);
    }

    const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: validSession, error: sessionError } = await admin.rpc("ober_validate_driver_session", {
      p_user_id: userId,
      p_session_id: sessionId,
    });
    if (sessionError || validSession !== true) return json({ error: "Invalid or expired session." }, 401);

    const { data: order, error: orderError } = await admin.from("external_delivery_orders")
      .select("id,status,assigned_driver_user_id")
      .eq("id", deliveryId).eq("assigned_driver_user_id", userId).maybeSingle();
    if (orderError) return json({ error: "Could not validate assigned delivery." }, 500);
    if (!order || !["accepted", "at_pickup", "picked_up", "in_transit"].includes(order.status)) {
      return json({ error: "This delivery is not assigned and active for this driver." }, 403);
    }

    const { data: previous, error: previousError } = await admin.from("external_delivery_live_locations")
      .select("recorded_at").eq("delivery_order_id", deliveryId).maybeSingle();
    if (previousError) return json({ error: "Could not validate GPS update interval." }, 500);
    if (previous && Date.now() - new Date(previous.recorded_at).getTime() < 1500) {
      return json({ error: "Location update is arriving too frequently." }, 429);
    }

    const recordedAt = new Date().toISOString();
    const { error: writeError } = await admin.from("external_delivery_live_locations").upsert({
      delivery_order_id: deliveryId,
      driver_user_id: userId,
      latitude,
      longitude,
      heading_degrees: heading,
      speed_mps: speed,
      recorded_at: recordedAt,
      updated_at: recordedAt,
    }, { onConflict: "delivery_order_id" });
    if (writeError) {
      console.error("External delivery GPS upsert failed", writeError.code, writeError.message);
      return json({ error: "Could not save delivery location." }, 500);
    }
    return json({ success: true, recorded_at: recordedAt });
  } catch {
    return json({ error: "Invalid location update." }, 400);
  }
});
