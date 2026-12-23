import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store, private" } });

function text(value: unknown, field: string, max: number, required = true): string | null {
  const result = String(value ?? "").trim();
  if ((!result && required) || result.length > max) throw new Error(`El campo ${field} es obligatorio y no debe superar ${max} caracteres.`);
  return result || null;
}
function coordinate(value: unknown, field: string, min: number, max: number): number {
  const number = Number(value);
  if (!Number.isFinite(number) || number < min || number > max) throw new Error(`La coordenada ${field} no es válida.`);
  return number;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);
  const url = Deno.env.get("SUPABASE_URL");
  const anon = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
  const secret = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anon || !secret) return json({ error: "Server configuration is incomplete." }, 503);
  const authorization = req.headers.get("Authorization") ?? "";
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

  const admin = createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: validSession, error: sessionError } = await admin.rpc("ober_validate_driver_session", {
    p_user_id: userId, p_session_id: sessionId,
  });
  if (sessionError || validSession !== true) return json({ error: "Invalid or expired session." }, 401);

  try {
    const body = await req.json();
    const { data: company, error: companyError } = await admin.from("ober_corporate_companies")
      .select("id,country_code,status").eq("admin_user_id", userId).maybeSingle();
    if (companyError) return json({ error: "No se pudo verificar la empresa corporativa." }, 500);
    if (!company || company.status !== "active") return json({ error: "No tienes una empresa corporativa activa." }, 403);

    const fareQuoteId = text(body.fare_quote_id, "cotización", 36);
    const pickupLabel = text(body.pickup_label, "punto de recogida", 500);
    const destinationLabel = text(body.destination_label, "destino", 500);
    const dispatchMode = String(body.dispatch_mode ?? "");
    if (dispatchMode !== "fleet" && dispatchMode !== "driver") return json({ error: "Selecciona el modo de despacho." }, 400);
    const selectedDriver = dispatchMode === "driver" ? text(body.selected_driver_user_id, "chofer", 36) : null;
    const serviceCode = String(body.service_code ?? "package");
    const allowedServices = ["taxi", "moto_taxi", "delivery", "package"];
    if (!allowedServices.includes(serviceCode)) return json({ error: "Selecciona un servicio válido." }, 400);
    const vehicleCategory = serviceCode === "taxi" ? text(body.vehicle_category, "categoría Taxi", 30) : null;
    if (serviceCode === "taxi" && !["economico", "estandar", "comfort", "xl", "premium"].includes(vehicleCategory ?? "")) return json({ error: "La categoría Taxi no es válida." }, 400);
    const rawPackage = body.package_details ?? {};
    const packageDetails = serviceCode === "package" ? {
      description: text(rawPackage.description, "descripción del paquete", 1000),
      pickup_instructions: text(rawPackage.pickup_instructions, "instrucciones de recogida", 500, false),
      delivery_instructions: text(rawPackage.delivery_instructions, "instrucciones de entrega", 500, false),
      recipient_name: text(rawPackage.recipient_name, "nombre del destinatario", 120),
      recipient_phone: text(rawPackage.recipient_phone, "teléfono del destinatario", 40),
      caller_name: text(rawPackage.caller_name, "nombre del solicitante", 120, false),
      caller_phone: text(rawPackage.caller_phone, "teléfono del solicitante", 40, false),
    } : {};
    const args = {
      p_actor_user_id: userId,
      p_company_id: company.id,
      p_fare_quote_id: fareQuoteId,
      p_pickup_label: pickupLabel,
      p_pickup_latitude: coordinate(body.pickup?.latitude, "recogida.latitude", -90, 90),
      p_pickup_longitude: coordinate(body.pickup?.longitude, "recogida.longitude", -180, 180),
      p_destination_label: destinationLabel,
      p_destination_latitude: coordinate(body.destination?.latitude, "destino.latitude", -90, 90),
      p_destination_longitude: coordinate(body.destination?.longitude, "destino.longitude", -180, 180),
      p_package_details: { ...packageDetails, service_code: serviceCode, vehicle_category: vehicleCategory },
      p_dispatch_mode: dispatchMode,
      p_selected_driver_user_id: selectedDriver,
    };
    const { data: rideId, error } = await admin.rpc("create_corporate_manual_package_ride", args);
    if (error) {
      console.error("Corporate manual delivery booking rejected", error.code, error.message);
      const status = error.code === "42501" ? 403 : error.code === "22023" ? 409 : 500;
      return json({ error: status === 500 ? "No se pudo crear la solicitud corporativa." : error.message }, status);
    }
    const { data: createdRide, error: rideReadError } = await admin.from("ride_requests")
      .select("status,driver_user_id")
      .eq("id", rideId)
      .single();
    if (rideReadError || !createdRide) {
      console.error("Corporate manual delivery created but dispatch status could not be read", rideId, rideReadError?.message);
      return json({ ride_id: rideId, status: "created", message: "El viaje quedó registrado, pero no se pudo confirmar el envío al chofer. Revisa el historial antes de volver a intentarlo." }, 202);
    }
    if (createdRide.status === "no_driver") {
      return json({
        ride_id: rideId, status: "no_driver",
        message: "El viaje quedó registrado, pero no hay un chofer elegible disponible ahora. Revisa la disponibilidad, GPS, vehículo asignado y saldo de comisión de la flota.",
      }, 201);
    }
    if (createdRide.status !== "searching" && createdRide.status !== "accepted") {
      return json({
        ride_id: rideId, status: createdRide.status,
        message: "El viaje quedó registrado, pero Ober no confirmó que la solicitud llegara al chofer. Revisa el historial antes de crear otro.",
      }, 202);
    }
    return json({
      ride_id: rideId, status: createdRide.status,
      message: createdRide.status === "accepted"
        ? "El chofer ya aceptó el viaje."
        : "Solicitud enviada al chofer seleccionado. Esperando su respuesta.",
    }, 201);
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : "Solicitud inválida." }, 400);
  }
});