import { createServerFn } from "@tanstack/react-start";
import { supabaseConfig } from "../auth";

type AuthUser = {
  id?: string;
  email?: string;
  user_metadata?: { display_name?: string; full_name?: string; name?: string };
};

export const sendWelcomeEmail = createServerFn({ method: "POST" })
  .validator((data: { accessToken: string; firstName?: string }) => {
    if (!data || typeof data.accessToken !== "string" || data.accessToken.length < 20) {
      throw new Error("Sesión inválida para enviar el correo de bienvenida.");
    }
    const firstName = typeof data.firstName === "string" ? data.firstName.trim().slice(0, 80) : "";
    return { accessToken: data.accessToken, firstName };
  })
  .handler(async ({ data }) => {
    const { url, key } = supabaseConfig();
    const response = await fetch(`${url}/auth/v1/user`, {
      headers: { apikey: key, Authorization: `Bearer ${data.accessToken}` },
    });
    if (!response.ok) throw new Error("No se pudo validar la cuenta para enviar el correo de bienvenida.");
    const user = (await response.json()) as AuthUser;
    if (!user.id || !user.email) throw new Error("Supabase no devolvió una cuenta válida para el correo de bienvenida.");
    const sendResponse = await fetch(`${url}/functions/v1/ober-admin-email`, {
      method: "POST",
      headers: { apikey: key, Authorization: `Bearer ${data.accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ action: "welcome", firstName: data.firstName }),
    });
    const result = await sendResponse.json().catch(() => ({}));
    if (!sendResponse.ok) {
      console.error("[Ober email] welcome delivery unavailable", { status: sendResponse.status, message: String(result.error || "").slice(0, 180) });
      throw new Error("No se pudo enviar el correo de bienvenida. Puedes volver a intentarlo más tarde.");
    }
    return result as { sent: boolean; duplicate?: boolean };
  });
