import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
});
const text = (value: unknown, max = 160) => String(value ?? "").trim().slice(0, max);
const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
async function sha256(value: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(bytes)].map((part) => part.toString(16).padStart(2, "0")).join("");
}
function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);
  const url = Deno.env.get("SUPABASE_URL");
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !service) return json({ error: "Server configuration incomplete." }, 503);
  const apiKey = req.headers.get("x-ober-partner-key") ?? "";
  if (apiKey.length < 32 || apiKey.length > 256) return json({ error: "Partner credentials are required." }, 401);

  const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
  const keyHash = await sha256(apiKey);
  const { data: partners, error: partnerError } = await admin.from("delivery_partners")
    .select("id").eq("is_active", true).limit(100);
  if (partnerError) return json({ error: "Unable to authenticate partner." }, 500);
  const { data: keyRows, error: keyError } = await admin.from("delivery_partners")
    .select("id,api_key_hash").eq("is_active", true).limit(100);
  if (keyError) return json({ error: "Unable to authenticate partner." }, 500);
  const partner = (keyRows ?? []).find((row) => safeEqual(String(row.api_key_hash), keyHash));
  if (!partner || !partners?.some((row) => row.id === partner.id)) return json({ error: "Invalid partner credentials." }, 401);

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return json({ error: "Invalid JSON body." }, 400); }
  const callingCode = text(body.country_calling_code, 8);
  const cityName = text(body.city_name, 120);
  const currencyCode = text(body.currency_code, 3).toUpperCase();
  const exponent = body.currency_exponent;
  const pickupLat = body.pickup_latitude;
  const pickupLon = body.pickup_longitude;
  const deliveryLat = body.delivery_latitude;
  const deliveryLon = body.delivery_longitude;
  if (!/^\\+[1-9][0-9]{0,3}$/.test(callingCode) || !cityName || !/^[A-Z]{3}$/.test(currencyCode) ||
      !Number.isInteger(exponent) || Number(exponent) < 0 || Number(exponent) > 4 ||
      !finite(pickupLat) || pickupLat < -90 || pickupLat > 90 ||
      !finite(pickupLon) || pickupLon < -180 || pickupLon > 180 ||
      !finite(deliveryLat) || deliveryLat < -90 || deliveryLat > 90 ||
      !finite(deliveryLon) || deliveryLon < -180 || deliveryLon > 180) {
    return json({ error: "Required quote fields are missing or invalid." }, 400);
  }

  const { data: countryRows, error: countryError } = await admin.from("countries")
    .select("code").eq("phone_calling_code", callingCode).eq("is_enabled", true);
  if (countryError || !countryRows?.length) return json({ error: "The OBER delivery market is not enabled." }, 422);
  const { data: cityRows, error: cityError } = await admin.from("cities")
    .select("id,country_code").in("country_code", countryRows.map((row) => row.code))
    .ilike("name", cityName.replace(/[\\\\%_]/g, "\\\\$&")).eq("is_enabled", true);
  if (cityError) return json({ error: "Unable to resolve the delivery city." }, 500);
  if (!cityRows || cityRows.length !== 1) return json({ error: "The delivery city is ambiguous or not enabled in OBER." }, 422);
  const { data: currency, error: currencyError } = await admin.from("currencies")
    .select("code,minor_unit").eq("code", currencyCode).eq("is_enabled", true).maybeSingle();
  if (currencyError || !currency || Number(currency.minor_unit) !== Number(exponent)) {
    return json({ error: "Unsupported currency or currency exponent mismatch." }, 422);
  }
  const market = cityRows[0];
  const { data: quote, error: quoteError } = await admin.rpc("ober_quote_external_delivery", {
    p_country_code: market.country_code,
    p_city_id: market.id,
    p_currency_code: currencyCode,
    p_pickup_latitude: pickupLat,
    p_pickup_longitude: pickupLon,
    p_delivery_latitude: deliveryLat,
    p_delivery_longitude: deliveryLon,
  });
  if (quoteError || !quote) return json({ error: quoteError?.message || "No active OBER tariff is configured for this city and currency." }, 422);
  return json({ quote });
});
