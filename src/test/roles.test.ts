import { describe, expect, test } from "bun:test";
import { fetchIsSuperAdmin, resolveView, currentAdminStatus, isAdminInspection } from "../lib/roles";

const session = { access_token: "t", refresh_token: "r", user: { id: "u1", email: "systemaiveta@gmail.com" } };
const reply = (body: unknown, ok = true) => (async () => new Response(JSON.stringify(body), { status: ok ? 200 : 500 })) as unknown as typeof fetch;

describe("admin guard", () => {
  test("admin view requires confirmed role", () => {
    expect(resolveView("admin", "admin")).toBe("admin");
    for (const s of ["none", "loading", "error"] as const) expect(resolveView("admin", s)).toBe("rider");
    expect(resolveView("driver", "none")).toBe("driver");
  });
  test("super_admin row grants admin", async () => {
    expect(await fetchIsSuperAdmin(session, reply([{ role: "super_admin" }]))).toBe(true);
  });
  test("email alone never grants admin", async () => {
    expect(await fetchIsSuperAdmin(session, reply([]))).toBe(false);
  });
  test("query failure throws instead of granting", async () => {
    await expect(fetchIsSuperAdmin(session, reply({}, false))).rejects.toThrow();
  });
});


describe("administrative application inspection", () => {
  test("only a confirmed admin gets inspection controls", () => {
    expect(isAdminInspection("admin", "rider")).toBe(true);
    expect(isAdminInspection("admin", "driver")).toBe(true);
    expect(isAdminInspection("admin", "admin")).toBe(false);
    for (const status of ["none", "loading", "error"] as const) {
      expect(isAdminInspection(status, "rider")).toBe(false);
      expect(isAdminInspection(status, "driver")).toBe(false);
    }
  });
  test("a previous identity or token cannot authorize the current session", () => {
    expect(currentAdminStatus(session, "u1:t", "admin")).toBe("admin");
    expect(currentAdminStatus(session, "other:t", "admin")).toBe("loading");
    expect(currentAdminStatus({ ...session, access_token: "new" }, "u1:t", "admin")).toBe("loading");
    expect(currentAdminStatus(null, "u1:t", "admin")).toBe("none");
    expect(currentAdminStatus(session, "u1:t", "error")).toBe("error");
  });
  test("role requests use the signed-in ID, bearer authentication and no cache", async () => {
    const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      expect(url.pathname).toBe("/rest/v1/user_roles");
      expect(url.searchParams.get("user_id")).toBe("eq.u1");
      expect(url.searchParams.get("role")).toBe("eq.super_admin");
      expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer t");
      expect(init?.cache).toBe("no-store");
      return new Response('[{"role":"super_admin"}]');
    }) as typeof fetch;
    expect(await fetchIsSuperAdmin(session, fetcher)).toBe(true);
  });
});
