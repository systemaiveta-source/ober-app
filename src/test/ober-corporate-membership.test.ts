import { describe, expect, test } from "bun:test";
import { fetchIsCorporateAdmin } from "../lib/roles";
import type { OberSession } from "../lib/auth";

const session: OberSession = {
  access_token: "test-access-token",
  refresh_token: "test-refresh-token",
  user: { id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", email: "corporate@example.test" },
};

describe("Ober corporate membership check", () => {
  test("uses the authenticated RPC and accepts only a true result", async () => {
    let requestUrl = "";
    let requestInit: RequestInit | undefined;
    const result = await fetchIsCorporateAdmin(session, async (input, init) => {
      requestUrl = String(input);
      requestInit = init;
      return new Response("true", { status: 200, headers: { "Content-Type": "application/json" } });
    });
    expect(result).toBe(true);
    expect(requestUrl).toContain("/rest/v1/rpc/ober_is_corporate_admin");
    expect(requestInit?.method).toBe("POST");
    expect((requestInit?.headers as Record<string, string>).Authorization).toBe("Bearer test-access-token");
    expect(requestInit?.body).toBe(JSON.stringify({ p_company_id: null }));
  });

  test("does not grant access for false or non-boolean responses", async () => {
    const falseResult = await fetchIsCorporateAdmin(session, async () => new Response("false", { status: 200 }));
    const unexpectedResult = await fetchIsCorporateAdmin(session, async () => new Response('"true"', { status: 200 }));
    expect(falseResult).toBe(false);
    expect(unexpectedResult).toBe(false);
  });

  test("fails closed when the authorization RPC cannot be checked", async () => {
    await expect(fetchIsCorporateAdmin(session, async () => new Response("denied", { status: 403 })))
      .rejects.toThrow("No se pudo verificar la asignación corporativa.");
  });
});
