import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type", "Access-Control-Allow-Methods": "GET, POST, OPTIONS" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (!["GET", "POST"].includes(req.method)) return json({ error: "Method not allowed" }, 405);
  const url = Deno.env.get("SUPABASE_URL"), anon = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY"), secret = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anon || !secret) return json({ error: "Server configuration is incomplete." }, 503);
  const auth = req.headers.get("Authorization") || "";
  if (!auth.startsWith("Bearer ")) return json({ error: "Authentication required." }, 401);
  const userClient = createClient(url, anon, { global: { headers: { Authorization: auth } }, auth: { persistSession: false, autoRefreshToken: false } });
  const { data: { user }, error } = await userClient.auth.getUser();
  if (error || !user) return json({ error: "Invalid session." }, 401);
  const admin = createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: roles, error: roleError } = await admin.from("user_roles").select("role").eq("user_id", user.id);
  if (roleError) return json({ error: "Could not verify administrator permissions." }, 500);
  if (!(roles || []).some((r) => ["super_admin", "finance_admin"].includes(r.role))) return json({ error: "Only global administrators can change market and currency settings." }, 403);

  if (req.method === "GET") {
    const [{ data: platform }, { data: markets }, { data: countries }, { data: currencies }] = await Promise.all([
      admin.from("platform_settings").select("*").eq("id", true).maybeSingle(),
      admin.from("market_settings").select("*").order("country_code"),
      admin.from("countries").select("code,name,default_currency_code,default_locale,is_enabled").order("name"),
      admin.from("currencies").select("code,name,symbol,minor_unit,is_enabled").eq("is_enabled", true).order("code"),
    ]);
    return json({ platform, markets: markets || [], countries: countries || [], currencies: currencies || [] });
  }

  try {
    const body = await req.json();
    if (body.action === "platform") {
      const currency = String(body.settlement_currency_code || "").toUpperCase();
      const locale = String(body.default_locale || "es");
      const { data: valid } = await admin.from("currencies").select("code").eq("code", currency).eq("is_enabled", true).maybeSingle();
      if (!valid) return json({ error: "Choose an enabled settlement currency." }, 400);
      const { data, error: saveError } = await admin.from("platform_settings").upsert({ id: true, settlement_currency_code: currency, default_locale: locale, updated_by: user.id, updated_at: new Date().toISOString() }, { onConflict: "id" }).select("*").single();
      if (saveError) return json({ error: "Could not save platform currency." }, 500);
      return json({ platform: data });
    }
    if (body.action === "market") {
      const country = String(body.country_code || "").toUpperCase();
      const currency = String(body.default_currency_code || "").toUpperCase();
      const settlement = String(body.settlement_currency_code || "").toUpperCase();
      const accepted = Array.isArray(body.accepted_driver_currency_codes) ? [...new Set(body.accepted_driver_currency_codes.map((v: unknown) => String(v).toUpperCase()))] : [];
      const allowedServices = ["taxi", "moto_taxi", "delivery", "package"];
      const enabledServices = Array.isArray(body.enabled_service_codes)
        ? [...new Set(body.enabled_service_codes.map((v: unknown) => String(v)))]
        : (Boolean(body.is_enabled) ? ["taxi"] : []);
      const dispatchRadius = Number(body.driver_dispatch_radius_km ?? 25);
      if (!/^[A-Z]{2}$/.test(country) || !/^[A-Z]{3}$/.test(currency) || !/^[A-Z]{3}$/.test(settlement) || accepted.some((v: string) => !/^[A-Z]{3}$/.test(v))) return json({ error: "Invalid country or currency code." }, 400);
      if (enabledServices.some((service: string) => !allowedServices.includes(service))) return json({ error: "One or more services are invalid." }, 400);
      if (Boolean(body.is_enabled) && enabledServices.length === 0) return json({ error: "Enable at least one service before activating this country." }, 400);
      if (!Number.isFinite(dispatchRadius) || dispatchRadius < 1 || dispatchRadius > 100) return json({ error: "El radio de asignación debe estar entre 1 y 100 km." }, 400);
      const { data: countryRow } = await admin.from("countries").select("code").eq("code", country).maybeSingle();
      if (!countryRow) return json({ error: "Country is not in the detected country catalog yet. Open the app from that country first or add it to the catalog." }, 404);
      const requiredCurrencies = [...new Set([currency, settlement, ...accepted])];
      const { data: validCurrencies } = await admin.from("currencies").select("code").in("code", requiredCurrencies).eq("is_enabled", true);
      if ((validCurrencies || []).length !== requiredCurrencies.length) return json({ error: "One or more selected currencies are not enabled." }, 400);
      if (!accepted.includes(currency)) return json({ error: "The national market currency must also be enabled for drivers." }, 400);
      if (Boolean(body.is_enabled)) {
        const { data: activeRates, error: ratesError } = await admin.from("fare_rate_cards")
          .select("service_code")
          .eq("country_code", country)
          .eq("currency_code", currency)
          .eq("is_active", true)
          .in("service_code", enabledServices);
        if (ratesError) return json({ error: "Could not validate service fare cards." }, 500);
        const configuredServices = new Set((activeRates || []).map((rate) => rate.service_code));
        const missingServices = enabledServices.filter((service: string) => !configuredServices.has(service));
        if (missingServices.length) return json({ error: "Add and activate a fare card for each selected service before enabling this country: " + missingServices.join(", ") + "." }, 409);
      }
      const { data, error: saveError } = await admin.from("market_settings").upsert({
        country_code: country, is_enabled: Boolean(body.is_enabled), enabled_service_codes: enabledServices,
        default_currency_code: currency, settlement_currency_code: settlement, accepted_driver_currency_codes: accepted,
        driver_dispatch_radius_km: dispatchRadius,
        default_locale: String(body.default_locale || "es"), updated_by: user.id, updated_at: new Date().toISOString(),
      }, { onConflict: "country_code" }).select("*").single();
      if (saveError) return json({ error: "Could not save market settings." }, 500);
      if (Boolean(body.is_enabled)) {
        await admin.from("driver_profiles").update({
          payout_currency_code: currency,
          accepted_currency_codes: accepted,
          updated_at: new Date().toISOString(),
        }).eq("country_code", country).is("payout_currency_code", null);
      }
      return json({ market: data });
    }
    return json({ error: "Unknown settings action." }, 400);
  } catch (e) { return json({ error: e instanceof Error ? e.message : "Invalid request." }, 400); }
});
