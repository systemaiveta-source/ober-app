/**
 * Deterministic fare calculation.
 * Inputs and outputs are integer minor currency units, meters and seconds.
 * This is a pure calculation primitive; authoritative quotes must be created
 * server-side after validating the active market's pricing configuration.
 */

import { roundMinorUnitsUp } from "./money";

export type FareRateCard = {
  baseFareMinor: number;
  bookingFeeMinor: number;
  perKilometerMinor: number;
  perMinuteMinor: number;
  minimumFareMinor: number;
  roundingIncrementMinor?: number;
};

export type FareDistance = {
  distanceMeters: number;
  durationSeconds: number;
};

function assertNonNegativeSafeInteger(value: number, field: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${field} must be a non-negative safe integer.`);
  }
}

function multiplyAndRoundUp(value: number, rate: number, divisor: number): number {
  const product = BigInt(value) * BigInt(rate);
  const result = (product + BigInt(divisor) - 1n) / BigInt(divisor);
  if (result > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new RangeError("Calculated fare exceeds the safe integer range.");
  }
  return Number(result);
}

export function calculateFareMinor(
  rate: FareRateCard,
  trip: FareDistance,
): number {
  const rateFields: (keyof FareRateCard)[] = [
    "baseFareMinor",
    "bookingFeeMinor",
    "perKilometerMinor",
    "perMinuteMinor",
    "minimumFareMinor",
  ];
  for (const field of rateFields) {
    assertNonNegativeSafeInteger(rate[field], field);
  }
  assertNonNegativeSafeInteger(trip.distanceMeters, "distanceMeters");
  assertNonNegativeSafeInteger(trip.durationSeconds, "durationSeconds");

  const distanceFare = multiplyAndRoundUp(
    trip.distanceMeters,
    rate.perKilometerMinor,
    1000,
  );
  const timeFare = multiplyAndRoundUp(
    trip.durationSeconds,
    rate.perMinuteMinor,
    60,
  );

  const rawFare =
    rate.baseFareMinor +
    rate.bookingFeeMinor +
    distanceFare +
    timeFare;

  if (!Number.isSafeInteger(rawFare)) {
    throw new RangeError("Calculated fare exceeds the safe integer range.");
  }

  const minimumApplied = Math.max(rawFare, rate.minimumFareMinor);
  return roundMinorUnitsUp(
    minimumApplied,
    rate.roundingIncrementMinor ?? 1,
  );
}
