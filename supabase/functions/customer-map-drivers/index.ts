import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
}
function distanceKm(aLat: number, aLon: number, bLat: number, bLon: number) {
  const rad = (v: number) => v * Math.PI / 180;
  const dLat = rad(bLat - aLat), dLon = rad(bLon - aLon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(aLat)) * Math.cos(rad(bLat)) * Math.sin(dLon / 2) ** 2;
  return 6371.0088 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h)));
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const url = Deno.env.get("SUPABASE_URL");
  const anon = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
  const secret = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anon || !secret) return json({ error: "Server configuration is incomplete." }, 503);
  const authorization = req.headers.get("Authorization") ?? "";
  if (!authorization.startsWith("Bearer ")) return json({ error: "Authentication required." }, 401);
  const userClient = createClient(url, anon, { global: { headers: { Authorization: authorization } }, auth: { persistSession: false, autoRefreshToken: false } });
  const { data: { user }, error: authError } = await userClient.auth.getUser();
  if (authError || !user) return json({ error: "Invalid session." }, 401);

  try {
    const body = await req.json();
    const latitude = Number(body.latitude), longitude = Number(body.longitude);
    const countryCode = String(body.country_code ?? "").toUpperCase();
    const cityId = body.city_id ? String(body.city_id) : null;
    if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90 || !Number.isFinite(longitude) || longitude < -180 || longitude > 180 || !/^[A-Z]{2}$/.test(countryCode)) {
      return json({ error: "A valid map center and country are required." }, 400);
    }
    const admin = createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false } });
    const [{ data: settings }, { data: drivers, error: driversError }] = await Promise.all([
      admin.from("market_settings").select("driver_dispatch_radius_km").eq("country_code", countryCode).maybeSingle(),
      admin.from("driver_profiles").select("user_id,country_code,city_id,availability_status,onboarding_status").eq("country_code", countryCode).eq("availability_status", "available").eq("onboarding_status", "approved").is("archived_at", null).limit(500),
    ]);
    if (driversError) return json({ error: "Unable to load available drivers." }, 500);
    const radius = Math.min(100, Math.max(1, Number(settings?.driver_dispatch_radius_km ?? 25)));
    const driverIds = (drivers ?? []).filter(d => !cityId || !d.city_id || d.city_id === cityId).map(d => d.user_id);
    if (!driverIds.length) return json({ drivers: [], radius_km: radius });
    const [{ data: locations, error: locationError }, { data: vehicles, error: vehicleError }, { data: wallets, error: walletError }, { data: activeRides, error: rideError }] = await Promise.all([
      admin.from("driver_live_locations").select("driver_user_id,latitude,longitude,recorded_at").in("driver_user_id", driverIds),
      admin.from("driver_vehicles").select("id,driver_user_id,service_code,vehicle_type,make,model,color,registration_number,verification_status,is_active").in("driver_user_id", driverIds).eq("verification_status", "approved").eq("is_active", true).in("service_code", ["taxi", "moto_taxi"]),
      admin.from("driver_wallets").select("driver_user_id,balance_minor").in("driver_user_id", driverIds),
      admin.from("ride_requests").select("driver_user_id").in("driver_user_id", driverIds).in("status", ["accepted", "driver_arriving", "in_progress"]),
    ]);
    if (locationError || vehicleError || walletError || rideError) return json({ error: "Unable to load live vehicle availability." }, 500);
    const busy = new Set((activeRides ?? []).map(r => r.driver_user_id));
    const walletByDriver = new Map((wallets ?? []).map(w => [w.driver_user_id, Number(w.balance_minor ?? 0)]));
    const latestLocation = new Map<string, Record<string, unknown>>();
    for (const location of locations ?? []) {
      const previous = latestLocation.get(location.driver_user_id);
      if (!previous || new Date(String(location.recorded_at)).getTime() > new Date(String(previous.recorded_at)).getTime()) latestLocation.set(location.driver_user_id, location);
    }
    const available = [];
    for (const vehicle of vehicles ?? []) {
      const driverId = vehicle.driver_user_id;
      if (busy.has(driverId) || (walletByDriver.get(driverId) ?? 0) <= 0) continue;
      const loc = latestLocation.get(driverId);
      if (!loc) continue;
      const age = Date.now() - new Date(String(loc.recorded_at)).getTime();
      if (!Number.isFinite(age) || age < -30000 || age > 90000) continue;
      const lat = Number(loc.latitude), lon = Number(loc.longitude);
      const distance = distanceKm(latitude, longitude, lat, lon);
      if (!Number.isFinite(distance) || distance > radius) continue;
      available.push({
        id: vehicle.id, driver_user_id: driverId, latitude: Math.round(lat * 1000) / 1000, longitude: Math.round(lon * 1000) / 1000,
        service_code: vehicle.service_code, vehicle_type: vehicle.vehicle_type,
        make: vehicle.make, model: vehicle.model, color: vehicle.color,
        registration_number: vehicle.registration_number, distance_km: Math.round(distance * 10) / 10,
        recorded_at: loc.recorded_at,
      });
    }
    return json({ drivers: available, radius_km: radius });
  } catch (error) {
    console.error("Customer map drivers failed", error);
    return json({ error: "Could not load nearby vehicles." }, 500);
  }
});
