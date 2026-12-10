// Missing pieces across every set merged into one order, by part plus colour.
// Not by element ID: LEGO reissues the same part and colour under new element IDs.

import type { MergedOrder, MissingLine, OrderLine, SetMissing, SetShare } from "./types.ts";

export function normalisePart(part: string): string {
  return part.trim().toLowerCase();
}

/** The merge key: normalised part plus colour. */
export function pieceKey(part: string, colour: number): string {
  return `${normalisePart(part)}\u0000${colour}`;
}

export function checkLine(line: MissingLine, where: string): void {
  if (normalisePart(line.part) === "") throw new RangeError(`${where}: part is empty`);
  if (!Number.isSafeInteger(line.colour)) throw new RangeError(`${where}: colour must be an integer`);
  if (!Number.isSafeInteger(line.quantity) || line.quantity <= 0) {
    throw new RangeError(`${where}: quantity must be a positive integer, got ${line.quantity}`);
  }
}

interface Building {
  part: string;
  colour: number;
  quantity: number;
  elementIds: string[];
  bricklinkColour?: number;
  bricklinkItem?: string;
  bySet: Map<string, number>;
}

/** Merges every set's missing pieces into one order. Total quantities are kept exactly. */
export function mergeMissing(sets: readonly SetMissing[]): MergedOrder {
  const byKey = new Map<string, Building>();
  for (const set of sets) {
    set.lines.forEach((line, i) => {
      checkLine(line, `${set.setId} line ${i}`);
      const key = pieceKey(line.part, line.colour);
      let b = byKey.get(key);
      if (b === undefined) {
        b = { part: normalisePart(line.part), colour: line.colour, quantity: 0, elementIds: [], bySet: new Map() };
        byKey.set(key, b);
      }
      b.quantity += line.quantity;
      b.bySet.set(set.setId, (b.bySet.get(set.setId) ?? 0) + line.quantity);
      const element = line.elementId?.trim();
      if (element !== undefined && element !== "" && !b.elementIds.includes(element)) b.elementIds.push(element);
      if (b.bricklinkColour === undefined && line.bricklinkColour !== undefined)
        b.bricklinkColour = line.bricklinkColour;
      const item = line.bricklinkItem?.trim();
      if (b.bricklinkItem === undefined && item !== undefined && item !== "") b.bricklinkItem = item;
    });
  }
  const lines = [...byKey.values()]
    .sort((a, b) => (a.part === b.part ? a.colour - b.colour : a.part < b.part ? -1 : 1))
    .map((b): OrderLine => {
      const bySet: SetShare[] = [...b.bySet].map(([setId, quantity]) => ({ setId, quantity }));
      const line: OrderLine = { part: b.part, colour: b.colour, quantity: b.quantity, elementIds: b.elementIds, bySet };
      return {
        ...line,
        ...(b.bricklinkColour === undefined ? {} : { bricklinkColour: b.bricklinkColour }),
        ...(b.bricklinkItem === undefined ? {} : { bricklinkItem: b.bricklinkItem }),
      };
    });
  return { setIds: [...new Set(sets.map((s) => s.setId))], lines };
}

/** Pieces each set needs in the order, in input set order: the weights for splitting its cost. */
export function piecesBySet(order: MergedOrder): SetShare[] {
  const totals = new Map<string, number>(order.setIds.map((id) => [id, 0]));
  for (const line of order.lines)
    for (const s of line.bySet) totals.set(s.setId, (totals.get(s.setId) ?? 0) + s.quantity);
  return [...totals].map(([setId, quantity]) => ({ setId, quantity }));
}
