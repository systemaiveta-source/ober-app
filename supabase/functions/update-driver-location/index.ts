import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...corsHeaders, "Content-Type": "application/json" },
});

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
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
  const { data: { user }, error: authError } = await userClient.auth.getUser();
  if (authError || !user) return json({ error: "Invalid or expired session." }, 401);

  try {
    const body = await req.json();
    const rideId = body.ride_id == null || body.ride_id === "" ? null : String(body.ride_id).trim();
    let deliveryOrderId = body.delivery_order_id == null || body.delivery_order_id === "" ? null : String(body.delivery_order_id).trim();
    const latitude = Number(body.latitude);
    const longitude = Number(body.longitude);
    const heading = body.heading_degrees == null ? null : Number(body.heading_degrees);
    const speed = body.speed_mps == null ? null : Number(body.speed_mps);
    const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    if (rideId && !uuidPattern.test(rideId)) return json({ error: "Invalid ride_id." }, 400);
    if (deliveryOrderId && !uuidPattern.test(deliveryOrderId)) return json({ error: "Invalid delivery_order_id." }, 400);
    if (rideId && deliveryOrderId) return json({ error: "Only one active service can own this GPS update." }, 400);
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
    // Resolve legacy GPS updates to the sole active delivery, never ambiguously.
    if (!rideId && !deliveryOrderId) {
      const [{ data: activeRides, error: activeRidesError }, { data: activeDeliveries, error: activeDeliveriesError }] = await Promise.all([
        admin.from("ride_requests").select("id").eq("driver_user_id", user.id).in("status", ["accepted", "driver_arriving", "in_progress"]).limit(2),
        admin.from("external_delivery_orders").select("id").eq("assigned_driver_user_id", user.id).in("status", ["accepted", "at_pickup", "picked_up", "in_transit"]).limit(2),
      ]);
      if (activeRidesError || activeDeliveriesError) return json({ error: "Could not resolve active driver service." }, 500);
      if ((activeRides?.length ?? 0) > 0 && (activeDeliveries?.length ?? 0) > 0) return json({ error: "GPS update is ambiguous between an active ride and delivery." }, 409);
      if ((activeRides?.length ?? 0) === 0 && (activeDeliveries?.length ?? 0) === 1) deliveryOrderId = activeDeliveries![0]!.id;
      if ((activeDeliveries?.length ?? 0) > 1 && (activeRides?.length ?? 0) === 0) return json({ error: "More than one active delivery is assigned; include delivery_order_id." }, 409);
    }
    const { data: driver, error: driverError } = await admin.from("driver_profiles")
      .select("onboarding_status,availability_status,archived_at")
      .eq("user_id", user.id).maybeSingle();
    if (driverError) return json({ error: "Could not validate driver profile." }, 500);
    if (!driver || driver.onboarding_status !== "approved" || driver.archived_at) return json({ error: "Driver is not approved." }, 403);

    if (rideId) {
      const { data: ride, error: rideError } = await admin.from("ride_requests")
        .select("id,status,driver_user_id")
        .eq("id", rideId).eq("driver_user_id", user.id).maybeSingle();
      if (rideError) return json({ error: "Could not validate active ride." }, 500);
      if (!ride || !["accepted", "driver_arriving", "in_progress"].includes(ride.status)) {
        return json({ error: "This ride is not assigned and active for this driver." }, 403);
      }
    } else if (deliveryOrderId) {
      const { data: delivery, error: deliveryError } = await admin.from("external_delivery_orders")
        .select("id,status,assigned_driver_user_id")
        .eq("id", deliveryOrderId).eq("assigned_driver_user_id", user.id).maybeSingle();
      if (deliveryError) return json({ error: "Could not validate active delivery." }, 500);
      if (!delivery || !["accepted", "at_pickup", "picked_up", "in_transit"].includes(delivery.status)) {
        return json({ error: "This delivery is not assigned and active for this driver." }, 403);
      }
    } else if (driver.availability_status !== "available") {
      return json({ error: "Only an approved online driver can publish an idle location." }, 403);
    }

    const { data: previous } = await admin.from("driver_live_locations")
      .select("recorded_at").eq("driver_user_id", user.id).maybeSingle();
    if (previous && Date.now() - new Date(previous.recorded_at).getTime() < 1500) {
      return json({ error: "Location update is arriving too frequently." }, 429);
    }

    const recordedAt = new Date().toISOString();
    const { error: writeError } = await admin.from("driver_live_locations").upsert({
      driver_user_id: user.id,
      ride_id: rideId,
      external_delivery_order_id: deliveryOrderId,
      latitude,
      longitude,
      heading_degrees: heading,
      speed_mps: speed,
      recorded_at: recordedAt,
    }, { onConflict: "driver_user_id" });
    if (writeError) {
      console.error("Driver GPS upsert failed", writeError.code, writeError.message);
      return json({ error: "Could not save driver location." }, 500);
    }
    return json({ success: true, recorded_at: recordedAt });
  } catch {
    return json({ error: "Invalid location update." }, 400);
  }
});
