import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "public, max-age=5" },
});

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "GET") return json({ error: "Method not allowed." }, 405);

  const url = Deno.env.get("SUPABASE_URL");
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !service) return json({ error: "Server configuration incomplete." }, 503);

  try {
    const admin = createClient(url, service, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const freshAfter = new Date(Date.now() - 90_000).toISOString();

    const { data: fresh, error: freshError } = await admin
      .from("driver_live_locations")
      .select("driver_user_id")
      .gte("recorded_at", freshAfter)
      .limit(300);
    if (freshError) throw freshError;
    const freshIds = [...new Set((fresh ?? []).map((row) => row.driver_user_id as string))];
    if (!freshIds.length) return json({ drivers: [] });

    const { data: profiles, error: profileError } = await admin
      .from("driver_profiles")
      .select("user_id")
      .in("user_id", freshIds)
      .eq("onboarding_status", "approved")
      .in("availability_status", ["available", "on_trip"])
      .is("archived_at", null)
      .is("suspended_at", null);
    if (profileError) throw profileError;
    const driverIds = (profiles ?? []).map((row) => row.user_id as string);
    if (!driverIds.length) return json({ drivers: [] });

    const [{ data: locations, error: locationError }, { data: vehicles, error: vehicleError }] = await Promise.all([
      admin.from("driver_live_locations")
        .select("driver_user_id,latitude,longitude,recorded_at")
        .in("driver_user_id", driverIds)
        .gte("recorded_at", freshAfter),
      admin.from("driver_vehicles")
        .select("driver_user_id,service_code,vehicle_type")
        .in("driver_user_id", driverIds)
        .eq("verification_status", "approved")
        .eq("is_active", true),
    ]);
    if (locationError) throw locationError;
    if (vehicleError) throw vehicleError;

    const locationByDriver = new Map((locations ?? []).map((row) => [row.driver_user_id, row]));
    const vehicleByDriver = new Map<string, { service_code: string; vehicle_type: string }>();
    for (const vehicle of vehicles ?? []) {
      if (!vehicleByDriver.has(vehicle.driver_user_id)) {
        vehicleByDriver.set(vehicle.driver_user_id, {
          service_code: vehicle.service_code,
          vehicle_type: vehicle.vehicle_type,
        });
      }
    }

    const serviceLabels: Record<string, string> = {
      taxi: "Taxi",
      moto_taxi: "Moto",
      delivery: "Entrega",
      package: "Envíos",
    };
    const drivers = driverIds.flatMap((driverId) => {
      const location = locationByDriver.get(driverId);
      const vehicle = vehicleByDriver.get(driverId);
      if (!location || !vehicle) return [];
      const latitude = Number(location.latitude);
      const longitude = Number(location.longitude);
      if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return [];
      return [{
        id: driverId,
        label: `OBER ${serviceLabels[vehicle.service_code] ?? "Vehículo"} conectado`,
        latitude,
        longitude,
        vehicleType: vehicle.service_code,
      }];
    });

    return json({ drivers, updated_at: new Date().toISOString() });
  } catch (error) {
    console.error("online-drivers error", error);
    return json({ error: "No se pudo consultar la flota conectada." }, 500);
  }
});
