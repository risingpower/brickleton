import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { replay, Store } from "../src/events/store.ts";
import {
  ACCOUNTS,
  balances,
  formatPence,
  goalJar,
  isBalanced,
  type Pence,
  parsePounds,
  profitAndLoss,
  reconcile,
  type TreasuryCommand,
  type TreasuryEvent,
  type TreasuryState,
  treasuryModel,
} from "../src/portfolio/index.ts";
import { worldModel } from "../src/world.ts";

const AT = "2026-10-27T03:00:00Z";
const p = (n: number) => n as Pence;
const set = (setNumber: string, value?: number) => ({
  setNumber,
  name: `Set ${setNumber}`,
  theme: "City",
  ...(value === undefined ? {} : { value: p(value) }),
});

const bundled = (setNumber: string, value: number) => ({ ...set(setNumber), value: p(value) });

type Treasury = Store<TreasuryState, TreasuryCommand, TreasuryEvent>;

function must(store: Treasury, command: TreasuryCommand): void {
  const result = store.propose(command, AT);
  if (!result.ok) throw new Error(result.reason);
}

describe("treasury", () => {
  it("buys, splits a bundle by value, splits a parts order by pieces, sells, and banks the profit", () => {
    const store: Treasury = new Store(treasuryModel);
    must(store, { kind: "add-money", date: "2026-10-01", amount: p(100_000) });
    must(store, { kind: "buy-set", date: "2026-10-02", price: p(2500), set: set("60009", 4000) });
    must(store, {
      kind: "buy-bundle",
      date: "2026-10-03",
      price: p(6000),
      sets: [bundled("60010", 3000), bundled("60011", 1000)],
    });
    must(store, {
      kind: "order-parts",
      date: "2026-10-04",
      cost: p(300),
      needs: [
        { set: "s0", pieces: 3 },
        { set: "s1", pieces: 1 },
      ],
    });
    must(store, { kind: "sell", set: "s0", date: "2026-10-20", price: p(6000), fees: p(500), postage: p(300) });
    const state = store.state;
    expect(state.order.map((id) => state.sets[id]?.pricePaid)).toEqual([2500, 4500, 1500]);
    const sets = state.order.map((id) => state.sets[id]).filter((s) => s !== undefined);
    const pnl = profitAndLoss(sets, state.journal);
    // 6000 − (2500 + 225 of the parts) − (500 + 300) = 2475.
    expect(pnl.bankedProfit).toBe(2475);
    expect(pnl.sets.find((r) => r.setId === "s0")?.value).toBe(0);
    expect(reconcile(sets, state.journal)).toEqual([]);
    expect(
      goalJar({
        bankedProfit: pnl.bankedProfit,
        shareBasisPoints: 7500,
        goal: { name: "Fire station", price: p(5000) },
      }).studs,
    ).toBe(1856);
  });

  it("records missing pieces, which checks the set, and sends a loose find to the set it completes", () => {
    const store: Treasury = new Store(treasuryModel);
    must(store, { kind: "buy-set", date: "2026-10-02", price: p(1000), set: set("1") });
    must(store, { kind: "buy-set", date: "2026-10-03", price: p(1000), set: set("2") });
    must(store, {
      kind: "set-missing",
      set: "s0",
      lines: [
        { part: "3001", colour: 4, quantity: 2 },
        { part: "3020", colour: 0, quantity: 1 },
      ],
    });
    must(store, { kind: "set-missing", set: "s1", lines: [{ part: " 3001 ", colour: 4, quantity: 1 }] });
    expect(store.state.sets["s0"]?.stage).toBe("missing");
    // s1 needs only this one piece, so it gets it and is complete.
    must(store, { kind: "found-loose", part: "3001", colour: 4, quantity: 1 });
    expect(store.state.missing["s1"]).toBeUndefined();
    expect(store.state.sets["s1"]?.stage).toBe("complete");
    expect(store.state.missing["s0"]?.map((l) => l.quantity)).toEqual([2, 1]);
    expect(store.propose({ kind: "found-loose", part: "9999", colour: 1, quantity: 1 }, AT)).toEqual({
      ok: false,
      reason: "no set is missing that piece",
    });
    expect(
      store.propose({ kind: "set-missing", set: "s0", lines: [{ part: "3001", colour: 4, quantity: 0 }] }, AT).ok,
    ).toBe(false);
    // Nothing missing after all: checked and complete.
    must(store, { kind: "set-missing", set: "s0", lines: [] });
    expect(store.state.sets["s0"]?.stage).toBe("complete");
  });

  it("rejects selling twice, floats, a set it doesn't know, and a one-set bundle", () => {
    const store: Treasury = new Store(treasuryModel);
    must(store, { kind: "buy-set", date: "2026-10-02", price: p(2500), set: set("60009") });
    must(store, { kind: "sell", set: "s0", date: "2026-10-20", price: p(3000), fees: p(0), postage: p(0) });
    const tries: TreasuryCommand[] = [
      { kind: "sell", set: "s0", date: "2026-10-21", price: p(3000), fees: p(0), postage: p(0) },
      { kind: "buy-set", date: "2026-10-02", price: 12.5 as Pence, set: set("60010") },
      { kind: "set-stage", set: "s9", stage: "complete" },
      { kind: "buy-bundle", date: "2026-10-02", price: p(100), sets: [bundled("60010", 1)] },
      { kind: "buy-set", date: "2026-13-02", price: p(1), set: set("60010") },
      { kind: "set-stage", set: "constructor", stage: "complete" },
      { kind: "set-value", set: "toString", value: p(1) },
      { kind: "buy-bundle", date: "2026-10-02", price: p(100), sets: [set("1") as never, bundled("2", 5)] },
    ];
    for (const command of tries) expect(store.propose(command, AT).ok).toBe(false);
  });

  it("buys a set and brings its builds to town as one change, or not at all", () => {
    const store = new Store(worldModel);
    store.propose({ to: "town", command: { kind: "found", width: 1, depth: 1 } }, AT);
    const build = (id: string) => ({ id, name: id, footprint: { width: 4, depth: 4 }, set: "s0", model: "b1m3" });
    const arrive = {
      to: "all" as const,
      commands: [
        {
          to: "treasury" as const,
          command: { kind: "buy-set" as const, date: "2026-10-02", price: p(2499), set: set("60009") },
        },
        { to: "town" as const, command: { kind: "add-build" as const, build: build("s0-b1m3") } },
      ],
    };
    expect(store.propose(arrive, AT).ok).toBe(true);
    expect(store.state.treasury.order).toEqual(["s0"]);
    expect(Object.keys(store.state.town.builds)).toEqual(["s0-b1m3"]);
    // The same build again is rejected, so the purchase in the same command is not made either.
    const before = store.state;
    expect(store.propose(arrive, AT)).toEqual({ ok: false, reason: 'build "s0-b1m3" is already in town' });
    expect(store.state).toBe(before);
  });

  it("joins the town and the treasury in one world log", () => {
    const store = new Store(worldModel);
    expect(store.propose({ to: "town", command: { kind: "found", width: 1, depth: 1 } }, AT).ok).toBe(true);
    expect(
      store.propose(
        { to: "treasury", command: { kind: "buy-set", date: "2026-10-02", price: p(1), set: set("1") } },
        AT,
      ).ok,
    ).toBe(true);
    expect(store.state.town.plates.width).toBe(1);
    expect(store.state.treasury.order).toEqual(["s0"]);
    expect(replay(worldModel, JSON.parse(JSON.stringify(store.save())))).toEqual(store.state);
  });
});

