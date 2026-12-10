// The booklet reader's play rig for a session (data/runs/<set>/rig/<session>.rig.json, written by
// `python -m reader.rig`; format in its docs/play-mode.md section 7): what turns on a build, about
// which axis, and which way is forward. Its part indices follow the reader's own flat order, so
// they are matched to this importer's parts placement by placement (the same parts in the same
// order within a placement), and written out by stable part ID.

import type { Part } from "@brickleton/core";
import type { Placement } from "./formats.ts";

type Vec3 = readonly [number, number, number];

export interface ReaderRig {
  readonly format: string;
  readonly session: string;
  readonly parts: readonly (readonly [string, number])[];
  readonly forward: Vec3;
  readonly can_fly: boolean;
  readonly movers: readonly {
    readonly kind: string;
    readonly parts: readonly number[];
    readonly hub: number;
    readonly pivot: Vec3;
    readonly axis: Vec3;
    readonly radius: number;
  }[];
  readonly ropes?: readonly { readonly part: number; readonly pin: 0 | 1 | null }[];
}

/** A build's rig as Brickleton keeps it: in the assembly's frame (LDU, -Y up), by part ID. */
export interface BuildRig {
  readonly format: "brickleton rig 1";
  readonly source: string;
  readonly forward: Vec3;
  readonly canFly: boolean;
  readonly movers: readonly {
    readonly kind: "wheel" | "propeller" | "spin" | "hinge";
    readonly parts: readonly string[];
    readonly hub: string;
    readonly pivot: Vec3;
    readonly axis: Vec3;
    readonly radius: number;
  }[];
  /** Strings, hoses and chains: they hang from their pinned end (0 the low end along the part, 1 the high end; null not known). */
  readonly ropes: readonly { readonly part: string; readonly pin: 0 | 1 | null }[];
}

const KINDS = new Set(["wheel", "propeller", "spin", "hinge"]);

/**
 * One placement's parts as the importer took them: the session's own [name, colour] for each, the
 * index of its first part among the assembly's parts, and its place in the reader's order when two
 * placements hold the same parts (lower first).
 */
export interface Block {
  readonly raw: readonly (readonly [string, number])[];
  readonly first: number;
  readonly order: number;
}

/** The importer's placements as blocks, in the order their parts were added. */
export function blocksOf(
  placements: readonly Placement[],
  onModel: (p: Placement) => boolean,
  orderOf: (p: Placement, index: number) => number,
): Block[] {
  const out: Block[] = [];
  let first = 0;
  placements.forEach((p, index) => {
    if (p.aside || !onModel(p) || p.parts.length === 0) return;
    out.push({ raw: p.parts.map(([name, colour]) => [name, colour] as const), first, order: orderOf(p, index) });
    first += p.parts.length;
  });
  return out;
}

/** Where the reader keeps a session's rig: proto/<name>.json becomes rig/<name>.rig.json (demo/ likewise). */
export function rigPathOf(sessionRel: string): string {
  return sessionRel.replace("/proto/", "/rig/").replace(/\.json$/, ".rig.json");
}

/** The reader's part index to the importer's, or why they don't match. */
export function matchParts(rig: ReaderRig, blocks: readonly Block[]): number[] | string {
  const used = new Set<Block>();
  const map: number[] = [];
  let at = 0;
  while (at < rig.parts.length) {
    const fits = blocks
      .filter(
        (b) =>
          !used.has(b) &&
          b.raw.every(([name, colour], k) => rig.parts[at + k]?.[0] === name && rig.parts[at + k]?.[1] === colour),
      )
      .sort((p, q) => p.order - q.order);
    const block = fits[0];
    if (block === undefined) return `part ${at} (${rig.parts[at]?.join(" ")}) is in no placement left`;
    used.add(block);
    block.raw.forEach((_, k) => {
      map[at + k] = block.first + k;
    });
    at += block.raw.length;
  }
  if (used.size !== blocks.length) return `${blocks.length - used.size} placement(s) are not in the rig`;
  return map;
}

/** The rig by part ID, or why it can't be used. */
export function buildRig(
  rig: ReaderRig,
  parts: readonly Part[],
  blocks: readonly Block[],
  source: string,
): BuildRig | string {
  if (rig.format !== "booklet-reader rig 1") return `unknown rig format "${rig.format}"`;
  const map = matchParts(rig, blocks);
  if (typeof map === "string") return map;
  const id = (i: number): string => {
    const part = parts[map[i] ?? -1];
    if (part === undefined) throw new Error(`rig part ${i} has no part`);
    return part.id;
  };
  return {
    format: "brickleton rig 1",
    source,
    forward: rig.forward,
    canFly: rig.can_fly,
    movers: rig.movers
      .filter((m) => KINDS.has(m.kind))
      .map((m) => ({
        kind: m.kind as BuildRig["movers"][number]["kind"],
        parts: m.parts.map(id),
        hub: id(m.hub),
        pivot: m.pivot,
        axis: m.axis,
        radius: m.radius,
      })),
    ropes: (rig.ropes ?? []).map((r) => ({ part: id(r.part), pin: r.pin ?? null })),
  };
}
