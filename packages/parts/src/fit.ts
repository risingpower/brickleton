// A part's triangles for placement (core's Fitter), in the booklet reader's order: each file's own
// triangles, then the first halves of its quads (0 1 2), then their second halves (0 2 3), then each subfile's, every
// level transformed in float64 and the whole rounded to float32 at the end. Core samples triangle surfaces in that
// order with the reader's random generator, so the same order gives the same voxels and the same placements.
// No BFC: placement only needs where the surfaces are. Pure TS.
import { type Affine, affineFromLine } from "./flatten.ts";
import { type Library, normaliseName, type ResolvedFile } from "./library.ts";

function apply(m: Affine, src: Float64Array): Float64Array {
  const [a, b, c, d, e, f, g, h, i, x, y, z] = m;
  const out = new Float64Array(src.length);
  for (let k = 0; k < src.length; k += 3) {
    const p0 = src[k] ?? 0;
    const p1 = src[k + 1] ?? 0;
    const p2 = src[k + 2] ?? 0;
    out[k] = p0 * a + p1 * b + p2 * c + x;
    out[k + 1] = p0 * d + p1 * e + p2 * f + y;
    out[k + 2] = p0 * g + p1 * h + p2 * i + z;
  }
  return out;
}

/** 9 numbers per triangle, LDU, part frame. */
export function fitTriangles(library: Library, root: ResolvedFile): Float32Array {
  const cache = new Map<string, Float64Array>();
  const local = (file: ResolvedFile, stack: readonly string[]): Float64Array => {
    const cached = cache.get(file.path);
    if (cached !== undefined) return cached;
    const own: number[] = [];
    const quads: number[][] = [];
    const parts: Float64Array[] = [];
    for (const cmd of file.parsed.commands) {
      if (cmd.type === 3) own.push(...cmd.p.slice(0, 9));
      else if (cmd.type === 4) quads.push(cmd.p.slice(0, 12));
    }
    for (const q of quads) own.push(...q.slice(0, 9));
    for (const q of quads) own.push(...q.slice(0, 3), ...q.slice(6, 12));
    parts.push(Float64Array.from(own));
    for (const cmd of file.parsed.commands) {
      if (cmd.type !== 1) continue;
      const name = normaliseName(cmd.file);
      if (stack.includes(name)) continue; // a recursive reference
      const child = library.resolve(cmd.file);
      if (child === undefined) continue;
      const tris = local(child, [...stack, name]);
      if (tris.length > 0) parts.push(apply(affineFromLine(cmd.m), tris));
    }
    const out = new Float64Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) {
      out.set(p, at);
      at += p.length;
    }
    cache.set(file.path, out);
    return out;
  };
  return Float32Array.from(local(root, [normaliseName(root.path.slice(root.path.lastIndexOf("/") + 1))]));
}
