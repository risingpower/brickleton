// Simplifying one part's visible triangles: weld, then half-edge collapses ordered by quadric error
// (Garland-Heckbert), each collapse moving a vertex onto a neighbour. It runs on one part at a
// time, so no triangle ever mixes parts. Feature edges (open boundaries and colour boundaries)
// carry constraint planes, and a vertex on one may only slide along it, so outlines and colour
// regions keep their shape within the tolerance. Corners of feature lines never move.

export interface PartTriangles {
  /** Nine floats per triangle. */
  readonly positions: ArrayLike<number>;
  /** Colour code per triangle. */
  readonly colours: ArrayLike<number>;
}

export interface SimplifiedPart {
  /** xyz per vertex. */
  readonly positions: Float64Array;
  /** Three per triangle. */
  readonly indices: Uint32Array;
  readonly colours: Int32Array;
}

/** Positions closer than this (LDU) are one vertex. */
const WELD = 1e-3;
/** A collapse may not turn any remaining triangle by more than about 60 degrees. */
const MIN_NORMAL_DOT = 0.5;

class Heap {
  readonly #cost: number[] = [];
  readonly #u: number[] = [];
  readonly #v: number[] = [];

  get size(): number {
    return this.#cost.length;
  }

  #less(i: number, j: number): boolean {
    const ci = this.#cost[i] ?? 0;
    const cj = this.#cost[j] ?? 0;
    if (ci !== cj) return ci < cj;
    const ui = this.#u[i] ?? 0;
    const uj = this.#u[j] ?? 0;
    if (ui !== uj) return ui < uj;
    return (this.#v[i] ?? 0) < (this.#v[j] ?? 0);
  }

  #swap(i: number, j: number): void {
    for (const a of [this.#cost, this.#u, this.#v]) {
      const t = a[i] ?? 0;
      a[i] = a[j] ?? 0;
      a[j] = t;
    }
  }

