// Event sourcing for core: commands are decided into events or rejected, and state is
// the fold of the events. Core has no clock: the caller gives every proposal its time.

/** An event as stored: its own fields plus where it sits in the log. */
export type Stamped<E> = E & {
  /** Position in the log, from 1. */
  readonly seq: number;
  /** ISO 8601 time the caller gave the proposal. */
  readonly at: string;
};

export type Decision<E> =
  | { readonly ok: true; readonly events: readonly E[] }
  | { readonly ok: false; readonly reason: string };

export function accept<E>(...events: E[]): Decision<E> {
  return { ok: true, events };
}

export function reject<E>(reason: string): Decision<E> {
  return { ok: false, reason };
}

/** One part of the world: its starting state, its rules, and how its events change it. */
export interface Model<S, C, E extends { readonly type: string }> {
  readonly initial: S;
  decide(state: S, command: C): Decision<E>;
  /** Total: an event decide once accepted always applies. Must not mutate `state`. */
  evolve(state: S, event: E): S;
}

export interface Snapshot<S> {
  /** The last event folded into `state` (0: none). */
  readonly seq: number;
  readonly state: S;
}

export const SAVE_FORMAT = "brickleton.save";
export const SAVE_VERSION = 0;

export interface SaveFile<S, E> {
  readonly format: typeof SAVE_FORMAT;
  readonly version: typeof SAVE_VERSION;
  readonly snapshot: Snapshot<S>;
  /** Every event after the snapshot, in order. */
  readonly events: readonly Stamped<E>[];
}

export interface StoreOptions {
  /** Take a snapshot every this many events (default 200). */
  readonly snapshotEvery?: number;
}

export type Proposal<E> =
  | { readonly ok: true; readonly events: readonly Stamped<E>[] }
  | { readonly ok: false; readonly reason: string };

const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

export class Store<S, C, E extends { readonly type: string }> {
  readonly #model: Model<S, C, E>;
  readonly #snapshotEvery: number;
  #state: S;
  #snapshot: Snapshot<S>;
  #events: Stamped<E>[] = [];
  readonly #listeners = new Set<(events: readonly Stamped<E>[], state: S) => void>();

  constructor(model: Model<S, C, E>, options: StoreOptions = {}, from?: SaveFile<S, E>) {
    this.#model = model;
    this.#snapshotEvery = options.snapshotEvery ?? 200;
    if (!Number.isInteger(this.#snapshotEvery) || this.#snapshotEvery < 1) {
      throw new RangeError("snapshotEvery must be a positive integer");
    }
    this.#snapshot = from?.snapshot ?? { seq: 0, state: model.initial };
    this.#state = this.#snapshot.state;
    if (from !== undefined) {
      let seq = from.snapshot.seq;
      for (const event of from.events) {
        if (event.seq !== seq + 1) throw new Error(`save file event ${event.seq} follows ${seq}: the log has a gap`);
        seq = event.seq;
        this.#state = model.evolve(this.#state, event);
      }
      this.#events = [...from.events];
    }
  }

  get state(): S {
    return this.#state;
  }

  /** The sequence number of the last event (0 when there are none). */
  get seq(): number {
    return this.#events.at(-1)?.seq ?? this.#snapshot.seq;
  }

  /** Events since the last snapshot. */
  get events(): readonly Stamped<E>[] {
    return this.#events;
  }

  /** Decides `command` against the current state; accepted events are logged and applied. */
  propose(command: C, at: string): Proposal<E> {
    if (!ISO_TIME.test(at)) throw new RangeError(`not an ISO 8601 time: "${at}"`);
    const decision = this.#model.decide(this.#state, command);
    if (!decision.ok) return decision;
    const stamped: Stamped<E>[] = [];
    let state = this.#state;
    let seq = this.seq;
    for (const event of decision.events) {
      seq += 1;
      const entry = { ...event, seq, at } as Stamped<E>;
      state = this.#model.evolve(state, entry);
      stamped.push(entry);
    }
    this.#state = state;
    this.#events.push(...stamped);
    if (this.#events.length >= this.#snapshotEvery) {
      this.#snapshot = { seq, state };
      this.#events = [];
    }
    for (const listener of this.#listeners) listener(stamped, state);
    return { ok: true, events: stamped };
  }

  /** Called after every accepted proposal with its events and the new state. */
  subscribe(listener: (events: readonly Stamped<E>[], state: S) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  save(): SaveFile<S, E> {
    return { format: SAVE_FORMAT, version: SAVE_VERSION, snapshot: this.#snapshot, events: [...this.#events] };
  }
}

/** Replays a save file's events onto its snapshot. */
export function replay<S, C, E extends { readonly type: string }>(model: Model<S, C, E>, save: SaveFile<S, E>): S {
  return new Store(model, {}, save).state;
}
