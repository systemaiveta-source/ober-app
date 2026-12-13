import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store, private" } });

function person(authUser: any, profile: any, userId: string) {
  if (!authUser) return null;
  return {
    user_id: userId,
    email: typeof authUser.email === "string" ? authUser.email : null,
    display_name: profile?.display_name ?? authUser.user_metadata?.full_name ?? authUser.user_metadata?.name ?? null,
    phone_e164: profile?.phone_e164 ?? authUser.phone ?? null,
    username: typeof authUser.user_metadata?.username === "string" ? authUser.user_metadata.username : null,
    country_code: profile?.country_code ?? authUser.user_metadata?.country_code ?? null,
    created_at: authUser.created_at ?? profile?.created_at ?? null,
  };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "GET") return json({ error: "Method not allowed" }, 405);

  const url = Deno.env.get("SUPABASE_URL");
  const anon = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anon || !service) return json({ error: "Server configuration is incomplete." }, 503);

  const authorization = req.headers.get("Authorization") ?? "";
  if (!authorization.startsWith("Bearer ")) return json({ error: "Authentication required." }, 401);
  const userClient = createClient(url, anon, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: { user }, error: authError } = await userClient.auth.getUser();
  if (authError || !user) return json({ error: "Invalid or expired session." }, 401);

  const driverId = new URL(req.url).searchParams.get("driver_user_id")?.trim();
  if (!driverId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(driverId)) {
    return json({ error: "A valid driver_user_id is required." }, 400);
  }

  const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: roles, error: roleError } = await admin.from("user_roles").select("role").eq("user_id", user.id);
  if (roleError) return json({ error: "Could not verify administrator permissions." }, 500);
  if (!(roles ?? []).some((item) => item.role === "super_admin")) {
    return json({ error: "Only the super administrator can view private fleet and passenger details." }, 403);
  }

  try {
    const [{ data: driverProfile, error: driverError }, { data: application, error: applicationError }, { data: profile, error: profileError }, { data: vehicles, error: vehicleError }, { data: ride, error: rideError }] = await Promise.all([
      admin.from("driver_profiles").select("user_id,country_code,city_id,onboarding_status,availability_status,created_at").eq("user_id", driverId).maybeSingle(),
      admin.from("driver_applications").select("legal_name,submitted_at").eq("user_id", driverId).order("submitted_at", { ascending: false }).limit(1).maybeSingle(),
      admin.from("profiles").select("id,display_name,phone_e164,country_code,created_at").eq("id", driverId).maybeSingle(),
      admin.from("driver_vehicles").select("id,driver_user_id,service_code,vehicle_type,make,model,model_year,color,registration_country,registration_number,is_active,verification_status,created_at").eq("driver_user_id", driverId).eq("is_active", true).eq("verification_status", "approved").order("created_at", { ascending: false }).limit(10),
      admin.from("ride_requests").select("id,driver_user_id,customer_user_id,vehicle_id,service_code,passenger_count,country_code,city_id,status,pickup_label,pickup_latitude,pickup_longitude,destination_label,destination_latitude,destination_longitude,requested_at,accepted_at").eq("driver_user_id", driverId).in("status", ["accepted", "driver_arriving", "in_progress"]).order("requested_at", { ascending: false }).limit(1).maybeSingle(),
    ]);
    if (driverError || applicationError || profileError || vehicleError || rideError) {
      throw driverError || applicationError || profileError || vehicleError || rideError;
    }
    if (!driverProfile) return json({ error: "Driver profile not found." }, 404);

    const driverAuth = await admin.auth.admin.getUserById(driverId);
    if (driverAuth.error) throw driverAuth.error;
    const driver = person(driverAuth.data.user, profile, driverId);
    if (driver && application?.legal_name) driver.display_name = application.legal_name;

    const activeVehicle = ride?.vehicle_id
      ? (vehicles ?? []).find((item) => item.id === ride.vehicle_id) ?? null
      : (vehicles ?? [])[0] ?? null;

    let passenger = null;
    const passengerIsOnboard = !!ride && ride.status === "in_progress" && ["taxi", "moto_taxi"].includes(String(ride.service_code));
    if (passengerIsOnboard && ride?.customer_user_id) {
      const [{ data: passengerProfile, error: passengerProfileError }, passengerAuth] = await Promise.all([
        admin.from("profiles").select("id,display_name,phone_e164,country_code,created_at").eq("id", ride.customer_user_id).maybeSingle(),
        admin.auth.admin.getUserById(ride.customer_user_id),
      ]);
      if (passengerProfileError || passengerAuth.error) throw passengerProfileError || passengerAuth.error;
      passenger = person(passengerAuth.data.user, passengerProfile, ride.customer_user_id);
    }

    return json({
      driver,
      vehicle: activeVehicle,
      ride: ride ?? null,
      passenger_status: passengerIsOnboard ? "onboard" : ride ? "assigned_no_passenger" : "empty",
      passenger,
      refreshed_at: new Date().toISOString(),
    });
  } catch (error) {
    console.error("Admin fleet monitor details failed", error instanceof Error ? error.message : error);
    return json({ error: "No se pudo cargar la información privada de monitoreo." }, 500);
  }
});
