import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !anonKey || !serviceKey) return json({ error: "Server configuration is incomplete." }, 503);

  const authorization = req.headers.get("Authorization") ?? "";
  if (!authorization.startsWith("Bearer ")) return json({ error: "Authentication required." }, 401);

  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  // Verify the signed access token locally through the project's cached JWKS.
  // This avoids a second network round trip to Auth on every ride-state button.
  const { data: claimsData, error: authError } = await userClient.auth.getClaims(authorization.slice(7));
  const claims = claimsData?.claims;
  const userId = typeof claims?.sub === "string" ? claims.sub : null;
  const sessionId = typeof claims?.session_id === "string" ? claims.session_id : null;
  if (authError || !userId || !sessionId) return json({ error: "Invalid or expired session." }, 401);

  try {
    const body = await req.json();
    const rideId = String(body.ride_id ?? "");
    const action = String(body.action ?? "");
    const vehicleId = body.vehicle_id == null || body.vehicle_id === "" ? null : String(body.vehicle_id);
    const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    if (!uuidPattern.test(rideId)) return json({ error: "A valid ride_id is required." }, 400);
    if (!["accept", "decline", "arrive", "start", "complete", "cancel"].includes(action)) {
      return json({ error: "Unsupported ride action." }, 400);
    }
    if (vehicleId && !uuidPattern.test(vehicleId)) return json({ error: "Invalid vehicle_id." }, 400);
    if (action === "accept" && !vehicleId) return json({ error: "Select an approved vehicle to accept this ride." }, 400);

    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: validSession, error: sessionError } = await admin.rpc("ober_validate_driver_session", {
      p_user_id: userId,
      p_session_id: sessionId,
    });
    if (sessionError || validSession !== true) return json({ error: "Invalid or expired session." }, 401);
    if (action === "accept") {
      const [{ data: ride, error: rideError }, { data: driver, error: driverError }] = await Promise.all([
        admin.from("ride_requests").select("country_code,service_code,vehicle_category,status,package_details").eq("id", rideId).maybeSingle(),
        admin.from("driver_profiles").select("country_code").eq("user_id", userId).maybeSingle(),
      ]);
      if (rideError || driverError) return json({ error: "Unable to validate the requested service." }, 500);
      if (!ride || !driver) return json({ error: "Ride or driver profile not found." }, 404);
      if (ride.country_code !== driver.country_code) return json({ error: "This ride is outside your registered country." }, 403);
      const corporateDispatch = ride.package_details?.corporate_dispatch;
      if (corporateDispatch?.company_id) {
        const [{ data: membership, error: membershipError }, { data: assignment, error: assignmentError }] = await Promise.all([
          admin.from("ober_corporate_driver_memberships").select("id")
            .eq("company_id", corporateDispatch.company_id).eq("driver_user_id", userId).eq("status", "active").maybeSingle(),
          admin.from("ober_corporate_company_vehicles").select("id")
            .eq("company_id", corporateDispatch.company_id).eq("driver_user_id", userId).eq("status", "active")
            .eq("vehicle_id", vehicleId).maybeSingle(),
        ]);
        if (membershipError || assignmentError) return json({ error: "Unable to validate corporate fleet authorization." }, 500);
        if (!membership || !assignment) return json({ error: "Este servicio pertenece a otra flota o tu vinculación ya no está activa." }, 403);
        // The database transition RPC atomically requires a live pending offer
        // addressed to this driver. Corporate membership + vehicle assignment
        // still confine fallback acceptance to the originating company fleet.
      }
      if (ride.service_code === "taxi") {
        const { data: vehicle, error: vehicleError } = await admin.from("driver_vehicles")
          .select("service_code,vehicle_category,verification_status,is_active")
          .eq("id", vehicleId).eq("driver_user_id", userId).maybeSingle();
        if (vehicleError) return json({ error: "Unable to validate the selected vehicle category." }, 500);
        const ranks: Record<string, number> = { economico: 1, estandar: 2, comfort: 3, xl: 4, premium: 5 };
        const vehicleRank = ranks[String(vehicle?.vehicle_category ?? "economico")] ?? 0;
        const requestedRank = ranks[String(ride.vehicle_category ?? "economico")] ?? 99;
        if (!vehicle || vehicle.service_code !== "taxi" || vehicle.verification_status !== "approved" || vehicle.is_active !== true || vehicleRank < requestedRank) {
          return json({ error: "El vehículo seleccionado no cumple la categoría solicitada para este viaje." }, 403);
        }
      }
      const { data: market, error: marketError } = await admin.from("market_settings")
        .select("is_enabled,enabled_service_codes")
        .eq("country_code", driver.country_code)
        .maybeSingle();
      if (marketError) return json({ error: "Unable to validate country service settings." }, 500);
      const enabledServices = Array.isArray(market?.enabled_service_codes) ? market.enabled_service_codes : ["taxi"];
      if (!market?.is_enabled || !enabledServices.includes(ride.service_code)) {
        return json({ error: "This service is currently disabled in your country." }, 409);
      }
    }
    const { data, error } = await admin.rpc("transition_ober_ride", {
      p_actor_user_id: userId,
      p_ride_id: rideId,
      p_action: action,
      p_vehicle_id: vehicleId,
    });
    if (error) {
      console.error("Ride transition rejected", error.code, error.message);
      const status = error.code === "P0002" ? 404 :
        ["42501"].includes(error.code) ? 403 :
        ["40001", "23505"].includes(error.code) ? 409 : 400;
      return json({ error: error.message || "Ride status could not be changed." }, status);
    }
    return json({ result: data });
  } catch (error) {
    console.error("Invalid ride transition request", error);
    return json({ error: "Invalid request body." }, 400);
  }
});
