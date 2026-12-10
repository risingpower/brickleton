// Whole-pence splits by largest remainder. Exact integer arithmetic (BigInt), so no float ever decides a penny.

import { nonNegativePence, type Pence } from "./money.ts";

/**
 * Splits `total` across `weights` in proportion, in whole pence, summing exactly to `total`.
 *
 * Rounding (largest remainder): each share starts at floor(total * w / W). The pence left over
 * (always fewer than the number of shares) go one each to the shares with the largest remainder
 * (total * w mod W); ties go to the earlier index. So every share is within 1p of its exact
 * proportional share, and a zero weight always gets 0p.
 *
 * If every weight is zero (nothing to go on), the total is split equally the same way.
 * Weights are non-negative safe integers: pence of market value, or piece counts.
 */
export function splitByWeights(total: Pence, weights: readonly number[]): Pence[] {
  const t = nonNegativePence(total);
  if (weights.length === 0) {
    if (t !== 0) throw new RangeError("Cannot split a non-zero amount across nothing");
    return [];
  }
  for (const w of weights) {
    if (!Number.isSafeInteger(w) || w < 0) throw new RangeError(`Weights must be non-negative safe integers, got ${w}`);
  }
  const ws = weights.every((w) => w === 0) ? weights.map(() => 1n) : weights.map((w) => BigInt(w));
  const sum = ws.reduce((a, b) => a + b, 0n);
  const big = BigInt(t);
  const floors = ws.map((w) => (big * w) / sum);
  const remainders = ws.map((w) => (big * w) % sum);
  let leftover = Number(big - floors.reduce((a, b) => a + b, 0n));
  const order = remainders.map((r, i) => ({ r, i })).sort((a, b) => (a.r === b.r ? a.i - b.i : a.r > b.r ? -1 : 1));
  const shares = floors.map((f) => Number(f));
  for (const { i } of order) {
    if (leftover === 0) break;
    shares[i] = (shares[i] ?? 0) + 1;
    leftover -= 1;
  }
  return shares.map((s) => nonNegativePence(s));
}
