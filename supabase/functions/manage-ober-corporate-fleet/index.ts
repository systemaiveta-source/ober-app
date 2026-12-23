import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, PATCH, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store, private" } });

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (!["GET", "POST", "PATCH"].includes(req.method)) return json({ error: "Method not allowed." }, 405);
  const url = Deno.env.get("SUPABASE_URL");
  const anon = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anon || !service) return json({ error: "Server configuration is incomplete." }, 503);
  const authorization = req.headers.get("Authorization") ?? "";
  if (!authorization.startsWith("Bearer ")) return json({ error: "Authentication required." }, 401);
  const userClient = createClient(url, anon, { global: { headers: { Authorization: authorization } }, auth: { persistSession: false, autoRefreshToken: false } });
  const { data: { user }, error: authError } = await userClient.auth.getUser();
  if (authError || !user) return json({ error: "Invalid or expired session." }, 401);

  const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: company, error: companyError } = await admin.from("ober_corporate_companies")
    .select("id,company_name,country_code,status").eq("admin_user_id", user.id).maybeSingle();
  if (companyError) return json({ error: "Could not verify corporate company access." }, 500);
  if (!company) return json({ error: "No corporate company is assigned to this account." }, 403);
  if (company.status !== "active") return json({ error: "La empresa está suspendida. No puede administrar su flota." }, 403);

  if (req.method === "GET") {
    const { data: memberships, error } = await admin.from("ober_corporate_driver_memberships")
      .select("id,driver_user_id,status,invited_at,responded_at")
      .eq("company_id", company.id).order("invited_at", { ascending: false });
    if (error) return json({ error: "No se pudieron cargar los choferes de la empresa." }, 500);
    const ids = [...new Set((memberships ?? []).map((row) => row.driver_user_id))];
    const activeIds = [...new Set((memberships ?? []).filter((row) => row.status === "active").map((row) => row.driver_user_id))];
    const [{ data: profiles, error: profileError }, { data: applications, error: applicationError }, { data: vehicles, error: vehicleError }, { data: locations, error: locationError }, { data: assignments, error: assignmentError }, { data: driverProfiles, error: driverProfileError }, { data: rides, error: ridesError }, { data: deliveries, error: deliveriesError }] = await Promise.all([
      ids.length ? admin.from("profiles").select("id,display_name,phone_e164,country_code").in("id", ids) : Promise.resolve({ data: [], error: null }),
      ids.length ? admin.from("driver_applications").select("user_id,legal_name,submitted_at").in("user_id", ids).order("submitted_at", { ascending: false }) : Promise.resolve({ data: [], error: null }),
      activeIds.length ? admin.from("driver_vehicles").select("id,driver_user_id,service_code,vehicle_category,vehicle_type,make,model,model_year,color,registration_number,verification_status,is_active").in("driver_user_id", activeIds).order("created_at", { ascending: false }) : Promise.resolve({ data: [], error: null }),
      activeIds.length ? admin.from("driver_live_locations").select("driver_user_id,latitude,longitude,heading_degrees,speed_mps,recorded_at,ride_id,external_delivery_order_id").in("driver_user_id", activeIds) : Promise.resolve({ data: [], error: null }),
      admin.from("ober_corporate_company_vehicles").select("id,driver_user_id,vehicle_id,status,assigned_at").eq("company_id", company.id).eq("status", "active"),
      ids.length ? admin.from("driver_profiles").select("user_id,onboarding_status,availability_status,archived_at").in("user_id", ids) : Promise.resolve({ data: [], error: null }),
      activeIds.length ? admin.from("ride_requests").select("id,driver_user_id,status,pickup_label,pickup_latitude,pickup_longitude,destination_label,destination_latitude,destination_longitude,passenger_count,service_code,requested_at").in("driver_user_id", activeIds).in("status", ["accepted", "driver_arriving", "in_progress"]).order("requested_at", { ascending: false }) : Promise.resolve({ data: [], error: null }),
      activeIds.length ? admin.from("external_delivery_orders").select("id,assigned_driver_user_id,status,store_name,pickup_address,pickup_latitude,pickup_longitude,delivery_address,delivery_latitude,delivery_longitude,created_at").in("assigned_driver_user_id", activeIds).in("status", ["accepted", "at_pickup", "picked_up", "in_transit"]).order("created_at", { ascending: false }) : Promise.resolve({ data: [], error: null }),
    ]);
    if (profileError || applicationError || vehicleError || locationError || assignmentError || driverProfileError || ridesError || deliveriesError) return json({ error: "No se pudo completar la información de la flota." }, 500);
    let corporateRides: Record<string, unknown>[] = [];
    if (new URL(req.url).searchParams.get("include_history") === "1") {
      const { data: corporateRideRows, error: corporateRideError } = await admin.from("ride_requests")
        .select("id,status,service_code,vehicle_category,pickup_label,destination_label,requested_at,estimated_fare_minor,currency_code,currency_exponent,package_details,driver_user_id")
        .eq("customer_user_id", user.id).in("service_code", ["taxi", "moto_taxi", "delivery", "package"])
        .order("requested_at", { ascending: false }).limit(100);
      if (corporateRideError) return json({ error: "No se pudo cargar el historial de entregas corporativas." }, 500);
      corporateRides = (corporateRideRows ?? []).filter((ride) =>
        ride.package_details?.corporate_dispatch?.company_id === company.id
      ) as Record<string, unknown>[];
    }
    const latestNames = new Map<string, string>();
    for (const row of applications ?? []) if (!latestNames.has(row.user_id) && row.legal_name) latestNames.set(row.user_id, row.legal_name);
    const drivers = (profiles ?? []).map((profile) => ({
      ...profile,
      display_name: latestNames.get(profile.id) ?? profile.display_name ?? "Chofer Ober",
    }));
    return json({ company, memberships: memberships ?? [], drivers, vehicles: vehicles ?? [], locations: locations ?? [], assignments: assignments ?? [], driverProfiles: driverProfiles ?? [], rides: rides ?? [], deliveries: deliveries ?? [], corporateRides });
  }

  try {
    const body = await req.json();
    if (req.method === "POST" && body.action === "assign_vehicle") {
      const driverId = String(body.driver_user_id ?? "");
      const vehicleId = String(body.vehicle_id ?? "");
      const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
      if (!uuid.test(driverId) || !uuid.test(vehicleId)) return json({ error: "Selecciona un chofer y un vehículo válidos." }, 400);
      const { data: membership, error: membershipError } = await admin.from("ober_corporate_driver_memberships")
        .select("id").eq("company_id", company.id).eq("driver_user_id", driverId).eq("status", "active").maybeSingle();
      if (membershipError) throw membershipError;
      if (!membership) return json({ error: "El chofer debe aceptar primero la invitación de la empresa." }, 409);
      const { data: vehicle, error: vehicleError } = await admin.from("driver_vehicles")
        .select("id,driver_user_id,is_active,verification_status").eq("id", vehicleId).eq("driver_user_id", driverId).maybeSingle();
      if (vehicleError) throw vehicleError;
      if (!vehicle || !vehicle.is_active || vehicle.verification_status !== "approved") return json({ error: "Solo puedes asignar vehículos aprobados y activos del chofer vinculado." }, 409);
      const { data: assignment, error } = await admin.from("ober_corporate_company_vehicles").insert({
        company_id: company.id, driver_user_id: driverId, vehicle_id: vehicleId, assigned_by: user.id, status: "active",
      }).select("id,driver_user_id,vehicle_id,status,assigned_at").single();
      if (error?.code === "23505") return json({ error: "Ese vehículo ya está asignado a otra flota corporativa." }, 409);
      if (error || !assignment) throw error ?? new Error("No se pudo asignar el vehículo.");
      return json({ assignment, message: "Vehículo asignado a la flota corporativa." }, 201);
    }
    if (req.method === "POST") {
      const email = String(body.email ?? "").trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return json({ error: "Introduce un correo válido del chofer." }, 400);
      let driverUser: { id: string; email: string } | null = null;
      for (let page = 1; page <= 100; page++) {
        const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
        if (error) throw error;
        const found = (data.users ?? []).find((candidate) => candidate.email?.toLowerCase() === email);
        if (found?.email) { driverUser = { id: found.id, email: found.email.toLowerCase() }; break; }
        if ((data.users ?? []).length < 1000) break;
      }
      if (!driverUser) return json({ error: "No existe una cuenta Ober con ese correo. El chofer debe registrarse primero." }, 404);
      const { data: profile, error: profileError } = await admin.from("driver_profiles")
        .select("user_id,country_code,onboarding_status,archived_at").eq("user_id", driverUser.id).maybeSingle();
      if (profileError) throw profileError;
      if (!profile || profile.onboarding_status !== "approved" || profile.archived_at) {
        return json({ error: "El correo no corresponde a un chofer aprobado y activo en Ober." }, 409);
      }
      if (String(profile.country_code).toUpperCase() !== String(company.country_code).toUpperCase()) {
        return json({ error: "El chofer y la empresa deben pertenecer al mismo país." }, 409);
      }
      const { data: membership, error } = await admin.from("ober_corporate_driver_memberships").insert({
        company_id: company.id, driver_user_id: driverUser.id, invited_by: user.id, status: "pending",
      }).select("id,driver_user_id,status,invited_at,responded_at").single();
      if (error?.code === "23505") return json({ error: "El chofer ya tiene una invitación pendiente o pertenece a otra empresa." }, 409);
      if (error || !membership) throw error ?? new Error("No se pudo crear la invitación.");
      return json({ membership, message: "Invitación enviada. El chofer debe aceptarla desde su aplicación Ober." }, 201);
    }

    const id = String(body.id ?? "");
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    if (!uuid.test(id)) return json({ error: "Identificador de vinculación inválido." }, 400);
    if (body.action === "unassign_vehicle") {
      const { data: currentAssignment, error: assignmentError } = await admin.from("ober_corporate_company_vehicles")
        .select("id,status").eq("id", id).eq("company_id", company.id).eq("status", "active").maybeSingle();
      if (assignmentError) throw assignmentError;
      if (!currentAssignment) return json({ error: "La asignación de vehículo ya no está activa." }, 409);
      const { data: assignment, error } = await admin.from("ober_corporate_company_vehicles")
        .update({ status: "revoked", revoked_at: new Date().toISOString() }).eq("id", id).eq("company_id", company.id)
        .select("id,driver_user_id,vehicle_id,status,assigned_at").single();
      if (error || !assignment) throw error ?? new Error("No se pudo retirar el vehículo de la flota.");
      return json({ assignment, message: "Vehículo retirado de la flota. Sigue registrado en la cuenta del chofer." });
    }
    const { data: current, error: currentError } = await admin.from("ober_corporate_driver_memberships")
      .select("id,status").eq("id", id).eq("company_id", company.id).maybeSingle();
    if (currentError) throw currentError;
    if (!current || !["pending", "active"].includes(current.status)) return json({ error: "La vinculación no está disponible para finalizarse." }, 409);
    const { data: updated, error } = await userClient.rpc("ober_corporate_revoke_driver_membership", { p_membership_id: id });
    if (error || !updated) {
      console.error("Corporate membership revocation failed", error?.message);
      return json({ error: "No se pudo finalizar la vinculación. Verifica que siga activa y pertenezca a tu empresa." }, 409);
    }
    return json({ membership: updated, message: "Vinculación finalizada y vehículos liberados de la flota. La cuenta y los vehículos siguen registrados en Ober." });
  } catch (error) {
    console.error("Ober corporate fleet management failed", error instanceof Error ? error.message : error);
    return json({ error: "No se pudo completar la operación de flota." }, 400);
  }
});
