import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type", "Access-Control-Allow-Methods": "GET, POST, OPTIONS" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const services = ["taxi", "moto_taxi", "delivery", "package"];

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (!["GET", "POST"].includes(req.method)) return json({ error: "Method not allowed" }, 405);
  const url = Deno.env.get("SUPABASE_URL");
  const anon = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
  const secret = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anon || !secret) return json({ error: "Server configuration is incomplete." }, 503);
  const authorization = req.headers.get("Authorization") ?? "";
  if (!authorization.startsWith("Bearer ")) return json({ error: "Authentication required." }, 401);
  const userClient = createClient(url, anon, { global: { headers: { Authorization: authorization } }, auth: { persistSession: false, autoRefreshToken: false } });
  const { data: { user }, error: authError } = await userClient.auth.getUser();
  if (authError || !user) return json({ error: "Invalid session." }, 401);
  const admin = createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: roles, error: roleError } = await admin.from("user_roles").select("role").eq("user_id", user.id);
  if (roleError) return json({ error: "Could not verify administrator permissions." }, 500);
  if (!(roles ?? []).some((r) => ["super_admin", "finance_admin"].includes(r.role))) return json({ error: "Only global administrators can manage dynamic pricing." }, 403);

  if (req.method === "GET") {
    const { data, error } = await admin.from("market_surge_settings").select("*").order("country_code").order("service_code");
    if (error) return json({ error: "Could not load dynamic pricing settings." }, 500);
    return json({ settings: data ?? [] });
  }

  try {
    const body = await req.json();
    const country = String(body.country_code ?? "").toUpperCase();
    const cityId = body.city_id == null || body.city_id === "" ? null : String(body.city_id);
    const service = String(body.service_code ?? "");
    const enabled = Boolean(body.is_enabled);
    const cap = Number(body.max_multiplier);
    const windowMinutes = Number(body.demand_window_minutes);
    const gpsFresh = Number(body.driver_location_fresh_seconds);
    const cell = Number(body.zone_cell_degrees);
    if (!/^[A-Z]{2}$/.test(country) || !services.includes(service)) return json({ error: "Invalid country or service." }, 400);
    if (!Number.isFinite(cap) || cap < 1 || cap > 5 || !Number.isFinite(windowMinutes) || windowMinutes < 3 || windowMinutes > 30 ||
        !Number.isInteger(gpsFresh) || gpsFresh < 30 || gpsFresh > 300 || !Number.isFinite(cell) || cell < 0.0025 || cell > 0.05) {
      return json({ error: "Dynamic pricing values are outside the permitted ranges." }, 400);
    }
    const { data: countryRow, error: countryError } = await admin.from("countries").select("code").eq("code", country).maybeSingle();
    if (countryError || !countryRow) return json({ error: "Country not found." }, 404);
    if (cityId) {
      const { data: city, error: cityError } = await admin.from("cities").select("id").eq("id", cityId).eq("country_code", country).maybeSingle();
      if (cityError || !city) return json({ error: "The selected city does not belong to this country." }, 400);
    }
    const baseLookup = admin.from("market_surge_settings").select("id").eq("country_code", country).eq("service_code", service);
    const scopedLookup = cityId ? baseLookup.eq("city_id", cityId) : baseLookup.is("city_id", null);
    const { data: existing, error: lookupError } = await scopedLookup.maybeSingle();
    if (lookupError) return json({ error: "Could not locate dynamic pricing settings." }, 500);
    const values = {
      country_code: country, city_id: cityId, service_code: service, is_enabled: enabled,
      max_multiplier: cap, demand_window_minutes: windowMinutes,
      driver_location_fresh_seconds: gpsFresh, zone_cell_degrees: cell,
      updated_at: new Date().toISOString(), updated_by: user.id,
    };
    const result = existing
      ? await admin.from("market_surge_settings").update(values).eq("id", existing.id).select("*").single()
      : await admin.from("market_surge_settings").insert(values).select("*").single();
    if (result.error || !result.data) return json({ error: "Could not save dynamic pricing settings." }, 500);
    return json({ setting: result.data });
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : "Invalid request." }, 400);
  }
});
