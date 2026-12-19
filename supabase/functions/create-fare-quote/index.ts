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
  // Apply the multiplier to the fare floor too; otherwise short trips protected
  // by the minimum fare would silently receive no dynamic-pricing adjustment.
  const fareBeforeSurge = raw > BigInt(minimum) ? raw : BigInt(minimum);
  const surged = (fareBeforeSurge * surgeMilli + 999n) / 1000n;
  const rounded = ((surged + BigInt(increment) - 1n) / BigInt(increment)) * BigInt(increment);
  if (rounded > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("Calculated fare exceeds safe integer range.");
  return Number(rounded);
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const routingBaseUrl = (Deno.env.get("OSRM_BASE_URL") ?? "https://router.project-osrm.org").replace(/\/$/, "");
  if (!supabaseUrl || !anonKey || !serviceKey) return json({ error: "Supabase server configuration is incomplete." }, 503);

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
    const allowedTaxiCategories = ["economico", "estandar", "comfort", "xl", "premium"];
    const vehicleCategory = serviceCode === "taxi" ? String(body.vehicle_category ?? "economico") : null;
    if (serviceCode === "taxi" && !allowedTaxiCategories.includes(vehicleCategory ?? "")) return json({ error: "Invalid Taxi vehicle category." }, 400);
    if (serviceCode !== "taxi" && body.vehicle_category != null) return json({ error: "Vehicle categories are only available for Taxi." }, 400);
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

    const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const [countryResult, currencyResult, serviceResult, marketResult] = await Promise.all([
      admin.from("countries").select("code,default_currency_code").eq("code", countryCode).eq("is_enabled", true).maybeSingle(),
      admin.from("currencies").select("code,minor_unit").eq("code", currencyCode).eq("is_enabled", true).maybeSingle(),
      admin.from("service_types").select("code").eq("code", serviceCode).eq("is_enabled", true).maybeSingle(),
      admin.from("market_settings").select("is_enabled,enabled_service_codes,default_currency_code").eq("country_code", countryCode).maybeSingle(),
    ]);
    if (countryResult.error || currencyResult.error || serviceResult.error || marketResult.error) {
      console.error("Market validation failed", countryResult.error?.message, currencyResult.error?.message, serviceResult.error?.message, marketResult.error?.message);
      return json({ error: "Unable to validate the selected market." }, 500);
    }
    if (!countryResult.data) return json({ error: "This country is not enabled on OBER." }, 409);
    if (!marketResult.data?.is_enabled) return json({ error: "OBER has detected your country, but this market is not active yet. Please choose an active market or contact support." }, 409);
    if (!currencyResult.data) return json({ error: "This currency is not enabled on OBER." }, 409);
    if (!serviceResult.data) return json({ error: "This service is not enabled on OBER." }, 409);
    const enabledServices = Array.isArray(marketResult.data.enabled_service_codes) ? marketResult.data.enabled_service_codes : ["taxi"];
    if (!enabledServices.includes(serviceCode)) return json({ error: "This service is not enabled in the selected country." }, 409);

    let cityCurrency: string | null = null;
    if (cityId) {
      const { data: city, error: cityError } = await admin.from("cities")
        .select("id,country_code,currency_code")
        .eq("id", cityId).eq("country_code", countryCode).eq("is_enabled", true).maybeSingle();
      if (cityError) {
        console.error("City validation failed", cityError.message);
        return json({ error: "Unable to validate the selected city." }, 500);
      }
      if (!city) return json({ error: "The selected city is not enabled for this country." }, 409);
      cityCurrency = city.currency_code;
    }
    const expectedCurrency = cityCurrency || marketResult.data.default_currency_code || countryResult.data.default_currency_code;
    if (expectedCurrency && expectedCurrency !== currencyCode) {
      return json({ error: "The selected currency does not match this market." }, 400);
    }

    // Prefer Google Routes traffic-aware duration when a server-side key is configured.
    // OSRM remains the no-key fallback; it does not provide live traffic.
    let distanceMeters = 0;
    let durationSeconds = 0;
    let trafficAware = false;
    let routingProvider: "google_routes" | "osrm" = "osrm";
    const googleRoutesKey = Deno.env.get("GOOGLE_ROUTES_API_KEY");
    if (googleRoutesKey) {
      try {
        const trafficResponse = await fetch("https://routes.googleapis.com/directions/v2:computeRoutes", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Goog-Api-Key": googleRoutesKey,
            "X-Goog-FieldMask": "routes.distanceMeters,routes.duration,routes.staticDuration",
          },
          body: JSON.stringify({
            origin: { location: { latLng: { latitude: origin.latitude, longitude: origin.longitude } } },
            destination: { location: { latLng: { latitude: destination.latitude, longitude: destination.longitude } } },
            travelMode: "DRIVE",
            routingPreference: "TRAFFIC_AWARE_OPTIMAL",
            departureTime: new Date().toISOString(),
          }),
          signal: AbortSignal.timeout(12_000),
        });
        if (!trafficResponse.ok) {
          const providerError = await trafficResponse.text();
          console.error("Google Routes traffic-aware request failed", trafficResponse.status, providerError.slice(0, 500));
        } else {
          const trafficData = await trafficResponse.json();
          const trafficRoute = trafficData.routes?.[0];
          const parsedDuration = Number.parseInt(String(trafficRoute?.duration ?? "").replace(/s$/, ""), 10);
          const parsedDistance = Number(trafficRoute?.distanceMeters);
          if (trafficRoute && Number.isSafeInteger(parsedDistance) && parsedDistance >= 0 &&
              Number.isSafeInteger(parsedDuration) && parsedDuration >= 0) {
            distanceMeters = parsedDistance;
            durationSeconds = parsedDuration;
            trafficAware = true;
            routingProvider = "google_routes";
          }
        }
      } catch (trafficError) {
        console.error("Google Routes request unavailable; falling back to OSRM", trafficError);
      }
    }

    if (!trafficAware) {
      // Open-source routing via OSRM. Coordinates are longitude,latitude per OSRM API.
      const routeUrl = new URL(
        `${routingBaseUrl}/route/v1/driving/${origin.longitude},${origin.latitude};${destination.longitude},${destination.latitude}`
      );
      routeUrl.searchParams.set("overview", "false");
      routeUrl.searchParams.set("steps", "false");
      routeUrl.searchParams.set("alternatives", "false");
      const routeResponse = await fetch(routeUrl, {
        headers: { "Accept": "application/json" },
        signal: AbortSignal.timeout(12_000),
      });
      if (!routeResponse.ok) {
        const providerError = await routeResponse.text();
        console.error("OSRM route error", routeResponse.status, providerError.slice(0, 500));
        return json({ error: "Could not calculate a route for these locations. Please try again." }, 502);
      }
      const routeData = await routeResponse.json();
      const route = routeData.routes?.[0];
      if (routeData.code !== "Ok" || !route) return json({ error: "No drivable route was found." }, 422);
      distanceMeters = integer(Math.round(Number(route.distance)), "route.distance");
      durationSeconds = Math.ceil(Number(route.duration));
      if (!Number.isSafeInteger(durationSeconds) || durationSeconds < 0) {
        return json({ error: "Routing provider returned an invalid duration." }, 502);
      }
    }

    const nowIso = new Date().toISOString();
    async function findRate(city: string | null) {
      let query = admin.from("fare_rate_cards").select("*")
        .eq("country_code", countryCode)
        .eq("service_code", serviceCode)
        .eq("currency_code", currencyCode)
        .eq("vehicle_category", vehicleCategory)
        .eq("is_active", true)
        .lte("effective_from", nowIso)
        .order("effective_from", { ascending: false })
        .order("id", { ascending: true })
        .limit(10);
      query = city ? query.eq("city_id", city) : query.is("city_id", null);
      query = vehicleCategory ? query.eq("vehicle_category", vehicleCategory) : query.is("vehicle_category", null);
      return await query;
    }
    // City card wins only if one is active AND currently effective; otherwise the country card.
    const effective = (rows: Record<string, unknown>[] | null) => (rows ?? []).filter((r) =>
      r.effective_until == null || new Date(String(r.effective_until)).getTime() > Date.now());
    let { data: rates, error: rateError } = await findRate(cityId);
    let rateScope: "city" | "country" = cityId ? "city" : "country";
    if (!rateError && effective(rates).length === 0 && cityId) {
      rateScope = "country";
      const fallback = await findRate(null);
      rates = fallback.data;
      rateError = fallback.error;
    }
    if (rateError) {
      console.error("Rate lookup failed", rateError.message);
      return json({ error: "Unable to load the active fare configuration." }, 500);
    }
    const rate = effective(rates)[0];
    if (!rate) return json({ error: "No active fare configuration exists for this market and service." }, 409);
    if (rate.country_code !== countryCode || rate.service_code !== serviceCode || rate.currency_code !== currencyCode ||
        (rateScope === "city" ? rate.city_id !== cityId : rate.city_id != null)) {
      console.error("Selected rate card does not match the requested market", rate.id);
      return json({ error: "The fare configuration does not match this market." }, 500);
    }

    const currencyExponent = integer(rate.currency_exponent, "currency_exponent", 4);
    if (currencyExponent !== Number(currencyResult.data.minor_unit)) {
      console.error("Rate card currency exponent does not match currency metadata", rate.id);
      return json({ error: "The fare configuration has an invalid currency precision." }, 500);
    }
    // Recalculate demand for the pickup's hyperlocal grid on every quote.
    // The client cannot supply or override the multiplier.
    const { data: calculatedSurgeData, error: surgeError } = await admin.rpc("ober_calculate_market_surge", {
      p_country_code: countryCode, p_city_id: cityId, p_service_code: serviceCode,
      p_latitude: origin.latitude, p_longitude: origin.longitude,
    });
    // Dynamic pricing must never make a normal fare quote unavailable. If the
    // surge function is temporarily unavailable, quote the unchanged base fare.
    if (surgeError || !calculatedSurgeData) {
      console.error("Dynamic pricing unavailable; using standard fare", surgeError?.message);
    }
    const surgeData = calculatedSurgeData ?? {
      multiplier: 1, reason: "calculation_unavailable", zone_key: null, demand: 0, supply: 0,
    };
    const surgeMultiplier = Number(surgeData.multiplier ?? 1);
    if (!Number.isFinite(surgeMultiplier) || surgeMultiplier < 1 || surgeMultiplier > 5) {
      console.error("Invalid dynamic pricing multiplier", surgeData);
      return json({ error: "La tarifa dinámica no está disponible temporalmente." }, 503);
    }
    let commissionBpsSnapshot: number | null = null;
    let minimumCommissionMinorSnapshot: number | null = null;
    if (serviceCode === "taxi") {
      const { data: categoryCommission, error: categoryCommissionError } = await admin.from("taxi_category_commissions")
        .select("commission_bps,minimum_commission_minor")
        .eq("country_code", countryCode).eq("vehicle_category", vehicleCategory).eq("is_active", true).maybeSingle();
      if (categoryCommissionError) return json({ error: "Unable to load Taxi category commission." }, 500);
      if (categoryCommission) {
        commissionBpsSnapshot = Number(categoryCommission.commission_bps);
        minimumCommissionMinorSnapshot = Number(categoryCommission.minimum_commission_minor);
      }
    }
    if (commissionBpsSnapshot === null) {
      const { data: fallbackCommission, error: fallbackCommissionError } = await admin.from("platform_commissions")
        .select("commission_bps,minimum_commission_minor")
        .eq("country_code", countryCode).eq("service_code", serviceCode).eq("is_active", true).maybeSingle();
      if (fallbackCommissionError || !fallbackCommission) return json({ error: "No commission is configured for this market and service." }, 409);
      commissionBpsSnapshot = Number(fallbackCommission.commission_bps);
      minimumCommissionMinorSnapshot = Number(fallbackCommission.minimum_commission_minor);
    }
    const effectiveRate = { ...rate, surge_multiplier: surgeMultiplier.toFixed(3) };
    const amountMinor = calculateFare(effectiveRate, distanceMeters, durationSeconds);
    const expiresAt = new Date(Date.now() + 3 * 60 * 1000).toISOString();
    const { data: quote, error: quoteError } = await admin.from("fare_quotes").insert({
      customer_user_id: user.id, rate_card_id: rate.id, country_code: countryCode, city_id: cityId,
      service_code: serviceCode, vehicle_category: vehicleCategory, commission_bps_snapshot: commissionBpsSnapshot, minimum_commission_minor_snapshot: minimumCommissionMinorSnapshot, currency_code: currencyCode, currency_exponent: currencyExponent,
      distance_meters: distanceMeters, duration_seconds: durationSeconds, amount_minor: amountMinor,
      surge_multiplier: surgeMultiplier, surge_zone_key: surgeData.zone_key ?? null,
      surge_reason: surgeData.reason ?? "normal", traffic_aware: trafficAware, routing_provider: routingProvider, expires_at: expiresAt,
    }).select("id,amount_minor,currency_code,currency_exponent,distance_meters,duration_seconds,expires_at,surge_multiplier,surge_reason,traffic_aware,routing_provider,vehicle_category").single();

    if (quoteError || !quote) {
      console.error("Quote insert failed", quoteError?.message);
      return json({ error: "Could not save the fare quote." }, 500);
    }
    return json({ quote: { ...quote, rate_card_id: rate.id, rate_scope: rateScope, surge_zone_key: surgeData.zone_key ?? null, surge_demand: surgeData.demand ?? 0, surge_supply: surgeData.supply ?? 0, traffic_aware: trafficAware, routing_provider: routingProvider } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Invalid request.";
    // Log validation details for diagnosis without exposing server internals to users.
    console.error("Fare quote request rejected", { message, userId: user.id });
    return json({ error: message }, 400);
  }
});
