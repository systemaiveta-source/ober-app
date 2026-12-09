import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
});
const text = (value: unknown, max = 500) => String(value ?? "").trim().slice(0, max);
const finite = (value: unknown) => typeof value === "number" && Number.isFinite(value);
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
  const paymentMethod = text(body.driver_payment_method, 30);
  const items = Array.isArray(body.items) ? body.items : null;
  const pickupLat = body.pickup_latitude;
  const pickupLon = body.pickup_longitude;
  const deliveryLat = body.delivery_latitude;
  const deliveryLon = body.delivery_longitude;
  const feeMinor = body.delivery_fee_minor;
  const exponent = body.currency_exponent ?? 2;
  const approvedAt = body.merchant_approved_at;
  if (!externalOrderId || !storeId || !storeName || !customerName || !customerPhone ||
      !pickupAddress || !deliveryAddress || !/^[A-Z]{3}$/.test(currencyCode) ||
      !["cash", "bank_transfer"].includes(paymentMethod) || !items || items.length > 100 ||
      !finite(pickupLat) || pickupLat < -90 || pickupLat > 90 ||
      !finite(pickupLon) || pickupLon < -180 || pickupLon > 180 ||
      !finite(deliveryLat) || deliveryLat < -90 || deliveryLat > 90 ||
      !finite(deliveryLon) || deliveryLon < -180 || deliveryLon > 180 ||
      !Number.isSafeInteger(feeMinor) || Number(feeMinor) < 0 ||
      !Number.isInteger(exponent) || Number(exponent) < 0 || Number(exponent) > 4 ||
      typeof approvedAt !== "string" || !Number.isFinite(Date.parse(approvedAt)) ||
      Date.parse(approvedAt) > Date.now() + 60_000) {
    return json({ error: "Required delivery fields are missing or invalid." }, 400);
  }
  if (JSON.stringify(items).length > 20_000) return json({ error: "Order item payload is too large." }, 413);

  const { data: currency, error: currencyError } = await admin.from("currencies")
    .select("code,minor_unit").eq("code", currencyCode).maybeSingle();
  if (currencyError) return json({ error: "Unable to validate currency." }, 500);
  if (!currency || Number(currency.minor_unit) !== Number(exponent)) {
    return json({ error: "Unsupported currency or currency exponent mismatch." }, 400);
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
    delivery_fee_minor: feeMinor,
    currency_exponent: exponent,
    driver_payment_method: paymentMethod,
    idempotency_key: idempotencyKey,
  };
  const { data: inserted, error: insertError } = await admin.from("external_delivery_orders")
    .insert(row).select("id,external_order_id,status,delivery_fee_minor,currency_code").maybeSingle();
  if (insertError?.code === "23505") {
    const { data: existing, error: lookupError } = await admin.from("external_delivery_orders")
      .select("id,external_order_id,status,delivery_fee_minor,currency_code")
      .eq("partner_id", partner.id).eq("external_order_id", externalOrderId).maybeSingle();
    if (lookupError || !existing) return json({ error: "Idempotency conflict." }, 409);
    return json({ delivery: existing, idempotent_replay: true });
  }
  if (insertError || !inserted) {
    console.error("External delivery insert failed", insertError?.message);
    return json({ error: "Unable to create delivery request." }, 500);
  }
  return json({ delivery: inserted, idempotent_replay: false }, 201);
});
