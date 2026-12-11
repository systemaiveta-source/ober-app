import { useEffect, useState } from "react";
import type { OberSession } from "../lib/auth";
import { enableOberPush } from "../lib/push";

type Props = {
  session: OberSession;
  enabled: boolean;
  onComplete: (message: string) => void;
};

async function checkPushReady(): Promise<boolean> {
  if (typeof Notification === "undefined" || Notification.permission !== "granted" ||
      !("serviceWorker" in navigator) || !("PushManager" in window)) return false;
  try {
    const registration = await navigator.serviceWorker.getRegistration("/");
    return Boolean(await registration?.pushManager.getSubscription());
  } catch { return false; }
}

export function PassengerPermissionOnboarding({ session, enabled, onComplete }: Props) {
  const key = "ober.permissions.v2." + session.user.id;
  const [showPushAction, setShowPushAction] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    if (!enabled) return;
    let active = true;

    // Ask for GPS only once on the first authenticated entry. The browser owns
    // the native permission prompt; no blocking modal is shown by OBER.
    const locationKey = key + ".location-requested";
    let locationRequested = false;
    try { locationRequested = localStorage.getItem(locationKey) === "1"; } catch { /* optional */ }
    if (!locationRequested && navigator.geolocation) {
      try { localStorage.setItem(locationKey, "1"); } catch { /* optional */ }
      navigator.geolocation.getCurrentPosition(
        () => undefined,
        () => undefined,
        { enableHighAccuracy: true, timeout: 12000, maximumAge: 10000 },
      );
    }

    void (async () => {
      const [pushReady, alreadyShown] = await Promise.all([
        checkPushReady(),
        Promise.resolve((() => { try { return localStorage.getItem(key + ".push-prompt-shown") === "1"; } catch { return true; } })()),
      ]);
      if (!active) return;
      const permission = typeof Notification === "undefined" ? "unsupported" : Notification.permission;
      // Show the compact action only once per account/device. Never repeat it
      // on refresh or after the user chooses not to enable notifications.
      const shouldShow = !pushReady && !alreadyShown && permission !== "denied" && permission !== "unsupported";
      if (shouldShow) {
        try { localStorage.setItem(key + ".push-prompt-shown", "1"); } catch { /* optional */ }
      }
      setShowPushAction(shouldShow);
    })();

    return () => { active = false; };
  }, [enabled, key]);

  if (!enabled || !showPushAction) return null;

  async function activatePush() {
    setBusy(true);
    setMessage("");
    try {
      await enableOberPush(session);
      try { localStorage.setItem(key + ".push-dismissed", "1"); } catch { /* optional */ }
      setShowPushAction(false);
      onComplete("Notificaciones de Ober activadas correctamente en este dispositivo.");
    } catch (error) {
      const text = error instanceof Error ? error.message : "No se pudieron activar las notificaciones.";
      setMessage(text);
      // Do not repeat the prompt after an explicit denial.
      if (typeof Notification !== "undefined" && Notification.permission === "denied") {
        try { localStorage.setItem(key + ".push-dismissed", "1"); } catch { /* optional */ }
        setShowPushAction(false);
      }
    } finally { setBusy(false); }
  }

  function dismiss() {
    try { localStorage.setItem(key + ".push-dismissed", "1"); } catch { /* optional */ }
    setShowPushAction(false);
  }

  return (
    <div role="region" aria-label="Notificaciones de Ober" style={{
      display: "flex", alignItems: "center", justifyContent: "space-between",
      gap: 10, padding: "9px 12px", margin: "8px 0",
      border: "1px solid var(--ober-border, rgba(148,163,184,.28))",
      borderRadius: 12, background: "var(--ober-card, rgba(100,116,139,.08))",
      color: "var(--ober-text, inherit)", fontSize: 13,
    }}>
      <span style={{ minWidth: 0 }}>Activa los avisos de viaje de Ober.</span>
      <button type="button" disabled={busy} onClick={() => void activatePush()} style={{
        flex: "0 0 auto", border: 0, borderRadius: 9, padding: "8px 11px",
        background: "var(--ober-accent, #b7ed62)", color: "#14210b",
        fontWeight: 700, fontSize: 12, cursor: "pointer",
      }}>{busy ? "Activando…" : "Activar avisos"}</button>
      <button type="button" aria-label="Cerrar aviso" onClick={dismiss} style={{
        border: 0, background: "transparent", color: "inherit", padding: 4,
        fontSize: 18, lineHeight: 1, cursor: "pointer",
      }}>×</button>
      {message && <span role="status" style={{ flexBasis: "100%" }}>{message}</span>}
    </div>
  );
}
