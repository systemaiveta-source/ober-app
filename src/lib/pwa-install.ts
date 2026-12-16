export type InstallPrompt = Event & {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};
export type InstallState = { pending: InstallPrompt | null; installed: boolean; busy: boolean };
export type InstallWindow = Window & { __oberInstall?: InstallState };

// Runs before hydration. One owner retains early events and appinstalled state.
export const INSTALL_CAPTURE_SCRIPT = `if (!window.__oberInstall) {
  window.__oberInstall = { pending: null, installed: false, busy: false };
  window.addEventListener("beforeinstallprompt", function(event) {
    event.preventDefault();
    if (!window.__oberInstall.installed) window.__oberInstall.pending = event;
    window.dispatchEvent(new Event("oberinstallchange"));
  });
  window.addEventListener("appinstalled", function() {
    window.__oberInstall.installed = true;
    window.__oberInstall.pending = null;
    window.__oberInstall.busy = false;
    window.dispatchEvent(new Event("oberinstallchange"));
  });
}`;

// Deliberately synchronous up to prompt(): called directly by the click handler.
// Consume before opening to prevent double taps/reuse, but keep newer events.
export function requestNativeInstall(state: InstallState): Promise<"accepted" | "dismissed" | "unavailable"> {
  if (state.installed || state.busy || !state.pending) return Promise.resolve("unavailable");
  const pending = state.pending;
  state.pending = null;
  state.busy = true;
  try {
    const shown = pending.prompt();
    return Promise.resolve(shown).then(() => pending.userChoice).then(choice => choice.outcome)
      .catch(() => "unavailable" as const).finally(() => { state.busy = false; });
  } catch {
    state.busy = false;
    return Promise.resolve("unavailable");
  }
}

export function mayOfferInstall(dismissedAt: number, now: number): boolean {
  return !Number.isFinite(dismissedAt) || dismissedAt <= 0 || now - dismissedAt >= 7 * 24 * 60 * 60 * 1000;
}

// Record only confirmed PWA installations/launches. A stable per-browser ID
// prevents duplicate installation rows across subsequent app launches.
export async function recordPwaInstallEvent(event: "appinstalled" | "standalone_open") {
  if (typeof window === "undefined") return;
  try {
    const storageKey = "ober.pwa.installationId";
    let installId = window.localStorage.getItem(storageKey);
    if (!installId) {
      installId = typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, c => {
            const r = Math.random() * 16 | 0;
            return (c === "x" ? r : (r & 3 | 8)).toString(16);
          });
      window.localStorage.setItem(storageKey, installId);
    }
    const { url, key } = await import("./auth").then(module => module.supabaseConfig());
    let accessToken = key;
    try {
      const session = JSON.parse(window.localStorage.getItem("ober.auth.session") || "null");
      if (session?.access_token) accessToken = session.access_token;
    } catch { /* Anonymous installation telemetry remains available. */ }
    const ua = navigator.userAgent;
    const platform = /Android/i.test(ua) ? "android"
      : /iPhone|iPad|iPod/i.test(ua) ? "ios"
      : /Windows|Macintosh|Linux/i.test(ua) ? "desktop" : "other";
    await fetch(url + "/rest/v1/rpc/ober_record_pwa_install", {
      method: "POST",
      headers: {
        apikey: key,
        Authorization: "Bearer " + accessToken,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ p_install_id: installId, p_event: event, p_platform: platform }),
      keepalive: true,
    });
  } catch {
    // Analytics must never interrupt app startup or installation.
  }
}
