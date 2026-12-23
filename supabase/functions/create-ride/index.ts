import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function coordinate(value: unknown, field: string, min: number, max: number): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n < min || n > max) {
    throw new Error(`${field} is outside valid geographic bounds.`);
  }
  return n;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !anonKey || !serviceKey) {
    return json({ error: "Supabase server configuration is incomplete." }, 503);
  }

  const authorization = req.headers.get("Authorization") ?? "";
  if (!authorization.startsWith("Bearer ")) return json({ error: "Authentication required." }, 401);

  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: { user }, error: authError } = await userClient.auth.getUser();
  if (authError || !user) return json({ error: "Invalid or expired session." }, 401);

  try {
    const body = await req.json();
    const passengerCount = Number(body.passenger_count ?? 1);
    const paymentMethod = String(body.payment_method ?? "cash");
    if (!["cash", "bank_transfer", "millas"].includes(paymentMethod)) return json({ error: "Unsupported ride payment method." }, 400);
    if (!Number.isInteger(passengerCount) || passengerCount < 1 || passengerCount > 8) {
      return json({ error: "Passenger count must be between 1 and 8." }, 400);
    }
    const pickupLabel = String(body.pickup_label ?? "").trim();
    const destinationLabel = String(body.destination_label ?? "").trim();
    if (!pickupLabel || !destinationLabel || pickupLabel.length > 500 || destinationLabel.length > 500) {
      return json({ error: "Pickup and destination labels are required (maximum 500 characters)." }, 400);
    }
    const packageDetails = body.package_details && typeof body.package_details === "object" && !Array.isArray(body.package_details) ? body.package_details as Record<string, unknown> : null;
    const merchantInput = body.destination_merchant && typeof body.destination_merchant === "object" && !Array.isArray(body.destination_merchant) ? body.destination_merchant as Record<string, unknown> : null;
    const merchantName = String(merchantInput?.name ?? "").trim().slice(0, 120);
    const merchantLogoCandidate = String(merchantInput?.logo_url ?? "").trim();
    let merchantLogoUrl = "";
    try {
      const parsedLogoUrl = new URL(merchantLogoCandidate);
      if (parsedLogoUrl.protocol === "https:" || parsedLogoUrl.protocol === "http:") merchantLogoUrl = parsedLogoUrl.toString();
    } catch { /* Invalid merchant logo URLs are ignored. */ }
    const destinationMerchant = merchantLogoUrl ? { name: merchantName, logo_url: merchantLogoUrl } : null;
    if (packageDetails) {
      for (const [key, max] of [["description",1000],["pickup_instructions",500],["delivery_instructions",500],["recipient_name",120],["recipient_phone",40]] as const) {
        if (String(packageDetails[key] ?? "").trim().length > max) return json({ error: "Package details exceed the allowed length." }, 400);
      }
      if (!String(packageDetails.description ?? "").trim() || !String(packageDetails.recipient_name ?? "").trim() || !String(packageDetails.recipient_phone ?? "").trim()) return json({ error: "Package description and recipient contact are required." }, 400);
    }
    const args = {
      p_customer_user_id: user.id,
      p_fare_quote_id: String(body.fare_quote_id ?? ""),
      p_pickup_label: pickupLabel,
      p_pickup_latitude: coordinate(body.pickup?.latitude, "pickup.latitude", -90, 90),
      p_pickup_longitude: coordinate(body.pickup?.longitude, "pickup.longitude", -180, 180),
      p_destination_label: destinationLabel,
      p_destination_latitude: coordinate(body.destination?.latitude, "destination.latitude", -90, 90),
      p_destination_longitude: coordinate(body.destination?.longitude, "destination.longitude", -180, 180),
      p_passenger_count: passengerCount,
      p_payment_method: paymentMethod,
      p_package_details: packageDetails || destinationMerchant
        ? { ...(packageDetails ?? {}), ...(destinationMerchant ? { destination_merchant: destinationMerchant } : {}) }
        : null,
    };
    if (!args.p_fare_quote_id) return json({ error: "A fare quote is required." }, 400);

    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: rideId, error } = await admin.rpc("create_ride_from_fare_quote", args);
    if (error) {
      console.error("Ride booking RPC failed", error.code, error.message);
      const status = error.code === "22023" ? 409 : error.code === "28000" ? 401 : 500;
      return json({ error: status === 409 ? error.message : "Could not create the ride request." }, status);
    }
    return json({ ride_id: rideId, status: "requested" }, 201);
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : "Invalid booking request." }, 400);
  }
});