  push(cost: number, u: number, v: number): void {
    this.#cost.push(cost);
    this.#u.push(u);
    this.#v.push(v);
    let i = this.#cost.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (!this.#less(i, parent)) break;
      this.#swap(i, parent);
      i = parent;
    }
  }

  pop(): [number, number, number] {
    const top: [number, number, number] = [this.#cost[0] ?? 0, this.#u[0] ?? 0, this.#v[0] ?? 0];
    const last = this.#cost.length - 1;
    this.#swap(0, last);
    this.#cost.pop();
    this.#u.pop();
    this.#v.pop();
    let i = 0;
    for (;;) {
      const l = i * 2 + 1;
      const r = l + 1;
      let m = i;
      if (l < last && this.#less(l, m)) m = l;
      if (r < last && this.#less(r, m)) m = r;
      if (m === i) break;
      this.#swap(i, m);
      i = m;
    }
    return top;
  }
}

/** Adds the plane n·p + d = 0 to the quadric at `q[o..o+10]`. */
function addPlane(q: Float64Array, o: number, nx: number, ny: number, nz: number, d: number): void {
  q[o] = (q[o] ?? 0) + nx * nx;
  q[o + 1] = (q[o + 1] ?? 0) + nx * ny;
  q[o + 2] = (q[o + 2] ?? 0) + nx * nz;
  q[o + 3] = (q[o + 3] ?? 0) + nx * d;
  q[o + 4] = (q[o + 4] ?? 0) + ny * ny;
  q[o + 5] = (q[o + 5] ?? 0) + ny * nz;
  q[o + 6] = (q[o + 6] ?? 0) + ny * d;
  q[o + 7] = (q[o + 7] ?? 0) + nz * nz;
  q[o + 8] = (q[o + 8] ?? 0) + nz * d;
  q[o + 9] = (q[o + 9] ?? 0) + d * d;
}

/** Sum of squared distances from (x, y, z) to the planes in quadrics a + b. */
function evaluate(q: Float64Array, a: number, b: number, x: number, y: number, z: number): number {
  const s = (k: number): number => (q[a * 10 + k] ?? 0) + (q[b * 10 + k] ?? 0);
  return (
    s(0) * x * x +
    2 * s(1) * x * y +
    2 * s(2) * x * z +
    2 * s(3) * x +
    s(4) * y * y +
    2 * s(5) * y * z +
    2 * s(6) * y +
    s(7) * z * z +
    2 * s(8) * z +
    s(9)
  );
}

/**
 * Welds and simplifies one part's triangles. With `tolerance` near zero only collapses that keep
 * the surface where it was are made (flat regions merge into fewer triangles); larger values
 * allow each vertex to drift up to about `tolerance` LDU from the planes it started on.
 */
export function simplifyPart(input: PartTriangles, tolerance: number): SimplifiedPart {
  const triangleCount = input.colours.length;
  const keyToVertex = new Map<string, number>();
  const xyz: number[] = [];
  const tris: number[] = [];
  const colours: number[] = [];
  const vertexOf = (x: number, y: number, z: number): number => {
    const key = `${Math.round(x / WELD)},${Math.round(y / WELD)},${Math.round(z / WELD)}`;
    let index = keyToVertex.get(key);
    if (index === undefined) {
      index = xyz.length / 3;
      xyz.push(x, y, z);
      keyToVertex.set(key, index);
    }
    return index;
  };
  for (let t = 0; t < triangleCount; t++) {
    const p = input.positions;
    const a = vertexOf(p[t * 9] ?? 0, p[t * 9 + 1] ?? 0, p[t * 9 + 2] ?? 0);
    const b = vertexOf(p[t * 9 + 3] ?? 0, p[t * 9 + 4] ?? 0, p[t * 9 + 5] ?? 0);
    const c = vertexOf(p[t * 9 + 6] ?? 0, p[t * 9 + 7] ?? 0, p[t * 9 + 8] ?? 0);
    if (a === b || b === c || c === a) continue;
    tris.push(a, b, c);
    colours.push(input.colours[t] ?? 0);
  }
  const pos = Float64Array.from(xyz);
  const nv = pos.length / 3;
  const nt = colours.length;
  const corner = Int32Array.from(tris);
  const alive = new Uint8Array(nt).fill(1);
  const around: number[][] = Array.from({ length: nv }, () => []);
  for (let t = 0; t < nt; t++) for (let j = 0; j < 3; j++) around[corner[t * 3 + j] ?? 0]?.push(t);

  const normalOf = (a: number, b: number, c: number): [number, number, number, number] => {
    const ax = pos[a * 3] ?? 0;
    const ay = pos[a * 3 + 1] ?? 0;
    const az = pos[a * 3 + 2] ?? 0;
    const ux = (pos[b * 3] ?? 0) - ax;
    const uy = (pos[b * 3 + 1] ?? 0) - ay;
    const uz = (pos[b * 3 + 2] ?? 0) - az;
    const vx = (pos[c * 3] ?? 0) - ax;
    const vy = (pos[c * 3 + 1] ?? 0) - ay;
    const vz = (pos[c * 3 + 2] ?? 0) - az;
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    const length = Math.hypot(nx, ny, nz);
    return length === 0 ? [0, 0, 0, 0] : [nx / length, ny / length, nz / length, length];
  };

  // Edges and their triangles, to find feature edges and the vertices that must not move.
  const edgeTris = new Map<number, number[]>();
  const edgeKey = (a: number, b: number): number => (a < b ? a * nv + b : b * nv + a);
  for (let t = 0; t < nt; t++) {
    for (let j = 0; j < 3; j++) {
      const key = edgeKey(corner[t * 3 + j] ?? 0, corner[t * 3 + ((j + 1) % 3)] ?? 0);
      const list = edgeTris.get(key);
      if (list === undefined) edgeTris.set(key, [t]);
      else list.push(t);
    }
  }
  const q = new Float64Array(nv * 10);
  const locked = new Uint8Array(nv);
  const featureDegree = new Uint16Array(nv);
  for (let t = 0; t < nt; t++) {
    const a = corner[t * 3] ?? 0;
    const [nx, ny, nz, area] = normalOf(a, corner[t * 3 + 1] ?? 0, corner[t * 3 + 2] ?? 0);
    if (area === 0) continue;
    const d = -(nx * (pos[a * 3] ?? 0) + ny * (pos[a * 3 + 1] ?? 0) + nz * (pos[a * 3 + 2] ?? 0));
    for (let j = 0; j < 3; j++) addPlane(q, (corner[t * 3 + j] ?? 0) * 10, nx, ny, nz, d);
  }
  for (const [key, list] of edgeTris) {
    const a = Math.floor(key / nv);
    const b = key % nv;
    const feature = list.length === 1 || (list.length === 2 && colours[list[0] ?? 0] !== colours[list[1] ?? 0]);
    if (list.length > 2) {
      locked[a] = 1;
      locked[b] = 1;
      continue;
    }
    if (!feature) continue;
    featureDegree[a] = (featureDegree[a] ?? 0) + 1;
    featureDegree[b] = (featureDegree[b] ?? 0) + 1;
    // A plane through the edge, perpendicular to each face on it, holds the outline in place.
    for (const t of list) {
      const [fx, fy, fz, area] = normalOf(corner[t * 3] ?? 0, corner[t * 3 + 1] ?? 0, corner[t * 3 + 2] ?? 0);
      if (area === 0) continue;
      const ex = (pos[b * 3] ?? 0) - (pos[a * 3] ?? 0);
      const ey = (pos[b * 3 + 1] ?? 0) - (pos[a * 3 + 1] ?? 0);
      const ez = (pos[b * 3 + 2] ?? 0) - (pos[a * 3 + 2] ?? 0);
      let px = ey * fz - ez * fy;
      let py = ez * fx - ex * fz;
      let pz = ex * fy - ey * fx;
      const length = Math.hypot(px, py, pz);
      if (length === 0) continue;
      px /= length;
      py /= length;
      pz /= length;
      const d = -(px * (pos[a * 3] ?? 0) + py * (pos[a * 3 + 1] ?? 0) + pz * (pos[a * 3 + 2] ?? 0));
      addPlane(q, a * 10, px, py, pz, d);
      addPlane(q, b * 10, px, py, pz, d);
    }
  }
  // A vertex on one feature line has two feature edges; any other count is a corner.
  for (let v = 0; v < nv; v++) if (featureDegree[v] !== 0 && featureDegree[v] !== 2) locked[v] = 1;
  const onFeature = (v: number): boolean => featureDegree[v] === 2;

  const dead = new Uint8Array(nv);
  const limit = tolerance * tolerance;

  const neighbours = (v: number): Set<number> => {
    const out = new Set<number>();
    for (const t of around[v] ?? []) {
      for (let j = 0; j < 3; j++) {
        const w = corner[t * 3 + j] ?? 0;
        if (w !== v) out.add(w);
      }
    }
    return out;
  };
  const shared = (u: number, v: number): number[] =>
    (around[u] ?? []).filter((t) => corner[t * 3] === v || corner[t * 3 + 1] === v || corner[t * 3 + 2] === v);
  const isFeatureEdge = (u: number, v: number): boolean => {
    const list = shared(u, v);
    return list.length === 1 || (list.length === 2 && colours[list[0] ?? 0] !== colours[list[1] ?? 0]);
  };

  /** The cost of moving u onto v, or undefined if that collapse is not allowed. */
  const costOf = (u: number, v: number): number | undefined => {
    if (dead[u] === 1 || dead[v] === 1 || locked[u] === 1) return undefined;
    const common = shared(u, v);
    if (common.length === 0 || common.length > 2) return undefined;
    if (onFeature(u) && !isFeatureEdge(u, v)) return undefined;
    const cost = evaluate(q, u, v, pos[v * 3] ?? 0, pos[v * 3 + 1] ?? 0, pos[v * 3 + 2] ?? 0);
    if (cost > limit) return undefined;
    // Link condition: u and v share exactly the neighbours of the triangles they share.
    const opposite = new Set<number>();
    for (const t of common) {
      for (let j = 0; j < 3; j++) {
        const w = corner[t * 3 + j] ?? 0;
        if (w !== u && w !== v) opposite.add(w);
      }
    }
    const nu = neighbours(u);
    for (const w of neighbours(v)) if (nu.has(w) && !opposite.has(w)) return undefined;
    // No remaining triangle may flip or collapse to a line.
    for (const t of around[u] ?? []) {
      if (common.includes(t)) continue;
      const a = corner[t * 3] ?? 0;
      const b = corner[t * 3 + 1] ?? 0;
      const c = corner[t * 3 + 2] ?? 0;
      const before = normalOf(a, b, c);
      const after = normalOf(a === u ? v : a, b === u ? v : b, c === u ? v : c);
      if (after[3] <= 1e-9 * Math.max(1, before[3])) return undefined;
      if (before[0] * after[0] + before[1] * after[1] + before[2] * after[2] < MIN_NORMAL_DOT) return undefined;
    }
    return cost;
  };

  const heap = new Heap();
  const offer = (u: number, v: number): void => {
    const cost = costOf(u, v);
    if (cost !== undefined) heap.push(cost, u, v);
  };
  for (let u = 0; u < nv; u++) for (const v of neighbours(u)) offer(u, v);

  while (heap.size > 0) {
    const [cost, u, v] = heap.pop();
    const now = costOf(u, v);
    if (now === undefined) continue;
    if (now > cost) {
      heap.push(now, u, v);
      continue;
    }
    for (const t of [...(around[u] ?? [])]) {
      const hasV = corner[t * 3] === v || corner[t * 3 + 1] === v || corner[t * 3 + 2] === v;
      if (hasV) {
        alive[t] = 0;
        for (let j = 0; j < 3; j++) {
          const w = corner[t * 3 + j] ?? 0;
          const list = around[w];
          if (list !== undefined) list.splice(list.indexOf(t), 1);
        }
      } else {
        for (let j = 0; j < 3; j++) if (corner[t * 3 + j] === u) corner[t * 3 + j] = v;
        around[v]?.push(t);
      }
    }
    around[u] = [];
    dead[u] = 1;
    for (let k = 0; k < 10; k++) q[v * 10 + k] = (q[v * 10 + k] ?? 0) + (q[u * 10 + k] ?? 0);
    for (const w of neighbours(v)) {
      offer(w, v);
      offer(v, w);
    }
  }

  const remap = new Int32Array(nv).fill(-1);
  const outPositions: number[] = [];
  const outIndices: number[] = [];
  const outColours: number[] = [];
  for (let t = 0; t < nt; t++) {
    if (alive[t] === 0) continue;
    for (let j = 0; j < 3; j++) {
      const v = corner[t * 3 + j] ?? 0;
      if (remap[v] === -1) {
        remap[v] = outPositions.length / 3;
        outPositions.push(pos[v * 3] ?? 0, pos[v * 3 + 1] ?? 0, pos[v * 3 + 2] ?? 0);
      }
      outIndices.push(remap[v] ?? 0);
    }
    outColours.push(colours[t] ?? 0);
  }
  return {
    positions: Float64Array.from(outPositions),
    indices: Uint32Array.from(outIndices),
    colours: Int32Array.from(outColours),
  };
}
