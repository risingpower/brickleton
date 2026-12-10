// The ledger cannot drift: random sequences of business actions always give balanced entries,
// balances that net to zero, splits that sum exactly, and P&L that agrees with the accounts.
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  ACCOUNTS,
  assignPartsOrderEntry,
  balances,
  bankedProfitFromBalances,
  bundlePurchaseEntry,
  capitalEntry,
  costOfSet,
  isBalanced,
  type Journal,
  type JournalEntry,
  type OwnedSet,
  partsOrderEntry,
  pence,
  postEntry,
  profitAndLoss,
  purchaseEntry,
  saleEntry,
  splitByWeights,
  sumPence,
} from "../src/portfolio/index.ts";

const RUNS = 150;
const SETS = ["s0", "s1", "s2", "s3", "s4", "s5"];
const money = fc.integer({ min: 0, max: 2_000_000 });
const setIndex = fc.integer({ min: 0, max: SETS.length - 1 });

type Action =
  | { kind: "capital"; amount: number }
  | { kind: "buy"; set: number; price: number }
  | { kind: "bundle"; sets: number[]; values: number[]; price: number }
  | { kind: "parts"; sets: number[]; pieces: number[]; cost: number }
  | { kind: "sell"; set: number; price: number; fees: number; postage: number };

const action: fc.Arbitrary<Action> = fc.oneof(
  money.map((amount) => ({ kind: "capital" as const, amount })),
  fc.record({ kind: fc.constant("buy" as const), set: setIndex, price: money }),
  fc.uniqueArray(setIndex, { minLength: 1, maxLength: 4 }).chain((sets) =>
    fc.record({
      kind: fc.constant("bundle" as const),
      sets: fc.constant(sets),
      values: fc.array(money, { minLength: sets.length, maxLength: sets.length }),
      price: money,
    }),
  ),
  fc.uniqueArray(setIndex, { minLength: 1, maxLength: 4 }).chain((sets) =>
    fc.record({
      kind: fc.constant("parts" as const),
      sets: fc.constant(sets),
      pieces: fc.array(fc.integer({ min: 0, max: 50 }), { minLength: sets.length, maxLength: sets.length }),
      cost: fc.integer({ min: 0, max: 50_000 }),
    }),
  ),
  fc.record({
    kind: fc.constant("sell" as const),
    set: setIndex,
    price: money,
    fees: money,
    postage: fc.integer({ min: 0, max: 2000 }),
  }),
);

/** Plays the actions, skipping those the business rules would not allow. */
function play(actions: readonly Action[]): { journal: Journal; posted: JournalEntry[] } {
  let journal: Journal = [];
  const bought = new Set<string>();
  const sold = new Set<string>();
  const posted: JournalEntry[] = [];
  const post = (e: JournalEntry) => {
    journal = postEntry(journal, e);
    posted.push(e);
  };
  actions.forEach((a, n) => {
    const id = `e${n}`;
    const date = "2024-06-01";
    const name = (i: number) => SETS[i] ?? "s0";
    switch (a.kind) {
      case "capital":
        post(capitalEntry({ id, date, amount: pence(a.amount) }));
        break;
      case "buy":
        if (bought.has(name(a.set))) return;
        bought.add(name(a.set));
        post(purchaseEntry({ id, date, setId: name(a.set), price: pence(a.price) }));
        break;
      case "bundle": {
        const ids = a.sets.map(name);
        if (ids.some((s) => bought.has(s))) return;
        for (const s of ids) bought.add(s);
        const sets = ids.map((setId, i) => ({ setId, marketValue: pence(a.values[i] ?? 0) }));
        post(bundlePurchaseEntry({ id, date, price: pence(a.price), sets }).entry);
        break;
      }
      case "parts": {
        const ids = a.sets.map(name);
        if (ids.some((s) => !bought.has(s) || sold.has(s))) return;
        post(partsOrderEntry({ id: `${id}o`, date, cost: pence(a.cost) }));
        const sets = ids.map((setId, i) => ({ setId, pieces: a.pieces[i] ?? 0 }));
        post(assignPartsOrderEntry({ id, date, cost: pence(a.cost), sets }).entry);
        break;
      }
      case "sell": {
        const s = name(a.set);
        if (!bought.has(s) || sold.has(s)) return;
        sold.add(s);
        post(
          saleEntry(journal, {
            id,
            date,
            setId: s,
            price: pence(a.price),
            fees: pence(a.fees),
            postage: pence(a.postage),
          }),
        );
        break;
      }
    }
  });
  return { journal, posted };
}

