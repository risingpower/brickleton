// Which triangles can be seen at all: a software depth buffer rendered orthographically from many
// directions around the model. A triangle that wins no pixel in any view, and whose centroid is
// behind the nearest surface in every view, is inside the build and can go.

import type { Soup } from "./expand.ts";

export type Vec3 = readonly [number, number, number];

export interface VisibilityOptions {
  /** Pixel size in LDU. At 1 or less, a 1 LDU feature covers a pixel. */
  readonly pixel: number;
  /** Directions to look from (unit vectors from the model towards the camera, LDraw axes). */
  readonly directions: readonly Vec3[];
  /** A centroid this close (LDU) to the nearest surface still counts as on it. */
  readonly epsilon: number;
  /**
   * The model stands on the ground at LDraw y = `y`. A view from below the horizon stands for a
   * street-level camera whose eye is at least `eyeHeight` LDU above the ground, so in such views
   * triangles wholly below that height cannot be seen (they still hide what is behind them).
   */
  readonly ground?: { readonly y: number; readonly eyeHeight: number };
}

export interface Visibility {
  /** 1 for each triangle seen in at least one view. */
  readonly visible: Uint8Array;
  readonly views: number;
}

function normalise(v: Vec3): [number, number, number] {
  const length = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / length, v[1] / length, v[2] / length];
}

/**
 * The vertices of an icosahedron subdivided twice (162 directions), keeping those at or above
 * `minElevationDeg` (models stand on the ground, so most of the underside is never seen).
 * Elevation is measured from the horizontal plane, up being -Y in LDraw.
 */
