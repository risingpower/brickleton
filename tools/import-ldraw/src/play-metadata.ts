import type { Assembly, Part } from "@brickleton/core";
import { assemblyBounds, LDU_PER_STUD, partWorldBounds } from "./normalise.ts";
import type { HullBounds, MocRig, MocRigMover, MocTag, PartBounds, PartMetadata, Vec3 } from "./types.ts";

/** Wheel and tyre titles, excluding steering wheels, arches, plates and holders. */
const WHEEL_TITLE = /^(tyre|tire|wheel)\b/i;
const WHEEL_EXCLUDE = /\b(steering|holder|arch|mudguard|plate|bracket|fork|cover|bearing|trolley|wagon)\b/i;
const ROTOR_TITLE = /\b(propeller|rotor|blade)\b/i;
const HULL_TITLE = /\b(boat|hull|keel|bow|stern)\b/i;

/** Distance (LDU) within which a wheel hub and its tyre are grouped into a single rolling mover. */
const WHEEL_CLUSTER_LDU = 10;

function round4(n: number): number {
  const r = Math.round(n * 1e4) / 1e4;
  return r === 0 ? 0 : r;
}

function centreOf(b: PartBounds): Vec3 {
  return [round4((b.min[0] + b.max[0]) / 2), round4((b.min[1] + b.max[1]) / 2), round4((b.min[2] + b.max[2]) / 2)];
}

function dist(a: Vec3, b: Vec3): number {
  const dx = a[0] - b[0];
  const dy = a[1] - b[1];
  const dz = a[2] - b[2];
  return Math.hypot(dx, dy, dz);
}

function isWheelTitle(title: string): boolean {
  return WHEEL_TITLE.test(title) && !WHEEL_EXCLUDE.test(title);
}

function isRotorTitle(title: string): boolean {
  return ROTOR_TITLE.test(title);
}

function isHullTitle(title: string): boolean {
  return HULL_TITLE.test(title);
}

interface PartSample {
  readonly part: Part;
  readonly title: string;
  readonly bounds: PartBounds;
  readonly centre: Vec3;
  readonly size: Vec3;
}

function mergeBounds(items: readonly PartBounds[]): PartBounds {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;
  for (const b of items) {
    if (b.min[0] < minX) minX = b.min[0];
    if (b.min[1] < minY) minY = b.min[1];
    if (b.min[2] < minZ) minZ = b.min[2];
    if (b.max[0] > maxX) maxX = b.max[0];
    if (b.max[1] > maxY) maxY = b.max[1];
    if (b.max[2] > maxZ) maxZ = b.max[2];
  }
  return {
    min: [round4(minX), round4(minY), round4(minZ)],
    max: [round4(maxX), round4(maxY), round4(maxZ)],
  };
}

function groupWheelMovers(samples: readonly PartSample[], axleAxis: Vec3): MocRigMover[] {
  const clusters: PartSample[][] = [];
  for (const sample of samples) {
    const match = clusters.find((group) =>
      group.some((other) => dist(other.centre, sample.centre) <= WHEEL_CLUSTER_LDU),
    );
    if (match !== undefined) match.push(sample);
    else clusters.push([sample]);
  }
  return clusters.map((group) => {
    const combined = mergeBounds(group.map((g) => g.bounds));
    const pivot = centreOf(combined);
    const height = combined.max[1] - combined.min[1];
    const radius = round4(height > 1 ? height / 2 : 12);
    const parts = group.map((g) => g.part.id);
    const hub = parts[0] ?? "";
    return { kind: "wheel", parts, hub, pivot, axis: axleAxis, radius };
  });
}

function rotorMovers(samples: readonly PartSample[], forward: Vec3): MocRigMover[] {
  return samples.map((sample) => {
    const [sx, sy, sz] = sample.size;
    // Flat horizontal rotor spins around -Y (helicopter main rotor); vertical prop spins around forward.
    const horizontal = sy <= Math.max(sx, sz) * 0.6;
    const axis: Vec3 = horizontal ? [0, -1, 0] : forward;
    return {
      kind: "propeller",
      parts: [sample.part.id],
      hub: sample.part.id,
      pivot: sample.centre,
      axis,
      radius: 0,
    };
  });
}

