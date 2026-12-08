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
  const { data: { user }, error: authError } = await userClient.auth.getUser();
  if (authError || !user) return json({ error: "Invalid or expired session." }, 401);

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
    const { data, error } = await admin.rpc("transition_ober_ride", {
      p_actor_user_id: user.id,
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
