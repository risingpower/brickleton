// The goal jar (kid-facing): a share of banked profit fills a jar towards a named next set. 1 stud = 1p.

import { nonNegativePence, type Pence, pence, subPence } from "./money.ts";

export interface Goal {
  readonly name: string;
  /** e.g. "60009-1"; optional. */
  readonly setNumber?: string;
  readonly price: Pence;
}

export interface JarInput {
  /** Total banked profit so far (may be negative). */
  readonly bankedProfit: Pence;
  /** The share that goes in the jar, in basis points: 7500 = 75%. 0 to 10000. */
  readonly shareBasisPoints: number;
  readonly goal: Goal;
  /** Studs already spent from the jar (e.g. on an earlier goal). */
  readonly spent?: Pence;
}

export interface Jar {
  readonly goal: Goal;
  /** Studs in the jar now. 1 stud = 1p. */
  readonly studs: number;
  /** Studs still needed for the goal; 0 when full. */
  readonly needed: number;
  readonly full: boolean;
  /** Whole percent towards the goal, rounded down, capped at 100. */
  readonly percent: number;
}

/**
 * Rounding: studs earned = floor(max(0, bankedProfit) × share / 10000), computed exactly and
 * applied once to total banked profit (not per sale), so a loss on one set offsets a gain on
 * another and the jar never holds more than its share. Then studs = max(0, earned − spent).
 */
export function goalJar(input: JarInput): Jar {
  const { shareBasisPoints: bp } = input;
  if (!Number.isSafeInteger(bp) || bp < 0 || bp > 10_000) {
    throw new RangeError(`Share must be 0 to 10000 basis points, got ${bp}`);
  }
  const banked = pence(input.bankedProfit);
  const price = nonNegativePence(input.goal.price);
  const spent = nonNegativePence(input.spent ?? 0);
  const earned = banked <= 0 ? 0 : Number((BigInt(banked) * BigInt(bp)) / 10_000n);
  const studs = Math.max(0, subPence(pence(earned), spent));
  const needed = Math.max(0, price - studs);
  const percent = price === 0 ? 100 : Math.min(100, Number((BigInt(studs) * 100n) / BigInt(price)));
  return { goal: input.goal, studs, needed, full: needed === 0, percent };
}
