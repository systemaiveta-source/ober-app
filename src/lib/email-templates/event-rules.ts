/**
 * Pure rules that decide which registered template each Ober event sends.
 * Client-safe: no secrets, no network. The server re-reads the real state and
 * applies these rules; the browser never chooses a template or a recipient.
 */

type Row = Record<string, unknown>;

export const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Ride status stored in ride_requests -> passenger template. */
const RIDE_STATUS_TEMPLATES: Record<string, string> = {
  requested: "ride_requested",
  searching: "ride_requested",
  accepted: "ride_accepted",
  driver_arriving: "driver_arriving",
  in_progress: "ride_started",
  completed: "ride_completed",
  cancelled: "ride_cancelled",
};

export function rideStatusTemplate(status: unknown): string | null {
  return typeof status === "string" ? RIDE_STATUS_TEMPLATES[status] ?? null : null;
}

const SERVICE_LABELS: Record<string, string> = {
  taxi: "Ober Taxi",
  moto_taxi: "Moto Taxi",
  delivery: "Ober Delivery",
  package: "Ober Envíos",
};

export function serviceLabel(code: unknown): string | undefined {
  return typeof code === "string" ? SERVICE_LABELS[code] ?? code : undefined;
}

/** Integer minor units -> display amount, e.g. (18000, 2) => "180.00", (225, 0) => "225". */
export function formatFareMinor(minor: unknown, exponent: unknown): string | undefined {
  const value = Number(minor);
  const digits = Number(exponent ?? 2);
  if (minor == null || !Number.isFinite(value) || value < 0) return undefined;
  if (!Number.isInteger(digits) || digits < 0 || digits > 4) return undefined;
  return (value / 10 ** digits).toFixed(digits);
}

export function firstNameOf(name: unknown, email?: string): string {
  const text = typeof name === "string" ? name.trim() : "";
  if (text) return (text.split(/\s+/)[0] ?? text).slice(0, 80);
  return email ? (email.split("@")[0] ?? "").slice(0, 80) : "";
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, 500) : undefined;
}

export type AdminDecisionKind = "driver_application" | "driver_document" | "driver_vehicle" | "wallet_topup";

export const ADMIN_DECISION_TABLES: Record<AdminDecisionKind, string> = {
  driver_application: "driver_applications",
  driver_document: "driver_documents",
  driver_vehicle: "driver_vehicles",
  wallet_topup: "wallet_topup_requests",
};

/** Admin RPC name -> decision kind and the body field that holds the reviewed row ID. */
const ADMIN_RPC_DECISIONS: Record<string, { kind: AdminDecisionKind; idField: string }> = {
  ober_admin_review_driver_application: { kind: "driver_application", idField: "p_application_id" },
  ober_review_driver_document: { kind: "driver_document", idField: "p_document_id" },
  ober_review_driver_vehicle: { kind: "driver_vehicle", idField: "p_vehicle_id" },
  ober_apply_wallet_topup: { kind: "wallet_topup", idField: "p_request_id" },
};

export function adminDecisionFromRpc(rpcName: string, body: Row): { kind: AdminDecisionKind; id: string } | null {
  const rule = ADMIN_RPC_DECISIONS[rpcName];
  if (!rule) return null;
  const id = body[rule.idField];
  return typeof id === "string" && UUID_PATTERN.test(id) ? { kind: rule.kind, id } : null;
}

export type AdminDecisionEmail = {
  userId: string;
  template: "driver_approved" | "driver_rejected" | "admin_notice";
  /** Saved state the email reports; part of the idempotency key. */
  state: string;
  data: Record<string, string>;
};

const DRIVER_PANEL = "https://oberr.app/chofer";

function notice(userId: string, state: string, title: string, message: string): AdminDecisionEmail {
  return { userId, template: "admin_notice", state, data: { title, message, actionUrl: DRIVER_PANEL, actionLabel: "Abrir panel de conductor" } };
}

/**
 * Decides the email for a reviewed row, from the state saved in the database.
 * Returns null when that state has no email (pending, approved documents, …).
 */
export function adminDecisionEmail(kind: AdminDecisionKind, row: Row): AdminDecisionEmail | null {
  const userId = kind === "driver_application" ? row["user_id"] : row["driver_user_id"];
  if (typeof userId !== "string" || !UUID_PATTERN.test(userId)) return null;

  if (kind === "driver_application") {
    if (row["status"] === "approved") return { userId, template: "driver_approved", state: "approved", data: { dashboardUrl: DRIVER_PANEL } };
    if (row["status"] === "rejected") {
      const reason = text(row["rejection_reason"]) ?? text(row["review_reason"]) ?? text(row["reason"]);
      return { userId, template: "driver_rejected", state: "rejected", data: reason ? { reason } : {} };
    }
    return null;
  }

  if (kind === "driver_document") {
    if (row["status"] !== "rejected") return null;
    const label = text(row["document_type"])?.replaceAll("_", " ") ?? "documento";
    const reason = text(row["rejection_reason"]);
    return notice(userId, "rejected", "Necesitamos que reemplaces un documento",
      `Revisamos tu documento «${label}» y no pudimos aprobarlo.${reason ? " " + reason : ""} Entra a tu panel de conductor para enviarlo de nuevo.`);
  }

  if (kind === "driver_vehicle") {
    const vehicle = [text(row["make"]), text(row["model"]), text(row["registration_number"])].filter(Boolean).join(" ") || "tu vehículo";
    const status = row["verification_status"];
    if (status === "approved") return notice(userId, "approved", "Tu vehículo fue aprobado", `El vehículo ${vehicle} fue aprobado y ya está habilitado en Ober.`);
    if (status === "rejected") return notice(userId, "rejected", "Tu vehículo no fue aprobado", `Revisamos el vehículo ${vehicle} y no pudimos aprobarlo. Entra a tu panel de conductor para revisar los datos.`);
    if (status === "suspended") return notice(userId, "suspended", "Tu vehículo fue desactivado", `El vehículo ${vehicle} fue desactivado por administración y no recibirá servicios hasta nueva revisión.`);
    return null;
  }

  if (row["status"] === "approved") return notice(userId, "approved", "Tu recarga fue aprobada", "Verificamos tu pago y el saldo ya está disponible en tu billetera Ober.");
  if (row["status"] === "rejected") {
    const note = text(row["admin_note"]);
    return notice(userId, "rejected", "Tu recarga no fue aprobada", `No pudimos verificar el comprobante de tu recarga, por lo que no se acreditó saldo.${note ? " " + note : ""}`);
  }
  return null;
}
