import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
});
const text = (value: unknown, max = 160) => String(value ?? "").trim().slice(0, max);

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
  if (apiKey.length < 32 || apiKey.length > 256) {
    return json({ error: "Partner credentials are required." }, 401);
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid JSON body." }, 400);
  }
  const externalOrderId = text(body.external_order_id, 120);
  if (!externalOrderId) return json({ error: "external_order_id is required." }, 400);

  const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
  const keyHash = await sha256(apiKey);
  const { data: partners, error: partnerError } = await admin.from("delivery_partners")
    .select("id,api_key_hash")
    .eq("is_active", true)
    .limit(100);
  if (partnerError) return json({ error: "Unable to authenticate partner." }, 500);
  const partner = (partners ?? []).find((row) => safeEqual(String(row.api_key_hash), keyHash));
  if (!partner) return json({ error: "Invalid partner credentials." }, 401);

  const { data: delivery, error: deliveryError } = await admin.from("external_delivery_orders")
    .select("id,status,assigned_driver_user_id,accepted_at,picked_up_at,delivered_at,updated_at")
    .eq("partner_id", partner.id)
    .eq("external_order_id", externalOrderId)
    .maybeSingle();
  if (deliveryError) return json({ error: "Unable to retrieve delivery tracking." }, 500);
  if (!delivery) return json({ error: "Delivery not found." }, 404);

  let location = null;
  if (delivery.assigned_driver_user_id && !["delivered", "cancelled", "no_driver"].includes(delivery.status)) {
    const { data, error } = await admin.from("external_delivery_live_locations")
      .select("latitude,longitude,heading_degrees,speed_mps,recorded_at")
      .eq("delivery_order_id", delivery.id)
      .eq("driver_user_id", delivery.assigned_driver_user_id)
      .maybeSingle();
    if (error) return json({ error: "Unable to retrieve driver location." }, 500);
    location = data ?? null;
  }

  const { data: eventRows, error: eventError } = await admin.from("external_delivery_events")
    .select("event_type,created_at")
    .eq("delivery_order_id", delivery.id)
    .order("created_at", { ascending: true })
    .limit(50);
  if (eventError) return json({ error: "Unable to retrieve delivery events." }, 500);

  return json({
    tracking: {
      status: delivery.status,
      accepted_at: delivery.accepted_at,
      picked_up_at: delivery.picked_up_at,
      delivered_at: delivery.delivered_at,
      updated_at: delivery.updated_at,
      driver_location: location,
      events: (eventRows ?? []).map((event) => ({
        type: event.event_type,
        created_at: event.created_at,
      })),
    },
  });
});
