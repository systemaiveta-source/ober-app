import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

const activeRideStatuses = ["accepted", "driver_arriving", "in_progress"];
const activeDeliveryStatuses = ["accepted", "at_pickup", "picked_up", "in_transit"];

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Método no permitido." }, 405);

  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const authorization = req.headers.get("Authorization") || "";
  const token = authorization.replace(/^Bearer\s+/i, "").trim();
  if (!url || !anonKey || !serviceKey) return json({ error: "La configuración del servidor está incompleta." }, 503);
  if (!token) return json({ error: "Inicia sesión para administrar tu flota." }, 401);

  try {
    const authClient = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: authData, error: authError } = await authClient.auth.getUser(token);
    if (authError || !authData.user) return json({ error: "La sesión no es válida. Inicia sesión nuevamente." }, 401);

    const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const userId = authData.user.id;
    const body = await req.json().catch(() => ({})) as Record<string, unknown>;
    const action = String(body.action || "get");

    if (action === "register_company") {
      const companyName = String(body.company_name || "").trim().slice(0, 120);
      const countryCode = String(body.country_code || "").trim().toUpperCase();
      const cityName = String(body.city_name || "").trim().slice(0, 120);
      const contactPhone = String(body.contact_phone || "").trim().slice(0, 32);
      if (companyName.length < 2 || cityName.length < 2 || !/^[A-Z]{2}$/.test(countryCode)) {
        return json({ error: "Completa el nombre de la empresa, país y ciudad." }, 400);
      }
      const { data: existing, error: existingError } = await admin
        .from("corporate_companies").select("id").eq("owner_user_id", userId).maybeSingle();
      if (existingError) throw existingError;
      if (existing) return json({ error: "Esta cuenta ya tiene una empresa corporativa registrada." }, 409);
      const { data: company, error } = await admin.from("corporate_companies").insert({
        owner_user_id: userId,
        company_name: companyName,
        country_code: countryCode,
        city_name: cityName,
        contact_phone: contactPhone || null,
      }).select("id,company_name,country_code,city_name,contact_phone,is_active,created_at").single();
      if (error) throw error;
      return json({ company, drivers: [] }, 201);
    }

    const { data: company, error: companyError } = await admin
      .from("corporate_companies")
      .select("id,owner_user_id,company_name,country_code,city_name,contact_phone,is_active,created_at")
      .eq("owner_user_id", userId)
      .maybeSingle();
    if (companyError) throw companyError;
    if (!company) return json({ company: null, drivers: [] });

    if (!company.is_active) return json({ error: "La cuenta corporativa está desactivada. Contacta al equipo Ober." }, 403);

    if (action === "add_driver") {
      const phone = String(body.phone || "").trim().replace(/[\s()-]/g, "");
      if (!/^\+[1-9]\d{5,14}$/.test(phone)) {
        return json({ error: "Escribe el teléfono del conductor con código de país, por ejemplo +505XXXXXXXX." }, 400);
      }

      const [{ data: profiles, error: profileError }, { data: byDriverPhone, error: phoneError }] = await Promise.all([
        admin.from("profiles").select("id").eq("phone_e164", phone).limit(10),
        admin.from("driver_profiles").select("user_id").eq("phone_number", phone).limit(10),
      ]);
      if (profileError || phoneError) throw profileError || phoneError;
      const candidateIds = [...new Set([
        ...(profiles || []).map((row: { id: string }) => row.id),
        ...(byDriverPhone || []).map((row: { user_id: string }) => row.user_id),
      ])];
      if (candidateIds.length === 0) return json({ error: "No encontramos una cuenta Ober con ese teléfono." }, 404);

      const { data: approvedDrivers, error: driverError } = await admin
        .from("driver_profiles")
        .select("user_id,onboarding_status,availability_status,archived_at,suspended_at,country_code,city_id")
        .in("user_id", candidateIds)
        .eq("onboarding_status", "approved")
        .is("archived_at", null)
        .is("suspended_at", null);
      if (driverError) throw driverError;
      const approvedDriver = approvedDrivers?.[0];
      if (!approvedDriver || approvedDrivers.length !== 1) {
        return json({ error: approvedDrivers?.length ? "El teléfono coincide con más de un conductor. Contacta a soporte Ober." : "La cuenta existe, pero el perfil de conductor todavía no está aprobado y activo." }, 409);
      }

      const driverUserId = approvedDriver.user_id;
      const { data: existing, error: membershipError } = await admin
        .from("corporate_company_drivers").select("company_id").eq("driver_user_id", driverUserId).maybeSingle();
      if (membershipError) throw membershipError;
      if (existing) return json({ error: "Este conductor ya pertenece a una flota corporativa." }, 409);

      const { error: insertError } = await admin.from("corporate_company_drivers").insert({
        company_id: company.id,
        driver_user_id: driverUserId,
        created_by: userId,
      });
      if (insertError) throw insertError;
      return json({ success: true, message: "Conductor agregado a tu flota." }, 201);
    }

    if (action === "remove_driver") {
      const driverUserId = String(body.driver_user_id || "").trim();
      if (!/^[0-9a-f-]{36}$/i.test(driverUserId)) return json({ error: "Conductor no válido." }, 400);
      const { error } = await admin.from("corporate_company_drivers")
        .delete().eq("company_id", company.id).eq("driver_user_id", driverUserId);
      if (error) throw error;
      return json({ success: true, message: "Conductor retirado de tu flota." });
    }

    if (action !== "get") return json({ error: "Acción no reconocida." }, 400);

    const { data: memberships, error: membershipError } = await admin
      .from("corporate_company_drivers")
      .select("driver_user_id,created_at")
      .eq("company_id", company.id)
      .order("created_at", { ascending: false });
    if (membershipError) throw membershipError;
    const ids = (memberships || []).map((row: { driver_user_id: string }) => row.driver_user_id);
    if (ids.length === 0) return json({ company, drivers: [], updated_at: new Date().toISOString() });

    const [driverResult, profileResult, vehicleResult, locationResult, rideResult, deliveryResult] = await Promise.all([
      admin.from("driver_profiles")
        .select("user_id,country_code,city_id,onboarding_status,availability_status,archived_at,suspended_at")
        .in("user_id", ids),
      admin.from("profiles").select("id,display_name,phone_e164").in("id", ids),
      admin.from("driver_vehicles")
        .select("id,driver_user_id,service_code,vehicle_type,make,model,model_year,color,registration_number,is_active,verification_status")
        .in("driver_user_id", ids).eq("verification_status", "approved").eq("is_active", true),
      admin.from("driver_live_locations")
        .select("driver_user_id,latitude,longitude,heading_degrees,speed_mps,recorded_at,ride_id")
        .in("driver_user_id", ids)
        .gte("recorded_at", new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString())
        .order("recorded_at", { ascending: false }),
      admin.from("ride_requests")
        .select("id,driver_user_id,status,service_code,pickup_label,destination_label,requested_at")
        .in("driver_user_id", ids).in("status", activeRideStatuses)
        .order("requested_at", { ascending: false }),
      admin.from("external_delivery_orders")
        .select("id,assigned_driver_user_id,status,store_name,pickup_address,delivery_address,created_at")
        .in("assigned_driver_user_id", ids).in("status", activeDeliveryStatuses)
        .order("created_at", { ascending: false }),
    ]);
    for (const result of [driverResult, profileResult, vehicleResult, locationResult, rideResult, deliveryResult]) {
      if (result.error) throw result.error;
    }

    const profilesById = new Map((profileResult.data || []).map((row: any) => [row.id, row]));
    const vehicleByDriver = new Map<string, any>();
    for (const vehicle of vehicleResult.data || []) {
      if (!vehicleByDriver.has(vehicle.driver_user_id)) vehicleByDriver.set(vehicle.driver_user_id, vehicle);
    }
    const locationByDriver = new Map<string, any>();
    for (const location of locationResult.data || []) {
      if (!locationByDriver.has(location.driver_user_id)) locationByDriver.set(location.driver_user_id, location);
    }
    const rideByDriver = new Map<string, any>();
    for (const ride of rideResult.data || []) {
      if (!rideByDriver.has(ride.driver_user_id)) rideByDriver.set(ride.driver_user_id, ride);
    }
    const deliveryByDriver = new Map<string, any>();
    for (const delivery of deliveryResult.data || []) {
      if (!deliveryByDriver.has(delivery.assigned_driver_user_id)) deliveryByDriver.set(delivery.assigned_driver_user_id, delivery);
    }

    const drivers = (driverResult.data || []).map((driver: any) => {
      const profile: any = profilesById.get(driver.user_id) || {};
      const location: any = locationByDriver.get(driver.user_id) || null;
      const ride: any = rideByDriver.get(driver.user_id) || null;
      const delivery: any = deliveryByDriver.get(driver.user_id) || null;
      const fresh = !!location && Date.now() - new Date(location.recorded_at).getTime() <= 90_000;
      return {
        driver_user_id: driver.user_id,
        display_name: profile.display_name || "Conductor Ober",
        phone_e164: profile.phone_e164 || null,
        country_code: driver.country_code,
        city_id: driver.city_id,
        availability_status: driver.availability_status,
        is_online: fresh && driver.onboarding_status === "approved" && !driver.archived_at && !driver.suspended_at && ["available", "on_trip"].includes(driver.availability_status),
        vehicle: vehicleByDriver.get(driver.user_id) || null,
        location: fresh ? {
          latitude: Number(location.latitude),
          longitude: Number(location.longitude),
          heading_degrees: location.heading_degrees,
          speed_mps: location.speed_mps,
          recorded_at: location.recorded_at,
        } : null,
        active_ride: ride ? {
          id: ride.id,
          status: ride.status,
          service_code: ride.service_code,
          pickup_label: ride.pickup_label,
          destination_label: ride.destination_label,
        } : null,
        active_delivery: delivery ? {
          id: delivery.id,
          status: delivery.status,
          store_name: delivery.store_name,
          pickup_address: delivery.pickup_address,
          delivery_address: delivery.delivery_address,
        } : null,
      };
    });

    return json({ company, drivers, updated_at: new Date().toISOString() });
  } catch (error) {
    console.error("corporate-fleet error:", error);
    return json({ error: "No se pudo completar la operación corporativa. Inténtalo nuevamente." }, 500);
  }
});
