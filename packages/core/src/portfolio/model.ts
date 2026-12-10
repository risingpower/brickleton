// The treasurer as an event-sourced model: commands become events that each carry the
// finished journal entry, so replaying a save never re-runs a split or a rounding.

import { own } from "../events/own.ts";
import { accept, type Decision, type Model, reject } from "../events/store.ts";
import { assignLooseFind } from "../orders/loose-bin.ts";
import { checkLine } from "../orders/merge.ts";
import type { MissingLine } from "../orders/types.ts";
import {
  assignPartsOrderEntry,
  bundlePurchaseEntry,
  capitalEntry,
  partsOrderEntry,
  purchaseEntry,
  saleEntry,
} from "./entries.ts";
import type { Goal } from "./jar.ts";
import { type Journal, type JournalEntry, postEntry } from "./ledger.ts";
import { isPence, type Pence } from "./money.ts";
import { type IsoDate, isIsoDate, type OwnedSet, type Stage } from "./types.ts";

export interface TreasuryState {
  readonly sets: Readonly<Record<string, OwnedSet>>;
  /** In the order they were bought. */
  readonly order: readonly string[];
  readonly journal: Journal;
  readonly goal?: Goal;
  /** Share of banked profit that fills the goal jar, in basis points (7500 = 75%). */
  readonly jarShare: number;
  /** Studs already spent from the jar on earlier goals. */
  readonly jarSpent: Pence;
  /** Pieces each held set is missing, by set copy ID (absent: none recorded). */
  readonly missing: Readonly<Record<string, readonly MissingLine[]>>;
  /** Counters for set copy IDs ("s0", "s1"…) and entry IDs ("e0"…). */
  readonly nextSet: number;
  readonly nextEntry: number;
}

/** A set as it is bought: what it is, and its market value if known. */
export interface SetDetails {
  readonly setNumber: string;
  readonly name: string;
  readonly theme: string;
  readonly value?: Pence;
}

export type TreasuryCommand =
  | { readonly kind: "add-money"; readonly date: IsoDate; readonly amount: Pence }
  | { readonly kind: "buy-set"; readonly date: IsoDate; readonly price: Pence; readonly set: SetDetails }
  | {
      readonly kind: "buy-bundle";
      readonly date: IsoDate;
      readonly price: Pence;
      /** Each set's market value splits the price; every set in a bundle needs one. */
      readonly sets: readonly (SetDetails & { readonly value: Pence })[];
    }
  | {
      readonly kind: "order-parts";
      readonly date: IsoDate;
      /** The order's cost, postage included. */
      readonly cost: Pence;
      /** The pieces each set needed from this order; the cost is split by them. */
      readonly needs: readonly { readonly set: string; readonly pieces: number }[];
    }
  | { readonly kind: "set-stage"; readonly set: string; readonly stage: Exclude<Stage, "sold"> }
  | {
      readonly kind: "set-value";
      readonly set: string;
      readonly value: Pence | null;
      /** The day the value is for, and where it came from (default manual). */
      readonly on?: IsoDate;
      readonly source?: "manual" | "brickeconomy";
    }
  | {
      readonly kind: "sell";
      readonly set: string;
      readonly date: IsoDate;
      readonly price: Pence;
      readonly fees: Pence;
      readonly postage: Pence;
    }
  | { readonly kind: "set-goal"; readonly goal: Goal; readonly jarShare: number }
  /** The pieces a set is missing, replacing what was recorded. Checking a set moves its stage. */
  | { readonly kind: "set-missing"; readonly set: string; readonly lines: readonly MissingLine[] }
  /** Pieces found in the loose bin: each goes to the set it brings closest to complete. */
  | { readonly kind: "found-loose"; readonly part: string; readonly colour: number; readonly quantity: number };

