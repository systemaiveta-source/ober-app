import { describe, expect, it, vi } from "vitest";
import { checkGoogleProvider, GOOGLE_DISABLED_MESSAGE } from "@/lib/google-auth";
describe("Google en Supabase externo", () => {
  it("impide iniciar OAuth si Google está deshabilitado", async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({ external: { google: false } })));
    await expect(checkGoogleProvider("https://example.test", "public", request)).rejects.toThrow(GOOGLE_DISABLED_MESSAGE);
  });
  it("permite iniciar OAuth solo cuando Google está habilitado", async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({ external: { google: true } })));
    await expect(checkGoogleProvider("https://example.test", "public", request)).resolves.toBeUndefined();
  });
  it("no interpreta un fallo de consulta como proveedor habilitado", async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(new Response("Error", { status: 503 }));
    await expect(checkGoogleProvider("https://example.test", "public", request)).rejects.toThrow("No pudimos verificar");
  });
});
