import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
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
  if (apiKey.length < 32 || apiKey.length > 256) return json({ error: "Partner authentication required." }, 401);

  const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
  const keyHash = await sha256(apiKey);
  // Match the submitted key hash directly. Loading a capped list of active
  // partners would reject valid integrations once the partner directory grows
  // beyond that cap.
  const { data: partner, error: partnerError } = await admin.from("delivery_partners")
    .select("id").eq("api_key_hash", keyHash).eq("is_active", true).maybeSingle();
  if (partnerError) return json({ error: "Unable to authenticate partner." }, 500);
  if (!partner) return json({ error: "Invalid partner credentials." }, 401);

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return json({ error: "Invalid JSON." }, 400); }
  const deliveryId = text(body.delivery_id, 80);
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if (!uuid.test(deliveryId)) return json({ error: "A valid delivery_id is required." }, 400);

  const { data: order, error: orderError } = await admin.from("external_delivery_orders")
    .select("id,external_order_id,status,created_at,updated_at,accepted_at,picked_up_at,delivered_at")
    .eq("id", deliveryId).eq("partner_id", partner.id).maybeSingle();
  if (orderError) return json({ error: "Unable to load delivery tracking." }, 500);
  if (!order) return json({ error: "Delivery not found." }, 404);

  const [{ data: location, error: locationError }, { data: events, error: eventsError }] = await Promise.all([
    admin.from("external_delivery_live_locations")
      .select("latitude,longitude,heading_degrees,speed_mps,recorded_at")
      .eq("delivery_order_id", order.id).maybeSingle(),
    admin.from("external_delivery_events")
      .select("event_type,created_at")
      .eq("delivery_order_id", order.id).order("created_at", { ascending: true }).limit(100),
  ]);
  if (locationError || eventsError) return json({ error: "Unable to load delivery tracking details." }, 500);

  return json({
    delivery_id: order.id,
    external_order_id: order.external_order_id,
    status: order.status,
    timestamps: {
      created_at: order.created_at,
      updated_at: order.updated_at,
      accepted_at: order.accepted_at,
      picked_up_at: order.picked_up_at,
      delivered_at: order.delivered_at,
    },
    location: location ? {
      latitude: location.latitude,
      longitude: location.longitude,
      heading_degrees: location.heading_degrees,
      speed_mps: location.speed_mps,
      recorded_at: location.recorded_at,
      is_fresh: Date.now() - new Date(location.recorded_at).getTime() <= 90_000,
    } : null,
    events: (events ?? []).map((event) => ({ status: event.event_type, created_at: event.created_at })),
  });
});
