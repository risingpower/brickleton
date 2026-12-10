// In-memory LDraw and shadow libraries for tests.
import { createConverter, type FileReader, type MeshLod, type PartMesh } from "../src/index.ts";

export function memoryReader(files: Record<string, string>): FileReader {
  const lower = new Map(Object.entries(files).map(([path, text]) => [path.toLowerCase(), text]));
  return (path) => lower.get(path.toLowerCase());
}

export const LDCONFIG = [
  "0 LDraw.org Configuration File",
  "0 !LDRAW_ORG Configuration UPDATE 2026-01-01",
  "0 !COLOUR Black CODE 0 VALUE #1B2A34 EDGE #808080",
  "0 !COLOUR Red CODE 4 VALUE #B40000 EDGE #333333",
  "0 !COLOUR Main_Colour CODE 16 VALUE #7F7F7F EDGE #333333",
  "0 !COLOUR Edge_Colour CODE 24 VALUE #7F7F7F EDGE #333333",
].join("\n");

export function convert(id: string, library: Record<string, string>, shadow: Record<string, string> = {}): PartMesh {
  const converter = createConverter(memoryReader({ "ldconfig.ldr": LDCONFIG, ...library }), memoryReader(shadow));
  const result = converter.convert(id);
  if (result === undefined) throw new Error(`no part ${id}`);
  if (result.missing.length > 0) throw new Error(`missing ${result.missing.join(", ")}`);
  return result.mesh;
}

/** Triangle t's three corner positions. */
export function corners(lod: MeshLod, t: number): [number, number, number][] {
  return [0, 1, 2].map((k) => {
    const v = lod.indices[t * 3 + k] ?? 0;
    return [lod.positions[v * 3] ?? 0, lod.positions[v * 3 + 1] ?? 0, lod.positions[v * 3 + 2] ?? 0];
  }) as [number, number, number][];
}

/** Unnormalised geometric normal of triangle t from its winding. */
export function faceNormal(lod: MeshLod, t: number): [number, number, number] {
  const [a, b, c] = corners(lod, t);
  if (a === undefined || b === undefined || c === undefined) throw new Error("bad triangle");
  const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const [u0 = 0, u1 = 0, u2 = 0] = u;
  const [v0 = 0, v1 = 0, v2 = 0] = v;
  return [u1 * v2 - u2 * v1, u2 * v0 - u0 * v2, u0 * v1 - u1 * v0];
}

/** Sign of the Y component of triangle t's winding normal: +1, -1 or 0. */
export function windingY(lod: MeshLod, t: number): number {
  return Math.sign(faceNormal(lod, t)[1]);
}

/** A triangle in the XZ plane whose winding normal points to +Y when read as written (a, b, c). */
export const TRI_UP = "0 0 0 0 0 10 10 0 0";