export function viewDirections(minElevationDeg = -20): Vec3[] {
  const t = (1 + Math.sqrt(5)) / 2;
  const corners: Vec3[] = [
    [-1, t, 0],
    [1, t, 0],
    [-1, -t, 0],
    [1, -t, 0],
    [0, -1, t],
    [0, 1, t],
    [0, -1, -t],
    [0, 1, -t],
    [t, 0, -1],
    [t, 0, 1],
    [-t, 0, -1],
    [-t, 0, 1],
  ];
  let vertices = corners.map(normalise);
  let faces: [number, number, number][] = [
    [0, 11, 5],
    [0, 5, 1],
    [0, 1, 7],
    [0, 7, 10],
    [0, 10, 11],
    [1, 5, 9],
    [5, 11, 4],
    [11, 10, 2],
    [10, 7, 6],
    [7, 1, 8],
    [3, 9, 4],
    [3, 4, 2],
    [3, 2, 6],
    [3, 6, 8],
    [3, 8, 9],
    [4, 9, 5],
    [2, 4, 11],
    [6, 2, 10],
    [8, 6, 7],
    [9, 8, 1],
  ];
  for (let level = 0; level < 2; level++) {
    const midpoints = new Map<string, number>();
    const mid = (a: number, b: number): number => {
      const key = a < b ? `${a}:${b}` : `${b}:${a}`;
      const known = midpoints.get(key);
      if (known !== undefined) return known;
      const p = vertices[a] ?? [0, 0, 0];
      const q = vertices[b] ?? [0, 0, 0];
      vertices.push(normalise([(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2]));
      midpoints.set(key, vertices.length - 1);
      return vertices.length - 1;
    };
    faces = faces.flatMap(([a, b, c]) => {
      const ab = mid(a, b);
      const bc = mid(b, c);
      const ca = mid(c, a);
      return [
        [a, ab, ca],
        [b, bc, ab],
        [c, ca, bc],
        [ab, bc, ca],
      ] as [number, number, number][];
    });
  }
  const minUp = Math.sin((minElevationDeg * Math.PI) / 180);
  vertices = vertices.filter((v) => -v[1] >= minUp - 1e-9);
  return vertices;
}

/**
 * Visibility of every triangle in `soup`. Transparent triangles (`transparent[t]` = 1) are tested
 * against the opaque depth but do not hide what is behind them.
 */
export function visibleTriangles(soup: Soup, transparent: Uint8Array, options: VisibilityOptions): Visibility {
  const { positions, count } = soup;
  const visible = new Uint8Array(count);
  if (count === 0) return { visible, views: 0 };
  const sx = new Float32Array(count * 3);
  const sy = new Float32Array(count * 3);
  const sz = new Float32Array(count * 3);
  let depth = new Float32Array(0);
  let winner = new Int32Array(0);
  const low = new Uint8Array(count);
  if (options.ground !== undefined) {
    // LDraw is -Y up: heights above the ground are ground.y - y.
    const below = options.ground.y - options.ground.eyeHeight;
    for (let t = 0; t < count; t++) {
      const k = t * 9;
      low[t] =
        (positions[k + 1] ?? 0) > below && (positions[k + 4] ?? 0) > below && (positions[k + 7] ?? 0) > below ? 1 : 0;
    }
  }

  for (const direction of options.directions) {
    // Camera looks along -c; screen axes u (right) and v (up) are perpendicular to it.
    const c = normalise(direction);
    // Up is -Y, so the camera is below the horizon when c points to +Y.
    const street = options.ground !== undefined && c[1] > 1e-9;
    const skip = (t: number): boolean => street && low[t] === 1;
    const helper: Vec3 = Math.abs(c[1]) > 0.9 ? [1, 0, 0] : [0, -1, 0];
    const u = normalise([
      helper[1] * c[2] - helper[2] * c[1],
      helper[2] * c[0] - helper[0] * c[2],
      helper[0] * c[1] - helper[1] * c[0],
    ]);
    const v: Vec3 = [c[1] * u[2] - c[2] * u[1], c[2] * u[0] - c[0] * u[2], c[0] * u[1] - c[1] * u[0]];

    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    for (let k = 0; k < count * 3; k++) {
      const px = positions[k * 3] ?? 0;
      const py = positions[k * 3 + 1] ?? 0;
      const pz = positions[k * 3 + 2] ?? 0;
      const x = (px * u[0] + py * u[1] + pz * u[2]) / options.pixel;
      const y = (px * v[0] + py * v[1] + pz * v[2]) / options.pixel;
      sx[k] = x;
      sy[k] = y;
      // Larger is nearer the camera.
      sz[k] = px * c[0] + py * c[1] + pz * c[2];
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    const ox = Math.floor(minX) - 1;
    const oy = Math.floor(minY) - 1;
    const width = Math.ceil(maxX) - ox + 2;
    const height = Math.ceil(maxY) - oy + 2;
    const size = width * height;
    if (depth.length < size) {
      depth = new Float32Array(size);
      winner = new Int32Array(size);
    }
    depth.fill(Number.NEGATIVE_INFINITY, 0, size);
    winner.fill(-1, 0, size);

    const raster = (t: number, write: boolean): boolean => {
      const k = t * 3;
      const x0 = (sx[k] ?? 0) - ox;
      const y0 = (sy[k] ?? 0) - oy;
      const x1 = (sx[k + 1] ?? 0) - ox;
      const y1 = (sy[k + 1] ?? 0) - oy;
      const x2 = (sx[k + 2] ?? 0) - ox;
      const y2 = (sy[k + 2] ?? 0) - oy;
      const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
      if (area === 0) return false;
      const z0 = sz[k] ?? 0;
      const z1 = sz[k + 1] ?? 0;
      const z2 = sz[k + 2] ?? 0;
      // Pixel centres at integer + 0.5.
      const left = Math.max(0, Math.ceil(Math.min(x0, x1, x2) - 0.5));
      const right = Math.min(width - 1, Math.floor(Math.max(x0, x1, x2) - 0.5));
      const bottom = Math.max(0, Math.ceil(Math.min(y0, y1, y2) - 0.5));
      const top = Math.min(height - 1, Math.floor(Math.max(y0, y1, y2) - 0.5));
      let passed = false;
      for (let py = bottom; py <= top; py++) {
        const cy = py + 0.5;
        for (let px = left; px <= right; px++) {
          const cx = px + 0.5;
          const w0 = ((x1 - cx) * (y2 - cy) - (x2 - cx) * (y1 - cy)) / area;
          const w1 = ((x2 - cx) * (y0 - cy) - (x0 - cx) * (y2 - cy)) / area;
          const w2 = 1 - w0 - w1;
          if (w0 < 0 || w1 < 0 || w2 < 0) continue;
          const z = w0 * z0 + w1 * z1 + w2 * z2;
          const at = py * width + px;
          if (z > (depth[at] ?? 0)) {
            if (!write) return true;
            depth[at] = z;
            winner[at] = t;
            passed = true;
          }
        }
      }
      return passed;
    };

    for (let t = 0; t < count; t++) if (transparent[t] === 0) raster(t, true);
    for (let at = 0; at < size; at++) {
      const t = winner[at] ?? -1;
      if (t >= 0 && !skip(t)) visible[t] = 1;
    }
    for (let t = 0; t < count; t++) {
      if (visible[t] === 1 || skip(t)) continue;
      if (transparent[t] === 1 && raster(t, false)) {
        visible[t] = 1;
        continue;
      }
      // Too small (or too edge-on) to win a pixel centre: is its centroid on the nearest surface?
      const k = t * 3;
      const cx = ((sx[k] ?? 0) + (sx[k + 1] ?? 0) + (sx[k + 2] ?? 0)) / 3 - ox;
      const cy = ((sy[k] ?? 0) + (sy[k + 1] ?? 0) + (sy[k + 2] ?? 0)) / 3 - oy;
      const cz = ((sz[k] ?? 0) + (sz[k + 1] ?? 0) + (sz[k + 2] ?? 0)) / 3;
      const at = Math.floor(cy) * width + Math.floor(cx);
      if (cz >= (depth[at] ?? 0) - options.epsilon) visible[t] = 1;
    }
  }
  return { visible, views: options.directions.length };
}
