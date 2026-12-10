import { describe, expect, it } from "vitest";
import {
  assignPartsOrderEntry,
  balances,
  bankedProfitFromBalances,
  bundlePurchaseEntry,
  capitalEntry,
  formatPence,
  goalJar,
  isIsoDate,
  type Journal,
  type OwnedSet,
  partsOrderEntry,
  pence,
  postEntry,
  profitAndLoss,
  purchaseEntry,
  reconcile,
  saleEntry,
  splitByWeights,
} from "../src/portfolio/index.ts";

const p = pence;

describe("pence", () => {
  it.each([0.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53])("rejects %s", (n) => {
    expect(() => pence(n)).toThrow(RangeError);
  });

  it("formats for display", () => {
    expect(formatPence(p(1234))).toBe("£12.34");
    expect(formatPence(p(-5))).toBe("-£0.05");
  });
});

describe("isIsoDate", () => {
  it.each([
    ["2024-02-29", true],
    ["2023-02-29", false],
    ["1900-02-29", false],
    ["2000-02-29", true],
    ["2024-13-01", false],
    ["2024-1-01", false],
  ])("%s → %s", (s, ok) => {
    expect(isIsoDate(s)).toBe(ok);
  });
});

describe("splitByWeights", () => {
  it("gives leftover pence to the largest remainders", () => {
    // 100 by 1:1:1 → 33.33 each; one leftover penny goes to the first (ties by order).
    expect(splitByWeights(p(100), [1, 1, 1])).toEqual([34, 33, 33]);
    // 10 by 1:2:3 → 1.67, 3.33, 5 → floors 1, 3, 5; leftover 1 goes to the largest remainder (index 0).
    expect(splitByWeights(p(10), [1, 2, 3])).toEqual([2, 3, 5]);
  });

  it("splits equally when every weight is zero, and gives a zero weight nothing otherwise", () => {
    expect(splitByWeights(p(5), [0, 0])).toEqual([3, 2]);
    expect(splitByWeights(p(5), [0, 7])).toEqual([0, 5]);
  });

  it("rejects negative totals and bad weights", () => {
    expect(() => splitByWeights(p(-1), [1])).toThrow();
    expect(() => splitByWeights(p(1), [0.5])).toThrow();
    expect(() => splitByWeights(p(1), [])).toThrow();
  });
});

describe("a worked year", () => {
  let journal: Journal = [];
  const post = (e: Parameters<typeof postEntry>[1]) => {
    journal = postEntry(journal, e);
  };
  post(capitalEntry({ id: "e0", date: "2024-01-01", amount: p(20000) }));
  post(purchaseEntry({ id: "e1", date: "2024-01-02", setId: "a", price: p(4999) }));
  const bundle = bundlePurchaseEntry({
    id: "e2",
    date: "2024-01-03",
    price: p(10000),
    sets: [
      { setId: "b", marketValue: p(6000) },
      { setId: "c", marketValue: p(3000) },
      { setId: "d", marketValue: p(3000) },
    ],
  });
  post(bundle.entry);
  post(partsOrderEntry({ id: "e3", date: "2024-02-01", cost: p(700) }));
  const parts = assignPartsOrderEntry({
    id: "e4",
    date: "2024-02-05",
    cost: p(700),
    sets: [
      { setId: "a", pieces: 2 },
      { setId: "b", pieces: 1 },
    ],
  });
  post(parts.entry);
  post(
    saleEntry(journal, { id: "e5", date: "2024-03-01", setId: "a", price: p(9000), fees: p(1170), postage: p(400) }),
  );

  const sets: OwnedSet[] = [
    {
      id: "a",
      setNumber: "1-1",
      name: "A",
      theme: "T",
      bought: "2024-01-02",
      pricePaid: p(4999),
      stage: "sold",
      value: p(9500),
      sale: { date: "2024-03-01", price: p(9000), fees: p(1170), postage: p(400) },
    },
    {
      id: "b",
      setNumber: "2-1",
      name: "B",
      theme: "T",
      bought: "2024-01-03",
      pricePaid: p(5000),
      stage: "complete",
      value: p(7000),
    },
    { id: "c", setNumber: "3-1", name: "C", theme: "T", bought: "2024-01-03", pricePaid: p(2500), stage: "unchecked" },
    {
      id: "d",
      setNumber: "4-1",
      name: "D",
      theme: "T",
      bought: "2024-01-03",
      pricePaid: p(2500),
      stage: "listed",
      value: p(2000),
    },
  ];

  it("splits the bundle by market value and the parts by pieces", () => {
    expect(bundle.allocations.map((a) => a.amount)).toEqual([5000, 2500, 2500]);
    // 700 by 2:1 → 466.67, 233.33 → 467, 233.
    expect(parts.allocations.map((a) => a.amount)).toEqual([467, 233]);
  });

  it("works out P&L, with the sold set worth zero", () => {
    const pnl = profitAndLoss(sets, journal);
    const a = pnl.sets[0];
    expect(a).toMatchObject({
      sold: true,
      purchaseCost: 4999,
      partsCost: 467,
      cost: 5466,
      value: 0,
      salePrice: 9000,
      saleFees: 1570,
    });
    // 9000 − 5466 − 1570.
    expect(a?.bankedProfit).toBe(1964);
    expect(pnl.bankedProfit).toBe(1964);
    // b: 7000 − 5233; d: 2000 − 2500; c unknown.
    expect(pnl.paperProfit).toBe(1767 - 500);
    expect(pnl.portfolioValue).toBe(9000);
    expect(pnl.unvaluedSets).toBe(1);
    expect(bankedProfitFromBalances(balances(journal))).toBe(1964);
  });

  it("keeps the books balanced", () => {
    const b = balances(journal);
    expect(b).toEqual({
      capital: -20000,
      cash: 20000 - 4999 - 10000 - 700 + 9000 - 1570,
      setsStock: 5000 + 233 + 2500 + 2500,
      partsStock: 0,
      sales: -9000,
      costOfSales: 5466,
      fees: 1570,
    });
  });

  it("reconciles the set records with the ledger, and names any difference", () => {
    expect(reconcile(sets, journal)).toEqual([]);
    const wrong = sets.map((s) => (s.id === "b" ? { ...s, pricePaid: p(5001), stage: "sold" as const } : s));
    expect(reconcile(wrong, journal)).toEqual([
      "b: price paid 5001, ledger 5000",
      "b: stage sold, ledger not sold",
      "b: a sale record must be present exactly when the stage is sold",
    ]);
  });

  it("rejects selling twice, selling what was never bought, and adding cost to a sold set", () => {
    expect(() =>
      saleEntry(journal, { id: "x", date: "2024-04-01", setId: "a", price: p(1), fees: p(0), postage: p(0) }),
    ).toThrow(/already sold/);
    expect(() =>
      saleEntry(journal, { id: "x", date: "2024-04-01", setId: "z", price: p(1), fees: p(0), postage: p(0) }),
    ).toThrow(/never bought/);
    const late = assignPartsOrderEntry({ id: "x", date: "2024-04-01", cost: p(10), sets: [{ setId: "a", pieces: 1 }] });
    expect(() => postEntry(journal, late.entry)).toThrow(/already sold/);
  });
});

