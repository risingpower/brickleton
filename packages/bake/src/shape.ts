// A build's shape on the ground: which studs of its lot it really covers, and which of those are its
// base. The town uses it so an L-shaped build leaves its notch free (a boat can moor beside a pier),
// and so a house with a pier stands on grass while the pier is over water.
//
// One character per stud, rows joined by "/", in the town's frame (x to the right, z towards the
// viewer, LDraw's z flipped), the lot centred on the model as the game draws it:
//   "." nothing there;
//   "#" the build stands here (its base, or anything on the ground when it has no base);
//   "~" on the ground but off the base: a pier, a jetty, a yard;
//   "^" only overhead (a rotor, a balcony): covered, but not standing on the ground.
// The base is the largest part touching the ground, when it is a baseplate-sized part (6 x 6 studs
// or more); a build without one (a car, a boat) has no "~".

import type { BakedMesh } from "./pack.ts";

const STUD = 20;
/** Parts this close (LDU) to the lowest point stand on the ground. */
const ON_GROUND = 4;
/** A part's box is shrunk by this much (LDU) so touching a stud's edge doesn't cover it. */
const INSET = 3;
/** Smallest base, in studs. */
const MIN_BASE = 36;
/** Smallest pier: a patch of ground off the base smaller than this is just ground (a hose, a cone). */
const MIN_PIER = 6;

export type ShapeCell = "." | "#" | "~" | "^";

export function shapeOf(
  mesh: BakedMesh,
  bounds: { readonly min: readonly number[]; readonly max: readonly number[] },
): string {
  const [x0 = 0, , z0 = 0] = bounds.min;
  const [x1 = 0, groundY = 0, z1 = 0] = bounds.max;
  const width = Math.max(1, Math.ceil((x1 - x0) / STUD - 1e-6));
  const depth = Math.max(1, Math.ceil((z1 - z0) / STUD - 1e-6));
  // The lot is centred on the model, as the town draws it.
  const left = (x0 + x1) / 2 - (width * STUD) / 2;
  const far = (z0 + z1) / 2 + (depth * STUD) / 2;

  // Each part's box, from its vertices.
  const boxes = new Map<number, { x0: number; x1: number; z0: number; z1: number; y1: number }>();
  for (let v = 0; v < mesh.parts.length; v++) {
    const part = mesh.parts[v] ?? 0;
    const x = mesh.positions[v * 3] ?? 0;
    const y = mesh.positions[v * 3 + 1] ?? 0;
    const z = mesh.positions[v * 3 + 2] ?? 0;
    const b = boxes.get(part);
    if (b === undefined) boxes.set(part, { x0: x, x1: x, z0: z, z1: z, y1: y });
    else {
      b.x0 = Math.min(b.x0, x);
      b.x1 = Math.max(b.x1, x);
      b.z0 = Math.min(b.z0, z);
      b.z1 = Math.max(b.z1, z);
      b.y1 = Math.max(b.y1, y);
    }
  }
  /** The studs (i, j) a box covers. */
  const studs = (b: { x0: number; x1: number; z0: number; z1: number }): [number, number][] => {
    const out: [number, number][] = [];
    const i0 = Math.max(0, Math.floor((b.x0 + INSET - left) / STUD));
    const i1 = Math.min(width - 1, Math.floor((b.x1 - INSET - left) / STUD));
    const j0 = Math.max(0, Math.floor((far - (b.z1 - INSET)) / STUD));
    const j1 = Math.min(depth - 1, Math.floor((far - (b.z0 + INSET)) / STUD));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) out.push([i, j]);
    return out;
  };

  const cells: ShapeCell[] = new Array<ShapeCell>(width * depth).fill(".");
  const grounded = [...boxes.values()].filter((b) => b.y1 >= groundY - ON_GROUND);
  const largest = grounded.map((b) => ({ b, area: studs(b).length })).sort((a, b) => b.area - a.area)[0];
  const base =
    largest !== undefined && largest.area >= MIN_BASE
      ? new Set(studs(largest.b).map(([i, j]) => j * width + i))
      : undefined;
  for (const b of boxes.values()) {
    const onGround = b.y1 >= groundY - ON_GROUND;
    for (const [i, j] of studs(b)) {
      const k = j * width + i;
      const now = cells[k];
      if (!onGround) {
        if (now === ".") cells[k] = "^";
        continue;
      }
      cells[k] = base === undefined || base.has(k) ? "#" : now === "#" ? "#" : "~";
    }
  }
  if (base !== undefined) for (const k of base) cells[k] = "#";
  // Off-base patches too small to be a pier stand on the ground like the rest.
  const seen = new Set<number>();
  for (let k = 0; k < cells.length; k++) {
    if (cells[k] !== "~" || seen.has(k)) continue;
    const patch = [k];
    seen.add(k);
    for (let n = 0; n < patch.length; n++) {
      const at = patch[n] ?? 0;
      const i = at % width;
      for (const next of [at - width, at + width, i > 0 ? at - 1 : -1, i < width - 1 ? at + 1 : -1]) {
        if (next >= 0 && next < cells.length && cells[next] === "~" && !seen.has(next)) {
          seen.add(next);
          patch.push(next);
        }
      }
    }
    if (patch.length < MIN_PIER) for (const at of patch) cells[at] = "#";
  }
  const rows: string[] = [];
  for (let j = 0; j < depth; j++) rows.push(cells.slice(j * width, (j + 1) * width).join(""));
  return rows.join("/");
}
