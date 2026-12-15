import { supabaseConfig } from "../auth";
import { sendTemplateEmail } from "./send-email";
import {
  ADMIN_DECISION_TABLES,
  UUID_PATTERN,
  adminDecisionEmail,
  firstNameOf,
  formatFareMinor,
  rideStatusTemplate,
  serviceLabel,
  type AdminDecisionKind,
} from "./event-rules";

// Server-only. Every send re-reads the real state from Supabase with the
// caller's own token, so the browser never picks a template or a recipient.

type Row = Record<string, unknown>;
export type EventEmailResult = { sent: boolean; reason?: string };

type Caller = { id: string; email: string; name: string };

function headers(token: string): Record<string, string> {
  return { apikey: supabaseConfig().key, Authorization: `Bearer ${token}` };
}

async function loadCaller(token: string): Promise<Caller | null> {
  const response = await fetch(`${supabaseConfig().url}/auth/v1/user`, { headers: headers(token) });
  if (!response.ok) return null;
  const user = (await response.json()) as { id?: string; email?: string; user_metadata?: Record<string, unknown> };
  if (!user.id || !user.email) return null;
  const meta = user.user_metadata ?? {};
  const name = [meta["display_name"], meta["full_name"], meta["name"]].find((value) => typeof value === "string" && value.trim());
  return { id: user.id, email: user.email, name: typeof name === "string" ? name : "" };
}

async function restRows(token: string, table: string, query: Record<string, string>): Promise<Row[]> {
  const response = await fetch(`${supabaseConfig().url}/rest/v1/${table}?${new URLSearchParams(query).toString()}`, { headers: headers(token) });
  if (!response.ok) return [];
  const rows = (await response.json()) as unknown;
  return Array.isArray(rows) ? (rows as Row[]) : [];
}

