import { describe, expect, test } from "bun:test";
import { fetchIsSuperAdmin, resolveView } from "../lib/roles";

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
