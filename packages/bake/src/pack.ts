// Packing triangles into one indexed mesh per model: position, normal, RGBA colour and part index
// per vertex, opaque triangles first and transparent ones after.

import type { Part } from "@brickleton/core/read";
import type { ColourTable } from "./colours.ts";
import { lookupRgba, UNKNOWN_RGBA } from "./colours.ts";
import { determinant, type LodLookup } from "./expand.ts";
import type { SimplifiedPart } from "./simplify.ts";

export interface BakedMesh {
  /** xyz per vertex, LDU, LDraw axes. */
  readonly positions: Float32Array;
  /** Unit normal per vertex. */
  readonly normals: Float32Array;
  /** RGBA per vertex. */
  readonly colours: Uint8Array;
  /** Index into the model's part-ID table, per vertex. Every triangle's three vertices agree. */
  readonly parts: Uint16Array;
  /** Three per triangle, counter-clockwise front faces in LDraw's frame. */
  readonly indices: Uint32Array;
  /** The first `opaqueIndexCount` indices are opaque triangles; the rest are transparent. */
  readonly opaqueIndexCount: number;
}

/** Faces meeting at less than this share a smooth normal; sharper edges stay creased. */
export const CREASE_DEG = 60;

class Builder {
  readonly positions: number[] = [];
  readonly normals: number[] = [];
  readonly colours: number[] = [];
  readonly parts: number[] = [];
  readonly opaque: number[] = [];
  readonly transparent: number[] = [];
  readonly unknownColours = new Set<number>();
  readonly table: ColourTable;

  constructor(table: ColourTable) {
    this.table = table;
  }

  rgba(code: number): readonly [number, number, number, number] {
    const rgba = lookupRgba(this.table, code);
    if (rgba === undefined) this.unknownColours.add(code);
    return rgba ?? UNKNOWN_RGBA;
  }

  vertex(part: number, p: readonly number[], n: readonly number[], rgba: readonly number[]): number {
    const index = this.positions.length / 3;
    this.positions.push(p[0] ?? 0, p[1] ?? 0, p[2] ?? 0);
    this.normals.push(n[0] ?? 0, n[1] ?? 0, n[2] ?? 0);
    this.colours.push(rgba[0] ?? 0, rgba[1] ?? 0, rgba[2] ?? 0, rgba[3] ?? 255);
    this.parts.push(part);
    return index;
  }

  triangle(a: number, b: number, c: number, transparent: boolean): void {
    (transparent ? this.transparent : this.opaque).push(a, b, c);
  }

  build(): BakedMesh {
    return {
      positions: Float32Array.from(this.positions),
      normals: Float32Array.from(this.normals),
      colours: Uint8Array.from(this.colours),
      parts: Uint16Array.from(this.parts),
      indices: Uint32Array.from([...this.opaque, ...this.transparent]),
      opaqueIndexCount: this.opaque.length,
    };
  }
}

function checkPartCount(count: number): void {
  if (count > 0xffff) throw new RangeError(`a model of ${count} parts does not fit a 16-bit part index`);
}

