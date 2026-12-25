import { supabaseConfig, type OberSession } from "./auth";

export type AdminStatus = "none" | "loading" | "admin" | "country_admin" | "error";
export type AppView = "rider" | "driver" | "admin";

// Role lookups must never hold the whole application on its startup logo.
// A failed/slow authorization lookup resolves as an error in the caller, which
// can show the regular app (or a clear restricted state) instead of hanging.
const ROLE_CHECK_TIMEOUT_MS = 8000;

function roleCheckSignal(): AbortSignal {
  return AbortSignal.timeout(ROLE_CHECK_TIMEOUT_MS);
}

/** Fresh query to public.user_roles for the signed-in user ID (RLS limits it to the caller's own rows). */
export async function fetchIsSuperAdmin(session: OberSession, fetcher: typeof fetch = fetch): Promise<boolean> {
  const { url, key } = supabaseConfig();
  const query = new URLSearchParams({ select: "role", user_id: "eq." + session.user.id, role: "eq.super_admin", limit: "1" });
  const response = await fetcher(`${url}/rest/v1/user_roles?${query.toString()}`, {
    headers: { apikey: key, Authorization: `Bearer ${session.access_token}` },
    cache: "no-store",
    signal: roleCheckSignal(),
  });
  if (!response.ok) throw new Error("No se pudo verificar los permisos de la cuenta.");
  const rows = (await response.json()) as { role?: string }[];
  return Array.isArray(rows) && rows.some((row) => row.role === "super_admin");
}

/** The admin view is only reachable when the database role was confirmed. */
export function resolveView(requested: AppView, status: AdminStatus): AppView {
  return requested === "admin" && status !== "admin" && status !== "country_admin" ? "rider" : requested;
}

/** A stale result from another identity/token must never authorize the current session. */
export function currentAdminStatus(session: OberSession | null, checkedCredential: string, status: AdminStatus): AdminStatus {
  if (!session) return "none";
  return checkedCredential === session.user.id + ":" + session.access_token ? status : "loading";
}

export function isAdminInspection(status: AdminStatus, view: AppView): boolean {
  return (status === "admin" || status === "country_admin") && view !== "admin";
}

/** Checks corporate membership through the database-owned authorization function. */
export async function fetchIsCorporateAdmin(session: OberSession, fetcher: typeof fetch = fetch): Promise<boolean> {
  const { url, key } = supabaseConfig();
  const response = await fetcher(`${url}/rest/v1/rpc/ober_is_corporate_admin`, {
    method: "POST",
    headers: {
      apikey: key,
      Authorization: `Bearer ${session.access_token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ p_company_id: null }),
    cache: "no-store",
    signal: roleCheckSignal(),
  });
  if (!response.ok) throw new Error("No se pudo verificar la asignación corporativa.");
  const result: unknown = await response.json();
  return result === true;
}

/** Returns the country scopes assigned to the signed-in country administrator. */
export async function fetchCountryAdminScopes(session: OberSession, fetcher: typeof fetch = fetch): Promise<string[]> {
  const { url, key } = supabaseConfig();
  const query = new URLSearchParams({
    select: "country_code",
    user_id: "eq." + session.user.id,
    role: "eq.country_admin",
    city_id: "is.null",
    limit: "100",
  });
  const response = await fetcher(`${url}/rest/v1/user_roles?${query.toString()}`, {
    headers: { apikey: key, Authorization: `Bearer ${session.access_token}` },
    cache: "no-store",
    signal: roleCheckSignal(),
  });
  if (!response.ok) throw new Error("No se pudo verificar el alcance del administrador nacional.");
  const rows = (await response.json()) as { country_code?: string | null }[];
  return [...new Set((Array.isArray(rows) ? rows : []).map((row) => String(row.country_code || "").trim().toUpperCase()).filter((code) => /^[A-Z]{2}$/.test(code)))];
}
