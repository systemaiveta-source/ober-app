import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
});
const safeEqual = (a: string, b: string) => {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
};

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);
  const url = Deno.env.get("SUPABASE_URL");
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !service) return json({ error: "Server configuration incomplete." }, 503);
  const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
  const suppliedKey = req.headers.get("x-ober-partner-key") || "";
  if (suppliedKey.length < 32 || suppliedKey.length > 256) return json({ error: "Unauthorized partner." }, 401);
  const keyHash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(suppliedKey)))]
    .map((part) => part.toString(16).padStart(2, "0")).join("");
  const { data: partner, error: partnerError } = await admin.from("delivery_partners")
    .select("id").eq("is_active", true).eq("api_key_hash", keyHash).limit(1).maybeSingle();
  if (partnerError) return json({ error: "Unable to authenticate partner." }, 500);
  if (!partner) return json({ error: "Unauthorized partner." }, 401);

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return json({ error: "Invalid JSON." }, 400); }
  const action = String(body.action || "");
  const externalOrderId = String(body.external_order_id || "").trim();
  const externalStoreId = String(body.external_store_id || "").trim();
  if (!["report_payment", "rate"].includes(action) || !externalOrderId || externalOrderId.length > 120 || !externalStoreId || externalStoreId.length > 120) {
    return json({ error: "Invalid customer delivery action." }, 400);
  }

  const { data: delivery, error: deliveryError } = await admin.from("external_delivery_orders")
    .select("id,status,assigned_driver_user_id,driver_payment_status,driver_payment_method")
    .eq("partner_id", partner.id)
    .eq("external_order_id", externalOrderId)
    .eq("external_store_id", externalStoreId)
    .maybeSingle();
  if (deliveryError) return json({ error: "Unable to load delivery." }, 500);
  if (!delivery) return json({ error: "Delivery not found." }, 404);
  if (delivery.status !== "delivered" || !delivery.assigned_driver_user_id) {
    return json({ error: "This action is available after the driver completes the delivery." }, 409);
  }

  if (action === "report_payment") {
    const { data, error } = await admin.rpc("ober_report_external_delivery_payment", {
      p_delivery_id: delivery.id,
      p_partner_id: partner.id,
    });
    if (error) {
      console.error("Customer delivery payment report rejected", error.code, error.message);
      return json({ error: error.message || "Unable to report the delivery payment." }, error.code === "42501" ? 403 : 409);
    }
    return json({ success: true, driver_payment_status: data?.driver_payment_status || "reported_paid" });
  }

  const rating = Number(body.rating);
  const comment = String(body.comment || "").trim().slice(0, 500) || null;
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) return json({ error: "Select a rating from 1 to 5 stars." }, 400);
  const { error: insertError } = await admin.from("external_delivery_ratings").insert({
    delivery_order_id: delivery.id,
    driver_user_id: delivery.assigned_driver_user_id,
    rating,
    comment,
  });
  if (insertError) {
    if (insertError.code === "23505") return json({ error: "This delivery has already been rated." }, 409);
    console.error("External delivery rating insert failed", insertError.code, insertError.message);
    return json({ error: "Unable to save the driver rating." }, 500);
  }
  const { data: aggregate, error: aggregateError } = await admin.rpc("ober_refresh_driver_rating", {
    p_driver_user_id: delivery.assigned_driver_user_id,
  });
  if (aggregateError) {
    console.error("Driver rating aggregate refresh failed", aggregateError.code, aggregateError.message);
    return json({ error: "Rating saved, but the driver score could not be refreshed." }, 500);
  }
  return json({ success: true, rating, driver_rating: aggregate?.driver_rating ?? null, rating_count: aggregate?.rating_count ?? 0 });
});
