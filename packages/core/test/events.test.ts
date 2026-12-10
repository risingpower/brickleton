import { describe, expect, it } from "vitest";
import { accept, type Model, reject, Store } from "../src/events/store.ts";

// A counter that only goes up, to test the machinery on its own.
type Event = { readonly type: "added"; readonly n: number };
const counter: Model<number, number, Event> = {
  initial: 0,
  decide: (_state, n) => (n > 0 ? accept({ type: "added", n }) : reject("only positive numbers")),
  evolve: (state, event) => state + event.n,
};

describe("Store", () => {
  it("logs accepted events with a sequence number and the caller's time, and folds them in", () => {
    const store = new Store(counter);
    const result = store.propose(5, "2026-10-27T01:00:00Z");
    expect(result).toEqual({ ok: true, events: [{ type: "added", n: 5, seq: 1, at: "2026-10-27T01:00:00Z" }] });
    expect(store.state).toBe(5);
    expect(store.seq).toBe(1);
  });

  it("logs nothing for a rejected proposal", () => {
    const store = new Store(counter);
    expect(store.propose(-1, "2026-10-27T01:00:00Z")).toEqual({ ok: false, reason: "only positive numbers" });
    expect(store.seq).toBe(0);
    expect(store.events).toEqual([]);
  });

  it("refuses a time that is not ISO 8601", () => {
    expect(() => new Store(counter).propose(1, "yesterday")).toThrow(RangeError);
  });

  it("snapshots every N events and loads from the snapshot plus the events after it", () => {
    const store = new Store(counter, { snapshotEvery: 3 });
    for (let n = 1; n <= 7; n++) store.propose(n, "2026-10-27T01:00:00Z");
    const save = store.save();
    expect(save.snapshot).toEqual({ seq: 6, state: 21 });
    expect(save.events.map((e) => e.seq)).toEqual([7]);
    const loaded = new Store(counter, { snapshotEvery: 3 }, save);
    expect(loaded.state).toBe(28);
    expect(loaded.seq).toBe(7);
  });

  it("refuses a save whose log has a gap", () => {
    const save = new Store(counter).save();
    const broken = { ...save, events: [{ type: "added" as const, n: 1, seq: 2, at: "2026-10-27T01:00:00Z" }] };
    expect(() => new Store(counter, {}, broken)).toThrow(/gap/);
  });

  it("tells subscribers about each accepted proposal", () => {
    const store = new Store(counter);
    const seen: number[] = [];
    const stop = store.subscribe((_events, state) => seen.push(state));
    store.propose(2, "2026-10-27T01:00:00Z");
    store.propose(-2, "2026-10-27T01:00:00Z");
    stop();
    store.propose(3, "2026-10-27T01:00:00Z");
    expect(seen).toEqual([2]);
  });
});
