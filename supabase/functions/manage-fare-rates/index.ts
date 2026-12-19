import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function safeAmount(value: unknown, field: string): number {
  const amount = Number(value);
  if (!Number.isSafeInteger(amount) || amount < 0 || amount > 2_000_000_000) {
    throw new Error(`${field} must be a whole non-negative amount.`);
  }
  return amount;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "GET" && req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !anonKey || !serviceKey) return json({ error: "Server configuration is incomplete." }, 503);

  const authorization = req.headers.get("Authorization") ?? "";
  if (!authorization.startsWith("Bearer ")) return json({ error: "Authentication required." }, 401);
  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: { user }, error: authError } = await userClient.auth.getUser();
  if (authError || !user) return json({ error: "Invalid or expired session." }, 401);

  const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: assignments, error: roleError } = await admin.from("user_roles")
    .select("role,country_code,city_id").eq("user_id", user.id);
  if (roleError) return json({ error: "Could not verify administrator permissions." }, 500);

  const roles = assignments ?? [];
  const isGlobal = roles.some((r) => r.role === "super_admin" || r.role === "finance_admin");
  const countryScopes = roles.filter((r) => r.role === "country_admin" && r.country_code);
  const cityScopes = roles.filter((r) => r.role === "city_admin" && r.country_code && r.city_id);
  if (!isGlobal && countryScopes.length === 0 && cityScopes.length === 0) {
    return json({ error: "Your account does not have permission to manage fares." }, 403);
  }

  function applyScope(query: any) {
    if (isGlobal) return query;
    if (countryScopes.length > 0) {
      const countries = [...new Set(countryScopes.map((r) => r.country_code))];
      return query.in("country_code", countries);
    }
    const pairs = cityScopes;
    if (pairs.length === 1) return query.eq("country_code", pairs[0].country_code).eq("city_id", pairs[0].city_id);
    const countries = [...new Set(pairs.map((r) => r.country_code))];
    const cities = [...new Set(pairs.map((r) => r.city_id))];
    return query.in("country_code", countries).in("city_id", cities);
  }

  if (req.method === "GET") {
    let query = admin.from("fare_rate_cards").select("*").order("country_code").order("service_code");
    query = applyScope(query);
    const { data, error } = await query;
    if (error) return json({ error: "Could not load fare cards." }, 500);
    return json({ rates: data ?? [] });
  }

  try {
    const body = await req.json();
    const id = String(body.id ?? "");
    if (id && !/^[0-9a-f-]{36}$/i.test(id)) return json({ error: "A valid fare card is required." }, 400);
    const values = {
      base_fare_minor: safeAmount(body.base_fare_minor, "Base fare"),
      booking_fee_minor: safeAmount(body.booking_fee_minor, "Booking fee"),
      per_kilometer_minor: safeAmount(body.per_kilometer_minor, "Per-kilometer fare"),
      per_minute_minor: safeAmount(body.per_minute_minor, "Per-minute fare"),
      minimum_fare_minor: safeAmount(body.minimum_fare_minor, "Minimum fare"),
      rounding_increment_minor: safeAmount(body.rounding_increment_minor, "Rounding increment"),
    };
    if (values.rounding_increment_minor < 1) return json({ error: "Rounding increment must be greater than zero." }, 400);
    const surge = Number(body.surge_multiplier);
    if (!Number.isFinite(surge) || surge < 1 || surge > 10) return json({ error: "Multiplier must be between 1 and 10." }, 400);

    if (!id) {
      const countryCode = String(body.country_code || "").toUpperCase();
      const currencyCode = String(body.currency_code || "").toUpperCase();
      const serviceCode = String(body.service_code || "");
      const cityId = body.city_id ? String(body.city_id) : null;
      const vehicleCategory = serviceCode === "taxi" ? String(body.vehicle_category ?? "economico") : null;
      if (serviceCode === "taxi" && !["economico","estandar","comfort","xl","premium"].includes(vehicleCategory ?? "")) return json({ error: "Choose a valid Taxi vehicle category." }, 400);
      if (serviceCode !== "taxi" && body.vehicle_category != null) return json({ error: "Vehicle categories are only available for Taxi." }, 400);
      if (!/^[A-Z]{2}$/.test(countryCode) || !/^[A-Z]{3}$/.test(currencyCode) || !["taxi", "moto_taxi", "delivery", "package"].includes(serviceCode)) {
        return json({ error: "Choose a valid country, service and currency." }, 400);
      }
      if (!isGlobal) {
        const countryAllowed = countryScopes.some((r) => r.country_code === countryCode);
        const cityAllowed = cityScopes.some((r) => r.country_code === countryCode && r.city_id === cityId);
        if (!countryAllowed && !cityAllowed) return json({ error: "This market is outside your administrator scope." }, 403);
      }
      const [{ data: country }, { data: currency }, { data: city }] = await Promise.all([
        admin.from("countries").select("code").eq("code", countryCode).maybeSingle(),
        admin.from("currencies").select("code,minor_unit").eq("code", currencyCode).eq("is_enabled", true).maybeSingle(),
        cityId ? admin.from("cities").select("id,country_code").eq("id", cityId).maybeSingle() : Promise.resolve({ data: null }),
      ]);
      if (!country || !currency) return json({ error: "Country or currency is not configured." }, 400);
      if (cityId && (!city || city.country_code !== countryCode)) return json({ error: "City does not belong to the selected country." }, 400);
      const { data: created, error: createError } = await admin.from("fare_rate_cards").insert({
        country_code: countryCode, city_id: cityId, service_code: serviceCode, vehicle_category: vehicleCategory, currency_code: currencyCode,
        currency_exponent: currency.minor_unit, ...values, surge_multiplier: surge,
        is_active: Boolean(body.is_active), effective_from: new Date().toISOString(),
      }).select("*").single();
      if (createError || !created) return json({ error: createError?.code === "23505" ? "An active fare card already exists for this market, service and currency." : "Could not create fare card." }, 500);
      return json({ rate: created }, 201);
    }

    let existingQuery = admin.from("fare_rate_cards").select("id,country_code,city_id,is_active").eq("id", id);
    existingQuery = applyScope(existingQuery);
    const { data: existing, error: existingError } = await existingQuery.maybeSingle();
    if (existingError) return json({ error: "Could not verify fare card scope." }, 500);
    if (!existing) return json({ error: "Fare card not found in your administrator scope." }, 404);

    const { data: updated, error: updateError } = await admin.from("fare_rate_cards")
      .update({ ...values, surge_multiplier: surge, is_active: body.is_active === undefined ? existing.is_active : Boolean(body.is_active), updated_at: new Date().toISOString() })
      .eq("id", id).select("*").single();
    if (updateError || !updated) return json({ error: "Could not save fare changes." }, 500);
    return json({ rate: updated });
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : "Invalid fare data." }, 400);
  }
});
