// What a model should hold, from the booklet as read, against what was placed.
//
// Expected parts: every callout item of the model's main and sub-steps (layout.json), each
// resolved through the parts stage's assignment (callouts.json items[].assigned, an inventory
// element) to an LDraw part and colour (inventory.json), times the item's quantity. The
// session's swaps (the child's corrections of misread callouts) replace an item's part with
// each chosen element, at the item's quantity (checker/static/app.js withOverride). An item
// with no assignment, or whose element has no LDraw part, is "unidentified".
//
// Complete: the placed multiset of (part, colour) covers the expected one (every expected
// count is matched or exceeded) and no expected item is unidentified. Extra parts are
// reported but do not make a build incomplete.

import { type CalloutAssignment, type InventoryLine, normaliseLDrawId, type Swap } from "./formats.ts";
import type { Model } from "./models.ts";

export interface PartCount {
  readonly ldraw: string;
  readonly colour: number;
  readonly count: number;
}

export interface Expected {
  readonly parts: readonly PartCount[];
  readonly total: number;
  /** Callout items with no known part, and their quantities. */
  readonly unidentified: readonly { readonly itemId: string; readonly qty: number }[];
  /** Swaps from the session applied to this model's items. */
  readonly swapsApplied: readonly {
    readonly itemId: string;
    readonly from: string | null;
    readonly to: readonly string[];
  }[];
  /** Swap targets that are not in inventory.json (left out of the expected parts). */
  readonly unresolvedSwaps: readonly { readonly itemId: string; readonly element: string }[];
}

export interface Difference {
  readonly ldraw: string;
  readonly colour: number;
  readonly expected: number;
  readonly placed: number;
}

export interface Reconciliation {
  readonly complete: boolean;
  readonly missing: number;
  readonly extra: number;
  /** Every (part, colour) whose placed count differs from the expected count. */
  readonly differences: readonly Difference[];
}

const keyOf = (ldraw: string, colour: number): string => `${ldraw}|${colour}`;

function compareParts(a: { ldraw: string; colour: number }, b: { ldraw: string; colour: number }): number {
  if (a.ldraw !== b.ldraw) return a.ldraw < b.ldraw ? -1 : 1;
  return a.colour - b.colour;
}

/** Counts (part, colour) pairs, sorted by part then colour. */
export function countParts(parts: Iterable<{ readonly ldraw: string; readonly colour: number }>): PartCount[] {
  const counts = new Map<string, PartCount>();
  for (const { ldraw, colour } of parts) {
    const key = keyOf(ldraw, colour);
    const count = (counts.get(key)?.count ?? 0) + 1;
    counts.set(key, { ldraw, colour, count });
  }
  return [...counts.values()].sort(compareParts);
}

export function expectedParts(
  model: Model,
  callouts: readonly CalloutAssignment[],
  inventory: readonly InventoryLine[],
  swaps: Readonly<Record<string, Swap>>,
): Expected {
  const assigned = new Map(callouts.map((c) => [c.itemId, c.assigned]));
  const lines = new Map(inventory.map((l) => [l.elementId, l]));
  const out: { ldraw: string; colour: number }[] = [];
  const unidentified: { itemId: string; qty: number }[] = [];
  const swapsApplied: { itemId: string; from: string | null; to: readonly string[] }[] = [];
  const unresolvedSwaps: { itemId: string; element: string }[] = [];
  const add = (line: InventoryLine | undefined, qty: number): boolean => {
    if (line === undefined || line.ldrawPart === null || line.ldrawColour === null) return false;
    for (let k = 0; k < qty; k++) out.push({ ldraw: normaliseLDrawId(line.ldrawPart), colour: line.ldrawColour });
    return true;
  };

  for (const step of model.steps) {
    for (const item of step.items) {
      const swap = Object.hasOwn(swaps, item.itemId) ? swaps[item.itemId] : undefined;
      if (swap !== undefined && swap.to.length > 0) {
        swapsApplied.push({ itemId: item.itemId, from: swap.from, to: swap.to });
        for (const element of swap.to) {
          if (!add(lines.get(element), item.qty)) unresolvedSwaps.push({ itemId: item.itemId, element });
        }
        continue;
      }
      const element = assigned.get(item.itemId) ?? null;
      if (element === null || !add(lines.get(element), item.qty))
        unidentified.push({ itemId: item.itemId, qty: item.qty });
    }
  }
  const parts = countParts(out);
  return { parts, total: out.length, unidentified, swapsApplied, unresolvedSwaps };
}

export function reconcile(expected: Expected, placed: readonly PartCount[]): Reconciliation {
  const all = new Map<string, Difference>();
  for (const e of expected.parts) all.set(keyOf(e.ldraw, e.colour), { ...e, expected: e.count, placed: 0 });
  for (const p of placed) {
    const key = keyOf(p.ldraw, p.colour);
    all.set(key, { ldraw: p.ldraw, colour: p.colour, expected: all.get(key)?.expected ?? 0, placed: p.count });
  }
  const differences = [...all.values()]
    .map(({ ldraw, colour, expected: e, placed: p }) => ({ ldraw, colour, expected: e, placed: p }))
    .filter((d) => d.expected !== d.placed)
    .sort(compareParts);
  const missing = differences.reduce((sum, d) => sum + Math.max(0, d.expected - d.placed), 0);
  const extra = differences.reduce((sum, d) => sum + Math.max(0, d.placed - d.expected), 0);
  return { complete: missing === 0 && expected.unidentified.length === 0, missing, extra, differences };
}
