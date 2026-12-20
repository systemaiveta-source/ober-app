// Cancellation rules shown in the app. The database function
// private.cancel_ober_ride is the authority; these mirror it only to decide
// which buttons to show and to confirm what the server answered.

export const CUSTOMER_CANCELLABLE_STATUSES = ["requested", "searching", "no_driver", "accepted", "driver_arriving"] as const;
export const DRIVER_CANCELLABLE_STATUSES = ["accepted", "driver_arriving"] as const;

export function canCustomerCancelRide(status: string): boolean {
  return (CUSTOMER_CANCELLABLE_STATUSES as readonly string[]).includes(status);
}

export function canDriverCancelRide(status: string): boolean {
  return (DRIVER_CANCELLABLE_STATUSES as readonly string[]).includes(status);
}

/** True only when the server answered that this exact ride is now cancelled. */
export function isCancellationConfirmed(response: unknown, rideId: string): boolean {
  if (!response || typeof response !== "object") return false;
  const result = (response as Record<string, unknown>)["result"];
  if (!result || typeof result !== "object") return false;
  const record = result as Record<string, unknown>;
  return record["status"] === "cancelled" && record["ride_id"] === rideId;
}

/** Hides a ride the server already confirmed as cancelled from a late refresh. */
export function withoutCancelledRide<T extends { id: string }>(ride: T | null, cancelledIds: ReadonlySet<string>): T | null {
  return ride && cancelledIds.has(ride.id) ? null : ride;
}
