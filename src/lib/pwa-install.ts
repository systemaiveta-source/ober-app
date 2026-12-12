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