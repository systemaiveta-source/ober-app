export type OberUser = {
  id: string;
  email?: string;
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

// Public client configuration for the dedicated OBER Supabase project.
// Environment variables override these defaults when the hosting platform provides them.
const defaultSupabaseUrl = "https://xttnnyykvhbajfkqjuxx.supabase.co";
const defaultSupabasePublishableKey = "sb_publishable_K_0Kjg3vhkX5-i3CqG_bxw_RFSOEDC1";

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
  const response = await fetch(`${url}/auth/v1/${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: key,
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
  const data = (await response.json().catch(() => ({}))) as AuthResponse;
  if (!response.ok) {
    throw new Error(data.message || data.msg || data.error_description || data.error || "No se pudo completar la operación.");
  }
  return data;
}

function toSession(data: AuthResponse): OberSession | null {
  if (!data.access_token || !data.refresh_token || !data.user) return null;
  const session: OberSession = {
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    user: data.user,
  };
  const expiresAt = data.expires_at ?? (data.expires_in ? Math.floor(Date.now() / 1000) + data.expires_in : undefined);
  if (expiresAt !== undefined) session.expires_at = expiresAt;
  return session;
}

export async function signInWithPassword(email: string, password: string) {
  const data = await request("token?grant_type=password", { email: email.trim(), password });
  const session = toSession(data);
  if (!session) throw new Error("El servidor no devolvió una sesión válida.");
  saveSession(session);
  return session;
}

export async function signUpWithPassword(email: string, password: string, market?: { country_code?: string; preferred_currency_code?: string; locale?: string }) {
  const data = await request("signup", {
    email: email.trim(), password,
    ...(market ? { data: {
      ...(market.country_code ? { country_code: market.country_code } : {}),
      ...(market.preferred_currency_code ? { preferred_currency_code: market.preferred_currency_code } : {}),
      ...(market.locale ? { locale: market.locale } : {}),
    } } : {}),
  });
  const session = toSession(data);
  if (session) saveSession(session);
  return { session, user: data.user ?? null };
}

export async function getCurrentSession(): Promise<OberSession | null> {
  const session = readSession();
  if (!session) return null;
  if (session.expires_at && session.expires_at > Math.floor(Date.now() / 1000) + 60) return session;

  try {
    const refreshed = await request("token?grant_type=refresh_token", { refresh_token: session.refresh_token });
    const next = toSession(refreshed);
    if (!next) throw new Error("No se pudo renovar la sesión.");
    saveSession(next);
    return next;
  } catch {
    saveSession(null);
    return null;
  }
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
