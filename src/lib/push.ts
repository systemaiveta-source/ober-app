import { supabase } from "@/lib/supabase";

const vapidKey = import.meta.env['VITE_VAPID_PUBLIC_KEY'] as string | undefined;

function decodeBase64Url(value: string) {
  const padded = value + "=".repeat((4 - (value.length % 4)) % 4);
  const raw = atob(padded.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (char) => char.charCodeAt(0));
}

export async function enableOberPush(userId: string) {
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
    throw new Error("Este dispositivo o navegador no admite notificaciones push.");
  }
  if (!vapidKey) throw new Error("Falta configurar VITE_VAPID_PUBLIC_KEY para activar notificaciones push.");
  const permission = await Notification.requestPermission();
  if (permission !== "granted") throw new Error("No se concedió permiso para notificaciones.");
  const registration = await navigator.serviceWorker.register("/sw.js");
  const subscription = await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: decodeBase64Url(vapidKey),
  });
  const json = subscription.toJSON();
  const keys = json.keys;
  if (!json.endpoint || !keys?.['p256dh'] || !keys['auth'] || !supabase) {
    throw new Error("No se pudo registrar este dispositivo.");
  }
  const { error } = await supabase.from("ober_push_subscriptions").upsert({
    user_id: userId,
    endpoint: json.endpoint,
    p256dh: keys['p256dh'],
    auth_secret: keys['auth'],
    device_label: navigator.userAgent.slice(0, 180),
    updated_at: new Date().toISOString(),
  }, { onConflict: "endpoint" });
  if (error) throw error;
  return true;
}
