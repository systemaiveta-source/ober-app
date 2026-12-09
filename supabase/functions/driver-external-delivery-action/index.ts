import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...cors, "Content-Type": "application/json" },
});


function toHex(bytes: ArrayBuffer): string {
  return [...new Uint8Array(bytes)].map((v) => v.toString(16).padStart(2, "0")).join("");
}
async function signWebhook(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return toHex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message)));
}
async function notifyPartner(admin: ReturnType<typeof createClient>, deliveryId: string) {
  const secret = Deno.env.get("OBER_WEBHOOK_SECRET");
  if (!secret) { console.error("Partner webhook secret is not configured."); return; }
  const { data: delivery, error } = await admin.from("external_delivery_orders")
    .select("id,external_order_id,partner_id,status,delivery_fee_minor,currency_code,driver_payment_method,updated_at")
    .eq("id", deliveryId).maybeSingle();
  if (error || !delivery) { console.error("Unable to load delivery for partner webhook."); return; }
  const { data: partner } = await admin.from("delivery_partners")
    .select("webhook_url,is_active").eq("id", delivery.partner_id).maybeSingle();
  const target = String(partner?.webhook_url || "");
  try {
    const parsed = new URL(target);
    if (!partner?.is_active || parsed.protocol !== "https:" ||
        parsed.hostname !== "uozukxwezkqpfhjlzwjz.supabase.co" ||
        parsed.pathname !== "/functions/v1/ober-delivery-webhook") {
      console.error("Partner webhook URL is not an approved WhatsShop endpoint."); return;
    }
    const timestamp = String(Math.floor(Date.now() / 1000));
    const payload = JSON.stringify({
      event_id: crypto.randomUUID(),
      external_order_id: delivery.external_order_id,
      delivery_id: delivery.id,
      status: delivery.status,
      delivery_fee_minor: delivery.delivery_fee_minor,
      currency_code: delivery.currency_code,
      driver_payment_method: delivery.driver_payment_method,
      occurred_at: delivery.updated_at,
    });
    const signature = await signWebhook(secret, timestamp + "." + payload);
    const response = await fetch(target, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-ober-timestamp": timestamp, "x-ober-signature": signature },
      body: payload,
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) console.error("Partner webhook returned HTTP", response.status);
  } catch (error) { console.error("Partner webhook delivery failed.", error); }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);
  const url = Deno.env.get("SUPABASE_URL");
  const anon = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const authorization = req.headers.get("Authorization") ?? "";
  if (!url || !anon || !service) return json({ error: "Server configuration incomplete." }, 503);
  if (!authorization.startsWith("Bearer ")) return json({ error: "Authentication required." }, 401);

  const userClient = createClient(url, anon, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: { user }, error: authError } = await userClient.auth.getUser();
  if (authError || !user) return json({ error: "Invalid or expired session." }, 401);

  try {
    const body = await req.json();
    const orderId = String(body.order_id ?? "");
    const action = String(body.action ?? "");
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    if (!uuid.test(orderId)) return json({ error: "A valid order_id is required." }, 400);
    const transitions: Record<string, string> = {
      arrive: "at_pickup",
      picked_up: "picked_up",
      start_delivery: "in_transit",
      delivered: "delivered",
    };
    const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
    if (action === "accept") {
      const { data, error } = await admin.rpc("ober_accept_external_delivery", {
        p_order_id: orderId,
        p_driver_user_id: user.id,
      });
      if (error) {
        console.error("External delivery acceptance rejected", error.code, error.message);
        const status = error.code === "42501" ? 403 : error.code === "40001" ? 409 : 400;
        return json({ error: error.message || "Delivery offer is no longer available." }, status);
      }
      await notifyPartner(admin, orderId);
      await notifyPartner(admin, orderId);
    return json({ result: data });
    }
    const nextStatus = transitions[action];
    if (!nextStatus) return json({ error: "Unsupported delivery action." }, 400);
    const { data, error } = await admin.rpc("ober_transition_external_delivery", {
      p_order_id: orderId,
      p_driver_user_id: user.id,
      p_next_status: nextStatus,
      p_details: {},
    });
    if (error) {
      console.error("External delivery transition rejected", error.code, error.message);
      const status = error.code === "42501" ? 403 : error.code === "40001" ? 409 : 400;
      return json({ error: error.message || "Delivery status could not be changed." }, status);
    }
    return json({ result: data });
  } catch (error) {
    console.error("Invalid external delivery action", error);
    return json({ error: "Invalid request body." }, 400);
  }
});
