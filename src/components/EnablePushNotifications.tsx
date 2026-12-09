import { useEffect, useState } from "react";
import type { OberSession } from "../lib/auth";
import { enableOberPush } from "../lib/push";

export function EnablePushNotifications({ session, className = "driver-notification" }: {
  session: OberSession;
  className?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [checked, setChecked] = useState(false);
  const [configured, setConfigured] = useState(false);
  const supported = typeof window !== "undefined" && "serviceWorker" in navigator &&
    "PushManager" in window && "Notification" in window;

  useEffect(() => {
    let active = true;
    async function inspectSubscription() {
      let ready = false;
      if (supported && Notification.permission === "granted") {
        try {
          const registration = await navigator.serviceWorker.getRegistration("/");
          ready = Boolean(await registration?.pushManager.getSubscription());
        } catch { ready = false; }
      }
      if (active) {
        setConfigured(ready);
        setChecked(true);
      }
    }
    void inspectSubscription();
    return () => { active = false; };
  }, [session.user.id, supported]);

  if (!supported || !checked || configured) return null;

  return <div style={{ display: "grid", gap: 6, justifyItems: "start" }}>
    <button className={className} type="button" disabled={busy} onClick={async () => {
      setBusy(true);
      setMessage("");
      try {
        await enableOberPush(session);
        setConfigured(true);
        setMessage("✓ Notificaciones activadas en este dispositivo.");
      } catch (error) {
        setMessage(error instanceof Error ? error.message : "No se pudieron activar las notificaciones.");
      } finally {
        setBusy(false);
      }
    }}>{busy ? "Activando…" : "Activar notificaciones push"}</button>
    {message && <small role="status" aria-live="polite">{message}</small>}
  </div>;
}
