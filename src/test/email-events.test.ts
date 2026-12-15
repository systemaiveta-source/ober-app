import { describe, expect, test as it } from "bun:test";
import { adminDecisionEmail, adminDecisionFromRpc, formatFareMinor, rideStatusTemplate } from "../lib/email-templates/event-rules";
import { TEMPLATES } from "../lib/email-templates/registry";

const driver = "11111111-1111-4111-8111-111111111111";
const rowId = "22222222-2222-4222-8222-222222222222";

describe("automatic email rules", () => {
  it("sends one passenger template per ride status", () => {
    expect(rideStatusTemplate("requested")).toBe("ride_requested");
    expect(rideStatusTemplate("searching")).toBe("ride_requested");
    expect(rideStatusTemplate("accepted")).toBe("ride_accepted");
    expect(rideStatusTemplate("driver_arriving")).toBe("driver_arriving");
    expect(rideStatusTemplate("in_progress")).toBe("ride_started");
    expect(rideStatusTemplate("completed")).toBe("ride_completed");
    expect(rideStatusTemplate("cancelled")).toBe("ride_cancelled");
    expect(rideStatusTemplate("no_driver")).toBeNull();
  });

  it("only uses registered templates", () => {
    for (const status of ["requested", "accepted", "driver_arriving", "in_progress", "completed", "cancelled"]) {
      expect(TEMPLATES[rideStatusTemplate(status) ?? ""]).toBeDefined();
    }
  });

  it("formats fares from minor units with the currency exponent", () => {
    expect(formatFareMinor(225, 0)).toBe("225");
    expect(formatFareMinor(18000, 2)).toBe("180.00");
    expect(formatFareMinor(null, 2)).toBeUndefined();
  });

  it("emails the driver when the application is approved or rejected, not while pending", () => {
    expect(adminDecisionEmail("driver_application", { user_id: driver, status: "approved" })?.template).toBe("driver_approved");
    const rejected = adminDecisionEmail("driver_application", { user_id: driver, status: "rejected", rejection_reason: "Licencia vencida" });
    expect(rejected?.template).toBe("driver_rejected");
    expect(rejected?.data["reason"]).toBe("Licencia vencida");
    expect(adminDecisionEmail("driver_application", { user_id: driver, status: "under_review" })).toBeNull();
  });

  it("sends an administrative notice for rejected documents, reviewed vehicles and top-ups", () => {
    expect(adminDecisionEmail("driver_document", { driver_user_id: driver, status: "rejected", document_type: "driver_license" })?.template).toBe("admin_notice");
    expect(adminDecisionEmail("driver_document", { driver_user_id: driver, status: "approved" })).toBeNull();
    expect(adminDecisionEmail("driver_vehicle", { driver_user_id: driver, verification_status: "approved" })?.state).toBe("approved");
    expect(adminDecisionEmail("driver_vehicle", { driver_user_id: driver, verification_status: "pending" })).toBeNull();
    expect(adminDecisionEmail("wallet_topup", { driver_user_id: driver, status: "rejected" })?.state).toBe("rejected");
    expect(adminDecisionEmail("wallet_topup", { driver_user_id: driver, status: "pending" })).toBeNull();
    expect(adminDecisionEmail("wallet_topup", { status: "approved" })).toBeNull();
  });

  it("maps only review actions to an email and rejects malformed IDs", () => {
    expect(adminDecisionFromRpc("ober_admin_review_driver_application", { p_application_id: rowId })).toEqual({ kind: "driver_application", id: rowId });
    expect(adminDecisionFromRpc("ober_apply_wallet_topup", { p_request_id: rowId })).toEqual({ kind: "wallet_topup", id: rowId });
    expect(adminDecisionFromRpc("ober_apply_wallet_topup", { p_request_id: "x" })).toBeNull();
    expect(adminDecisionFromRpc("ober_admin_set_country_wallet_settings", { p_request_id: rowId })).toBeNull();
  });
});
