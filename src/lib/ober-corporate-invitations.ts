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
  const { url, key } = supabaseConfig();
  const response = await fetcher(`${url}/functions/v1/respond-ober-corporate-invitation`, {
    method: "POST",
    headers: {
      apikey: key,
      Authorization: `Bearer ${session.access_token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ membership_id: membershipId, decision }),
    cache: "no-store",
  });
  const result = await response.json().catch(() => null);
  if (!response.ok) throw new Error(result?.error || "No se pudo responder la invitación.");
}
