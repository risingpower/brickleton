// Money is integer pence everywhere. Never floats: every helper throws rather than round silently.

declare const penceBrand: unique symbol;

/** A whole number of pence, within the safe-integer range. May be negative (a loss, a credit balance). */
export type Pence = number & { readonly [penceBrand]: true };

export const ZERO: Pence = 0 as Pence;

export function isPence(value: unknown): value is Pence {
  return typeof value === "number" && Number.isSafeInteger(value);
}

/** Checks `n` is a safe integer and brands it. Throws on fractions, NaN, infinities and unsafe integers. */
export function pence(n: number): Pence {
  if (!Number.isSafeInteger(n)) throw new RangeError(`Pence must be a safe integer, got ${n}`);
  // Normalise -0 so equality and JSON are unambiguous.
  return (n === 0 ? 0 : n) as Pence;
}

/** As `pence`, and also rejects negative amounts. */
export function nonNegativePence(n: number): Pence {
  const p = pence(n);
  if (p < 0) throw new RangeError(`Amount must not be negative, got ${n}`);
  return p;
}

export function addPence(...amounts: readonly Pence[]): Pence {
  return sumPence(amounts);
}

export function sumPence(amounts: Iterable<Pence>): Pence {
  let total = 0;
  for (const a of amounts) total = pence(pence(a) + total);
  return pence(total);
}

export function subPence(a: Pence, b: Pence): Pence {
  return pence(pence(a) - pence(b));
}

export function negatePence(a: Pence): Pence {
  return pence(-pence(a));
}

/** "£12.34", "-£0.05". Display only; never parse this back. */
export function formatPence(a: Pence): string {
  const p = pence(a);
  const abs = Math.abs(p);
  const pounds = Math.trunc(abs / 100);
  const rest = abs % 100;
  return `${p < 0 ? "-" : ""}£${pounds}.${rest.toString().padStart(2, "0")}`;
}

/**
 * Pence from what a person types: "12", "12.3", "12.34", "£1,234.50", "-£2". Parsed as text, never
 * through a float. Undefined for anything else (more than two decimals, letters, empty).
 */
export function parsePounds(text: string): Pence | undefined {
  const m = /^\s*(-)?\s*£?\s*(\d{1,3}(?:,\d{3})+|\d+)?(?:\.(\d{1,2}))?\s*$/.exec(text);
  if (m === null || (m[2] === undefined && m[3] === undefined)) return undefined;
  const pounds = (m[2] ?? "0").replaceAll(",", "");
  const pennies = (m[3] ?? "").padEnd(2, "0");
  const value = Number(pounds) * 100 + Number(pennies || "0");
  if (!Number.isSafeInteger(value)) return undefined;
  return pence(m[1] === "-" ? -value : value);
}
