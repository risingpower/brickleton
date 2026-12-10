import type { PartId } from "./types.ts";

/** The stable part ID for counter value `n`. */
export function partIdFor(n: number): PartId {
  if (!Number.isSafeInteger(n) || n < 0) throw new RangeError(`Part counter must be a non-negative integer, got ${n}`);
  return `p${n.toString(36)}`;
}

/** The counter value a stable part ID was allocated from, or undefined if it is not one. */
export function partIdCounter(id: PartId): number | undefined {
  if (!/^p(0|[1-9a-z][0-9a-z]*)$/.test(id)) return undefined;
  const n = Number.parseInt(id.slice(1), 36);
  return Number.isSafeInteger(n) ? n : undefined;
}
