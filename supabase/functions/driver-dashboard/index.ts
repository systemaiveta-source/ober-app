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
    .select("user_id,country_code,city_id,onboarding_status,availability_status,completed_trips,rating,payout_currency_code,accepted_currency_codes")
    .eq("user_id", user.id).maybeSingle();
  if (profileError) return json({ error: "Unable to load driver profile." }, 500);
  if (!profile || profile.onboarding_status !== "approved") return json({ approved: false, profile: profile ?? null, vehicles: [], active_ride: null, available_rides: [], can_receive_rides: false });
  const { data: wallet } = await admin.from("driver_wallets").select("balance_minor,currency_code").eq("driver_user_id", user.id).maybeSingle();
  if (!wallet || Number(wallet.balance_minor) <= 0) {
    return json({ approved: true, profile, vehicles: [], active_ride: null, available_rides: [], wallet_balance_minor: Number(wallet?.balance_minor ?? 0), wallet_currency_code: wallet?.currency_code ?? profile.payout_currency_code ?? "NIO", can_receive_rides: false, wallet_message: "Tu saldo OBER está agotado. Recarga para poder recibir y aceptar viajes." });
  }
  const { data: vehicles, error: vehicleError } = await admin.from("driver_vehicles")
    .select("id,service_code,vehicle_type,make,model,model_year,color,registration_number,verification_status,is_active")
    .eq("driver_user_id", user.id).order("created_at", { ascending: false });
  if (vehicleError) return json({ error: "Unable to load driver vehicles." }, 500);
  const approvedVehicles = (vehicles ?? []).filter((v) => v.verification_status === "approved" && v.is_active);
  const { data: activeRide, error: activeError } = await admin.from("ride_requests")
    .select("id,status,service_code,pickup_label,pickup_latitude,pickup_longitude,destination_label,destination_latitude,destination_longitude,currency_code,estimated_fare_minor,currency_exponent,passenger_count,requested_at")
    .eq("driver_user_id", user.id).in("status", ["accepted", "driver_arriving", "in_progress"])
    .order("requested_at", { ascending: false }).limit(1).maybeSingle();
  if (activeError) return json({ error: "Unable to load active ride." }, 500);
  let availableRides: Record<string, unknown>[] = [];
  if (!activeRide && profile.availability_status === "available" && approvedVehicles.length) {
    const services = [...new Set(approvedVehicles.map((v) => v.service_code))];
    let query = admin.from("ride_requests")
      .select("id,status,service_code,pickup_label,pickup_latitude,pickup_longitude,destination_label,destination_latitude,destination_longitude,currency_code,estimated_fare_minor,currency_exponent,passenger_count,requested_at,city_id")
      .in("status", ["requested", "searching"]).is("driver_user_id", null)
      .eq("country_code", profile.country_code).in("service_code", services)
      .order("requested_at", { ascending: true }).limit(30);
    if (profile.city_id) query = query.or("city_id.is.null,city_id.eq." + profile.city_id);
    const { data, error } = await query;
    if (error) return json({ error: "Unable to load available rides." }, 500);
    availableRides = (data ?? []).filter((ride) => approvedVehicles.some((v) => v.service_code === ride.service_code));
  }
  return json({ approved: true, profile, vehicles: vehicles ?? [], active_ride: activeRide ?? null, available_rides: availableRides, wallet_balance_minor: Number(wallet.balance_minor), wallet_currency_code: wallet.currency_code, can_receive_rides: true });
});