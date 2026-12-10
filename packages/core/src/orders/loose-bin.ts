// A piece found in the loose bin goes to the set that becomes complete soonest.

import { checkLine, pieceKey } from "./merge.ts";
import type { MissingLine, SetMissing, SetShare } from "./types.ts";

export interface LooseFind {
  readonly part: string;
  readonly colour: number;
  /** Pieces found; default 1. */
  readonly quantity?: number;
}

export interface LooseAssignment {
  /** Where the pieces went, one entry per set, in the order first assigned. */
  readonly assigned: readonly SetShare[];
  /** Pieces no set needed. */
  readonly unassigned: number;
  /** Every set's missing lines after the assignment (lines that reach 0 are removed). */
  readonly sets: readonly SetMissing[];
}

function missingCount(set: SetMissing): number {
  return set.lines.reduce((n, l) => n + l.quantity, 0);
}

/**
 * Assigns found pieces one at a time. Each goes to the set, among those still missing that part
 * and colour, with the fewest missing pieces (all parts, by quantity) left after taking it.
 * Tie-break: the set that comes first in `sets` (callers order sets by priority, e.g. date bought).
 * Within a set, the piece fills the first matching line.
 */
export function assignLooseFind(sets: readonly SetMissing[], find: LooseFind): LooseAssignment {
  const quantity = find.quantity ?? 1;
  checkLine({ part: find.part, colour: find.colour, quantity }, "loose find");
  const key = pieceKey(find.part, find.colour);
  const state = sets.map((s) => ({ setId: s.setId, lines: s.lines.map((l): MissingLine => ({ ...l })) }));
  const assigned = new Map<string, number>();
  let left = quantity;
  while (left > 0) {
    let best: { index: number; after: number } | undefined;
    state.forEach((s, index) => {
      if (!s.lines.some((l) => l.quantity > 0 && pieceKey(l.part, l.colour) === key)) return;
      const after = missingCount(s) - 1;
      if (best === undefined || after < best.after) best = { index, after };
    });
    if (best === undefined) break;
    const set = state[best.index];
    if (set === undefined) break;
    const i = set.lines.findIndex((l) => l.quantity > 0 && pieceKey(l.part, l.colour) === key);
    const line = set.lines[i];
    if (line === undefined) break;
    set.lines[i] = { ...line, quantity: line.quantity - 1 };
    assigned.set(set.setId, (assigned.get(set.setId) ?? 0) + 1);
    left -= 1;
  }
  return {
    assigned: [...assigned].map(([setId, q]) => ({ setId, quantity: q })),
    unassigned: left,
    sets: state.map((s) => ({ setId: s.setId, lines: s.lines.filter((l) => l.quantity > 0) })),
  };
}
