// A known build's play rig carried onto a model built on the Build screen. Building a set step by step
// gives a model of the same parts as the build the booklet reader rigged (what turns, about which axis, which way is
// forward), but with its own part IDs, wherever on the mat it was started. The two are lined up as the hints line them
// up (anchorOf), each rigged part is found on the model where it stands, and the rig is written in the model's frame by
// the model's part IDs. A moving part the model doesn't have where the known build has it is left out.
import type { LDrawColour, PartId, Transform } from "../assembly/types.ts";
import { composePose, type FitPart, type V3 } from "./fit.ts";
import { anchorOf } from "./hints.ts";
import { poseOfTransform } from "./session.ts";

/** A build's rig as Brickleton keeps it (`<key>.rig.json` beside the assembly): its frame, by part ID. */
export interface BuildRig {
  readonly format: "brickleton rig 1";
  readonly source: string;
  readonly forward: V3;
  readonly canFly: boolean;
  readonly movers: readonly {
    readonly kind: "wheel" | "propeller" | "spin" | "hinge";
    readonly parts: readonly string[];
    readonly hub: string;
    readonly pivot: V3;
    readonly axis: V3;
    readonly radius: number;
  }[];
  readonly ropes: readonly { readonly part: string; readonly pin: 0 | 1 | null }[];
}

interface RiggedPart {
  readonly id: PartId;
  readonly ldraw: string;
  readonly colour: LDrawColour;
  readonly transform: Transform;
}

const NEAR = 1; // LDU: a part this near where the known build has the same part is that part

/**
 * The rig of `from` (the known build it was made for) carried onto `to` (a model of the same build), or none if they
 * can't be lined up or no moving part is found on the model.
 */
export function carryRig(
  rig: BuildRig,
  from: readonly RiggedPart[],
  to: readonly RiggedPart[],
  source: string,
): BuildRig | undefined {
  const model: FitPart[] = to.map((p) => ({ ldraw: p.ldraw, colour: p.colour, pose: poseOfTransform(p.transform) }));
  const anchor = anchorOf(
    from.map((p) => ({ ...p, step: "" })),
    model,
  );
  if (anchor === undefined) return undefined;
  const r = anchor.r;
  // (+ 0: no -0 in the file.)
  const turn = (v: V3): V3 => [
    r[0] * v[0] + r[1] * v[1] + r[2] * v[2] + 0,
    r[3] * v[0] + r[4] * v[1] + r[5] * v[2] + 0,
    r[6] * v[0] + r[7] * v[1] + r[8] * v[2] + 0,
  ];
  const place = (v: V3): V3 => {
    const t = turn(v);
    return [t[0] + anchor.t[0], t[1] + anchor.t[1], t[2] + anchor.t[2]];
  };
  // Each rigged part of the known build, to the model's part standing where it stands (each model part once).
  const used = new Set<PartId>();
  const idOf = new Map<string, PartId>();
  const byId = new Map(from.map((p) => [p.id, p]));
  const find = (id: string): PartId | undefined => {
    if (idOf.has(id)) return idOf.get(id);
    const p = byId.get(id);
    if (p === undefined) return undefined;
    const at = composePose(anchor, poseOfTransform(p.transform)).t;
    const hit = to.find(
      (q) =>
        !used.has(q.id) &&
        q.ldraw === p.ldraw &&
        q.colour === p.colour &&
        Math.abs(q.transform[0] - at[0]) < NEAR &&
        Math.abs(q.transform[1] - at[1]) < NEAR &&
        Math.abs(q.transform[2] - at[2]) < NEAR,
    );
    if (hit === undefined) return undefined;
    used.add(hit.id);
    idOf.set(id, hit.id);
    return hit.id;
  };
  const movers = rig.movers.flatMap((m) => {
    const hub = find(m.hub);
    if (hub === undefined) return [];
    const parts = m.parts.flatMap((id) => find(id) ?? []);
    return [
      { ...m, hub, parts: parts.includes(hub) ? parts : [hub, ...parts], pivot: place(m.pivot), axis: turn(m.axis) },
    ];
  });
  const ropes = rig.ropes.flatMap((rope) => {
    const part = find(rope.part);
    return part === undefined ? [] : [{ part, pin: rope.pin }];
  });
  if (movers.length === 0 && ropes.length === 0) return undefined;
  return { format: "brickleton rig 1", source, forward: turn(rig.forward), canFly: rig.canFly, movers, ropes };
}
