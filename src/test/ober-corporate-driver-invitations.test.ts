import { describe, expect, test } from "bun:test";
import { loadOberCorporateInvitations, respondToOberCorporateInvitation } from "../lib/ober-corporate-invitations";
import type { OberSession } from "../lib/auth";

const session: OberSession = {
  access_token: "test-access-token",
  refresh_token: "test-refresh-token",
  user: { id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", email: "driver@example.test" },
};
const id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

describe("Ober corporate driver invitations", () => {
  test("loads only the signed-in driver's pending invitations through the existing RPC", async () => {
    let url = "";
    let init: RequestInit | undefined;
    const rows = [{ membership_id: id, company_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", company_name: "Empresa Demo", country_code: "NI", invited_at: "2026-12-22T12:00:00Z" }];
    const result = await loadOberCorporateInvitations(session, async (input, options) => {
      url = String(input); init = options; return new Response(JSON.stringify(rows), { status: 200 });
    });
    expect(result).toEqual(rows);
    expect(url).toContain("/rest/v1/rpc/ober_get_my_corporate_invitations");
    expect(init?.method).toBe("POST");
    expect((init?.headers as Record<string, string>)["Authorization"]).toBe("Bearer test-access-token");
  });

  test("accepts only the current user's pending membership using the existing RLS column grants", async () => {
    let url = "";
    let init: RequestInit | undefined;
    await respondToOberCorporateInvitation(session, id, "accept", async (input, options) => {
      url = String(input); init = options;
      return new Response(JSON.stringify([{ id, status: "active", responded_at: "2026-12-22T12:00:00Z" }]), { status: 200 });
    });
    const parsed = new URL(url);
    expect(parsed.pathname).toContain("/rest/v1/ober_corporate_driver_memberships");
    expect(parsed.searchParams.get("id")).toBe("eq." + id);
    expect(parsed.searchParams.get("driver_user_id")).toBe("eq." + session.user.id);
    expect(parsed.searchParams.get("status")).toBe("eq.pending");
    expect(init?.method).toBe("PATCH");
    expect((init?.headers as Record<string, string>)["Authorization"]).toBe("Bearer test-access-token");
    expect((init?.headers as Record<string, string>)["Prefer"]).toBe("return=representation");
    const payload = JSON.parse(String(init?.body));
    expect(payload.status).toBe("active");
    expect(typeof payload.responded_at).toBe("string");
  });

  test("rejects malformed membership IDs before making a request", async () => {
    await expect(respondToOberCorporateInvitation(session, "invalid", "accept", async () => new Response(null)))
      .rejects.toThrow("La invitación seleccionada no es válida.");
  });

  test("treats an empty RLS-filtered update as a stale or foreign invitation", async () => {
    await expect(respondToOberCorporateInvitation(session, id, "reject", async () => new Response("[]", { status: 200 })))
      .rejects.toThrow("La invitación ya no está pendiente o no pertenece a tu cuenta.");
  });
});
