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
  const { data: { user }, error: authError } = await userClient.auth.getUser();
  if (authError || !user) return json({ error: "Invalid or expired session." }, 401);

  try {
    const body = await req.json();
    const available = body.available === true;
    if (available) {
      const latitude = Number(body.latitude);
      const longitude = Number(body.longitude);
      const heading = body.heading_degrees == null ? null : Number(body.heading_degrees);
      const speed = body.speed_mps == null ? null : Number(body.speed_mps);
      if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90 ||
          !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
        return json({ error: "Se requiere una ubicación GPS válida para conectarse." }, 400);
      }
      if (heading !== null && (!Number.isFinite(heading) || heading < 0 || heading > 360)) return json({ error: "Invalid heading." }, 400);
      if (speed !== null && (!Number.isFinite(speed) || speed < 0 || speed > 150)) return json({ error: "Invalid speed." }, 400);

      const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
      const { error: deadlineError } = await admin.rpc("ober_enforce_driver_completion_deadlines");
      if (deadlineError) console.error("Driver completion deadline enforcement failed", deadlineError.message);
      const { data: driver, error: driverError } = await admin.from("driver_profiles")
        .select("onboarding_status,archived_at").eq("user_id", user.id).maybeSingle();
      if (driverError) return json({ error: "Could not validate driver profile." }, 500);
      if (!driver || driver.onboarding_status !== "approved" || driver.archived_at) return json({ error: "Tu cuenta de conductor aún no está aprobada." }, 403);

      const recordedAt = new Date().toISOString();
      const { error: locationError } = await admin.from("driver_live_locations").upsert({
        driver_user_id: user.id, ride_id: null, latitude, longitude,
        heading_degrees: heading, speed_mps: speed, recorded_at: recordedAt,
      }, { onConflict: "driver_user_id" });
      if (locationError) return json({ error: "No se pudo guardar tu ubicación GPS." }, 500);
    }

    const { data, error } = await userClient.rpc("ober_set_driver_availability", { p_available: available });
    if (error) {
      const status = error.code === "42501" ? 403 : error.code === "23514" ? 409 : error.code === "55000" ? 409 : 400;
      return json({ error: error.message || "No se pudo cambiar tu disponibilidad." }, status);
    }
    return json({ result: data });
  } catch {
    return json({ error: "Invalid request body." }, 400);
  }
});
