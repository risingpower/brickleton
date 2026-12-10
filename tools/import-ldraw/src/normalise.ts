import type { Assembly, Part, Transform } from "@brickleton/core";
import type { NormaliseResult, PartBounds, Vec3 } from "./types.ts";

/** LDraw units per stud (horizontal). */
export const LDU_PER_STUD = 20;

function round4(n: number): number {
  const r = Math.round(n * 1e4) / 1e4;
  return r === 0 ? 0 : r;
}

/** Transforms a local-space point by an LDraw transform [x, y, z, a..i]. */
export function transformPoint(t: Transform, p: Vec3): [number, number, number] {
  const [tx, ty, tz, a, b, c, d, e, f, g, h, i] = t;
  const [px, py, pz] = p;
  return [a * px + b * py + c * pz + tx, d * px + e * py + f * pz + ty, g * px + h * py + i * pz + tz];
}

/**
 * World-space axis-aligned bounding box of a placed part. Uses its mesh bounds when known; falls back
 * to the part's translation origin when no mesh bounds are available.
 */
export function partWorldBounds(part: Part, localBounds?: PartBounds): PartBounds {
  if (localBounds === undefined) {
    const p: Vec3 = [part.transform[0], part.transform[1], part.transform[2]];
    return { min: p, max: p };
  }
  const [x0, y0, z0] = localBounds.min;
  const [x1, y1, z1] = localBounds.max;
  const xs = [x0, x1];
  const ys = [y0, y1];
  const zs = [z0, z1];
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;
  for (const x of xs) {
    for (const y of ys) {
      for (const z of zs) {
        const [wx, wy, wz] = transformPoint(part.transform, [x, y, z]);
        if (wx < minX) minX = wx;
        if (wy < minY) minY = wy;
        if (wz < minZ) minZ = wz;
        if (wx > maxX) maxX = wx;
        if (wy > maxY) maxY = wy;
        if (wz > maxZ) maxZ = wz;
      }
    }
  }
  return { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] };
}

/** Aggregate world-space bounding box of an assembly's parts. */
export function assemblyBounds(
  parts: readonly Part[],
  boundsLookup: (ldraw: string) => PartBounds | undefined,
): PartBounds {
  if (parts.length === 0) {
    return { min: [0, 0, 0], max: [0, 0, 0] };
  }
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;
  for (const part of parts) {
    const b = partWorldBounds(part, boundsLookup(part.ldraw));
    if (b.min[0] < minX) minX = b.min[0];
    if (b.min[1] < minY) minY = b.min[1];
    if (b.min[2] < minZ) minZ = b.min[2];
    if (b.max[0] > maxX) maxX = b.max[0];
    if (b.max[1] > maxY) maxY = b.max[1];
    if (b.max[2] > maxZ) maxZ = b.max[2];
  }
  return { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] };
}

function translateTransform(t: Transform, dx: number, dy: number, dz: number): Transform {
  return [
    round4(t[0] + dx),
    round4(t[1] + dy),
    round4(t[2] + dz),
    t[3],
    t[4],
    t[5],
    t[6],
    t[7],
    t[8],
    t[9],
    t[10],
    t[11],
  ];
}

/**
 * Grounds an assembly so its lowest point sits cleanly at y = 0 (LDraw uses -Y up, so maxY becomes 0)
 * and centres its horizontal footprint on the origin aligned to integer stud extents.
 */
export function normaliseAssembly(
  assembly: Assembly,
  boundsLookup: (ldraw: string) => PartBounds | undefined = () => undefined,
): NormaliseResult {
  if (assembly.parts.length === 0) {
    return {
      assembly,
      offset: [0, 0, 0],
      bounds: { min: [0, 0, 0], max: [0, 0, 0] },
      footprintStuds: { width: 0, depth: 0 },
    };
  }
  const raw = assemblyBounds(assembly.parts, boundsLookup);
  const dx = round4(-((raw.min[0] + raw.max[0]) / 2));
  // LDraw is -Y up: the lowest vertex/part has the maximum Y value.
  const dy = round4(-raw.max[1]);
  const dz = round4(-((raw.min[2] + raw.max[2]) / 2));

  const parts: Part[] = assembly.parts.map((part) => ({
    ...part,
    transform: translateTransform(part.transform, dx, dy, dz),
  }));

  const bounds: PartBounds = {
    min: [round4(raw.min[0] + dx), round4(raw.min[1] + dy), round4(raw.min[2] + dz)],
    max: [round4(raw.max[0] + dx), round4(raw.max[1] + dy), round4(raw.max[2] + dz)],
  };

  const width = Math.max(1, Math.ceil((bounds.max[0] - bounds.min[0]) / LDU_PER_STUD - 1e-6));
  const depth = Math.max(1, Math.ceil((bounds.max[2] - bounds.min[2]) / LDU_PER_STUD - 1e-6));

  return {
    assembly: { ...assembly, parts },
    offset: [dx, dy, dz],
    bounds,
    footprintStuds: { width, depth },
  };
}
