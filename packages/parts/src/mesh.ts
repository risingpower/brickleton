// Soup to indexed mesh: drops degenerate triangles, welds vertices, smooths normals. Pure TS.
//
// Normals follow the LDraw convention: a type 2 (edge) line marks a hard crease; a type 5 (conditional) line marks
// a smooth edge of a curved surface. Two triangles sharing an edge are smoothed together unless a type 2 line lies
// on that edge or the faces meet at more than SMOOTH_ANGLE_DEG (which catches unmarked hard edges and triangles of
// opposite winding in uncertified files). Everything else is shaded flat.
import type { Soup } from "./flatten.ts";
import { FEATURE_CODE, type Feature, FLAG_DOUBLE_SIDED, type MeshLod } from "./types.ts";

export const SMOOTH_ANGLE_DEG = 60;
const SMOOTH_COS = Math.cos((SMOOTH_ANGLE_DEG * Math.PI) / 180);
/** Positions closer than this (LDU) are the same point for welding and edge matching. */
const WELD = 1e-4;
/** Triangles with twice-area below this (LDU²) are dropped as degenerate. */
const MIN_AREA2 = 1e-9;

/** Keeps only triangles and lines whose feature passes. */
export function filterSoup(soup: Soup, keep: (f: Feature) => boolean): Soup {
  const out: Soup = {
    ...soup,
    triangles: [],
    triangleColours: [],
    triangleFeatures: [],
    triangleDoubleSided: [],
    edges: [],
    edgeColours: [],
    edgeFeatures: [],
    conditionals: [],
    conditionalColours: [],
    conditionalFeatures: [],
  };
  soup.triangleFeatures.forEach((f, t) => {
    if (!keep(f)) return;
    out.triangles.push(...soup.triangles.slice(t * 9, t * 9 + 9));
    out.triangleColours.push(soup.triangleColours[t] ?? 0);
    out.triangleFeatures.push(f);
    out.triangleDoubleSided.push(soup.triangleDoubleSided[t] ?? true);
  });
  soup.edgeFeatures.forEach((f, e) => {
    if (!keep(f)) return;
    out.edges.push(...soup.edges.slice(e * 6, e * 6 + 6));
    out.edgeColours.push(soup.edgeColours[e] ?? 0);
    out.edgeFeatures.push(f);
  });
  soup.conditionalFeatures.forEach((f, e) => {
    if (!keep(f)) return;
    out.conditionals.push(...soup.conditionals.slice(e * 12, e * 12 + 12));
    out.conditionalColours.push(soup.conditionalColours[e] ?? 0);
    out.conditionalFeatures.push(f);
  });
  return out;
}

class PointIndex {
  private readonly ids = new Map<string, number>();
  readonly coords: number[] = [];

  id(x: number, y: number, z: number): number {
    const key = `${Math.round(x / WELD)},${Math.round(y / WELD)},${Math.round(z / WELD)}`;
    let id = this.ids.get(key);
    if (id === undefined) {
      id = this.ids.size;
      this.ids.set(key, id);
      this.coords.push(x, y, z);
    }
    return id;
  }

  find(x: number, y: number, z: number): number | undefined {
    return this.ids.get(`${Math.round(x / WELD)},${Math.round(y / WELD)},${Math.round(z / WELD)}`);
  }
}

function edgeKey(a: number, b: number): string {
  return a < b ? `${a}:${b}` : `${b}:${a}`;
}

function find(parent: number[], i: number): number {
  let root = i;
  while ((parent[root] ?? root) !== root) root = parent[root] ?? root;
  let cur = i;
  while (cur !== root) {
    const next = parent[cur] ?? root;
    parent[cur] = root;
    cur = next;
  }
  return root;
}