const money = fc.integer({ min: 0, max: 50_000 }).map(p);
const date = fc.constantFrom("2026-10-01", "2026-10-15", "2026-11-01");
const setRef = fc.constantFrom("s0", "s1", "s2", "s3", "s4", "s5");
const command: fc.Arbitrary<TreasuryCommand> = fc.oneof(
  fc.record({ kind: fc.constant("add-money" as const), date, amount: money }),
  fc.record({
    kind: fc.constant("buy-set" as const),
    date,
    price: money,
    set: fc.record({ setNumber: fc.constantFrom("60009", "6000"), name: fc.constant("A"), theme: fc.constant("City") }),
  }),
  fc.record({
    kind: fc.constant("buy-bundle" as const),
    date,
    price: money,
    sets: fc.array(
      fc.record({ setNumber: fc.constant("1"), name: fc.constant("B"), theme: fc.constant("City"), value: money }),
      { minLength: 2, maxLength: 4 },
    ),
  }),
  fc.record({
    kind: fc.constant("order-parts" as const),
    date,
    cost: money,
    needs: fc.array(fc.record({ set: setRef, pieces: fc.integer({ min: 0, max: 30 }) }), {
      minLength: 1,
      maxLength: 3,
    }),
  }),
  fc.record({ kind: fc.constant("set-value" as const), set: setRef, value: fc.option(money, { nil: null }) }),
  fc.record({ kind: fc.constant("sell" as const), set: setRef, date, price: money, fees: money, postage: money }),
);

describe("treasury properties", () => {
  it("generates runs that really buy, order parts and sell (so the property below bites)", () => {
    const runs = fc.sample(fc.array(command, { minLength: 5, maxLength: 40 }), { numRuns: 200, seed: 1 }).map((cs) => {
      const store = new Store(treasuryModel);
      for (const c of cs) store.propose(c, AT);
      const kinds = new Set(store.state.journal.map((e) => e.kind));
      return kinds.has("sale") && kinds.has("assignParts");
    });
    expect(runs.filter(Boolean).length).toBeGreaterThan(40);
  });

  it("keeps every entry balanced, the books at zero, the records reconciled, and saves exact", () => {
    fc.assert(
      fc.property(
        fc.array(command, { minLength: 5, maxLength: 40 }),
        fc.integer({ min: 1, max: 9 }),
        (commands, every) => {
          const store = new Store(treasuryModel, { snapshotEvery: every });
          for (const c of commands) store.propose(c, AT);
          const state = store.state;
          expect(state.journal.every(isBalanced)).toBe(true);
          const b = balances(state.journal);
          expect(ACCOUNTS.reduce((sum, a) => sum + b[a], 0)).toBe(0);
          const sets = state.order.map((id) => state.sets[id]).filter((s) => s !== undefined);
          expect(reconcile(sets, state.journal)).toEqual([]);
          expect(replay(treasuryModel, JSON.parse(JSON.stringify(store.save())))).toEqual(state);
        },
      ),
      { numRuns: 150 },
    );
  });
});

describe("parsePounds", () => {
  it("reads typed money as whole pence", () => {
    const cases: [string, number | undefined][] = [
      ["12", 1200],
      ["12.3", 1230],
      ["12.34", 1234],
      ["£1,234.50", 123450],
      [" -£2 ", -200],
      [".5", 50],
      ["0.07", 7],
      ["12.345", undefined],
      ["1,23", undefined],
      ["abc", undefined],
      ["", undefined],
      ["£", undefined],
    ];
    for (const [text, expected] of cases) expect(parsePounds(text), text).toBe(expected);
  });

  it("round-trips every amount through formatPence", () => {
    fc.assert(
      fc.property(fc.integer({ min: -1e12, max: 1e12 }), (n) => {
        expect(parsePounds(formatPence(p(n)))).toBe(n);
      }),
    );
  });
});