export type TreasuryEvent =
  | { readonly type: "treasury.money-added"; readonly entry: JournalEntry }
  | { readonly type: "treasury.sets-bought"; readonly sets: readonly OwnedSet[]; readonly entry: JournalEntry }
  | { readonly type: "treasury.parts-ordered"; readonly entries: readonly JournalEntry[] }
  | { readonly type: "treasury.stage-set"; readonly set: string; readonly stage: Stage }
  | {
      readonly type: "treasury.value-set";
      readonly set: string;
      readonly value: Pence | null;
      readonly on?: IsoDate;
      readonly source?: "manual" | "brickeconomy";
    }
  | { readonly type: "treasury.sold"; readonly set: OwnedSet; readonly entry: JournalEntry }
  | { readonly type: "treasury.goal-set"; readonly goal: Goal; readonly jarShare: number }
  | { readonly type: "treasury.missing-set"; readonly set: string; readonly lines: readonly MissingLine[] };

export const EMPTY_TREASURY: TreasuryState = {
  sets: {},
  order: [],
  journal: [],
  jarShare: 7500,
  jarSpent: 0 as Pence,
  missing: {},
  nextSet: 0,
  nextEntry: 0,
};

const setId = (n: number): string => `s${n.toString(36)}`;
const entryId = (n: number): string => `e${n.toString(36)}`;

function moneyProblem(...amounts: unknown[]): string | undefined {
  return amounts.every((a) => isPence(a) && a >= 0) ? undefined : "amounts are whole, non-negative pence";
}

function detailsProblem(set: SetDetails): string | undefined {
  if (!/^\d+(-\d+)?$/.test(set.setNumber)) return `"${set.setNumber}" is not a set number`;
  if (set.name.trim() === "") return "a set needs a name";
  if (set.value !== undefined && moneyProblem(set.value)) return "a value is whole, non-negative pence";
  return undefined;
}