export function buildMesh(soup: Soup): MeshLod {
  const points = new PointIndex();
  const triPoints: number[] = []; // 3 point ids per kept triangle
  const faceNormals: number[] = []; // area-weighted, 3 per kept triangle
  const kept: number[] = []; // source triangle index per kept triangle
  const count = soup.triangleColours.length;
  for (let t = 0; t < count; t++) {
    const p = soup.triangles.slice(t * 9, t * 9 + 9);
    const [ax = 0, ay = 0, az = 0, bx = 0, by = 0, bz = 0, cx = 0, cy = 0, cz = 0] = p;
    const ux = bx - ax;
    const uy = by - ay;
    const uz = bz - az;
    const vx = cx - ax;
    const vy = cy - ay;
    const vz = cz - az;
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    if (Math.hypot(nx, ny, nz) < MIN_AREA2) continue;
    const ia = points.id(ax, ay, az);
    const ib = points.id(bx, by, bz);
    const ic = points.id(cx, cy, cz);
    if (ia === ib || ib === ic || ia === ic) continue;
    triPoints.push(ia, ib, ic);
    faceNormals.push(nx, ny, nz);
    kept.push(t);
  }
  const triCount = kept.length;

  // Hard edges: type 2 lines whose endpoints are mesh points.
  const hard = new Set<string>();
  for (let e = 0; e < soup.edgeColours.length; e++) {
    const [x1 = 0, y1 = 0, z1 = 0, x2 = 0, y2 = 0, z2 = 0] = soup.edges.slice(e * 6, e * 6 + 6);
    const a = points.find(x1, y1, z1);
    const b = points.find(x2, y2, z2);
    if (a !== undefined && b !== undefined) hard.add(edgeKey(a, b));
  }

  // Corners that share a smooth edge are unioned, so each group shades as one surface.
  const parent = Array.from({ length: triCount * 3 }, (_, i) => i);
  const byEdge = new Map<string, number[]>(); // edge -> triangle indices
  for (let t = 0; t < triCount; t++) {
    for (let k = 0; k < 3; k++) {
      const key = edgeKey(triPoints[t * 3 + k] ?? 0, triPoints[t * 3 + ((k + 1) % 3)] ?? 0);
      const list = byEdge.get(key);
      if (list === undefined) byEdge.set(key, [t]);
      else list.push(t);
    }
  }
  const unit = (t: number): [number, number, number] => {
    const x = faceNormals[t * 3] ?? 0;
    const y = faceNormals[t * 3 + 1] ?? 0;
    const z = faceNormals[t * 3 + 2] ?? 0;
    const len = Math.hypot(x, y, z);
    return [x / len, y / len, z / len];
  };
  const cornerOf = (t: number, point: number): number => {
    for (let k = 0; k < 3; k++) if (triPoints[t * 3 + k] === point) return t * 3 + k;
    return -1;
  };
  for (const [key, tris] of byEdge) {
    if (hard.has(key) || tris.length < 2) continue;
    const [a, b] = key.split(":").map(Number);
    if (a === undefined || b === undefined) continue;
    for (let i = 0; i < tris.length; i++) {
      for (let j = i + 1; j < tris.length; j++) {
        const ti = tris[i] ?? 0;
        const tj = tris[j] ?? 0;
        const [x1, y1, z1] = unit(ti);
        const [x2, y2, z2] = unit(tj);
        if (x1 * x2 + y1 * y2 + z1 * z2 < SMOOTH_COS) continue;
        for (const point of [a, b]) {
          const ra = find(parent, cornerOf(ti, point));
          const rb = find(parent, cornerOf(tj, point));
          if (ra !== rb) parent[Math.max(ra, rb)] = Math.min(ra, rb);
        }
      }
    }
  }
  const groupSum = new Map<number, [number, number, number]>();
  for (let c = 0; c < triCount * 3; c++) {
    const root = find(parent, c);
    const t = Math.floor(c / 3);
    const sum = groupSum.get(root) ?? [0, 0, 0];
    sum[0] += faceNormals[t * 3] ?? 0;
    sum[1] += faceNormals[t * 3 + 1] ?? 0;
    sum[2] += faceNormals[t * 3 + 2] ?? 0;
    groupSum.set(root, sum);
  }

  // Vertices: one per (point, normal) pair, in first-use order.
  const vertexIds = new Map<string, number>();
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  for (let c = 0; c < triCount * 3; c++) {
    const point = triPoints[c] ?? 0;
    const [sx, sy, sz] = groupSum.get(find(parent, c)) ?? [0, 1, 0];
    const len = Math.hypot(sx, sy, sz) || 1;
    const nx = Math.fround(sx / len);
    const ny = Math.fround(sy / len);
    const nz = Math.fround(sz / len);
    const key = `${point}|${nx},${ny},${nz}`;
    let v = vertexIds.get(key);
    if (v === undefined) {
      v = vertexIds.size;
      vertexIds.set(key, v);
      positions.push(
        points.coords[point * 3] ?? 0,
        points.coords[point * 3 + 1] ?? 0,
        points.coords[point * 3 + 2] ?? 0,
      );
      normals.push(nx, ny, nz);
    }
    indices.push(v);
  }

  const vertexCount = positions.length / 3;
  return {
    positions: Float32Array.from(positions),
    normals: Float32Array.from(normals),
    indices: vertexCount <= 0x10000 ? Uint16Array.from(indices) : Uint32Array.from(indices),
    triangleColours: Int32Array.from(kept, (t) => soup.triangleColours[t] ?? 0),
    triangleFeatures: Uint8Array.from(kept, (t) => FEATURE_CODE[soup.triangleFeatures[t] ?? "body"]),
    triangleFlags: Uint8Array.from(kept, (t) => (soup.triangleDoubleSided[t] ? FLAG_DOUBLE_SIDED : 0)),
    edges: Float32Array.from(soup.edges),
    edgeColours: Int32Array.from(soup.edgeColours),
    conditionals: Float32Array.from(soup.conditionals),
    conditionalColours: Int32Array.from(soup.conditionalColours),
  };
}
