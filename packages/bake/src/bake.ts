// Baking an assembly: for each distance version, expand the parts, drop what cannot be seen,
// simplify each part on its own, and pack. Every output vertex carries its source part's index.

import type { Assembly } from "@brickleton/core/read";
import type { PartMesh } from "@brickleton/parts";
import type { BakedModel, VersionName } from "./codec.ts";
import { type ColourTable, lookupRgba } from "./colours.ts";
import { expandParts } from "./expand.ts";
import { type BakedMesh, packParts, packSimplified } from "./pack.ts";
import { type SimplifiedPart, simplifyPart } from "./simplify.ts";
import { type Vec3, viewDirections, visibleTriangles } from "./visibility.ts";

export type BakedVersionName = Exclude<VersionName, "full">;

export interface VersionProfile {
  /** Which of the part's distance versions to start from (0 full, 1 low-res primitives, 2 no studs). */
  readonly lod: 0 | 1 | 2;
  /** Simplification tolerance in LDU. */
  readonly tolerance: number;
}

export interface BakeProfile {
  /** Visibility pixel size, LDU. */
  readonly pixel: number;
  /** Lowest view elevation, degrees. */
  readonly minElevationDeg: number;
  /** Centroid tolerance for triangles too small to win a pixel, LDU. */
  readonly epsilon: number;
  /** Lowest eye height of a camera looking up at the model, LDU above the model's lowest point. */
  readonly streetEyeHeight: number;
  readonly versions: Readonly<Record<BakedVersionName, VersionProfile>>;
}

export const DEFAULT_PROFILE: BakeProfile = {
  pixel: 0.75,
  minElevationDeg: -20,
  epsilon: 0.25,
  // The look scenes' street view stands 2 studs above the ground.
  streetEyeHeight: 40,
  versions: {
    near: { lod: 0, tolerance: 0.25 },
    mid: { lod: 1, tolerance: 1.5 },
    far: { lod: 2, tolerance: 6 },
  },
};

export interface VersionReport {
  readonly sourceTriangles: number;
  readonly visibleTriangles: number;
  readonly triangles: number;
  readonly vertices: number;
  readonly ms: number;
}

export interface BakeReport {
  readonly id: string;
  readonly parts: number;
  readonly fullTriangles: number;
  readonly versions: Readonly<Record<BakedVersionName, VersionReport>>;
  /** Parts with no visible triangle in the near version; they stay in the part-ID table. */
  readonly hiddenParts: readonly { readonly id: string; readonly ldraw: string }[];
  readonly missingMeshes: readonly string[];
  readonly unknownColours: readonly number[];
  readonly views: number;
  readonly ms: number;
}

export interface BakeResult {
  /** Near, mid and far. */
  readonly baked: BakedModel;
  /** The full-brick mesh, for editing and inspection. */
  readonly full: BakedModel;
  readonly report: BakeReport;
}

export type PartMeshLookup = (ldraw: string) => PartMesh | undefined;

function boundsOf(mesh: BakedMesh): BakedModel["bounds"] {
  const min = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY];
  const max = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY];
  for (let k = 0; k < mesh.positions.length; k++) {
    const axis = k % 3;
    const value = mesh.positions[k] ?? 0;
    if (value < (min[axis] ?? 0)) min[axis] = value;
    if (value > (max[axis] ?? 0)) max[axis] = value;
  }
  return { min, max };
}