function computeHullBounds(
  allBounds: PartBounds,
  hullSamples: readonly PartSample[],
  forwardAlongX: boolean,
): HullBounds {
  const b = hullSamples.length > 0 ? mergeBounds(hullSamples.map((s) => s.bounds)) : allBounds;
  const spanX = Math.max(0, b.max[0] - b.min[0]);
  const spanZ = Math.max(0, b.max[2] - b.min[2]);
  const lengthLdu = forwardAlongX ? spanX : spanZ;
  const widthLdu = forwardAlongX ? spanZ : spanX;
  const heightLdu = Math.max(0, b.max[1] - b.min[1]);
  return {
    min: b.min,
    max: b.max,
    widthStuds: Math.max(1, Math.ceil(widthLdu / LDU_PER_STUD - 1e-6)),
    lengthStuds: Math.max(1, Math.ceil(lengthLdu / LDU_PER_STUD - 1e-6)),
    draftLdu: round4(hullSamples.length > 0 ? heightLdu : Math.min(heightLdu, 24)),
  };
}

/**
 * Infers play metadata (rolling wheel movers for vehicles, rotor/propeller movers for aircraft,
 * hull bounds for boats) compatible with Brickleton's bake/rig conventions.
 * Returns undefined for buildings (static structures need no rig).
 */
export function inferPlayMetadata(
  assembly: Assembly,
  tag: MocTag,
  metaLookup: (ldraw: string) => PartMetadata | undefined,
): MocRig | undefined {
  if (tag === "building") return undefined;

  const boundsLookup = (ldraw: string) => metaLookup(ldraw)?.bounds;
  const overall = assemblyBounds(assembly.parts, boundsLookup);
  const spanX = overall.max[0] - overall.min[0];
  const spanZ = overall.max[2] - overall.min[2];
  // Match stand-in convention: models elongated along X face -X with wheel axle along Z.
  const forwardAlongX = spanX >= spanZ;
  const forward: Vec3 = forwardAlongX ? [-1, 0, 0] : [0, 0, -1];
  const axleAxis: Vec3 = forwardAlongX ? [0, 0, 1] : [1, 0, 0];

  const samples: PartSample[] = assembly.parts.map((part) => {
    const meta = metaLookup(part.ldraw);
    const bounds = partWorldBounds(part, meta?.bounds);
    return {
      part,
      title: meta?.title ?? "",
      bounds,
      centre: centreOf(bounds),
      size: [bounds.max[0] - bounds.min[0], bounds.max[1] - bounds.min[1], bounds.max[2] - bounds.min[2]],
    };
  });

  if (tag === "vehicle") {
    const wheelSamples = samples.filter((s) => isWheelTitle(s.title));
    const movers = groupWheelMovers(wheelSamples, axleAxis);
    return {
      format: "brickleton rig 1",
      source: `import-ldraw:${assembly.id}`,
      forward,
      canFly: false,
      movers,
      ropes: [],
    };
  }

  if (tag === "aircraft") {
    const propSamples = samples.filter((s) => isRotorTitle(s.title));
    const wheelSamples = samples.filter((s) => isWheelTitle(s.title));
    const movers: MocRigMover[] = [...rotorMovers(propSamples, forward), ...groupWheelMovers(wheelSamples, axleAxis)];
    return {
      format: "brickleton rig 1",
      source: `import-ldraw:${assembly.id}`,
      forward,
      canFly: true,
      movers,
      ropes: [],
    };
  }

  // tag === "boat"
  const hullSamples = samples.filter((s) => isHullTitle(s.title));
  const propSamples = samples.filter((s) => isRotorTitle(s.title));
  const hullBounds = computeHullBounds(overall, hullSamples, forwardAlongX);
  return {
    format: "brickleton rig 1",
    source: `import-ldraw:${assembly.id}`,
    forward,
    canFly: false,
    movers: rotorMovers(propSamples, forward),
    ropes: [],
    hullBounds,
  };
}
