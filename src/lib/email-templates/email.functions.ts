import { createServerFn } from "@tanstack/react-start";
import { supabaseConfig } from "../auth";
import { sendTemplateEmail } from "./send-email";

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
      headers: {
        apikey: key,
        Authorization: `Bearer ${data.accessToken}`,
      },
    });

    if (!response.ok) {
      throw new Error("No se pudo validar la cuenta para enviar el correo de bienvenida.");
    }

    const user = (await response.json()) as AuthUser;
    if (!user.id || !user.email) {
      throw new Error("Supabase no devolvió una cuenta válida para el correo de bienvenida.");
    }

    const firstName =
      data.firstName ||
      user.user_metadata?.display_name ||
      user.user_metadata?.full_name ||
      user.user_metadata?.name ||
      user.email.split("@")[0];

    try {
      return await sendTemplateEmail("welcome", user.email, {
        templateData: {
          firstName,
          dashboardUrl: "https://oberr.app",
        },
        // A stable key makes retries safe: an accepted welcome message is not
        // delivered twice, while a failed request can be attempted again.
        idempotencyKey: `ober:welcome:${user.id}`,
      });
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      const providerError = error as { code?: unknown; status?: unknown };
      // Keep recipient addresses and access tokens out of server logs.
      console.error("[Ober email] welcome delivery failed", {
        code: typeof providerError?.code === "string" ? providerError.code : undefined,
        status: typeof providerError?.status === "number" ? providerError.status : undefined,
        message: detail.slice(0, 500),
      });
      throw error;
    }
  });
