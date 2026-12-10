// Profit and loss, read from the ledger. A sold set is worth zero in the portfolio.

import { costOfSet } from "./entries.ts";
import { type Journal, setBalance, soldSets } from "./ledger.ts";
import { addPence, negatePence, type Pence, subPence, sumPence, ZERO } from "./money.ts";
import type { OwnedSet, Stage } from "./types.ts";

export interface SetPnl {
  readonly setId: string;
  readonly stage: Stage;
  readonly sold: boolean;
  /** Purchase price, or the set's share of a bundle. */
  readonly purchaseCost: Pence;
  /** Parts assigned to the set. */
  readonly partsCost: Pence;
  /** purchaseCost + partsCost. */
  readonly cost: Pence;
  /** Portfolio value: the market value while held (absent when unknown), 0 once sold. */
  readonly value?: Pence;
  /** Held sets with a known value: value − cost. */
  readonly paperProfit?: Pence;
  /** Sold sets: sale − cost − fees (fees include postage). */
  readonly bankedProfit?: Pence;
  readonly salePrice?: Pence;
  readonly saleFees?: Pence;
}

export interface PortfolioPnl {
  readonly sets: readonly SetPnl[];
  readonly bankedProfit: Pence;
  /** Over held sets whose value is known. */
  readonly paperProfit: Pence;
  /** Sum of held sets' known values; sold sets add 0. */
  readonly portfolioValue: Pence;
  /** Held sets with no known value, left out of paperProfit and portfolioValue. */
  readonly unvaluedSets: number;
}

/** Per-set and total P&L. Money comes from the journal; stage and market value from the set records. */
export function profitAndLoss(sets: readonly OwnedSet[], journal: Journal): PortfolioPnl {
  const sold = soldSets(journal);
  const rows = sets.map((set): SetPnl => {
    const { purchase, parts, total } = costOfSet(journal, set.id);
    const base = { setId: set.id, stage: set.stage, purchaseCost: purchase, partsCost: parts, cost: total };
    if (sold.has(set.id)) {
      const salePrice = negatePence(setBalance(journal, "sales", set.id));
      const saleFees = setBalance(journal, "fees", set.id);
      const bankedProfit = subPence(subPence(salePrice, total), saleFees);
      return { ...base, sold: true, value: ZERO, bankedProfit, salePrice, saleFees };
    }
    if (set.value === undefined) return { ...base, sold: false };
    return { ...base, sold: false, value: set.value, paperProfit: subPence(set.value, total) };
  });
  return {
    sets: rows,
    bankedProfit: sumPence(rows.flatMap((r) => (r.bankedProfit === undefined ? [] : [r.bankedProfit]))),
    paperProfit: sumPence(rows.flatMap((r) => (r.paperProfit === undefined ? [] : [r.paperProfit]))),
    portfolioValue: sumPence(rows.flatMap((r) => (r.sold || r.value === undefined ? [] : [r.value]))),
    unvaluedSets: rows.filter((r) => !r.sold && r.value === undefined).length,
  };
}

/** Banked profit straight from account balances: sales − cost of sales − fees. */
export function bankedProfitFromBalances(b: {
  readonly sales: Pence;
  readonly costOfSales: Pence;
  readonly fees: Pence;
}): Pence {
  // sales is a credit balance (negative, debit-positive), so its income is its negation.
  return subPence(subPence(negatePence(b.sales), b.costOfSales), b.fees);
}

/**
 * Where the set records disagree with the ledger, as readable messages. Empty when they agree to
 * the penny: price paid, stage against sold, and sale price, fees and postage.
 */
export function reconcile(sets: readonly OwnedSet[], journal: Journal): string[] {
  const problems: string[] = [];
  const sold = soldSets(journal);
  const ids = new Set<string>();
  for (const set of sets) {
    if (ids.has(set.id)) problems.push(`${set.id}: duplicate set id`);
    ids.add(set.id);
    const { purchase } = costOfSet(journal, set.id);
    if (purchase !== set.pricePaid) problems.push(`${set.id}: price paid ${set.pricePaid}, ledger ${purchase}`);
    const isSold = sold.has(set.id);
    if ((set.stage === "sold") !== isSold) {
      problems.push(`${set.id}: stage ${set.stage}, ledger ${isSold ? "sold" : "not sold"}`);
    }
    if ((set.sale !== undefined) !== (set.stage === "sold")) {
      problems.push(`${set.id}: a sale record must be present exactly when the stage is sold`);
    }
    if (set.sale !== undefined && isSold) {
      const price = negatePence(setBalance(journal, "sales", set.id));
      const fees = setBalance(journal, "fees", set.id);
      if (price !== set.sale.price) problems.push(`${set.id}: sale price ${set.sale.price}, ledger ${price}`);
      const charges = addPence(set.sale.fees, set.sale.postage);
      if (fees !== charges) problems.push(`${set.id}: fees and postage ${charges}, ledger ${fees}`);
    }
  }
  return problems;
}
