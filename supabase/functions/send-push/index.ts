import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-ober-hook-token",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const messages: Record<string, { title: string; body: string }> = {
  accepted: { title: "¡Conductor asignado!", body: "Tu conductor aceptó el servicio y se dirige a recogerte." },
  driver_arriving: { title: "Tu conductor llegó", body: "El conductor ya está en el punto de recogida." },
  in_progress: { title: "Servicio iniciado", body: "Tu viaje o entrega está en curso. Puedes seguirlo en el mapa." },
  completed: { title: "Servicio finalizado", body: "Tu servicio OBER ha finalizado." },
  cancelled: { title: "Servicio cancelado", body: "El servicio fue cancelado. Consulta OBER para más detalles." },
  delivery_offer: { title: "¡Nuevo pedido de delivery!", body: "Tienes una solicitud de entrega cercana. Abre OBER para aceptar o rechazar." },
  delivery_declined: { title: "Solicitud rechazada", body: "Marcaste esta solicitud como rechazada. Puedes recibir otra solicitud disponible." },
  delivery_no_driver: { title: "Búsqueda de conductor finalizada", body: "No se asignó esta entrega en un minuto. Mantente disponible para nuevos servicios." },
  no_driver: { title: "No encontramos conductor", body: "No hay un conductor disponible en este momento." },
  driver_declined: { title: "Buscando otro conductor", body: "El conductor no pudo aceptar. Estamos buscando otra opción." },
  chat_message: { title: "Nuevo mensaje de OBER", body: "Tienes un mensaje nuevo sobre tu servicio." },
};

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405, headers: cors });
  const url = Deno.env.get("SUPABASE_URL");
  const serviceRole = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceRole) {
    return new Response(JSON.stringify({ error: "Push server configuration is incomplete." }), { status: 503, headers: { ...cors, "Content-Type": "application/json" } });
  }
  const admin = createClient(url, serviceRole, { auth: { persistSession: false, autoRefreshToken: false } });
  const [{ data: vaultPublicKey, error: publicKeyError }, { data: vaultPrivateKey, error: privateKeyError }] = await Promise.all([
    admin.rpc("get_ober_integration_secret", { p_name: "VAPID_PUBLIC_KEY" }),
    admin.rpc("get_ober_integration_secret", { p_name: "VAPID_PRIVATE_KEY" }),
  ]);
  const publicKey = Deno.env.get("VAPID_PUBLIC_KEY") || String(vaultPublicKey || "");
  const privateKey = Deno.env.get("VAPID_PRIVATE_KEY") || String(vaultPrivateKey || "");
  const subject = Deno.env.get("VAPID_SUBJECT") || "mailto:systemaiveta@gmail.com";
  if (publicKeyError || privateKeyError || !publicKey || !privateKey) {
    return new Response(JSON.stringify({ error: "Las claves VAPID de OBER no están configuradas en Supabase Vault." }), { status: 503, headers: { ...cors, "Content-Type": "application/json" } });
  }
  const expected = await admin.rpc("ober_push_webhook_secret");
  const supplied = req.headers.get("x-ober-hook-token") ?? "";
  if (expected.error || !expected.data || supplied.length < 32 || supplied !== expected.data) {
    return new Response(JSON.stringify({ error: "Unauthorized webhook." }), { status: 401, headers: { ...cors, "Content-Type": "application/json" } });
  }
  const body = await req.json().catch(() => ({})) as { ride_id?: string; delivery_id?: string; event?: string; actor_user_id?: string | null; note?: string | null };
  const rideId = String(body.ride_id ?? "");
  const deliveryId = String(body.delivery_id ?? "");
  const event = String(body.event ?? "");
  const actorId = body.actor_user_id ? String(body.actor_user_id) : null;
  if ((!rideId && !deliveryId) || (rideId && deliveryId) || !messages[event]) return new Response(JSON.stringify({ error: "Invalid dispatch event." }), { status: 400, headers: { ...cors, "Content-Type": "application/json" } });

  let recipients: string[] = [];
  let notificationUrl = "/";
  let notificationTag = "";
  if (rideId) {
    const { data: ride, error: rideError } = await admin.from("ride_requests")
      .select("id,customer_user_id,driver_user_id")
      .eq("id", rideId).maybeSingle();
    if (rideError || !ride) return new Response(JSON.stringify({ error: "Ride not found." }), { status: 404, headers: { ...cors, "Content-Type": "application/json" } });
    recipients = [ride.customer_user_id, ride.driver_user_id].filter((id): id is string => Boolean(id) && id !== actorId);
    notificationUrl = "/?ride=" + encodeURIComponent(rideId);
    notificationTag = "ober-ride-" + rideId + "-" + event;
  } else {
    const { data: delivery, error: deliveryError } = await admin.from("external_delivery_orders")
      .select("id,store_name,status")
      .eq("id", deliveryId).maybeSingle();
    if (deliveryError || !delivery) return new Response(JSON.stringify({ error: "Delivery not found." }), { status: 404, headers: { ...cors, "Content-Type": "application/json" } });
    if (event === "delivery_offer" || event === "delivery_declined" || event === "delivery_no_driver") {
      const query = admin.from("external_delivery_dispatch_offers")
        .select("driver_user_id,status")
        .eq("delivery_order_id", deliveryId)
        .order("offered_at", { ascending: false }).limit(1);
      const { data: offer, error: offerError } = await (event === "delivery_offer"
        ? query.eq("status", "pending")
        : event === "delivery_declined" ? query.eq("status", "declined") : query);
      if (offerError || !offer) return new Response(JSON.stringify({ sent: 0 }), { headers: { ...cors, "Content-Type": "application/json" } });
      recipients = [offer.driver_user_id];
    }
    notificationUrl = "/?delivery=" + encodeURIComponent(deliveryId);
    notificationTag = "ober-delivery-" + deliveryId + "-" + event;
  }
  recipients = recipients.filter((id) => id !== actorId);
  if (!recipients.length) return new Response(JSON.stringify({ sent: 0 }), { headers: { ...cors, "Content-Type": "application/json" } });

  const { data: subscriptions, error } = await admin.from("ober_push_subscriptions")
    .select("id,endpoint,p256dh,auth_secret").in("user_id", recipients);
  if (error) return new Response(JSON.stringify({ error: "Could not load push subscriptions." }), { status: 500, headers: { ...cors, "Content-Type": "application/json" } });

  webpush.setVapidDetails(subject, publicKey, privateKey);
  const base = messages[event];
  const note = event === "chat_message" && body.note ? String(body.note).slice(0, 120) : null;
  const payload = JSON.stringify({
    title: base.title,
    body: note || base.body,
    url: notificationUrl,
    tag: notificationTag,
    ride_id: rideId || undefined,
    delivery_id: deliveryId || undefined,
  });
  let sent = 0;
  await Promise.all((subscriptions ?? []).map(async (sub) => {
    try {
      await webpush.sendNotification(
        { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth_secret } },
        payload,
      );
      sent++;
    } catch (error) {
      const status = (error as { statusCode?: number }).statusCode;
      if (status === 404 || status === 410) await admin.from("ober_push_subscriptions").delete().eq("id", sub.id);
      else console.error("OBER push delivery failed", status);
    }
  }));
  return new Response(JSON.stringify({ sent }), { headers: { ...cors, "Content-Type": "application/json" } });
});