async function edgeJson(token: string, name: string, body?: Row): Promise<Row | null> {
  const response = await fetch(`${supabaseConfig().url}/functions/v1/${name}`, {
    method: body ? "POST" : "GET",
    headers: { ...headers(token), ...(body ? { "Content-Type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (!response.ok) return null;
  return (await response.json().catch(() => null)) as Row | null;
}

function str(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function compact(data: Record<string, string | undefined>): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(data)) if (value) result[key] = value;
  return result;
}

async function deliver(template: string, to: string, templateData: Record<string, string>, idempotencyKey: string): Promise<EventEmailResult> {
  try {
    const result = await sendTemplateEmail(template, to, { templateData, idempotencyKey });
    return result.sent ? { sent: true } : { sent: false, reason: result.reason };
  } catch (error) {
    console.error(`[ober-email] ${template} failed`, error instanceof Error ? error.message : error);
    return { sent: false, reason: "send_failed" };
  }
}

/** Passenger email for the ride's current saved status. Recipient is always the signed-in passenger. */
export async function sendRideStatusEmailFor(token: string, rideId: string): Promise<EventEmailResult> {
  if (!UUID_PATTERN.test(rideId)) return { sent: false, reason: "invalid_ride" };
  const caller = await loadCaller(token);
  if (!caller) return { sent: false, reason: "invalid_session" };
  const ride = (await restRows(token, "ride_requests", { select: "*", id: "eq." + rideId, customer_user_id: "eq." + caller.id, limit: "1" }))[0];
  if (!ride) return { sent: false, reason: "ride_not_found" };
  const template = rideStatusTemplate(ride["status"]);
  if (!template) return { sent: false, reason: "no_email_for_status" };

  let driverName: string | undefined;
  let vehicle: string | undefined;
  let eta: string | undefined;
  if (["ride_accepted", "driver_arriving", "ride_started"].includes(template)) {
    const details = await edgeJson(token, "customer-ride-details", { ride_id: rideId }).catch(() => null);
    const driver = (details?.["driver"] ?? null) as Row | null;
    driverName = str(driver?.["display_name"]);
    const car = (driver?.["vehicle"] ?? null) as Row | null;
    if (car) vehicle = [[str(car["make"]), str(car["model"]), str(car["color"])].filter(Boolean).join(" "), str(car["registration_number"])].filter(Boolean).join(" • ") || undefined;
    const minutes = Number(details?.["eta_minutes"]);
    if (Number.isFinite(minutes) && minutes > 0) eta = minutes === 1 ? "1 minuto" : `${minutes} minutos`;
  }

  return deliver(template, caller.email, compact({
    firstName: firstNameOf(caller.name, caller.email),
    service: serviceLabel(ride["service_code"]),
    pickup: str(ride["pickup_label"]),
    destination: str(ride["destination_label"]),
    fare: formatFareMinor(ride["final_fare_minor"] ?? ride["estimated_fare_minor"], ride["currency_exponent"]),
    currency: str(ride["currency_code"]),
    driverName,
    vehicle,
    eta,
    reason: template === "ride_cancelled" ? str(ride["cancellation_reason"]) ?? str(ride["cancel_reason"]) : undefined,
  }), `ober:ride:${rideId}:${template}`);
}

/** New-request email for a driver; only when that ride is really offered to the signed-in driver. */
export async function sendDriverOfferEmailFor(token: string, rideId: string): Promise<EventEmailResult> {
  if (!UUID_PATTERN.test(rideId)) return { sent: false, reason: "invalid_ride" };
  const caller = await loadCaller(token);
  if (!caller) return { sent: false, reason: "invalid_session" };
  const dashboard = await edgeJson(token, "driver-dashboard");
  const offers = Array.isArray(dashboard?.["available_rides"]) ? (dashboard["available_rides"] as Row[]) : [];
  const ride = offers.find((item) => item["id"] === rideId);
  if (!ride) return { sent: false, reason: "offer_not_found" };
  return deliver("driver_new_ride", caller.email, compact({
    firstName: firstNameOf(str(dashboard?.["driver_name"]) ?? caller.name, caller.email),
    service: serviceLabel(ride["service_code"]),
    pickup: str(ride["pickup_label"]),
    destination: str(ride["destination_label"]),
    fare: formatFareMinor(ride["estimated_fare_minor"], ride["currency_exponent"]),
    currency: str(ride["currency_code"]),
    dashboardUrl: "https://oberr.app/chofer",
  }), `ober:offer:${rideId}:${caller.id}`);
}

/**
 * Email to a driver after an administrator's review. The caller must be a
 * super_admin (fresh user_roles query); the template and recipient come from
 * the saved row, never from the request.
 */
export async function sendAdminDecisionEmailFor(token: string, kind: AdminDecisionKind, id: string): Promise<EventEmailResult> {
  if (!UUID_PATTERN.test(id) || !(kind in ADMIN_DECISION_TABLES)) return { sent: false, reason: "invalid_request" };
  const caller = await loadCaller(token);
  if (!caller) return { sent: false, reason: "invalid_session" };
  const roles = await restRows(token, "user_roles", { select: "role", user_id: "eq." + caller.id, role: "eq.super_admin", limit: "1" });
  if (!roles.some((row) => row["role"] === "super_admin")) return { sent: false, reason: "not_admin" };

  const row = (await restRows(token, ADMIN_DECISION_TABLES[kind], { select: "*", id: "eq." + id, limit: "1" }))[0];
  if (!row) return { sent: false, reason: "row_not_found" };
  const email = adminDecisionEmail(kind, row);
  if (!email) return { sent: false, reason: "no_email_for_state" };

  const directory = await edgeJson(token, "admin-user-directory");
  const users = Array.isArray(directory?.["users"]) ? (directory["users"] as Row[]) : [];
  const recipient = users.find((user) => user["id"] === email.userId);
  const address = str(recipient?.["email"]);
  if (!address) return { sent: false, reason: "recipient_without_email" };

  return deliver(email.template, address, {
    ...compact({ firstName: firstNameOf(str(row["legal_name"]) ?? recipient?.["display_name"], address) }),
    ...email.data,
  }, `ober:admin:${kind}:${id}:${email.state}`);
}