/** `now` is a clock in milliseconds for the report; bake output does not depend on it. */
export function bakeAssembly(
  assembly: Assembly,
  lookup: PartMeshLookup,
  table: ColourTable,
  profile: BakeProfile = DEFAULT_PROFILE,
  now: () => number = () => 0,
): BakeResult {
  const started = now();
  const { parts } = assembly;
  const present = (index: number): boolean => {
    const id = parts[index]?.id;
    return id !== undefined && assembly.state.parts[id]?.missing !== true;
  };
  const partIds = parts.map((part) => part.id);
  const partInfo = parts.map((part) => ({ ldraw: part.ldraw, colour: part.colour }));
  const lodOf = (lod: 0 | 1 | 2) => (ldraw: string) => lookup(ldraw)?.lods[lod];
  const directions: Vec3[] = viewDirections(profile.minElevationDeg);
  const unknown = new Set<number>();
  const missing = new Set<string>();

  const full = packParts(parts, lodOf(0), table, present);
  for (const code of full.unknownColours) unknown.add(code);
  const fullTriangles = full.mesh.indices.length / 3;
  const bounds = boundsOf(full.mesh);
  // The model stands on its lowest point (largest y, LDraw being -Y up).
  const ground = { y: bounds.max[1] ?? 0, eyeHeight: profile.streetEyeHeight };

  const versions: Partial<Record<BakedVersionName, BakedMesh>> = {};
  const reports: Partial<Record<BakedVersionName, VersionReport>> = {};
  let hiddenParts: BakeReport["hiddenParts"] = [];
  for (const name of ["near", "mid", "far"] as const) {
    const versionStarted = now();
    const { lod, tolerance } = profile.versions[name];
    const { soup, missingMeshes } = expandParts(parts, lodOf(lod), table, present);
    for (const id of missingMeshes) missing.add(id);
    const transparent = new Uint8Array(soup.count);
    for (let t = 0; t < soup.count; t++) {
      transparent[t] = (lookupRgba(table, soup.colour[t] ?? 0)?.[3] ?? 255) < 255 ? 1 : 0;
    }
    const { visible } = visibleTriangles(soup, transparent, {
      pixel: profile.pixel,
      directions,
      epsilon: profile.epsilon,
      ground,
    });

    // Group visible triangles by part, keeping their order.
    const counts = new Uint32Array(parts.length);
    let visibleCount = 0;
    for (let t = 0; t < soup.count; t++) {
      if (visible[t] === 1) {
        counts[soup.part[t] ?? 0] = (counts[soup.part[t] ?? 0] ?? 0) + 1;
        visibleCount++;
      }
    }
    const byPart = Array.from(counts, (n) => ({
      positions: new Float32Array(n * 9),
      colours: new Int32Array(n),
      filled: 0,
    }));
    for (let t = 0; t < soup.count; t++) {
      if (visible[t] !== 1) continue;
      const group = byPart[soup.part[t] ?? 0];
      if (group === undefined) continue;
      group.positions.set(soup.positions.subarray(t * 9, t * 9 + 9), group.filled * 9);
      group.colours[group.filled] = soup.colour[t] ?? 0;
      group.filled++;
    }
    const simplified: (SimplifiedPart | undefined)[] = byPart.map((group) =>
      group.filled === 0 ? undefined : simplifyPart(group, tolerance),
    );
    const packed = packSimplified(simplified, table);
    for (const code of packed.unknownColours) unknown.add(code);
    versions[name] = packed.mesh;
    reports[name] = {
      sourceTriangles: soup.count,
      visibleTriangles: visibleCount,
      triangles: packed.mesh.indices.length / 3,
      vertices: packed.mesh.positions.length / 3,
      ms: Math.round(now() - versionStarted),
    };
    if (name === "near") {
      hiddenParts = parts
        .filter((part, index) => present(index) && counts[index] === 0 && lookup(part.ldraw) !== undefined)
        .map((part) => ({ id: part.id, ldraw: part.ldraw }));
    }
  }

  const { near, mid, far } = versions;
  const nearReport = reports.near;
  const midReport = reports.mid;
  const farReport = reports.far;
  if (!near || !mid || !far || !nearReport || !midReport || !farReport) throw new Error("bake produced no versions");
  return {
    baked: { id: assembly.id, name: assembly.name, partIds, parts: partInfo, bounds, versions: { near, mid, far } },
    full: { id: assembly.id, name: assembly.name, partIds, parts: partInfo, bounds, versions: { full: full.mesh } },
    report: {
      id: assembly.id,
      parts: parts.length,
      fullTriangles,
      versions: { near: nearReport, mid: midReport, far: farReport },
      hiddenParts,
      missingMeshes: [...missing].sort(),
      unknownColours: [...unknown].sort((a, b) => a - b),
      views: directions.length,
      ms: Math.round(now() - started),
    },
  };
}
