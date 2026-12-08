import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405, headers: cors });
  const url = Deno.env.get("SUPABASE_URL");
  const anon = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
  const serviceRole = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const publicKey = Deno.env.get("VAPID_PUBLIC_KEY");
  const privateKey = Deno.env.get("VAPID_PRIVATE_KEY");
  const subject = Deno.env.get("VAPID_SUBJECT");
  if (!url || !anon || !serviceRole || !publicKey || !privateKey || !subject) {
    return new Response(JSON.stringify({ error: "Push server secrets are not configured." }), { status: 503, headers: { ...cors, "Content-Type": "application/json" } });
  }
  const authHeader = req.headers.get("Authorization") ?? "";
  const userClient = createClient(url, anon, { global: { headers: { Authorization: authHeader } } });
  const { data: { user }, error: authError } = await userClient.auth.getUser();
  if (authError || !user) return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401, headers: { ...cors, "Content-Type": "application/json" } });
  const admin = createClient(url, serviceRole);
  const body = await req.json().catch(() => ({}));
  const serviceId = String(body.serviceId ?? "");
  const title = String(body.title ?? "OBER").slice(0, 80);
  const message = String(body.body ?? "Tienes una actualización de tu servicio.").slice(0, 220);
  if (!serviceId) return new Response(JSON.stringify({ error: "serviceId is required" }), { status: 400, headers: { ...cors, "Content-Type": "application/json" } });
  const { data: service } = await admin.from("ober_service_requests").select("id,customer_id,driver_id,status").eq("id", serviceId).maybeSingle();
  if (!service || ![service.customer_id, service.driver_id].includes(user.id)) {
    return new Response(JSON.stringify({ error: "Forbidden" }), { status: 403, headers: { ...cors, "Content-Type": "application/json" } });
  }
  const recipientIds = [service.customer_id, service.driver_id].filter((id): id is string => Boolean(id) && id !== user.id);
  if (!recipientIds.length) return new Response(JSON.stringify({ sent: 0 }), { headers: { ...cors, "Content-Type": "application/json" } });
  webpush.setVapidDetails(subject, publicKey, privateKey);
  const { data: subscriptions, error } = await admin.from("ober_push_subscriptions").select("id,endpoint,p256dh,auth_secret").in("user_id", recipientIds);
  if (error) return new Response(JSON.stringify({ error: error.message }), { status: 500, headers: { ...cors, "Content-Type": "application/json" } });
  const payload = JSON.stringify({ title, body: message, url: "/?service=" + serviceId, tag: "ober-service-" + serviceId });
  let sent = 0;
  await Promise.all((subscriptions ?? []).map(async (sub) => {
    try {
      await webpush.sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth_secret } }, payload);
      sent++;
    } catch (error) {
      const status = (error as { statusCode?: number }).statusCode;
      if (status === 404 || status === 410) await admin.from("ober_push_subscriptions").delete().eq("id", sub.id);
    }
  }));
  return new Response(JSON.stringify({ sent }), { headers: { ...cors, "Content-Type": "application/json" } });
});
