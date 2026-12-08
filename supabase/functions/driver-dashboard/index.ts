import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
};
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
}
function distanceKm(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const radians = (value: number) => value * Math.PI / 180;
  const dLat = radians(bLat - aLat);
  const dLon = radians(bLon - aLon);
  const h = Math.sin(dLat / 2) ** 2 +
    Math.cos(radians(aLat)) * Math.cos(radians(bLat)) * Math.sin(dLon / 2) ** 2;
  return 6371.0088 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h)));
}
function requiredCommission(fareMinor: number, basisPoints: number, minimumMinor: number): number {
  const calculated = (BigInt(Math.max(0, Math.trunc(fareMinor))) * BigInt(Math.max(0, Math.trunc(basisPoints))) + 9999n) / 10000n;
  const result = calculated > BigInt(Math.max(0, Math.trunc(minimumMinor))) ? calculated : BigInt(Math.max(0, Math.trunc(minimumMinor)));
  return result > BigInt(Number.MAX_SAFE_INTEGER) ? Number.MAX_SAFE_INTEGER : Number(result);
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "GET") return json({ error: "Method not allowed" }, 405);
  const url = Deno.env.get("SUPABASE_URL");
  const anon = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
  const secret = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anon || !secret) return json({ error: "Server configuration is incomplete." }, 503);
  const authorization = req.headers.get("Authorization") ?? "";
  if (!authorization.startsWith("Bearer ")) return json({ error: "Authentication required." }, 401);

  const userClient = createClient(url, anon, { global: { headers: { Authorization: authorization } }, auth: { persistSession: false, autoRefreshToken: false } });
  const { data: { user }, error: authError } = await userClient.auth.getUser();
  if (authError || !user) return json({ error: "Invalid or expired session." }, 401);

  const admin = createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: profile, error: profileError } = await admin.from("driver_profiles")
    .select("user_id,country_code,city_id,onboarding_status,availability_status,completed_trips,rating,payout_currency_code,accepted_currency_codes,archived_at")
    .eq("user_id", user.id).maybeSingle();
  if (profileError) return json({ error: "Unable to load driver profile." }, 500);
  if (!profile || profile.onboarding_status !== "approved" || profile.archived_at) {
    return json({ approved: false, profile: profile ?? null, vehicles: [], active_ride: null, available_rides: [], can_receive_rides: false });
  }

  const [{ data: wallet, error: walletError }, { data: vehicles, error: vehicleError }, { data: activeRide, error: activeError }, { data: liveLocation, error: locationError }, { data: marketSettings }] = await Promise.all([
    admin.from("driver_wallets").select("balance_minor,currency_code").eq("driver_user_id", user.id).maybeSingle(),
    admin.from("driver_vehicles").select("id,service_code,vehicle_type,make,model,model_year,color,registration_number,verification_status,is_active").eq("driver_user_id", user.id).order("created_at", { ascending: false }),
    admin.from("ride_requests").select("id,status,service_code,pickup_label,pickup_latitude,pickup_longitude,destination_label,destination_latitude,destination_longitude,currency_code,estimated_fare_minor,currency_exponent,passenger_count,requested_at").eq("driver_user_id", user.id).in("status", ["accepted", "driver_arriving", "in_progress"]).order("requested_at", { ascending: false }).limit(1).maybeSingle(),
    admin.from("driver_live_locations").select("latitude,longitude,recorded_at").eq("driver_user_id", user.id).maybeSingle(),
    admin.from("market_settings").select("driver_dispatch_radius_km").eq("country_code", profile.country_code).maybeSingle(),
  ]);
  if (walletError || vehicleError || activeError || locationError) return json({ error: "Unable to load the driver workspace." }, 500);

  const approvedVehicles = (vehicles ?? []).filter((v) => v.verification_status === "approved" && v.is_active);
  const balance = Number(wallet?.balance_minor ?? 0);
  const locationAgeMs = liveLocation?.recorded_at ? Date.now() - new Date(liveLocation.recorded_at).getTime() : Number.POSITIVE_INFINITY;
  const hasFreshLocation = Number.isFinite(locationAgeMs) && locationAgeMs >= -30000 && locationAgeMs <= 90000;
  const radius = Math.min(100, Math.max(1, Number(marketSettings?.driver_dispatch_radius_km ?? 25)));
  const walletCurrency = wallet?.currency_code ?? profile.payout_currency_code ?? "NIO";
  const { data: walletCurrencyRow, error: currencyError } = await admin.from("currencies")
    .select("minor_unit").eq("code", walletCurrency).maybeSingle();
  if (currencyError) return json({ error: "Unable to load wallet currency settings." }, 500);
  const walletCurrencyExponent = Number(walletCurrencyRow?.minor_unit ?? 2);

  let availableRides: Record<string, unknown>[] = [];
  let canReceiveRides = false;
  let walletMessage = "";
  if (!wallet || balance <= 0) {
    walletMessage = "Tu saldo OBER está agotado. Recarga para poder recibir solicitudes.";
  } else if (!approvedVehicles.length) {
    walletMessage = "Necesitas al menos un vehículo aprobado y activo para recibir solicitudes.";
  } else if (activeRide) {
    walletMessage = "Tienes un servicio activo. Completa la entrega o el viaje antes de recibir otro.";
  } else if (profile.availability_status !== "available") {
    walletMessage = "Activa tu disponibilidad para recibir solicitudes.";
  } else if (!hasFreshLocation) {
    walletMessage = "Activa el GPS y permite que OBER actualice tu ubicación para recibir solicitudes cercanas.";
  } else {
    canReceiveRides = true;
    const services = [...new Set(approvedVehicles.map((v) => v.service_code))];
    let query = admin.from("ride_requests")
      .select("id,status,service_code,pickup_label,pickup_latitude,pickup_longitude,destination_label,destination_latitude,destination_longitude,currency_code,estimated_fare_minor,currency_exponent,passenger_count,requested_at,city_id")
      .in("status", ["requested", "searching"]).is("driver_user_id", null)
      .eq("country_code", profile.country_code).in("service_code", services)
      .order("requested_at", { ascending: true }).limit(100);
    if (profile.city_id) query = query.or("city_id.is.null,city_id.eq." + profile.city_id);
    const { data: candidates, error } = await query;
    if (error) return json({ error: "Unable to load available rides." }, 500);

    const nearby = (candidates ?? []).filter((ride) => {
      if (!approvedVehicles.some((v) => v.service_code === ride.service_code)) return false;
      const pickupLat = Number(ride.pickup_latitude);
      const pickupLon = Number(ride.pickup_longitude);
      if (!Number.isFinite(pickupLat) || !Number.isFinite(pickupLon)) return false;
      return distanceKm(Number(liveLocation.latitude), Number(liveLocation.longitude), pickupLat, pickupLon) <= radius;
    });

    if (nearby.length) {
      const { data: commissionRows, error: commissionError } = await admin.from("platform_commissions")
        .select("service_code,commission_bps,minimum_commission_minor")
        .eq("country_code", profile.country_code).eq("is_active", true);
      if (commissionError) return json({ error: "Unable to validate trip commissions." }, 500);
      availableRides = nearby.filter((ride) => {
        const commission = (commissionRows ?? []).find((item) => item.service_code === ride.service_code);
        if (!commission || walletCurrency !== ride.currency_code) return false;
        const required = requiredCommission(Number(ride.estimated_fare_minor ?? 0), Number(commission.commission_bps), Number(commission.minimum_commission_minor));
        return balance >= required;
      });
      if (!availableRides.length) {
        canReceiveRides = false;
        walletMessage = "Tu saldo no cubre la comisión de los servicios cercanos o falta configurar la comisión/moneda. Recarga tu cuenta o contacta a OBER.";
      }
    }
  }

  return json({
    approved: true,
    profile,
    vehicles: vehicles ?? [],
    active_ride: activeRide ?? null,
    available_rides: availableRides,
    wallet_balance_minor: balance,
    wallet_currency_code: walletCurrency,
    wallet_currency_exponent: walletCurrencyExponent,
    can_receive_rides: canReceiveRides,
    wallet_message: walletMessage || undefined,
    driver_dispatch_radius_km: radius,
    driver_location_recorded_at: liveLocation?.recorded_at ?? null,
  });
});