/** Posts entries to a copy of the journal, so a bad entry is a rejection, never a broken save. */
function trial(journal: Journal, entries: readonly JournalEntry[]): string | undefined {
  try {
    let j = journal;
    for (const e of entries) j = postEntry(j, e);
    return undefined;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

function owned(details: SetDetails, id: string, date: IsoDate, pricePaid: Pence): OwnedSet {
  return {
    id,
    setNumber: /-\d+$/.test(details.setNumber) ? details.setNumber : `${details.setNumber}-1`,
    name: details.name.trim(),
    theme: details.theme.trim(),
    bought: date,
    pricePaid,
    stage: "unchecked",
    ...(details.value === undefined ? {} : { value: details.value }),
  };
}

function decide(state: TreasuryState, command: TreasuryCommand): Decision<TreasuryEvent> {
  const id = entryId(state.nextEntry);
  switch (command.kind) {
    case "add-money": {
      if (!isIsoDate(command.date)) return reject("dates are YYYY-MM-DD");
      const bad = moneyProblem(command.amount);
      if (bad) return reject(bad);
      if (command.amount === 0) return reject("nothing to add");
      const entry = capitalEntry({ id, date: command.date, amount: command.amount });
      return accept({ type: "treasury.money-added", entry });
    }
    case "buy-set": {
      if (!isIsoDate(command.date)) return reject("dates are YYYY-MM-DD");
      const bad = moneyProblem(command.price) ?? detailsProblem(command.set);
      if (bad) return reject(bad);
      const set = setId(state.nextSet);
      const entry = purchaseEntry({ id, date: command.date, setId: set, price: command.price });
      const why = trial(state.journal, [entry]);
      if (why) return reject(why);
      return accept({
        type: "treasury.sets-bought",
        sets: [owned(command.set, set, command.date, command.price)],
        entry,
      });
    }
    case "buy-bundle": {
      if (!isIsoDate(command.date)) return reject("dates are YYYY-MM-DD");
      if (command.sets.length < 2) return reject("a bundle is two or more sets");
      if (command.sets.some((s) => s.value === undefined))
        return reject("every set in a bundle needs its market value");
      const bad = moneyProblem(command.price) ?? command.sets.map(detailsProblem).find((p) => p !== undefined);
      if (bad) return reject(bad);
      const ids = command.sets.map((_, i) => setId(state.nextSet + i));
      const { entry, allocations } = bundlePurchaseEntry({
        id,
        date: command.date,
        price: command.price,
        sets: command.sets.map((s, i) => ({ setId: ids[i] ?? "", marketValue: s.value })),
      });
      const why = trial(state.journal, [entry]);
      if (why) return reject(why);
      const sets = command.sets.map((s, i) =>
        owned(s, ids[i] ?? "", command.date, allocations[i]?.amount ?? (0 as Pence)),
      );
      return accept({ type: "treasury.sets-bought", sets, entry });
    }
    case "order-parts": {
      if (!isIsoDate(command.date)) return reject("dates are YYYY-MM-DD");
      const bad = moneyProblem(command.cost);
      if (bad) return reject(bad);
      if (command.needs.length === 0) return reject("a parts order is for at least one set");
      for (const need of command.needs) {
        const set = own(state.sets, need.set);
        if (set === undefined) return reject(`no set "${need.set}"`);
        if (set.stage === "sold") return reject(`${set.name} is sold`);
        if (!Number.isSafeInteger(need.pieces) || need.pieces < 0) return reject("pieces are whole numbers");
      }
      const order = partsOrderEntry({ id, date: command.date, cost: command.cost });
      const { entry: assigned } = assignPartsOrderEntry({
        id: entryId(state.nextEntry + 1),
        date: command.date,
        cost: command.cost,
        sets: command.needs.map((n) => ({ setId: n.set, pieces: n.pieces })),
      });
      const why = trial(state.journal, [order, assigned]);
      if (why) return reject(why);
      return accept({ type: "treasury.parts-ordered", entries: [order, assigned] });
    }
    case "set-stage": {
      const set = own(state.sets, command.set);
      if (set === undefined) return reject(`no set "${command.set}"`);
      if (set.stage === "sold") return reject(`${set.name} is sold`);
      if (!["unchecked", "missing", "complete", "listed"].includes(command.stage)) return reject("not a stage");
      if (set.stage === command.stage) return reject(`already ${command.stage}`);
      return accept({ type: "treasury.stage-set", set: set.id, stage: command.stage });
    }
    case "set-value": {
      const set = own(state.sets, command.set);
      if (set === undefined) return reject(`no set "${command.set}"`);
      if (command.value !== null && moneyProblem(command.value)) return reject("a value is whole, non-negative pence");
      if (command.on !== undefined && !isIsoDate(command.on)) return reject("dates are YYYY-MM-DD");
      if (set.stage === "sold") return reject(`${set.name} is sold: it is worth nothing in the portfolio now`);
      return accept({
        type: "treasury.value-set",
        set: set.id,
        value: command.value,
        ...(command.on === undefined ? {} : { on: command.on }),
        ...(command.source === undefined ? {} : { source: command.source }),
      });
    }
    case "sell": {
      const set = own(state.sets, command.set);
      if (set === undefined) return reject(`no set "${command.set}"`);
      if (!isIsoDate(command.date)) return reject("dates are YYYY-MM-DD");
      const bad = moneyProblem(command.price, command.fees, command.postage);
      if (bad) return reject(bad);
      let entry: JournalEntry;
      try {
        entry = saleEntry(state.journal, {
          id,
          date: command.date,
          setId: set.id,
          price: command.price,
          fees: command.fees,
          postage: command.postage,
        });
      } catch (error) {
        return reject(error instanceof Error ? error.message : String(error));
      }
      const why = trial(state.journal, [entry]);
      if (why) return reject(why);
      const { value: _value, valuedOn: _on, valueSource: _source, ...rest } = set;
      const sold: OwnedSet = {
        ...rest,
        stage: "sold",
        sale: { date: command.date, price: command.price, fees: command.fees, postage: command.postage },
      };
      return accept({ type: "treasury.sold", set: sold, entry });
    }
    case "set-missing": {
      const set = own(state.sets, command.set);
      if (set === undefined) return reject(`no set "${command.set}"`);
      if (set.stage === "sold") return reject(`${set.name} is sold`);
      try {
        command.lines.forEach((line, i) => {
          checkLine(line, `line ${i + 1}`);
        });
      } catch (error) {
        return reject(error instanceof Error ? error.message : String(error));
      }
      const lines = command.lines.map((l) => ({ ...l, part: l.part.trim() }));
      const events: TreasuryEvent[] = [{ type: "treasury.missing-set", set: set.id, lines }];
      // Recording what is missing means the set has been checked: missing pieces, or complete.
      const stage = lines.length > 0 ? "missing" : "complete";
      if ((set.stage === "unchecked" || set.stage === "missing" || set.stage === "complete") && set.stage !== stage) {
        events.push({ type: "treasury.stage-set", set: set.id, stage });
      }
      return accept(...events);
    }
    case "found-loose": {
      const held = state.order.filter(
        (id) => own(state.sets, id)?.stage !== "sold" && (state.missing[id]?.length ?? 0) > 0,
      );
      let result: ReturnType<typeof assignLooseFind>;
      try {
        result = assignLooseFind(
          held.map((id) => ({ setId: id, lines: state.missing[id] ?? [] })),
          { part: command.part, colour: command.colour, quantity: command.quantity },
        );
      } catch (error) {
        return reject(error instanceof Error ? error.message : String(error));
      }
      if (result.assigned.length === 0) return reject("no set is missing that piece");
      const events: TreasuryEvent[] = [];
      for (const share of result.assigned) {
        const lines = result.sets.find((s) => s.setId === share.setId)?.lines ?? [];
        events.push({ type: "treasury.missing-set", set: share.setId, lines });
        if (lines.length === 0 && own(state.sets, share.setId)?.stage === "missing") {
          events.push({ type: "treasury.stage-set", set: share.setId, stage: "complete" });
        }
      }
      return accept(...events);
    }
    case "set-goal": {
      if (command.goal.name.trim() === "") return reject("a goal needs a name");
      if (moneyProblem(command.goal.price)) return reject("a goal's price is whole, non-negative pence");
      if (!Number.isSafeInteger(command.jarShare) || command.jarShare < 0 || command.jarShare > 10_000) {
        return reject("the jar's share is 0 to 10000 basis points");
      }
      return accept({ type: "treasury.goal-set", goal: command.goal, jarShare: command.jarShare });
    }
  }
}

function evolve(state: TreasuryState, event: TreasuryEvent): TreasuryState {
  switch (event.type) {
    case "treasury.money-added":
      return { ...state, journal: postEntry(state.journal, event.entry), nextEntry: state.nextEntry + 1 };
    case "treasury.sets-bought": {
      const sets = { ...state.sets };
      for (const s of event.sets) sets[s.id] = s;
      return {
        ...state,
        sets,
        order: [...state.order, ...event.sets.map((s) => s.id)],
        journal: postEntry(state.journal, event.entry),
        nextSet: state.nextSet + event.sets.length,
        nextEntry: state.nextEntry + 1,
      };
    }
    case "treasury.parts-ordered": {
      let journal = state.journal;
      for (const e of event.entries) journal = postEntry(journal, e);
      return { ...state, journal, nextEntry: state.nextEntry + event.entries.length };
    }
    case "treasury.stage-set": {
      const set = own(state.sets, event.set);
      return set === undefined
        ? state
        : { ...state, sets: { ...state.sets, [set.id]: { ...set, stage: event.stage } } };
    }
    case "treasury.value-set": {
      const set = own(state.sets, event.set);
      if (set === undefined) return state;
      const { value: _old, valuedOn: _on, valueSource: _source, ...rest } = set;
      const next: OwnedSet =
        event.value === null
          ? rest
          : {
              ...rest,
              value: event.value,
              ...(event.on === undefined ? {} : { valuedOn: event.on }),
              valueSource: event.source ?? "manual",
            };
      return { ...state, sets: { ...state.sets, [set.id]: next } };
    }
    case "treasury.sold":
      return {
        ...state,
        sets: { ...state.sets, [event.set.id]: event.set },
        journal: postEntry(state.journal, event.entry),
        nextEntry: state.nextEntry + 1,
      };
    case "treasury.goal-set":
      return { ...state, goal: event.goal, jarShare: event.jarShare };
    case "treasury.missing-set": {
      const { [event.set]: _old, ...rest } = state.missing;
      return { ...state, missing: event.lines.length === 0 ? rest : { ...rest, [event.set]: event.lines } };
    }
  }
}

export const treasuryModel: Model<TreasuryState, TreasuryCommand, TreasuryEvent> = {
  initial: EMPTY_TREASURY,
  decide,
  evolve,
};