describe("postEntry", () => {
  it("rejects an unbalanced entry, a duplicate id and a bad date", () => {
    const ok = capitalEntry({ id: "e", date: "2024-01-01", amount: p(5) });
    const journal = postEntry([], ok);
    expect(() => postEntry(journal, ok)).toThrow(/duplicate/);
    expect(() => postEntry([], { ...ok, id: "u", lines: [{ account: "cash", side: "debit", amount: p(5) }] })).toThrow(
      /do not equal/,
    );
    expect(() => postEntry([], { ...ok, id: "d", date: "2024-02-30" })).toThrow(/date/);
  });

  it("records a free set as bought and a 0p sale as sold", () => {
    let j = postEntry([], purchaseEntry({ id: "1", date: "2024-01-01", setId: "s", price: p(0) }));
    j = postEntry(j, saleEntry(j, { id: "2", date: "2024-01-02", setId: "s", price: p(0), fees: p(0), postage: p(0) }));
    expect(() =>
      saleEntry(j, { id: "3", date: "2024-01-03", setId: "s", price: p(0), fees: p(0), postage: p(0) }),
    ).toThrow(/already sold/);
  });
});

describe("goalJar", () => {
  const goal = { name: "Fire Station", price: p(10000) };

  it("puts the share of banked profit in the jar, rounded down", () => {
    // 75% of 1999 = 1499.25 → 1499 studs.
    expect(goalJar({ bankedProfit: p(1999), shareBasisPoints: 7500, goal })).toEqual({
      goal,
      studs: 1499,
      needed: 8501,
      full: false,
      percent: 14,
    });
  });

  it("holds nothing for a loss, takes off what was spent, and caps at full", () => {
    expect(goalJar({ bankedProfit: p(-500), shareBasisPoints: 7500, goal }).studs).toBe(0);
    expect(goalJar({ bankedProfit: p(1000), shareBasisPoints: 7500, goal, spent: p(1000) }).studs).toBe(0);
    expect(goalJar({ bankedProfit: p(20000), shareBasisPoints: 7500, goal })).toMatchObject({
      studs: 15000,
      needed: 0,
      full: true,
      percent: 100,
    });
  });

  it("rejects a share outside 0 to 100%", () => {
    expect(() => goalJar({ bankedProfit: p(1), shareBasisPoints: 10001, goal })).toThrow(RangeError);
    expect(() => goalJar({ bankedProfit: p(1), shareBasisPoints: 75.5, goal })).toThrow(RangeError);
  });
});
