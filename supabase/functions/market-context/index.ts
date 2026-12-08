import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type", "Access-Control-Allow-Methods": "GET, OPTIONS" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "GET") return json({ error: "Method not allowed" }, 405);
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const anon = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
  if (!url || !key || !anon) return json({ error: "Server configuration is incomplete." }, 503);
  const admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

  let countryCode = (req.headers.get("cf-ipcountry") || req.headers.get("x-vercel-ip-country") || req.headers.get("x-country-code") || "").trim().toUpperCase();
  let geo: Record<string, unknown> = {};
  const forwardedIp = (req.headers.get("x-real-ip") || req.headers.get("true-client-ip") || req.headers.get("x-forwarded-for") || "").split(",")[0].trim();
  const ipPath = forwardedIp && /^[0-9a-fA-F:.]+$/.test(forwardedIp) ? forwardedIp + "/json/" : "json/";
  if (!/^[A-Z]{2}$/.test(countryCode)) {
    try {
      const response = await fetch("https://ipapi.co/" + ipPath, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(4500) });
      if (response.ok) {
        geo = await response.json();
        countryCode = String(geo.country_code || "").toUpperCase();
      }
    } catch { /* IP geolocation is best-effort; app can still use manual country selection. */ }
  } else {
    try {
      const response = await fetch("https://ipapi.co/" + countryCode + "/json/", { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(3500) });
      if (response.ok) geo = await response.json();
    } catch { /* Country header is still sufficient for country selection. */ }
  }

  if (!/^[A-Z]{2}$/.test(countryCode)) {
    return json({ detected: false, country_code: null, locale: "es", message: "No se pudo detectar el país automáticamente; puedes elegirlo manualmente." });
  }

  const currencyCode = String(geo.currency || "").toUpperCase();
  const currencyName = String(geo.currency_name || currencyCode || "Local currency");
  const currencySymbol = String(geo.currency_symbol || currencyCode || "$");
  const locale = String(geo.languages || "es").split(",")[0].trim().split("-")[0].toLowerCase() || "es";
  if (/^[A-Z]{3}$/.test(currencyCode)) {
    await admin.from("currencies").upsert({
      code: currencyCode, name: currencyName, symbol: currencySymbol, minor_unit: currencyCode === "JPY" || currencyCode === "KRW" ? 0 : 2, is_enabled: true,
    }, { onConflict: "code", ignoreDuplicates: true });
  }
  const countryName = String(geo.country_name || countryCode);
  const iso3 = String(geo.country_code_iso3 || "").toUpperCase();
  const callingCode = String(geo.country_calling_code || "");
  const timezone = String(geo.timezone || "");
  const countryPayload: Record<string, unknown> = {
    code: countryCode, name: countryName, default_locale: locale,
    ...(currencyCode ? { default_currency_code: currencyCode } : {}),
    ...(iso3 ? { iso3 } : {}), ...(callingCode ? { phone_calling_code: callingCode } : {}),
    ...(timezone ? { default_timezone: timezone } : {}),
    is_enabled: true,
  };
  const { error: countryError } = await admin.from("countries").upsert(countryPayload, { onConflict: "code" });
  if (countryError) console.error("country catalog upsert", countryError.message);

  const [{ data: country }, { data: market }, { data: platform }] = await Promise.all([
    admin.from("countries").select("code,name,default_currency_code,default_locale,default_timezone,phone_calling_code").eq("code", countryCode).maybeSingle(),
    admin.from("market_settings").select("country_code,is_enabled,default_currency_code,settlement_currency_code,accepted_driver_currency_codes,default_locale").eq("country_code", countryCode).maybeSingle(),
    admin.from("platform_settings").select("settlement_currency_code,default_locale").eq("id", true).maybeSingle(),
  ]);

  const authHeader = req.headers.get("Authorization") || "";
  if (authHeader.startsWith("Bearer ")) {
    const userClient = createClient(url, anon, { global: { headers: { Authorization: authHeader } }, auth: { persistSession: false, autoRefreshToken: false } });
    const { data: { user } } = await userClient.auth.getUser();
    if (user) {
      const { data: profile } = await admin.from("profiles").select("id,country_code,preferred_currency_code,locale").eq("id", user.id).maybeSingle();
      if (!profile) {
        await admin.from("profiles").insert({
          id: user.id, country_code: countryCode,
          preferred_currency_code: market?.default_currency_code || country?.default_currency_code || null,
          locale: market?.default_locale || country?.default_locale || locale,
        });
      }
    }
  }

  return json({
    detected: true, country_code: countryCode, country,
    market_enabled: Boolean(market?.is_enabled),
    currency_code: market?.default_currency_code || country?.default_currency_code || currencyCode || null,
    locale: market?.default_locale || country?.default_locale || locale,
    settlement_currency_code: market?.settlement_currency_code || platform?.settlement_currency_code || null,
    accepted_driver_currency_codes: market?.accepted_driver_currency_codes || [],
  });
});
