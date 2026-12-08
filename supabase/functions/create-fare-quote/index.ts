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

function integer(value: unknown, field: string, max = 2_000_000_000): number {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 0 || n > max) {
    throw new Error(`${field} must be a valid non-negative integer.`);
  }
  return n;
}

function coordinate(value: unknown, field: string, min: number, max: number): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n < min || n > max) {
    throw new Error(`${field} is outside valid geographic bounds.`);
  }
  return n;
}

function ceilRatio(value: number, rate: number, divisor: number): bigint {
  const product = BigInt(value) * BigInt(rate);
  return (product + BigInt(divisor) - 1n) / BigInt(divisor);
}

function calculateFare(rate: Record<string, unknown>, distance: number, duration: number): number {
  const base = integer(rate.base_fare_minor, "base_fare_minor", Number.MAX_SAFE_INTEGER);
  const booking = integer(rate.booking_fee_minor, "booking_fee_minor", Number.MAX_SAFE_INTEGER);
  const perKm = integer(rate.per_kilometer_minor, "per_kilometer_minor", Number.MAX_SAFE_INTEGER);
  const perMinute = integer(rate.per_minute_minor, "per_minute_minor", Number.MAX_SAFE_INTEGER);
  const minimum = integer(rate.minimum_fare_minor, "minimum_fare_minor", Number.MAX_SAFE_INTEGER);
  const increment = integer(rate.rounding_increment_minor, "rounding_increment_minor", Number.MAX_SAFE_INTEGER);
  if (increment < 1) throw new Error("Invalid fare rounding increment.");

  const surgeText = String(rate.surge_multiplier ?? "1");
  if (!/^\d+(\.\d{1,3})?$/.test(surgeText)) throw new Error("Invalid surge multiplier.");
  const [whole, fraction = ""] = surgeText.split(".");
  const surgeMilli = BigInt(whole) * 1000n + BigInt(fraction.padEnd(3, "0"));
  if (surgeMilli < 1000n || surgeMilli > 10000n) throw new Error("Surge multiplier is outside allowed bounds.");

  const raw = BigInt(base) + BigInt(booking) +
    ceilRatio(distance, perKm, 1000) +
    ceilRatio(duration, perMinute, 60);
  const surged = (raw * surgeMilli + 999n) / 1000n;
  const minimumApplied = surged > BigInt(minimum) ? surged : BigInt(minimum);
  const rounded = ((minimumApplied + BigInt(increment) - 1n) / BigInt(increment)) * BigInt(increment);
  if (rounded > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("Calculated fare exceeds safe integer range.");
  return Number(rounded);
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const mapsKey = Deno.env.get("GOOGLE_MAPS_API_KEY");
  if (!supabaseUrl || !anonKey || !serviceKey) return json({ error: "Supabase server configuration is incomplete." }, 503);
  if (!mapsKey) return json({ error: "Route provider is not configured. Add GOOGLE_MAPS_API_KEY as an Edge Function secret." }, 503);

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
    const countryCode = String(body.country_code ?? "").toUpperCase();
    const serviceCode = String(body.service_code ?? "");
    const currencyCode = String(body.currency_code ?? "").toUpperCase();
    const cityId = body.city_id == null || body.city_id === "" ? null : String(body.city_id);
    if (!/^[A-Z]{2}$/.test(countryCode) || !/^[A-Z]{3}$/.test(currencyCode) ||
        !["taxi", "moto_taxi", "delivery", "package"].includes(serviceCode)) {
      return json({ error: "Invalid market or service selection." }, 400);
    }

    const origin = {
      latitude: coordinate(body.origin?.latitude, "origin.latitude", -90, 90),
      longitude: coordinate(body.origin?.longitude, "origin.longitude", -180, 180),
    };
    const destination = {
      latitude: coordinate(body.destination?.latitude, "destination.latitude", -90, 90),
      longitude: coordinate(body.destination?.longitude, "destination.longitude", -180, 180),
    };

    const routeResponse = await fetch("https://routes.googleapis.com/directions/v2:computeRoutes", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": mapsKey,
        "X-Goog-FieldMask": "routes.distanceMeters,routes.duration",
      },
      body: JSON.stringify({
        origin: { location: { latLng: { latitude: origin.latitude, longitude: origin.longitude } } },
        destination: { location: { latLng: { latitude: destination.latitude, longitude: destination.longitude } } },
        travelMode: "DRIVE",
        routingPreference: "TRAFFIC_AWARE",
        computeAlternativeRoutes: false,
        languageCode: "en",
        units: "METRIC",
      }),
    });
    if (!routeResponse.ok) {
      const providerError = await routeResponse.text();
      console.error("Routes provider error", routeResponse.status, providerError.slice(0, 500));
      return json({ error: "Could not calculate a route for these locations." }, 502);
    }
    const routeData = await routeResponse.json();
    const route = routeData.routes?.[0];
    if (!route) return json({ error: "No drivable route was found." }, 422);
    const distanceMeters = integer(route.distanceMeters, "route.distanceMeters");
    const durationMatch = String(route.duration ?? "").match(/^(\d+(?:\.\d+)?)s$/);
    if (!durationMatch) return json({ error: "Route provider returned an invalid duration." }, 502);
    const durationSeconds = Math.ceil(Number(durationMatch[1]));
    if (!Number.isSafeInteger(durationSeconds) || durationSeconds < 0) return json({ error: "Invalid route duration." }, 502);

    const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    let rateQuery = admin.from("fare_rate_cards").select("*")
      .eq("country_code", countryCode)
      .eq("service_code", serviceCode)
      .eq("currency_code", currencyCode)
      .eq("is_active", true)
      .lte("effective_from", new Date().toISOString())
      .order("effective_from", { ascending: false })
      .limit(2);
    rateQuery = cityId ? rateQuery.eq("city_id", cityId) : rateQuery.is("city_id", null);
    const { data: rates, error: rateError } = await rateQuery;
    if (rateError) {
      console.error("Rate lookup failed", rateError.message);
      return json({ error: "Unable to load the active fare configuration." }, 500);
    }
    const rate = (rates ?? []).find((r: Record<string, unknown>) =>
      r.effective_until == null || new Date(String(r.effective_until)).getTime() > Date.now()
    );
    if (!rate) return json({ error: "No active fare configuration exists for this market and service." }, 409);

    const currencyExponent = integer(rate.currency_exponent, "currency_exponent", 4);
    const amountMinor = calculateFare(rate, distanceMeters, durationSeconds);
    const expiresAt = new Date(Date.now() + 3 * 60 * 1000).toISOString();
    const { data: quote, error: quoteError } = await admin.from("fare_quotes").insert({
      customer_user_id: user.id,
      rate_card_id: rate.id,
      country_code: countryCode,
      city_id: cityId,
      service_code: serviceCode,
      currency_code: currencyCode,
      currency_exponent: currencyExponent,
      distance_meters: distanceMeters,
      duration_seconds: durationSeconds,
      amount_minor: amountMinor,
      expires_at: expiresAt,
    }).select("id,amount_minor,currency_code,currency_exponent,distance_meters,duration_seconds,expires_at").single();

    if (quoteError || !quote) {
      console.error("Quote insert failed", quoteError?.message);
      return json({ error: "Could not save the fare quote." }, 500);
    }
    return json({ quote });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Invalid request.";
    return json({ error: message }, 400);
  }
});
