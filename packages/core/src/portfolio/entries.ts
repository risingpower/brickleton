// Business actions to balanced journal entries. Each builder returns an entry; post it with postEntry.
// Zero-pence lines are left out, so every line in the ledger moves money.

import {
  credit,
  debit,
  type EntryKind,
  type Journal,
  type JournalEntry,
  type JournalLine,
  setBalance,
  soldSets,
} from "./ledger.ts";
import { addPence, nonNegativePence, type Pence, sumPence } from "./money.ts";
import { splitByWeights } from "./split.ts";
import type { IsoDate } from "./types.ts";

interface EntryBase {
  readonly id: string;
  readonly date: IsoDate;
  readonly memo?: string;
}

function entry(
  base: EntryBase,
  kind: EntryKind,
  defaultMemo: string,
  lines: readonly JournalLine[],
  sets?: readonly string[],
): JournalEntry {
  const kept = lines.filter((l) => l.amount !== 0);
  const memo = base.memo ?? defaultMemo;
  return sets === undefined
    ? { id: base.id, date: base.date, kind, memo, lines: kept }
    : { id: base.id, date: base.date, kind, memo, sets, lines: kept };
}

/** Money put in from outside: Dr cash, Cr capital. */
export function capitalEntry(input: EntryBase & { readonly amount: Pence }): JournalEntry {
  const amount = nonNegativePence(input.amount);
  return entry(input, "capital", "Money in", [debit("cash", amount), credit("capital", amount)]);
}

/** One set bought on its own: Dr setsStock (the set), Cr cash. */
export function purchaseEntry(input: EntryBase & { readonly setId: string; readonly price: Pence }): JournalEntry {
  const price = nonNegativePence(input.price);
  return entry(
    input,
    "purchase",
    `Bought ${input.setId}`,
    [debit("setsStock", price, input.setId), credit("cash", price)],
    [input.setId],
  );
}

export interface Allocation {
  readonly setId: string;
  readonly amount: Pence;
}

/**
 * Splits a bundle price across its sets by each set's market value at purchase (largest remainder,
 * ties to the earlier set; see splitByWeights). Sums exactly to the price.
 */
export function splitBundle(
  price: Pence,
  sets: readonly { readonly setId: string; readonly marketValue: Pence }[],
): Allocation[] {
  const shares = splitByWeights(
    price,
    sets.map((s) => nonNegativePence(s.marketValue)),
  );
  return sets.map((s, i) => ({ setId: s.setId, amount: shares[i] ?? nonNegativePence(0) }));
}

/** Several sets bought together: Dr setsStock per set at its share, Cr cash the bundle price. */
export function bundlePurchaseEntry(
  input: EntryBase & {
    readonly price: Pence;
    readonly sets: readonly { readonly setId: string; readonly marketValue: Pence }[];
  },
): { readonly entry: JournalEntry; readonly allocations: readonly Allocation[] } {
  const allocations = splitBundle(input.price, input.sets);
  const lines = [...allocations.map((a) => debit("setsStock", a.amount, a.setId)), credit("cash", input.price)];
  return {
    entry: entry(
      input,
      "bundlePurchase",
      `Bundle of ${input.sets.length} sets`,
      lines,
      input.sets.map((s) => s.setId),
    ),
    allocations,
  };
}

/** A parts order paid for (including its postage): Dr partsStock, Cr cash. */
export function partsOrderEntry(input: EntryBase & { readonly cost: Pence }): JournalEntry {
  const cost = nonNegativePence(input.cost);
  return entry(input, "partsOrder", "Parts order", [debit("partsStock", cost), credit("cash", cost)]);
}

/** Parts moved onto sets: Dr setsStock per set, Cr partsStock the total. */
export function assignPartsEntry(input: EntryBase & { readonly assignments: readonly Allocation[] }): JournalEntry {
  const total = sumPence(input.assignments.map((a) => nonNegativePence(a.amount)));
  const lines = [...input.assignments.map((a) => debit("setsStock", a.amount, a.setId)), credit("partsStock", total)];
  return entry(input, "assignParts", "Parts assigned to sets", lines);
}

/**
 * Splits a parts order's cost across sets by the pieces each set needed (largest remainder, ties
 * to the earlier set). Sums exactly to the cost.
 */
export function splitPartsOrder(
  cost: Pence,
  sets: readonly { readonly setId: string; readonly pieces: number }[],
): Allocation[] {
  const shares = splitByWeights(
    cost,
    sets.map((s) => s.pieces),
  );
  return sets.map((s, i) => ({ setId: s.setId, amount: shares[i] ?? nonNegativePence(0) }));
}

/** A whole parts order assigned to the sets it was bought for, split by pieces. */
export function assignPartsOrderEntry(
  input: EntryBase & {
    readonly cost: Pence;
    readonly sets: readonly { readonly setId: string; readonly pieces: number }[];
  },
): { readonly entry: JournalEntry; readonly allocations: readonly Allocation[] } {
  const allocations = splitPartsOrder(input.cost, input.sets);
  return { entry: assignPartsEntry({ ...input, assignments: allocations }), allocations };
}

/** What a set has cost so far: its setsStock debits (purchase or bundle share, plus parts assigned). */
export function costOfSet(journal: Journal, setId: string): { purchase: Pence; parts: Pence; total: Pence } {
  const purchase = setBalance(journal, "setsStock", setId, ["purchase", "bundlePurchase"]);
  const parts = setBalance(journal, "setsStock", setId, ["assignParts"]);
  return { purchase, parts, total: addPence(purchase, parts) };
}

/**
 * A set sold. Dr cash / Cr sales at the sale price; Dr fees / Cr cash for fees plus postage;
 * Dr costOfSales / Cr setsStock at the set's cost, taking it out of stock.
 * Throws if the set was never bought or is already sold.
 */
export function saleEntry(
  journal: Journal,
  input: EntryBase & {
    readonly setId: string;
    readonly price: Pence;
    readonly fees: Pence;
    readonly postage: Pence;
  },
): JournalEntry {
  const { setId } = input;
  if (soldSets(journal).has(setId)) throw new Error(`Set ${setId} is already sold`);
  const bought = journal.some(
    (e) => (e.kind === "purchase" || e.kind === "bundlePurchase") && (e.sets ?? []).includes(setId),
  );
  if (!bought) throw new Error(`Set ${setId} was never bought`);
  const price = nonNegativePence(input.price);
  const charges = addPence(nonNegativePence(input.fees), nonNegativePence(input.postage));
  const cost = setBalance(journal, "setsStock", setId);
  return entry(
    input,
    "sale",
    `Sold ${setId}`,
    [
      debit("cash", price, setId),
      credit("sales", price, setId),
      debit("fees", charges, setId),
      credit("cash", charges, setId),
      debit("costOfSales", cost, setId),
      credit("setsStock", cost, setId),
    ],
    [setId],
  );
}
