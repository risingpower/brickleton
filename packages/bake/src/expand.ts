// Expanding an assembly into one triangle soup in assembly space (LDU), each triangle tagged with
// its source part's index and resolved colour.

import type { Part, Transform } from "@brickleton/core/read";
import { MAIN_COLOUR, MAIN_EDGE_COLOUR, type MeshLod } from "@brickleton/parts";
import type { ColourTable } from "./colours.ts";

/** The part mesh for an LDraw ID at one distance version, or undefined if the cache lacks it. */
export type LodLookup = (ldraw: string) => MeshLod | undefined;

export interface Soup {
  /** Nine floats per triangle, front faces counter-clockwise in LDraw's frame. */
  readonly positions: Float32Array;
  /** Index into the assembly's parts. */
  readonly part: Uint32Array;
  /** LDraw colour code, resolved (no 16 or 24). */
  readonly colour: Int32Array;
  readonly count: number;
}

export interface Expansion {
  readonly soup: Soup;
  /** LDraw IDs with no mesh in the cache; their parts are left out. */
  readonly missingMeshes: readonly string[];
}

function resolveColour(slot: number, partColour: number, table: ColourTable): number {
  if (slot === MAIN_COLOUR) return partColour;
  if (slot === MAIN_EDGE_COLOUR) return table.edge.get(partColour) ?? 0;
  return slot;
}

export function determinant(t: Transform): number {
  const [, , , a, b, c, d, e, f, g, h, i] = t;
  return a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
}

/** Every part not marked missing, from `lookup`. `include` filters parts by index. */
export function expandParts(
  parts: readonly Part[],
  lookup: LodLookup,
  table: ColourTable,
  include: (index: number) => boolean = () => true,
): Expansion {
  let total = 0;
  const missing = new Set<string>();
  const meshes: (MeshLod | undefined)[] = parts.map((part, index) => {
    if (!include(index)) return undefined;
    const mesh = lookup(part.ldraw);
    if (mesh === undefined) missing.add(part.ldraw);
    else total += mesh.indices.length / 3;
    return mesh;
  });
  const positions = new Float32Array(total * 9);
  const partOf = new Uint32Array(total);
  const colour = new Int32Array(total);
  let t = 0;
  parts.forEach((part, index) => {
    const mesh = meshes[index];
    if (mesh === undefined) return;
    const [x, y, z, a, b, c, d, e, f, g, h, i] = part.transform;
    const flip = determinant(part.transform) < 0;
    const { positions: p, indices, triangleColours } = mesh;
    for (let k = 0; k < indices.length / 3; k++) {
      const corners = flip ? [0, 2, 1] : [0, 1, 2];
      for (let j = 0; j < 3; j++) {
        const v = (indices[k * 3 + (corners[j] ?? 0)] ?? 0) * 3;
        const px = p[v] ?? 0;
        const py = p[v + 1] ?? 0;
        const pz = p[v + 2] ?? 0;
        positions[t * 9 + j * 3] = a * px + b * py + c * pz + x;
        positions[t * 9 + j * 3 + 1] = d * px + e * py + f * pz + y;
        positions[t * 9 + j * 3 + 2] = g * px + h * py + i * pz + z;
      }
      partOf[t] = index;
      colour[t] = resolveColour(triangleColours[k] ?? MAIN_COLOUR, part.colour, table);
      t++;
    }
  });
  return { soup: { positions, part: partOf, colour, count: total }, missingMeshes: [...missing].sort() };
}
