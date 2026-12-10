// Small made-up meshes for bake tests: boxes and flat grids in the part cache's shape.

import type { Part, Transform } from "../../core/src/read.ts";
import { MAIN_COLOUR, type MeshLod, type PartMesh } from "../../parts/src/index.ts";
import { type ColourTable, parseColourTable } from "../src/index.ts";

export const TABLE: ColourTable = parseColourTable(
  [
    "0 !COLOUR Red CODE 4 VALUE #C91A09 EDGE #333333",
    "0 !COLOUR Blue CODE 1 VALUE #0055BF EDGE #333333",
    "0 !COLOUR Clear CODE 47 VALUE #FCFCFC EDGE #C3C3C3 ALPHA 128",
  ].join("\n"),
);

function lod(positions: number[], indices: number[], colours?: number[]): MeshLod {
  const triangles = indices.length / 3;
  return {
    positions: Float32Array.from(positions),
    normals: new Float32Array(positions.length),
    indices: Uint32Array.from(indices),
    triangleColours: Int32Array.from(colours ?? new Array<number>(triangles).fill(MAIN_COLOUR)),
    triangleFeatures: new Uint8Array(triangles),
    triangleFlags: new Uint8Array(triangles),
    edges: new Float32Array(0),
    edgeColours: new Int32Array(0),
    conditionals: new Float32Array(0),
    conditionalColours: new Int32Array(0),
  };
}

/** A closed axis-aligned box from `min` to `max`, outward-facing counter-clockwise triangles. */
export function boxLod(min: readonly number[], max: readonly number[]): MeshLod {
  const [x0 = 0, y0 = 0, z0 = 0] = min;
  const [x1 = 0, y1 = 0, z1 = 0] = max;
  const p = [
    [x0, y0, z0],
    [x1, y0, z0],
    [x1, y1, z0],
    [x0, y1, z0],
    [x0, y0, z1],
    [x1, y0, z1],
    [x1, y1, z1],
    [x0, y1, z1],
  ].flat();
  const quads = [
    [0, 3, 2, 1],
    [4, 5, 6, 7],
    [0, 1, 5, 4],
    [3, 7, 6, 2],
    [0, 4, 7, 3],
    [1, 2, 6, 5],
  ];
  return lod(
    p,
    quads.flatMap(([a = 0, b = 0, c = 0, d = 0]) => [a, b, c, a, c, d]),
  );
}

/** A flat n-by-n grid of squares in the XZ plane at height y, `size` LDU across, facing -Y (up). */
export function gridLod(n: number, size: number, y = 0, colourOf?: (i: number, j: number) => number): MeshLod {
  const positions: number[] = [];
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) positions.push((i * size) / n, y, (j * size) / n);
  const indices: number[] = [];
  const colours: number[] = [];
  const at = (i: number, j: number) => j * (n + 1) + i;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      indices.push(at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j), at(i + 1, j + 1), at(i, j + 1));
      const colour = colourOf?.(i, j) ?? MAIN_COLOUR;
      colours.push(colour, colour);
    }
  }
  return lod(positions, indices, colours);
}

export function partMesh(id: string, l: MeshLod): PartMesh {
  return { id, bounds: { min: [0, 0, 0], max: [0, 0, 0] }, connectors: [], lods: [l, l, l] };
}

export const at = (x: number, y: number, z: number): Transform => [x, y, z, 1, 0, 0, 0, 1, 0, 0, 0, 1];

export function part(id: string, ldraw: string, transform: Transform, colour = 4): Part {
  return { id, ldraw, colour, transform };
}

/** Triangle soup (nine floats per triangle) of a mesh, for the simplifier. */
export function soupOf(l: MeshLod): Float32Array {
  const out = new Float32Array(l.indices.length * 3);
  l.indices.forEach((v, k) => {
    out.set(l.positions.subarray(v * 3, v * 3 + 3), k * 3);
  });
  return out;
}

/** Total area of an indexed mesh's triangles. */
export function area(positions: ArrayLike<number>, indices: ArrayLike<number>, only?: (t: number) => boolean): number {
  let sum = 0;
  for (let t = 0; t < indices.length / 3; t++) {
    if (only && !only(t)) continue;
    const [a, b, c] = [indices[t * 3] ?? 0, indices[t * 3 + 1] ?? 0, indices[t * 3 + 2] ?? 0].map((v) => v * 3);
    const u = [0, 1, 2].map((k) => (positions[(b ?? 0) + k] ?? 0) - (positions[(a ?? 0) + k] ?? 0));
    const w = [0, 1, 2].map((k) => (positions[(c ?? 0) + k] ?? 0) - (positions[(a ?? 0) + k] ?? 0));
    const [ux = 0, uy = 0, uz = 0] = u;
    const [wx = 0, wy = 0, wz = 0] = w;
    sum += Math.hypot(uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx) / 2;
  }
  return sum;
}
