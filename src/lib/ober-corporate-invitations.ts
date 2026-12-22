import { supabaseConfig, type OberSession } from "./auth";

export type OberCorporateInvitation = {
  membership_id: string;
  company_id: string;
  company_name: string;
  country_code: string;
  invited_at: string;
};

export async function loadOberCorporateInvitations(
  session: OberSession,
  fetcher: typeof fetch = fetch,
): Promise<OberCorporateInvitation[]> {
  const { url, key } = supabaseConfig();
  const response = await fetcher(`${url}/rest/v1/rpc/ober_get_my_corporate_invitations`, {
    method: "POST",
    headers: {
      apikey: key,
      Authorization: `Bearer ${session.access_token}`,
      "Content-Type": "application/json",
    },
    body: "{}",
    cache: "no-store",
  });
  if (!response.ok) throw new Error("No se pudieron cargar las invitaciones corporativas.");
  const rows: unknown = await response.json();
  if (!Array.isArray(rows)) throw new Error("La respuesta de invitaciones no es válida.");
  return rows as OberCorporateInvitation[];
}

export async function respondToOberCorporateInvitation(
  session: OberSession,
  membershipId: string,
  decision: "accept" | "reject",
  fetcher: typeof fetch = fetch,
): Promise<void> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(membershipId)) {
    throw new Error("La invitación seleccionada no es válida.");
  }
  if (decision !== "accept" && decision !== "reject") {
    throw new Error("La respuesta seleccionada no es válida.");
  }
  const { url, key } = supabaseConfig();
  const query = new URLSearchParams({
    id: "eq." + membershipId,
    driver_user_id: "eq." + session.user.id,
    status: "eq.pending",
    select: "id,status,responded_at",
  });
  const response = await fetcher(`${url}/rest/v1/ober_corporate_driver_memberships?${query.toString()}`, {
    method: "PATCH",
    headers: {
      apikey: key,
      Authorization: `Bearer ${session.access_token}`,
      "Content-Type": "application/json",
      Prefer: "return=representation",
    },
    body: JSON.stringify({
      status: decision === "accept" ? "active" : "rejected",
      responded_at: new Date().toISOString(),
    }),
    cache: "no-store",
  });
  const result = await response.json().catch(() => null);
  if (!response.ok) throw new Error(result?.message || result?.error || "No se pudo responder la invitación.");
  if (!Array.isArray(result) || result.length === 0) {
    throw new Error("La invitación ya no está pendiente o no pertenece a tu cuenta.");
  }
}
