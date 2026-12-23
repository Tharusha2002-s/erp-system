/**
 * Exact decimal arithmetic using BigInt fixed point (parsing accepts non-negative input only).
 * Shared by the browser (live totals) and the server (authoritative totals),
 * so both always produce the same figures; PostgreSQL CHECKs verify them.
 * Never use JavaScript floats for money.
 *
 * A value is { units, scale }: 12.345 at scale 3 is { units: 12345n, scale: 3 }.
 */

export type Fixed = { units: bigint; scale: number };

const POW10 = (n: number) => 10n ** BigInt(n);

/** Parses "12", "12.5", "0.125" with at most `maxScale` decimals (no sign, no exponent). */
export function parseFixed(input: string, maxScale: number, maxIntegerDigits = 12): Fixed | null {
  const text = input.trim();
  const match = /^(\d+)(?:\.(\d*))?$/.exec(text);
  if (!match) return null;
  const [, int, frac = ""] = match;
  if (frac.length > maxScale) return null;
  const intDigits = int.replace(/^0+(?=\d)/, "");
  if (intDigits.length > maxIntegerDigits) return null;
  return { units: BigInt(intDigits + frac.padEnd(maxScale, "0")), scale: maxScale };
}

/**
 * Changes scale, rounding half away from zero: exactly what PostgreSQL's
 * round(numeric) does, so CHECK formulas match for negative values too
 * (a shop margin or a profit can be below zero).
 */
export function rescale(value: Fixed, scale: number): Fixed {
  if (scale === value.scale) return value;
  if (scale > value.scale) return { units: value.units * POW10(scale - value.scale), scale };
  const divisor = POW10(value.scale - scale);
  if (value.units < 0n) return { units: -((-value.units + divisor / 2n) / divisor), scale };
  return { units: (value.units + divisor / 2n) / divisor, scale };
}

/** a x b, rounded half away from zero to `scale` (same as PostgreSQL round()). */
export function multiply(a: Fixed, b: Fixed, scale: number): Fixed {
  return rescale({ units: a.units * b.units, scale: a.scale + b.scale }, scale);
}

export function add(a: Fixed, b: Fixed): Fixed {
  const scale = Math.max(a.scale, b.scale);
  return { units: rescale(a, scale).units + rescale(b, scale).units, scale };
}

export function subtract(a: Fixed, b: Fixed): Fixed {
  const scale = Math.max(a.scale, b.scale);
  return { units: rescale(a, scale).units - rescale(b, scale).units, scale };
}

export function sum(values: Fixed[], scale: number): Fixed {
  return values.reduce((total, value) => add(total, value), { units: 0n, scale });
}

export function compare(a: Fixed, b: Fixed): number {
  const scale = Math.max(a.scale, b.scale);
  const x = rescale(a, scale).units;
  const y = rescale(b, scale).units;
  return x === y ? 0 : x < y ? -1 : 1;
}

export const isZero = (value: Fixed) => value.units === 0n;
export const zero = (scale: number): Fixed => ({ units: 0n, scale });

/** "1234.50" (always `scale` decimals; negative values get a leading "-"). */
export function toPlainString(value: Fixed): string {
  const negative = value.units < 0n;
  const digits = (negative ? -value.units : value.units).toString().padStart(value.scale + 1, "0");
  const int = digits.slice(0, digits.length - value.scale);
  const frac = digits.slice(digits.length - value.scale);
  return `${negative ? "-" : ""}${int}${value.scale > 0 ? `.${frac}` : ""}`;
}

/** Line total = round(quantity x unit cost, 2): quantity 3 dp, cost 4 dp. */
export function lineTotal(quantity: Fixed, unitCost: Fixed): Fixed {
  return multiply(quantity, unitCost, 2);
}

/** Parses a database decimal that may be negative ("-12.50"). */
export function parseSignedFixed(input: string, maxScale: number, maxIntegerDigits = 12): Fixed | null {
  const text = input.trim();
  const negative = text.startsWith("-");
  const value = parseFixed(negative ? text.slice(1) : text, maxScale, maxIntegerDigits);
  if (!value) return null;
  return negative ? { units: -value.units, scale: value.scale } : value;
}
