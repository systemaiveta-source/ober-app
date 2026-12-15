import { createServerFn } from "@tanstack/react-start";
import { supabaseConfig } from "../auth";
import { sendTemplateEmail } from "./send-email";
import { ADMIN_DECISION_TABLES, UUID_PATTERN, type AdminDecisionKind } from "./event-rules";
import { sendAdminDecisionEmailFor, sendDriverOfferEmailFor, sendRideStatusEmailFor } from "./events.server";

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

    // Use Ober's existing Moreply/Lovable managed sender and registered React Email template.
    // Never route transactional welcome mail through the unrelated Gmail SMTP function.
    const result = await sendTemplateEmail("welcome", user.email, {
      templateData: {
        firstName,
        dashboardUrl: "https://oberr.app",
      },
      idempotencyKey: `ober:welcome:${user.id}`,
      essential: true,
    });

    return result;
  });

function tokenAndId(data: { accessToken: string; id: string }) {
  if (!data || typeof data.accessToken !== "string" || data.accessToken.length < 20 || typeof data.id !== "string" || !UUID_PATTERN.test(data.id)) {
    throw new Error("Solicitud de correo inválida.");
  }
  return { accessToken: data.accessToken, id: data.id };
}

/** Passenger: email for the current saved status of their own ride. */
export const sendRideStatusEmail = createServerFn({ method: "POST" })
  .validator(tokenAndId)
  .handler(async ({ data }) => sendRideStatusEmailFor(data.accessToken, data.id));

/** Driver: email for a ride currently offered to them. */
export const sendDriverOfferEmail = createServerFn({ method: "POST" })
  .validator(tokenAndId)
  .handler(async ({ data }) => sendDriverOfferEmailFor(data.accessToken, data.id));

/** Administrator: email to the driver whose application, document, vehicle or top-up was just reviewed. */
export const sendAdminDecisionEmail = createServerFn({ method: "POST" })
  .validator((data: { accessToken: string; id: string; kind: AdminDecisionKind }) => {
    if (!data || !(data.kind in ADMIN_DECISION_TABLES)) throw new Error("Solicitud de correo inválida.");
    return { ...tokenAndId(data), kind: data.kind };
  })
  .handler(async ({ data }) => sendAdminDecisionEmailFor(data.accessToken, data.kind, data.id));
