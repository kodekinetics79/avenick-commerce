/**
 * Money for tax documents: integer halalas, rounded half-up (away from zero)
 * from the decimal text. No binary-float arithmetic.
 */

/** A safe integer number of halalas (1 SAR = 100). */
export type Halalas = number;

const DECIMAL = /^([+-])?(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d{1,3}))?$/;

/** The decimal value times 10^places, as an integer, rounded half-up. Throws on anything else. */
export function parseScaled(value: string | number | { toString(): string }, places: number): bigint {
  const text = String(value);
  const match = DECIMAL.exec(text);
  if (!match) throw new RangeError(`Not a decimal number: "${text}"`);
  const [, sign, whole = "", fraction = "", exponent = "0"] = match;

  // Move the decimal point right by the exponent and the wanted places, on the text.
  const digits = whole + fraction;
  const point = whole.length + Number(exponent) + places;
  const kept = point > 0 ? digits.slice(0, point).padEnd(point, "0") : "";
  const next = point >= 0 ? (digits[point] ?? "0") : "0";
  const magnitude = BigInt(kept || "0") + (next >= "5" ? 1n : 0n);
  return sign === "-" ? -magnitude : magnitude;
}

/** numerator / denominator rounded half-up, away from zero. The denominator is positive. */
export function divideHalfUp(numerator: bigint, denominator: bigint): bigint {
  const magnitude = numerator < 0n ? -numerator : numerator;
  const quotient = (magnitude * 2n + denominator) / (denominator * 2n);
  return numerator < 0n ? -quotient : quotient;
}

function toSafeHalalas(value: bigint): Halalas {
  const halalas = Number(value);
  if (!Number.isSafeInteger(halalas)) throw new RangeError("Amount is too large");
  return halalas;
}

export function toHalalas(value: string | number | { toString(): string }): Halalas {
  return toSafeHalalas(parseScaled(value, 2));
}

/** "115.00", "-0.01". */
export function formatAmount(h: Halalas): string {
  if (!Number.isSafeInteger(h)) throw new RangeError("Halalas must be a safe integer");
  const magnitude = Math.abs(h);
  const cents = magnitude % 100;
  return `${h < 0 ? "-" : ""}${(magnitude - cents) / 100}.${String(cents).padStart(2, "0")}`;
}

/** ratePercent % of an amount, half-up, away from zero. */
export function percentOf(h: Halalas, ratePercent: number): Halalas {
  return toSafeHalalas(divideHalfUp(BigInt(h) * parseScaled(ratePercent, 6), 100_000_000n));
}
