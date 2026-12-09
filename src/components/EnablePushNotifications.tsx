import { useState } from "react";
import type { OberSession } from "../lib/auth";
import { enableOberPush } from "../lib/push";

export function EnablePushNotifications({ session, className = "driver-notification" }: {
  session: OberSession;
  className?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const supported = typeof window !== "undefined" && "serviceWorker" in navigator &&
    "PushManager" in window && "Notification" in window;

  if (!supported) return null;

  return <div style={{ display: "grid", gap: 6, justifyItems: "start" }}>
    <button className={className} type="button" disabled={busy} onClick={async () => {
      setBusy(true);
      setMessage("");
      try {
        await enableOberPush(session);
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
