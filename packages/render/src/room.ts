// Room in or on a build for something smaller: a car in a garage, a chest in a house or on a
// truck's bed. The build's upward-facing surfaces are dropped onto its stud grid, each stud keeping
// the heights of the floors above it and the headroom over each; the spot chosen is where the
// whole of the smaller build fits on one floor with room above it. Covered spots (inside) come
// before open ones (on top), then the lowest floor, then the nearest to the middle.

/** Something to find room for: its footprint and height, studs. */
export interface RoomSize {
  readonly width: number;
  readonly depth: number;
  readonly height: number;
}

/** A spot in the host's own frame: the middle of the lot at (0, 0), unturned, studs. */
export interface RoomSpot {
  /** Offset of the parked build's middle from the host lot's middle. */
  readonly x: number;
  readonly z: number;
  /** The floor it rests on. */
  readonly y: number;
  /** 0 or 1 quarter turns (it turns to fit). */
  readonly turns: 0 | 1;
  /** Whether there is something over it (inside) or open sky (on top). */
  readonly covered: boolean;
}

/** Floors closer than this (studs) are one floor: a stud's top and the plate it stands on. */
const SAME_FLOOR = 0.3;
/** The thickness taken off the headroom under a ceiling, studs (a plate). */
const CEILING = 0.4;

/**
 * `positions` and `indices` are the host's full-brick mesh in the host's frame (studs, +y up, the
 * lot's middle at the origin); `width` and `depth` its lot, studs. `taken` are spots already used.
 */
export function findRoom(
  positions: ArrayLike<number>,
  indices: ArrayLike<number>,
  width: number,
  depth: number,
  size: RoomSize,
  taken: readonly (RoomSpot & RoomSize)[] = [],
): RoomSpot | undefined {
  const heights: number[][] = Array.from({ length: width * depth }, () => []);
  const at = (v: number, k: number) => positions[v * 3 + k] ?? 0;
  for (let t = 0; t + 2 < indices.length; t += 3) {
    const a = indices[t] ?? 0;
    const b = indices[t + 1] ?? 0;
    const c = indices[t + 2] ?? 0;
    const [ax, ay, az] = [at(a, 0), at(a, 1), at(a, 2)];
    const [bx, by, bz] = [at(b, 0), at(b, 1), at(b, 2)];
    const [cx, cy, cz] = [at(c, 0), at(c, 1), at(c, 2)];
    // Its normal, by the winding (counter-clockwise is the front).
    const nx = (by - ay) * (cz - az) - (bz - az) * (cy - ay);
    const ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
    const nz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    const length = Math.hypot(nx, ny, nz);
    if (length === 0 || ny / length < 0.5) continue;
    // The stud middles under it.
    const i0 = Math.max(0, Math.ceil(Math.min(ax, bx, cx) + width / 2 - 0.5));
    const i1 = Math.min(width - 1, Math.floor(Math.max(ax, bx, cx) + width / 2 - 0.5));
    const j0 = Math.max(0, Math.ceil(Math.min(az, bz, cz) + depth / 2 - 0.5));
    const j1 = Math.min(depth - 1, Math.floor(Math.max(az, bz, cz) + depth / 2 - 0.5));
    const area = (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
    if (area === 0) continue;
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const px = i + 0.5 - width / 2;
        const pz = j + 0.5 - depth / 2;
        // Barycentric coordinates in the ground plane.
        const u = ((bx - px) * (cz - pz) - (bz - pz) * (cx - px)) / area;
        const v = ((cx - px) * (az - pz) - (cz - pz) * (ax - px)) / area;
        const w = 1 - u - v;
        if (u < -1e-6 || v < -1e-6 || w < -1e-6) continue;
        heights[j * width + i]?.push(u * ay + v * by + w * cy);
      }
    }
  }
  // Per stud: its floors, highest first, with the headroom over each.
  const floors = heights.map((hs) => {
    const kept: number[] = [];
    for (const h of hs.sort((p, q) => q - p)) {
      const last = kept[kept.length - 1];
      if (last === undefined || last - h > SAME_FLOOR) kept.push(h);
    }
    return kept.map((h, k) => ({ h, room: k === 0 ? Number.POSITIVE_INFINITY : (kept[k - 1] ?? 0) - h - CEILING }));
  });
  const levels = [...new Set(floors.flat().map((f) => Math.round(f.h * 10) / 10))].sort((p, q) => p - q);

  let best: { spot: RoomSpot; score: [number, number, number] } | undefined;
  for (const turns of [0, 1] as const) {
    const w = turns === 0 ? size.width : size.depth;
    const d = turns === 0 ? size.depth : size.width;
    if (w > width || d > depth) continue;
    for (const level of levels) {
      for (let j0 = 0; j0 + d <= depth; j0++) {
        for (let i0 = 0; i0 + w <= width; i0++) {
          let top = Number.NEGATIVE_INFINITY;
          let covered = true;
          let fits = true;
          for (let j = j0; j < j0 + d && fits; j++) {
            for (let i = i0; i < i0 + w && fits; i++) {
              const floor = floors[j * width + i]?.find((f) => Math.abs(f.h - level) <= SAME_FLOOR);
              if (floor === undefined || floor.room < size.height) fits = false;
              else {
                top = Math.max(top, floor.h);
                if (floor.room === Number.POSITIVE_INFINITY) covered = false;
              }
            }
          }
          if (!fits) continue;
          const x = i0 + w / 2 - width / 2;
          const z = j0 + d / 2 - depth / 2;
          const clash = taken.some((o) => {
            const ow = o.turns === 0 ? o.width : o.depth;
            const od = o.turns === 0 ? o.depth : o.width;
            return (
              Math.abs(o.x - x) * 2 < ow + w &&
              Math.abs(o.z - z) * 2 < od + d &&
              Math.abs(o.y - top) < Math.max(o.height, size.height)
            );
          });
          if (clash) continue;
          const score: [number, number, number] = [covered ? 0 : 1, top, Math.hypot(x, z)];
          if (best === undefined || compare(score, best.score) < 0)
            best = { spot: { x, z, y: top, turns, covered }, score };
        }
      }
    }
  }
  return best?.spot;
}

function compare(a: readonly number[], b: readonly number[]): number {
  for (let k = 0; k < a.length; k++) {
    const d = (a[k] ?? 0) - (b[k] ?? 0);
    if (Math.abs(d) > 1e-9) return d;
  }
  return 0;
}
