import { useEffect, useState } from "react";
import type { OberSession } from "../lib/auth";
import { enableOberPush } from "../lib/push";

type Props = {
  session: OberSession;
  enabled: boolean;
  onComplete: (message: string) => void;
};

async function checkGeolocationGranted(): Promise<boolean | null> {
  if (!navigator.permissions?.query) return null;
  try {
    const permission = await navigator.permissions.query({ name: "geolocation" });
    return permission.state === "granted";
  } catch {
    return null;
  }
}

async function checkPushReady(): Promise<boolean> {
  if (typeof Notification === "undefined" || Notification.permission !== "granted" ||
      !("serviceWorker" in navigator) || !("PushManager" in window)) return false;
  try {
    const registration = await navigator.serviceWorker.getRegistration("/");
    return Boolean(await registration?.pushManager.getSubscription());
  } catch {
    return false;
  }
}

export function PassengerPermissionOnboarding({ session, enabled, onComplete }: Props) {
  const storageKey = "ober.passenger.permissions.v1." + session.user.id;
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    let active = true;
    async function inspectPermissions() {
      const [geolocationGranted, pushReady] = await Promise.all([
        checkGeolocationGranted(),
        checkPushReady(),
      ]);
      let previouslyCompleted = false;
      let deferred = false;
      try {
        previouslyCompleted = window.localStorage.getItem(storageKey) === "completed";
        deferred = window.sessionStorage.getItem(storageKey) === "deferred";
      } catch { /* Permission APIs remain the source of truth. */ }

      const locationReady = geolocationGranted === true ||
        (geolocationGranted === null && previouslyCompleted);
      const allReady = locationReady && pushReady;
      if (allReady) {
        try { window.localStorage.setItem(storageKey, "completed"); } catch { /* optional */ }
      }
      if (active) setVisible(enabled && !allReady && !deferred);
    }
    if (enabled) void inspectPermissions();
    else setVisible(false);
    return () => { active = false; };
  }, [enabled, storageKey]);

  if (!visible) return null;

  async function activatePermissions() {
    setBusy(true);
    setMessage("");
    const locationPermission = new Promise<void>((resolve, reject) => {
      if (!("geolocation" in navigator)) {
        reject(new Error("Este dispositivo no admite ubicación GPS."));
        return;
      }
      navigator.geolocation.getCurrentPosition(
        () => resolve(),
        (error) => reject(new Error(error.code === error.PERMISSION_DENIED
          ? "No se concedió el permiso de ubicación."
          : "No se pudo obtener la ubicación GPS.")),
        { enableHighAccuracy: true, timeout: 15000, maximumAge: 5000 },
      );
    });
    const pushPermission = enableOberPush(session);
    const [location, push] = await Promise.allSettled([locationPermission, pushPermission]);
    const locationOk = location.status === "fulfilled";
    const pushOk = push.status === "fulfilled";
    const summary = [
      locationOk ? "Ubicación GPS activada." : (location.reason instanceof Error ? location.reason.message : "No se pudo activar el GPS."),
      pushOk ? "Notificaciones push activadas." : (push.reason instanceof Error ? push.reason.message : "No se pudieron activar las notificaciones."),
    ].join(" ");
    if (locationOk && pushOk) {
      try { window.localStorage.setItem(storageKey, "completed"); } catch { /* Storage may be unavailable. */ }
      setVisible(false);
      onComplete(summary + " Over ya puede mostrar tu ubicación y enviarte avisos. No volveremos a solicitar estos permisos mientras sigan activos.");
    } else {
      try { window.localStorage.setItem(storageKey, "attempted"); } catch { /* optional */ }
      setMessage(summary + " Activa el permiso que falta para terminar la configuración.");
    }
    setBusy(false);
  }

  function skipForNow() {
    try { window.sessionStorage.setItem(storageKey, "deferred"); } catch { /* optional */ }
    setVisible(false);
  }

  return (
    <div className="ober-permission-backdrop" role="presentation">
      <section className="ober-permission-dialog" role="dialog" aria-modal="true" aria-labelledby="ober-permission-title">
        <span className="panel-eyebrow">CONFIGURA TU EXPERIENCIA</span>
        <h2 id="ober-permission-title">Activa los permisos de OBER</h2>
        <p>Permite la ubicación GPS para mostrar tu posición en tiempo real y activa las notificaciones para recibir avisos del viaje, incluso cuando no tengas OBER abierto.</p>
        <div className="ober-permission-items">
          <div><span aria-hidden="true">⌖</span><span><b>Ubicación en tiempo real</b><small>Para ubicarte y actualizar tu posición en el mapa.</small></span></div>
          <div><span aria-hidden="true">♧</span><span><b>Notificaciones push</b><small>Para recibir alertas de aceptación, llegada y cambios del viaje.</small></span></div>
        </div>
        {message && <p className="ober-permission-error" role="alert">{message}</p>}
        <button className="main-cta" type="button" disabled={busy} onClick={() => void activatePermissions()}>
          {busy ? "Solicitando permisos…" : "Activar ubicación y notificaciones"}
        </button>
        <button className="ober-permission-later" type="button" disabled={busy} onClick={skipForNow}>Ahora no</button>
        <small className="ober-permission-foot">Tu elección se puede cambiar después desde los ajustes del dispositivo o navegador.</small>
      </section>
    </div>
  );
}