/** Simplified parts (by part index) into one mesh, with normals creased at CREASE_DEG. */
export function packSimplified(
  parts: readonly (SimplifiedPart | undefined)[],
  table: ColourTable,
): { mesh: BakedMesh; unknownColours: number[] } {
  checkPartCount(parts.length);
  const out = new Builder(table);
  const cosCrease = Math.cos((CREASE_DEG * Math.PI) / 180);
  parts.forEach((part, partIndex) => {
    if (part === undefined) return;
    const { positions: p, indices, colours } = part;
    const nt = colours.length;
    const face = new Float64Array(nt * 3);
    const unit = new Float64Array(nt * 3);
    const around: number[][] = Array.from({ length: p.length / 3 }, () => []);
    for (let t = 0; t < nt; t++) {
      const a = (indices[t * 3] ?? 0) * 3;
      const b = (indices[t * 3 + 1] ?? 0) * 3;
      const c = (indices[t * 3 + 2] ?? 0) * 3;
      const ux = (p[b] ?? 0) - (p[a] ?? 0);
      const uy = (p[b + 1] ?? 0) - (p[a + 1] ?? 0);
      const uz = (p[b + 2] ?? 0) - (p[a + 2] ?? 0);
      const vx = (p[c] ?? 0) - (p[a] ?? 0);
      const vy = (p[c + 1] ?? 0) - (p[a + 1] ?? 0);
      const vz = (p[c + 2] ?? 0) - (p[a + 2] ?? 0);
      const nx = uy * vz - uz * vy;
      const ny = uz * vx - ux * vz;
      const nz = ux * vy - uy * vx;
      const length = Math.hypot(nx, ny, nz) || 1;
      face.set([nx, ny, nz], t * 3);
      unit.set([nx / length, ny / length, nz / length], t * 3);
      for (let j = 0; j < 3; j++) around[indices[t * 3 + j] ?? 0]?.push(t);
    }
    const made = new Map<string, number>();
    for (let t = 0; t < nt; t++) {
      const code = colours[t] ?? 0;
      const rgba = out.rgba(code);
      const corners: number[] = [];
      for (let j = 0; j < 3; j++) {
        const v = indices[t * 3 + j] ?? 0;
        let nx = 0;
        let ny = 0;
        let nz = 0;
        for (const f of around[v] ?? []) {
          const dot =
            (unit[f * 3] ?? 0) * (unit[t * 3] ?? 0) +
            (unit[f * 3 + 1] ?? 0) * (unit[t * 3 + 1] ?? 0) +
            (unit[f * 3 + 2] ?? 0) * (unit[t * 3 + 2] ?? 0);
          if (dot < cosCrease) continue;
          nx += face[f * 3] ?? 0;
          ny += face[f * 3 + 1] ?? 0;
          nz += face[f * 3 + 2] ?? 0;
        }
        const length = Math.hypot(nx, ny, nz) || 1;
        const n = [nx / length, ny / length, nz / length];
        const key = `${v}|${code}|${n.map((x) => Math.round(x * 1000)).join(",")}`;
        let index = made.get(key);
        if (index === undefined) {
          index = out.vertex(partIndex, [p[v * 3] ?? 0, p[v * 3 + 1] ?? 0, p[v * 3 + 2] ?? 0], n, rgba);
          made.set(key, index);
        }
        corners.push(index);
      }
      out.triangle(corners[0] ?? 0, corners[1] ?? 0, corners[2] ?? 0, (rgba[3] ?? 255) < 255);
    }
  });
  return { mesh: out.build(), unknownColours: [...out.unknownColours].sort((a, b) => a - b) };
}

/** Every part's own mesh at one distance version, unchanged: the full-brick view. */
export function packParts(
  parts: readonly Part[],
  lookup: LodLookup,
  table: ColourTable,
  include: (index: number) => boolean = () => true,
): { mesh: BakedMesh; unknownColours: number[] } {
  checkPartCount(parts.length);
  const out = new Builder(table);
  parts.forEach((part, partIndex) => {
    const mesh = include(partIndex) ? lookup(part.ldraw) : undefined;
    if (mesh === undefined) return;
    const [x, y, z, a, b, c, d, e, f, g, h, i] = part.transform;
    const flip = determinant(part.transform) < 0;
    const made = new Map<number, number>();
    const { positions: p, normals: n, indices, triangleColours } = mesh;
    for (let t = 0; t < indices.length / 3; t++) {
      const slot = triangleColours[t] ?? -1;
      const code = slot === -1 ? part.colour : slot === -2 ? (table.edge.get(part.colour) ?? 0) : slot;
      const rgba = out.rgba(code);
      const corners: number[] = [];
      for (let j = 0; j < 3; j++) {
        const v = indices[t * 3 + j] ?? 0;
        // Vertices are shared between triangles of the same colour only.
        const key = v * 0x10000000 + (code & 0xfffffff);
        let index = made.get(key);
        if (index === undefined) {
          const px = p[v * 3] ?? 0;
          const py = p[v * 3 + 1] ?? 0;
          const pz = p[v * 3 + 2] ?? 0;
          const nx = n[v * 3] ?? 0;
          const ny = n[v * 3 + 1] ?? 0;
          const nz = n[v * 3 + 2] ?? 0;
          const wx = a * nx + b * ny + c * nz;
          const wy = d * nx + e * ny + f * nz;
          const wz = g * nx + h * ny + i * nz;
          const length = Math.hypot(wx, wy, wz) || 1;
          index = out.vertex(
            partIndex,
            [a * px + b * py + c * pz + x, d * px + e * py + f * pz + y, g * px + h * py + i * pz + z],
            [wx / length, wy / length, wz / length],
            rgba,
          );
          made.set(key, index);
        }
        corners.push(index);
      }
      const [c0 = 0, c1 = 0, c2 = 0] = corners;
      if (flip) out.triangle(c0, c2, c1, (rgba[3] ?? 255) < 255);
      else out.triangle(c0, c1, c2, (rgba[3] ?? 255) < 255);
    }
  });
  return { mesh: out.build(), unknownColours: [...out.unknownColours].sort((a, b) => a - b) };
}
