import { useEffect, useState } from "react";
import type { OberSession } from "../lib/auth";
import { enableOberPush } from "../lib/push";

type Props = {
  session: OberSession;
  enabled: boolean;
  onComplete: (message: string) => void;
};

export function PassengerPermissionOnboarding({ session, enabled, onComplete }: Props) {
  const storageKey = "ober.passenger.permissions.v1." + session.user.id;
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    try {
      const completed = window.localStorage.getItem(storageKey) === "completed";
      const deferred = window.sessionStorage.getItem(storageKey) === "deferred";
      setVisible(enabled && !completed && !deferred);
    } catch {
      setVisible(enabled);
    }
  }, [enabled, storageKey]);

  if (!visible) return null;

  async function activatePermissions() {
    setBusy(true);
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
    try {
      window.localStorage.setItem(storageKey, locationOk && pushOk ? "completed" : "attempted");
    } catch { /* Storage may be unavailable. */ }
    setVisible(false);
    setBusy(false);
    onComplete(summary + ((!locationOk || !pushOk) ? " Puedes revisar los permisos desde la configuración de tu navegador o dispositivo; OBER volverá a ofrecerte esta configuración en tu próximo ingreso." : " OBER está listo para avisarte y mostrar tu ubicación."));
  }

  function skipForNow() {
    try { window.sessionStorage.setItem(storageKey, "deferred"); } catch { /* Storage may be unavailable. */ }
    setVisible(false);
  }

  return (
    <div className="ober-permission-backdrop" role="presentation">
      <section className="ober-permission-dialog" role="dialog" aria-modal="true" aria-labelledby="ober-permission-title">
        <span className="panel-eyebrow">CONFIGURA TU EXPERIENCIA</span>
        <h2 id="ober-permission-title">Activa los permisos de OBER</h2>
        <p>Permite la ubicación GPS para mostrar tu posición en tiempo real y activa las notificaciones para recibir avisos del conductor y del estado de tu viaje, incluso cuando no tengas OBER abierto.</p>
        <div className="ober-permission-items">
          <div><span aria-hidden="true">⌖</span><span><b>Ubicación en tiempo real</b><small>Para ubicarte y actualizar tu posición en el mapa.</small></span></div>
          <div><span aria-hidden="true">♧</span><span><b>Notificaciones push</b><small>Para recibir alertas de aceptación, llegada y cambios del viaje.</small></span></div>
        </div>
        <button className="main-cta" type="button" disabled={busy} onClick={() => void activatePermissions()}>
          {busy ? "Solicitando permisos…" : "Activar ubicación y notificaciones"}
        </button>
        <button className="ober-permission-later" type="button" disabled={busy} onClick={skipForNow}>Ahora no</button>
        <small className="ober-permission-foot">Tu elección se puede cambiar después desde los ajustes del dispositivo o navegador.</small>
      </section>
    </div>
  );
}
