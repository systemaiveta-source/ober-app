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
    const rideId = String(body.ride_id ?? "");
    const admin = createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: ride, error } = await admin.from("ride_requests").select("id,customer_user_id,driver_user_id,vehicle_id,pickup_latitude,pickup_longitude,status").eq("id", rideId).eq("customer_user_id", user.id).maybeSingle();
    if (error || !ride) return json({ error: "Ride not found." }, 404);
    if (!ride.driver_user_id) return json({ driver: null, eta_minutes: null });
    const [{ data: profile }, { data: driverProfile }, { data: vehicle }, { data: docs }, { data: location }, { data: payoutMethods }] = await Promise.all([
      admin.from("profiles").select("display_name,avatar_path,cover_image_path").eq("id", ride.driver_user_id).maybeSingle(),
      admin.from("driver_profiles").select("rating,completed_trips").eq("user_id", ride.driver_user_id).maybeSingle(),
      ride.vehicle_id ? admin.from("driver_vehicles").select("vehicle_type,make,model,model_year,color,registration_number").eq("id", ride.vehicle_id).maybeSingle() : Promise.resolve({ data: null }),
      admin.from("driver_documents").select("document_type,storage_path,status").eq("driver_user_id", ride.driver_user_id).in("document_type", ["driver_profile_photo","driver_cover_photo","vehicle_front","vehicle_side"]).eq("status","approved").order("created_at",{ascending:false}),
      admin.from("driver_live_locations").select("latitude,longitude,recorded_at").eq("driver_user_id",ride.driver_user_id).maybeSingle(),
      admin.from("driver_payment_methods").select("id,name,payment_type,account_name,account_number,instructions").eq("driver_user_id",ride.driver_user_id).eq("is_active",true),
    ]);
    const signed = async (type: string) => {
      const doc = (docs ?? []).find(d => d.document_type === type);
      if (!doc) return null;
      const { data } = await admin.storage.from("ober-driver-private").createSignedUrl(doc.storage_path, 900);
      return data?.signedUrl ?? null;
    };
    let etaMinutes: number | null = null;
    if (location && Date.now() - new Date(location.recorded_at).getTime() < 120000) {
      try {
        const routeUrl = `https://router.project-osrm.org/route/v1/driving/${location.longitude},${location.latitude};${ride.pickup_longitude},${ride.pickup_latitude}?overview=false`;
        const route = await fetch(routeUrl, { signal: AbortSignal.timeout(5000) });
        if (route.ok) {
          const data = await route.json();
          const seconds = Number(data.routes?.[0]?.duration);
          if (Number.isFinite(seconds)) etaMinutes = Math.max(1, Math.ceil(seconds / 60));
        }
      } catch { /* ETA is omitted when routing is temporarily unavailable. */ }
    }
    return json({
      driver: {
        display_name: profile?.display_name ?? "Chofer OBER",
        rating: driverProfile?.rating ?? null,
        completed_trips: driverProfile?.completed_trips ?? 0,
        profile_photo_url: await signed("driver_profile_photo"),
        cover_photo_url: null,
        vehicle_side_photo_url: await signed("vehicle_side"),
        vehicle_photo_url: await signed("vehicle_front"),
        vehicle,
        payment_methods: (payoutMethods ?? []).filter((method) => ["bank", "mobile_wallet", "crypto", "other"].includes(method.payment_type)),
      },
      eta_minutes: etaMinutes,
    });
  } catch (error) {
    console.error("Customer ride details failed", error);
    return json({ error: "Could not load driver details." }, 500);
  }
});
