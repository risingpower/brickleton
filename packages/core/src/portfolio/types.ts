import type { Pence } from "./money.ts";

/** A calendar date, "YYYY-MM-DD". Always passed in; core never reads the clock. */
export type IsoDate = string;

/** not checked yet → missing pieces → complete → listed for sale → sold. */
export type Stage = "unchecked" | "missing" | "complete" | "listed" | "sold";

export const STAGES: readonly Stage[] = ["unchecked", "missing", "complete", "listed", "sold"];

export interface SetSale {
  readonly date: IsoDate;
  readonly price: Pence;
  readonly fees: Pence;
  readonly postage: Pence;
}

/** One set the treasurer owns or has sold. The ledger holds the money; this holds what the set is. */
export interface OwnedSet {
  /** Stable ID for this copy (a set number can be owned twice). */
  readonly id: string;
  /** e.g. "60009-1". */
  readonly setNumber: string;
  readonly name: string;
  readonly theme: string;
  readonly bought: IsoDate;
  /** What this set cost, for a bundle its share of the bundle price. */
  readonly pricePaid: Pence;
  readonly stage: Stage;
  /** Current market value. Absent when unknown. */
  readonly value?: Pence;
  /** When the value was set, and where it came from. */
  readonly valuedOn?: IsoDate;
  readonly valueSource?: "manual" | "brickeconomy";
  /** Present exactly when the stage is "sold". */
  readonly sale?: SetSale;
}

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A real calendar date in "YYYY-MM-DD" form (leap years checked). */
export function isIsoDate(value: unknown): value is IsoDate {
  if (typeof value !== "string") return false;
  const m = ISO_DATE.exec(value);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1) return false;
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mo - 1] ?? 0;
  return d <= days;
}
