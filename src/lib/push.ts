import type { OberSession } from "./auth";
import { supabaseConfig } from "./auth";

function decodeBase64Url(value: string): Uint8Array<ArrayBuffer> {
  const padded = value + "=".repeat((4 - (value.length % 4)) % 4);
  const binary = window.atob(padded.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

export async function enableOberPush(session: OberSession): Promise<void> {
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
    throw new Error("Este navegador no admite notificaciones push.");
  }

  const permission = Notification.permission === "granted"
    ? "granted"
    : await Notification.requestPermission();
  if (permission !== "granted") throw new Error("Debes permitir las notificaciones para recibir avisos de Ober.");

  const { url, key } = supabaseConfig();
  const configResponse = await fetch(url + "/functions/v1/push-config", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: key,
      Authorization: "Bearer " + session.access_token,
    },
    body: "{}",
  });
  const config = await configResponse.json().catch(() => ({})) as { public_key?: string; error?: string };
  if (!configResponse.ok || !config.public_key) {
    throw new Error(config.error || "Las claves push del servidor todavía no están configuradas.");
  }

  const registration = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
  await navigator.serviceWorker.ready;
  let subscription = await registration.pushManager.getSubscription();
  if (!subscription) {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: decodeBase64Url(config.public_key),
    });
  }

  const json = subscription.toJSON();
  if (!json.endpoint || !json.keys?.["p256dh"] || !json.keys["auth"]) {
    throw new Error("El navegador no devolvió una suscripción push válida.");
  }

  const response = await fetch(url + "/rest/v1/ober_push_subscriptions?on_conflict=endpoint", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: key,
      Authorization: "Bearer " + session.access_token,
      Prefer: "resolution=merge-duplicates,return=minimal",
    },
    body: JSON.stringify({
      user_id: session.user.id,
      endpoint: json.endpoint,
      p256dh: json.keys["p256dh"],
      auth_secret: json.keys["auth"],
      updated_at: new Date().toISOString(),
    }),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(detail || "No se pudo guardar la suscripción push de este dispositivo.");
  }
}