const actions = fc.array(action, { maxLength: 25 });

describe("ledger properties", () => {
  it("every entry balances and every line moves money", () => {
    fc.assert(
      fc.property(actions, (as) => {
        for (const e of play(as).posted) {
          expect(isBalanced(e)).toBe(true);
          for (const l of e.lines) expect(Number.isSafeInteger(l.amount) && l.amount > 0).toBe(true);
        }
      }),
      { numRuns: RUNS },
    );
  });

  it("balances net to zero across accounts, and parts stock ends empty once assigned", () => {
    fc.assert(
      fc.property(actions, (as) => {
        const b = balances(play(as).journal);
        expect(sumPence(ACCOUNTS.map((a) => b[a]))).toBe(0);
        expect(b.partsStock).toBe(0);
      }),
      { numRuns: RUNS },
    );
  });

  it("P&L agrees with the accounts", () => {
    fc.assert(
      fc.property(
        actions,
        fc.array(fc.option(money, { nil: undefined }), { minLength: SETS.length, maxLength: SETS.length }),
        (as, values) => {
          const { journal } = play(as);
          const b = balances(journal);
          const ownedSets: OwnedSet[] = SETS.map((id, i) => {
            const v = values[i];
            const base = {
              id,
              setNumber: id,
              name: id,
              theme: "t",
              bought: "2024-06-01",
              pricePaid: costOfSet(journal, id).purchase,
              stage: "complete" as const,
            };
            return v === undefined ? base : { ...base, value: pence(v) };
          });
          const pnl = profitAndLoss(ownedSets, journal);
          // Total banked profit equals sales − cost of sales − fees, from the ledger.
          expect(pnl.bankedProfit).toBe(bankedProfitFromBalances(b));
          // Held sets' cost is what is left in sets stock; sold sets' cost is the cost of sales.
          const held = pnl.sets.filter((r) => !r.sold);
          const gone = pnl.sets.filter((r) => r.sold);
          expect(sumPence(held.map((r) => r.cost))).toBe(b.setsStock);
          expect(sumPence(gone.map((r) => r.cost))).toBe(b.costOfSales);
          for (const r of gone) expect(r.value).toBe(0);
          for (const r of held) {
            if (r.value !== undefined) expect(r.paperProfit).toBe(r.value - r.cost);
            else expect(r.paperProfit).toBeUndefined();
          }
          // Cash is money in, less what is still held at cost, plus banked profit.
          expect(b.cash).toBe(-b.capital - b.setsStock + pnl.bankedProfit);
        },
      ),
      { numRuns: RUNS },
    );
  });
});

describe("split properties", () => {
  it("sums exactly to the total and each share is within 1p of its exact proportional share", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: Number.MAX_SAFE_INTEGER }),
        fc.array(fc.oneof(fc.integer({ min: 0, max: 10 }), fc.integer({ min: 0, max: Number.MAX_SAFE_INTEGER })), {
          minLength: 1,
          maxLength: 12,
        }),
        (total, weights) => {
          const shares = splitByWeights(pence(total), weights);
          expect(shares).toHaveLength(weights.length);
          expect(shares.reduce((a, s) => a + BigInt(s), 0n)).toBe(BigInt(total));
          const ws = weights.every((w) => w === 0) ? weights.map(() => 1) : weights;
          const sum = ws.reduce((a, w) => a + BigInt(w), 0n);
          shares.forEach((s, i) => {
            // |s − total·w/sum| < 1  ⇔  |s·sum − total·w| < sum, exactly in integers.
            const diff = BigInt(s) * sum - BigInt(total) * BigInt(ws[i] ?? 0);
            expect(diff < sum && -diff < sum).toBe(true);
          });
        },
      ),
      { numRuns: 300 },
    );
  });
});
