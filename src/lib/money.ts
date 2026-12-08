/**
 * Currency-safe helpers for OBER.
 * All persisted and calculated fares use integer minor units (e.g. cents),
 * never floating-point currency values.
 */

export type CurrencyDefinition = {
  code: string;
  minorUnit: number;
};

function assertExponent(exponent: number): void {
  if (!Number.isInteger(exponent) || exponent < 0 || exponent > 4) {
    throw new RangeError("Currency minorUnit must be an integer from 0 to 4.");
  }
}

export function toMinorUnits(amount: number, exponent: number): number {
  assertExponent(exponent);
  if (!Number.isFinite(amount) || amount < 0) {
    throw new RangeError("Money amount must be a finite, non-negative number.");
  }

  const factor = 10 ** exponent;
  const minor = Math.round((amount + Number.EPSILON) * factor);
  if (!Number.isSafeInteger(minor)) {
    throw new RangeError("Money amount exceeds the safe integer range.");
  }
  return minor;
}

export function fromMinorUnits(minor: number, exponent: number): number {
  assertExponent(exponent);
  if (!Number.isSafeInteger(minor) || minor < 0) {
    throw new RangeError("Minor-unit amount must be a non-negative safe integer.");
  }
  return minor / 10 ** exponent;
}

export function formatMoney(
  minor: number,
  currency: CurrencyDefinition,
  locale = "en",
): string {
  const amount = fromMinorUnits(minor, currency.minorUnit);
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency: currency.code,
    minimumFractionDigits: currency.minorUnit,
    maximumFractionDigits: currency.minorUnit,
  }).format(amount);
}

/** Round a non-negative minor-unit amount up to the next configured increment. */
export function roundMinorUnitsUp(amount: number, increment = 1): number {
  if (!Number.isSafeInteger(amount) || amount < 0) {
    throw new RangeError("Amount must be a non-negative safe integer.");
  }
  if (!Number.isSafeInteger(increment) || increment < 1) {
    throw new RangeError("Rounding increment must be a positive safe integer.");
  }
  const amountBig = BigInt(amount);
  const incrementBig = BigInt(increment);
  const rounded = ((amountBig + incrementBig - 1n) / incrementBig) * incrementBig;
  if (rounded > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new RangeError("Rounded amount exceeds the safe integer range.");
  }
  return Number(rounded);
}
