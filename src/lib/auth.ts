export type OberUser = {
  id: string;
  email?: string;
  user_metadata?: { display_name?: string; full_name?: string; name?: string };
};

export type OberSession = {
  access_token: string;
  refresh_token: string;
  expires_at?: number;
  user: OberUser;
};

type AuthResponse = {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  expires_at?: number;
  user?: OberUser;
  message?: string;
  msg?: string;
  error_description?: string;
  error?: string;
};

const storageKey = "ober.auth.session";
const defaultSupabaseUrl = "https://xttnnyykvhbajfkqjuxx.supabase.co";
const defaultSupabasePublishableKey = "sb_publishable_K_0Kjg3vhkX5-i3CqG_bxw_RFSOEDC1";

// A single refresh request prevents tabs/components from rotating the same refresh
// token concurrently and invalidating each other's sessions.
let refreshInFlight: Promise<OberSession | null> | null = null;

export function supabaseConfig() {
  const url = (import.meta.env["VITE_SUPABASE_URL"] as string | undefined) || defaultSupabaseUrl;
  const key = (import.meta.env["VITE_SUPABASE_PUBLISHABLE_KEY"] as string | undefined) || defaultSupabasePublishableKey;
  return { url: url.replace(/\/$/, ""), key };
}

function readSession(): OberSession | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(storageKey);
    return raw ? (JSON.parse(raw) as OberSession) : null;
  } catch {
    return null;
  }
}

function saveSession(session: OberSession | null) {
  if (typeof window === "undefined") return;
  if (session) window.localStorage.setItem(storageKey, JSON.stringify(session));
  else window.localStorage.removeItem(storageKey);
}

async function request(path: string, body: Record<string, unknown>, token?: string) {
  const { url, key } = supabaseConfig();
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 10000);
  let response: Response;
  try {
    response = await fetch(`${url}/auth/v1/${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: key,
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (error) {
    if (controller.signal.aborted) throw new Error("El servidor de acceso está tardando demasiado. Inténtalo de nuevo.");
    throw error;
  } finally {
    window.clearTimeout(timeout);
  }
  const data = (await response.json().catch(() => ({}))) as AuthResponse;
  if (!response.ok) {
    const error = new Error(data.message || data.msg || data.error_description || data.error || "No se pudo completar la operación.");
    Object.assign(error, { status: response.status, code: data.error || data.msg });
    throw error;
  }
  return data;
}

function toSession(data: AuthResponse): OberSession | null {
  if (!data.access_token || !data.refresh_token || !data.user) return null;
  const expiresAt = data.expires_at ?? (data.expires_in ? Math.floor(Date.now() / 1000) + data.expires_in : undefined);
  return {
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    user: data.user,
    ...(expiresAt !== undefined ? { expires_at: expiresAt } : {}),
  };
}

export async function signInWithPassword(email: string, password: string) {
  const data = await request("token?grant_type=password", { email: email.trim(), password });
  const session = toSession(data);
  if (!session) throw new Error("El servidor no devolvió una sesión válida.");
  saveSession(session);
  return session;
}

export async function signUpWithPassword(email: string, password: string, market?: { country_code?: string; preferred_currency_code?: string; locale?: string; display_name?: string; username?: string; referral_code?: string }) {
  const data = await request("signup", {
    email: email.trim(), password,
    ...(market ? { data: {
      ...(market.display_name ? { display_name: market.display_name, full_name: market.display_name } : {}),
      ...(market.username ? { username: market.username } : {}),
      ...(market.country_code ? { country_code: market.country_code } : {}),
      ...(market.preferred_currency_code ? { preferred_currency_code: market.preferred_currency_code } : {}),
      ...(market.locale ? { locale: market.locale } : {}),
      ...(market.referral_code ? { referral_code: market.referral_code } : {}),
    } } : {}),
  });
  const session = toSession(data);
  if (session) saveSession(session);
  return { session, user: data.user ?? null };
}

export async function getCurrentSession(forceRefresh = false, rejectedAccessToken?: string, preserveSessionOnRefreshFailure = false): Promise<OberSession | null> {
  const stored = readSession();
  if (!stored) return null;
  const needsRefresh = (session: OberSession) =>
    forceRefresh || !session.expires_at || session.expires_at <= Math.floor(Date.now() / 1000) + 60;
  if (!needsRefresh(stored)) return stored;

  const refresh = async (): Promise<OberSession | null> => {
    // Another tab may already have rotated the refresh token while this tab waited.
    const latest = readSession();
    if (!latest) return null;
    if (rejectedAccessToken && latest.access_token !== rejectedAccessToken) return latest;
    if (!needsRefresh(latest)) return latest;
    try {
      const refreshed = await request("token?grant_type=refresh_token", { refresh_token: latest.refresh_token });
      const next = toSession(refreshed);
      if (!next) throw new Error("No se pudo renovar la sesión.");
      saveSession(next);
      return next;
    } catch (error) {
      const status = (error as { status?: number }).status;
      const code = String((error as { code?: string }).code || "");
      const invalidCredential = /invalid_grant|refresh_token_not_found|refresh_token_already_used|refresh_token_invalid|session_not_found/i.test(code);
      // Do not discard a valid local session for transient network, timeout, or server errors.
      if ((status === 400 || status === 401) && invalidCredential) {
        // Driver dashboard polling must not erase the only local session after
        // one rejected refresh. Keep it available for a later retry while the
        // driver remains active; other callers retain the existing behavior.
        if (preserveSessionOnRefreshFailure) return readSession() || latest;
        const current = readSession();
        if (current?.refresh_token === latest.refresh_token) saveSession(null);
        return readSession();
      }
      return readSession() || latest;
    }
  };

  if (typeof navigator !== "undefined" && "locks" in navigator && navigator.locks?.request) {
    try {
      return await navigator.locks.request("ober-auth-refresh-token", { mode: "exclusive" }, refresh);
    } catch {
      // Fall back to the in-tab mutex on browsers where Web Locks are unavailable.
    }
  }
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = refresh();
  try { return await refreshInFlight; }
  finally { refreshInFlight = null; }
}
export async function signOut() {
  const session = readSession();
  if (!session) return;
  const { url, key } = supabaseConfig();
  try {
    await fetch(`${url}/auth/v1/logout`, {
      method: "POST",
      headers: { apikey: key, Authorization: `Bearer ${session.access_token}` },
    });
  } finally {
    saveSession(null);
  }
}
