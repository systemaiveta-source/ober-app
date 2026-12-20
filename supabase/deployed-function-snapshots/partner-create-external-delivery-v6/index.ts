import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
});
const text = (value: unknown, max = 500) => String(value ?? "").trim().slice(0, max);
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

async function dispatchNow(admin: ReturnType<typeof createClient>, deliveryId: string) {
  const { data, error } = await admin.rpc("ober_dispatch_expired_delivery_offers");
  if (error) {
    console.error("Immediate delivery dispatch failed", deliveryId, error.code, error.message);
    return { dispatch_attempted: false, driver_offer_created: false, dispatch_error: "dispatch_unavailable" };
  }
  const { data: offer, error: offerError } = await admin.from("external_delivery_dispatch_offers")
    .select("expires_at,service_code,offer_number")
    .eq("delivery_order_id", deliveryId)
    .eq("status", "pending")
    .gt("expires_at", new Date().toISOString())
    .order("offered_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (offerError) {
    console.error("Unable to confirm delivery driver offer", deliveryId, offerError.message);
    return { dispatch_attempted: true, driver_offer_created: false, dispatch_error: "offer_lookup_failed" };
  }
  return {
    dispatch_attempted: true,
    driver_offer_created: Boolean(offer),
    offer_expires_at: offer?.expires_at ?? null,
    offered_service_code: offer?.service_code ?? null,
    offer_number: offer?.offer_number ?? null,
    dispatch_summary: data ?? null,
  };
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);
  const url = Deno.env.get("SUPABASE_URL");
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !service) return json({ error: "Server configuration incomplete." }, 503);
  const apiKey = req.headers.get("x-ober-partner-key") ?? "";
  const idempotencyKey = text(req.headers.get("idempotency-key"), 160);
  if (apiKey.length < 32 || apiKey.length > 256 || !idempotencyKey) {
    return json({ error: "Partner credentials and Idempotency-Key are required." }, 401);
  }

  const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
  const keyHash = await sha256(apiKey);
  const { data: partners, error: partnerError } = await admin.from("delivery_partners")
    .select("id,partner_code,is_active,webhook_url,api_key_hash")
    .eq("is_active", true).limit(100);
  if (partnerError) return json({ error: "Unable to authenticate partner." }, 500);
  const partner = (partners ?? []).find((row) => safeEqual(String(row.api_key_hash), keyHash));
  if (!partner) return json({ error: "Invalid partner credentials." }, 401);

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return json({ error: "Invalid JSON body." }, 400); }
  const externalOrderId = text(body.external_order_id, 120);
  const storeId = text(body.external_store_id, 120);
  const storeName = text(body.store_name, 160);
  const customerName = text(body.customer_name, 160);
  const customerPhone = text(body.customer_phone, 40);
  const pickupAddress = text(body.pickup_address, 500);
  const deliveryAddress = text(body.delivery_address, 500);
  const currencyCode = text(body.currency_code, 3).toUpperCase();
  const callingCode = text(body.country_calling_code, 8);
  const cityName = text(body.city_name, 120);
  const paymentMethod = text(body.driver_payment_method, 30);
  const items = Array.isArray(body.items) ? body.items : null;
  const pickupLat = body.pickup_latitude;
  const pickupLon = body.pickup_longitude;
  const deliveryLat = body.delivery_latitude;
  const deliveryLon = body.delivery_longitude;

  const exponent = body.currency_exponent ?? 2;
  const approvedAt = body.merchant_approved_at;
  if (!externalOrderId || !storeId || !storeName || !customerName || !customerPhone ||
      !pickupAddress || !deliveryAddress || !/^\+[1-9][0-9]{0,3}$/.test(callingCode) || !cityName || !/^[A-Z]{3}$/.test(currencyCode) ||
      !["cash", "bank_transfer"].includes(paymentMethod) || !items || items.length > 100 ||
      !finite(pickupLat) || pickupLat < -90 || pickupLat > 90 ||
      !finite(pickupLon) || pickupLon < -180 || pickupLon > 180 ||
      !finite(deliveryLat) || deliveryLat < -90 || deliveryLat > 90 ||
      !finite(deliveryLon) || deliveryLon < -180 || deliveryLon > 180 ||
      !Number.isInteger(exponent) || Number(exponent) < 0 || Number(exponent) > 4 ||
      typeof approvedAt !== "string" || !Number.isFinite(Date.parse(approvedAt)) ||
      Date.parse(approvedAt) > Date.now() + 60_000) {
    return json({ error: "Required delivery fields are missing or invalid." }, 400);
  }
  if (JSON.stringify(items).length > 20_000) return json({ error: "Order item payload is too large." }, 413);

  const { data: currency, error: currencyError } = await admin.from("currencies")
    .select("code,minor_unit").eq("code", currencyCode).eq("is_enabled", true).maybeSingle();
  if (currencyError) return json({ error: "Unable to validate currency." }, 500);
  if (!currency || Number(currency.minor_unit) !== Number(exponent)) {
    return json({ error: "Unsupported currency or currency exponent mismatch." }, 400);
  }

  const { data: prior, error: priorError } = await admin.from("external_delivery_orders")
    .select("id,external_order_id,status,delivery_fee_minor,currency_code,driver_payout_minor,platform_fee_minor,quoted_distance_meters,pricing_rule_id,pricing_snapshot,quote_expires_at,idempotency_key")
    .eq("partner_id", partner.id).eq("external_order_id", externalOrderId).maybeSingle();
  if (priorError) return json({ error: "Unable to check delivery idempotency." }, 500);
  if (prior) {
    if (prior.idempotency_key !== idempotencyKey) return json({ error: "The external order already exists with a different idempotency key." }, 409);
    let replayDelivery = prior;
    if (prior.status === "no_driver") {
      const { error: restartError } = await admin.rpc("ober_restart_external_delivery_dispatch", { p_delivery_id: prior.id });
      if (restartError) return json({ error: restartError.message || "Unable to restart driver search." }, 500);
      const { data: restarted, error: restartedError } = await admin.from("external_delivery_orders")
        .select("id,external_order_id,status,delivery_fee_minor,currency_code,driver_payout_minor,platform_fee_minor,quoted_distance_meters,pricing_rule_id,pricing_snapshot,quote_expires_at,idempotency_key")
        .eq("id", prior.id).maybeSingle();
      if (restartedError || !restarted) return json({ error: "Unable to reload restarted delivery." }, 500);
      replayDelivery = restarted;
    }
    const dispatch = replayDelivery.status === "searching"
      ? await dispatchNow(admin, replayDelivery.id)
      : { dispatch_attempted: false, driver_offer_created: false };
    return json({ delivery: replayDelivery, dispatch, quote: { fee_minor: replayDelivery.delivery_fee_minor, driver_payout_minor: replayDelivery.driver_payout_minor, platform_fee_minor: replayDelivery.platform_fee_minor, currency_code: replayDelivery.currency_code, distance_meters: replayDelivery.quoted_distance_meters, pricing_rule_id: replayDelivery.pricing_rule_id, snapshot: replayDelivery.pricing_snapshot, expires_at: replayDelivery.quote_expires_at }, idempotent_replay: true });
  }

  const { data: countryRows, error: countryLookupError } = await admin.from("countries")
    .select("code").eq("phone_calling_code", callingCode).eq("is_enabled", true);
  if (countryLookupError || !countryRows?.length) return json({ error: "The delivery market is not enabled in OBER." }, 422);
  const { data: cityRows, error: cityLookupError } = await admin.from("cities")
    .select("id,country_code").in("country_code", countryRows.map((row) => row.code))
    .ilike("name", cityName.replace(/[\\%_]/g, "\\$&")).eq("is_enabled", true);
  if (cityLookupError) return json({ error: "Unable to resolve the delivery city." }, 500);
  if (!cityRows || cityRows.length !== 1) return json({ error: "The delivery city is ambiguous or not enabled. Configure a unique city in OBER." }, 422);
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
  if (quoteError || !quote) {
    console.error("External delivery quote rejected", quoteError?.code, quoteError?.message);
    return json({ error: quoteError?.message || "No active delivery tariff is configured for this city and currency." }, 422);
  }

  const row = {
    partner_id: partner.id,
    external_order_id: externalOrderId,
    external_store_id: storeId,
    store_name: storeName,
    customer_name: customerName,
    customer_phone: customerPhone,
    pickup_address: pickupAddress,
    pickup_latitude: pickupLat,
    pickup_longitude: pickupLon,
    delivery_address: deliveryAddress,
    delivery_latitude: deliveryLat,
    delivery_longitude: deliveryLon,
    items,
    merchant_approved_at: approvedAt,
    currency_code: currencyCode,
    country_code: market.country_code,
    city_id: market.id,
    delivery_fee_minor: Number(quote.customer_fee_minor),
    currency_exponent: exponent,
    pricing_rule_id: quote.pricing_rule_id,
    quoted_distance_meters: Number(quote.distance_meters),
    driver_payout_minor: Number(quote.driver_payout_minor),
    platform_fee_minor: Number(quote.platform_fee_minor),
    pricing_snapshot: quote.snapshot,
    quote_created_at: new Date().toISOString(),
    quote_expires_at: quote.quote_expires_at,
    driver_payment_method: paymentMethod,
    idempotency_key: idempotencyKey,
  };
  const { data: inserted, error: insertError } = await admin.from("external_delivery_orders")
    .insert(row).select("id,external_order_id,status,delivery_fee_minor,currency_code").maybeSingle();
  if (insertError?.code === "23505") {
    const { data: existing, error: lookupError } = await admin.from("external_delivery_orders")
      .select("id,external_order_id,status,delivery_fee_minor,currency_code,driver_payout_minor,platform_fee_minor,quoted_distance_meters,pricing_rule_id,pricing_snapshot,quote_expires_at,idempotency_key")
      .eq("partner_id", partner.id).eq("external_order_id", externalOrderId).maybeSingle();
    if (lookupError || !existing || existing.idempotency_key !== idempotencyKey) return json({ error: "Idempotency conflict." }, 409);
    const dispatch = existing.status === "searching" ? await dispatchNow(admin, existing.id) : { dispatch_attempted: false, driver_offer_created: false };
    return json({ delivery: existing, dispatch, quote: { fee_minor: existing.delivery_fee_minor, driver_payout_minor: existing.driver_payout_minor, platform_fee_minor: existing.platform_fee_minor, currency_code: existing.currency_code, distance_meters: existing.quoted_distance_meters, pricing_rule_id: existing.pricing_rule_id, snapshot: existing.pricing_snapshot, expires_at: existing.quote_expires_at }, idempotent_replay: true });
  }
  if (insertError || !inserted) {
    console.error("External delivery insert failed", insertError?.message);
    return json({ error: "Unable to create delivery request." }, 500);
  }
  const dispatch = await dispatchNow(admin, inserted.id);
  return json({ delivery: inserted, dispatch, quote: { fee_minor: quote.customer_fee_minor, driver_payout_minor: quote.driver_payout_minor, platform_fee_minor: quote.platform_fee_minor, currency_code: currencyCode, distance_meters: quote.distance_meters, pricing_rule_id: quote.pricing_rule_id, snapshot: quote.snapshot, expires_at: quote.quote_expires_at }, idempotent_replay: false }, 201);
});
