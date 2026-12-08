import { describe, expect, test } from "bun:test";
import { calculateFareMinor } from "../lib/fare";
import { fromMinorUnits, roundMinorUnitsUp, toMinorUnits } from "../lib/money";

describe("OBER fare calculations", () => {
  const rate = {
    baseFareMinor: 500,
    bookingFeeMinor: 200,
    perKilometerMinor: 1000,
    perMinuteMinor: 100,
    minimumFareMinor: 1000,
    roundingIncrementMinor: 100,
  };

  test("calculates distance, time, minimum and rounds up in minor units", () => {
    expect(calculateFareMinor(rate, { distanceMeters: 1500, durationSeconds: 61 })).toBe(2400);
  });

  test("applies the minimum fare when the route is short", () => {
    expect(calculateFareMinor(rate, { distanceMeters: 0, durationSeconds: 0 })).toBe(1000);
  });

  test("rejects invalid distance and fare inputs", () => {
    expect(() => calculateFareMinor(rate, { distanceMeters: -1, durationSeconds: 1 })).toThrow(RangeError);
    expect(() => calculateFareMinor({ ...rate, baseFareMinor: Number.NaN }, { distanceMeters: 1, durationSeconds: 1 })).toThrow(RangeError);
  });
});

describe("OBER currency helpers", () => {
  test("converts decimal amounts to and from integer minor units", () => {
    expect(toMinorUnits(12.345, 2)).toBe(1235);
    expect(fromMinorUnits(1235, 2)).toBe(12.35);
    expect(toMinorUnits(125, 0)).toBe(125);
  });

  test("rounds by integer arithmetic and rejects overflow", () => {
    expect(roundMinorUnitsUp(2302, 100)).toBe(2400);
    expect(roundMinorUnitsUp(1000, 25)).toBe(1000);
    expect(() => roundMinorUnitsUp(Number.MAX_SAFE_INTEGER, 2)).toThrow(RangeError);
  });

  test("rejects invalid currency exponents and amounts", () => {
    expect(() => toMinorUnits(1, 5)).toThrow(RangeError);
    expect(() => fromMinorUnits(-1, 2)).toThrow(RangeError);
  });
});
