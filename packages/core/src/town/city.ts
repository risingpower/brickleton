// The city's ground, stud by stud. A town founded on baseplates (PlateKind per 32-stud plate) can
// be made a city: its ground becomes tiles of TILE studs (grass, water, sand or paving, each with a
// zone), and its roads a network of straight and curved pieces with pavements either side. The
// rules ask one question of either kind of town: what is the ground at this stud?

/** Studs along a side of a ground tile. */
export const TILE = 4;
/** A road's carriageway, studs across: two lanes. */
export const ROAD_WIDTH = 24;
/** Pavement either side of a road, studs. */
export const PAVEMENT = 4;

/** What a stud's ground is. Roads and pavements come from the road network; the rest from tiles or plates. */
export type GroundKind = "grass" | "road" | "water" | "sand" | "paving";
export const GROUND_KINDS: readonly GroundKind[] = ["grass", "road", "water", "sand", "paving"];
/** What a tile may be painted (roads are built, not painted). */
export type TileKind = Exclude<GroundKind, "road">;
export const TILE_KINDS: readonly TileKind[] = ["grass", "water", "sand", "paving"];

/** What a piece of the city is for: a hint for what goes there, and its look (parks get trees). */
export type Zone = "none" | "homes" | "shops" | "industry" | "park";
export const ZONES: readonly Zone[] = ["none", "homes", "shops", "industry", "park"];

export interface Tiles {
  /** Tiles across (x) and deep (z). */
  readonly width: number;
  readonly depth: number;
  /** Row-major (z, then x). */
  readonly ground: readonly TileKind[];
  readonly zones: readonly Zone[];
}

export interface Point {
  readonly x: number;
  readonly z: number;
}

export interface RoadNode extends Point {
  readonly id: string;
}

/** A road between two nodes: straight, or curved through `bend` (a quadratic curve's control point). */
export interface RoadEdge {
  readonly id: string;
  readonly a: string;
  readonly b: string;
  readonly bend?: Point;
}

export interface Roads {
  readonly nodes: Readonly<Record<string, RoadNode>>;
  readonly edges: Readonly<Record<string, RoadEdge>>;
  /** The next node or edge number. */
  readonly next: number;
}

export const NO_ROADS: Roads = { nodes: {}, edges: {}, next: 0 };

/** Points along a road's middle from a to b, about every `step` studs (both ends included). */
export function roadPath(roads: Roads, edge: RoadEdge, step = 2): Point[] {
  const a = roads.nodes[edge.a];
  const b = roads.nodes[edge.b];
  if (a === undefined || b === undefined) return [];
  return curvePoints(a, b, edge.bend, step);
}

export function curvePoints(a: Point, b: Point, bend: Point | undefined, step = 2): Point[] {
  const c = bend ?? { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 };
  const length = Math.hypot(c.x - a.x, c.z - a.z) + Math.hypot(b.x - c.x, b.z - c.z);
  const n = Math.max(1, Math.ceil(length / step));
  const out: Point[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const u = 1 - t;
    out.push({ x: u * u * a.x + 2 * u * t * c.x + t * t * b.x, z: u * u * a.z + 2 * u * t * c.z + t * t * b.z });
  }
  return out;
}

const KIND_CODE: Readonly<Record<GroundKind, number>> = { grass: 0, road: 1, water: 2, sand: 3, paving: 4 };

/** The ground stud by stud, with sums for asking "is there any X near here?" in constant time. */
export interface GroundMap {
  readonly width: number;
  readonly depth: number;
  /** GROUND_KINDS index per stud, row-major (z, then x). */
  readonly kinds: Uint8Array;
  at(x: number, z: number): GroundKind | undefined;
  /** How many studs of `kind` are in the rectangle [x0, x1) by [z0, z1), clipped to the map. */
  count(kind: GroundKind, x0: number, z0: number, x1: number, z1: number): number;
  /** Whether a stud is a road's pavement (paving either way; painted paving is not pavement). */
  pavement(x: number, z: number): boolean;
}

/** What makes a stud's ground: plates (a baseplate town), or tiles and roads (a city). */
export interface GroundSource {
  readonly plates: { readonly width: number; readonly depth: number };
  readonly ground: readonly ("grass" | "road" | "water")[];
  readonly tiles?: Tiles;
  readonly roads?: Roads;
}

/** Studs per plate (town.ts's PLATE; repeated here so this file stands alone). */
const PLATE_STUDS = 32;

const cache = new WeakMap<object, GroundMap>();

/** The ground map of a town, worked out once per change of its plates, tiles or roads. */
export function groundMap(source: GroundSource): GroundMap {
  const key = source.tiles ?? source.ground;
  const hit = cache.get(key);
  if (hit !== undefined && (source.roads === undefined || cache.get(source.roads) === hit)) return hit;
  const width = source.plates.width * PLATE_STUDS;
  const depth = source.plates.depth * PLATE_STUDS;
  const kinds = new Uint8Array(width * depth);
  if (source.tiles !== undefined) {
    const t = source.tiles;
    for (let z = 0; z < depth; z++) {
      for (let x = 0; x < width; x++) {
        const kind = t.ground[Math.floor(z / TILE) * t.width + Math.floor(x / TILE)] ?? "grass";
        kinds[z * width + x] = KIND_CODE[kind];
      }
    }
  } else {
    for (let z = 0; z < depth; z++) {
      for (let x = 0; x < width; x++) {
        const kind = source.ground[Math.floor(z / PLATE_STUDS) * source.plates.width + Math.floor(x / PLATE_STUDS)];
        kinds[z * width + x] = KIND_CODE[kind ?? "grass"];
      }
    }
  }
  const pavement = new Uint8Array(width * depth);
  if (source.roads !== undefined) stampRoads(source.roads, kinds, pavement, width, depth);
  const map = makeMap(kinds, pavement, width, depth);
  cache.set(key, map);
  if (source.roads !== undefined) cache.set(source.roads, map);
  return map;
}

/** Pavements, then carriageways, over the ground: a stud is road within half a road's width of a middle. */
function stampRoads(roads: Roads, kinds: Uint8Array, pavement: Uint8Array, width: number, depth: number): void {
  const half = ROAD_WIDTH / 2;
  const outer = half + PAVEMENT;
  const best = new Float32Array(width * depth).fill(Number.POSITIVE_INFINITY);
  // A road ends square at a dead end (so it stops where it is drawn), and round where it meets others.
  const degree = new Map<string, number>();
  for (const e of Object.values(roads.edges)) {
    degree.set(e.a, (degree.get(e.a) ?? 0) + 1);
    degree.set(e.b, (degree.get(e.b) ?? 0) + 1);
  }
  for (const edge of Object.values(roads.edges)) {
    const path = roadPath(roads, edge, 1);
    if (path.length < 2) continue;
    const squareStart = degree.get(edge.a) === 1;
    const squareEnd = degree.get(edge.b) === 1;
    const n = path.length - 1;
    const x0 = Math.max(0, Math.floor(Math.min(...path.map((p) => p.x)) - outer));
    const x1 = Math.min(width - 1, Math.ceil(Math.max(...path.map((p) => p.x)) + outer));
    const z0 = Math.max(0, Math.floor(Math.min(...path.map((p) => p.z)) - outer));
    const z1 = Math.min(depth - 1, Math.ceil(Math.max(...path.map((p) => p.z)) + outer));
    for (let z = z0; z <= z1; z++) {
      for (let x = x0; x <= x1; x++) {
        const px = x + 0.5;
        const pz = z + 0.5;
        // The nearest point on the road's middle line; if that is beyond a dead end, the stud is
        // behind the road's square end and not on it.
        let d = Number.POSITIVE_INFINITY;
        let beyond = false;
        for (let i = 0; i < n; i++) {
          const p = path[i] as Point;
          const q = path[i + 1] as Point;
          const di = distanceToSegment(px, pz, p, q);
          if (di < d) {
            d = di;
            const t = alongSegment(px, pz, p, q);
            beyond = (squareStart && i === 0 && t < 0) || (squareEnd && i === n - 1 && t > 1);
          }
        }
        if (beyond) continue;
        const k = z * width + x;
        if (d < (best[k] ?? Number.POSITIVE_INFINITY)) best[k] = d;
      }
    }
  }
  for (let k = 0; k < kinds.length; k++) {
    const d = best[k] ?? Number.POSITIVE_INFINITY;
    // Roads run over water as bridges; their pavements don't fill a lake in.
    if (d < half) kinds[k] = KIND_CODE.road;
    else if (d < outer && kinds[k] !== KIND_CODE.water) {
      kinds[k] = KIND_CODE.paving;
      pavement[k] = 1;
    }
  }
}

/** How far along a segment a point projects: 0 at p, 1 at q (not clamped). */
function alongSegment(x: number, z: number, p: Point, q: Point): number {
  const dx = q.x - p.x;
  const dz = q.z - p.z;
  const len = dx * dx + dz * dz;
  return len === 0 ? 0.5 : ((x - p.x) * dx + (z - p.z) * dz) / len;
}

export function distanceToSegment(x: number, z: number, p: Point, q: Point): number {
  const dx = q.x - p.x;
  const dz = q.z - p.z;
  const len = dx * dx + dz * dz;
  const t = len === 0 ? 0 : Math.max(0, Math.min(1, ((x - p.x) * dx + (z - p.z) * dz) / len));
  return Math.hypot(x - (p.x + t * dx), z - (p.z + t * dz));
}

function makeMap(kinds: Uint8Array, pavement: Uint8Array, width: number, depth: number): GroundMap {
  // A summed-area table per kind: sums[k][(z+1)*(w+1)+(x+1)] = studs of kind k in [0,x] by [0,z].
  const w1 = width + 1;
  const sums = GROUND_KINDS.map(() => new Int32Array(w1 * (depth + 1)));
  for (let z = 0; z < depth; z++) {
    for (let x = 0; x < width; x++) {
      const kind = kinds[z * width + x] ?? 0;
      GROUND_KINDS.forEach((_, k) => {
        const s = sums[k] as Int32Array;
        s[(z + 1) * w1 + x + 1] =
          (k === kind ? 1 : 0) + (s[z * w1 + x + 1] ?? 0) + (s[(z + 1) * w1 + x] ?? 0) - (s[z * w1 + x] ?? 0);
      });
    }
  }
  return {
    width,
    depth,
    kinds,
    at: (x, z) => (x < 0 || z < 0 || x >= width || z >= depth ? undefined : GROUND_KINDS[kinds[z * width + x] ?? 0]),
    pavement: (x, z) => x >= 0 && z >= 0 && x < width && z < depth && pavement[z * width + x] === 1,
    count(kind, x0, z0, x1, z1) {
      const a = Math.max(0, Math.min(width, x0));
      const b = Math.max(0, Math.min(width, x1));
      const c = Math.max(0, Math.min(depth, z0));
      const d = Math.max(0, Math.min(depth, z1));
      if (b <= a || d <= c) return 0;
      const s = sums[KIND_CODE[kind]] as Int32Array;
      return (s[d * w1 + b] ?? 0) - (s[c * w1 + b] ?? 0) - (s[d * w1 + a] ?? 0) + (s[c * w1 + a] ?? 0);
    },
  };
}

/**
 * A baseplate town as a city: each plate becomes TILE-stud tiles of the same kind (road plates
 * become paving), and the road plates become roads along their middles, joined where they meet.
 * A straight run of road plates is one road; a node stands at every junction, corner and end.
 */
export function cityOfPlates(
  width: number,
  depth: number,
  ground: readonly ("grass" | "road" | "water")[],
): {
  tiles: Tiles;
  roads: Roads;
} {
  const per = PLATE_STUDS / TILE;
  const tw = width * per;
  const td = depth * per;
  const tileGround: TileKind[] = [];
  for (let tz = 0; tz < td; tz++) {
    for (let tx = 0; tx < tw; tx++) {
      const plate = ground[Math.floor(tz / per) * width + Math.floor(tx / per)] ?? "grass";
      tileGround.push(plate === "road" ? "paving" : plate);
    }
  }
  const isRoad = (px: number, pz: number) =>
    px >= 0 && pz >= 0 && px < width && pz < depth && ground[pz * width + px] === "road";
  const nodes: Record<string, RoadNode> = {};
  const edges: Record<string, RoadEdge> = {};
  let next = 0;
  const middle = (px: number, pz: number): Point => ({
    x: (px + 0.5) * PLATE_STUDS,
    z: (pz + 0.5) * PLATE_STUDS,
  });
  // A plate is a node unless it is the middle of a straight run (road on exactly two opposite sides).
  const isNode = (px: number, pz: number): boolean => {
    const e = isRoad(px + 1, pz);
    const w = isRoad(px - 1, pz);
    const n = isRoad(px, pz - 1);
    const s = isRoad(px, pz + 1);
    return !((e && w && !n && !s) || (n && s && !e && !w));
  };
  const nodeAt = new Map<string, string>();
  for (let pz = 0; pz < depth; pz++) {
    for (let px = 0; px < width; px++) {
      if (!isRoad(px, pz) || !isNode(px, pz)) continue;
      const id = `n${next++}`;
      // A dead end reaches the plate's far edge, as the road plate did.
      const ways = [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ].filter(([dx = 0, dz = 0]) => isRoad(px + dx, pz + dz));
      const m = middle(px, pz);
      const [dx = 0, dz = 0] = ways.length === 1 ? (ways[0] ?? []) : [0, 0];
      nodes[id] = { id, x: m.x - (dx * PLATE_STUDS) / 2, z: m.z - (dz * PLATE_STUDS) / 2 };
      nodeAt.set(`${px},${pz}`, id);
    }
  }
  // From each node, walk east and south along the road to the next node: one road each.
  for (const [at, id] of nodeAt) {
    const [px, pz] = at.split(",").map(Number) as [number, number];
    for (const [dx, dz] of [
      [1, 0],
      [0, 1],
    ] as const) {
      let x = px + dx;
      let z = pz + dz;
      while (isRoad(x, z) && !nodeAt.has(`${x},${z}`)) {
        x += dx;
        z += dz;
      }
      const end = nodeAt.get(`${x},${z}`);
      if (!isRoad(x, z) || end === undefined) continue;
      const eid = `e${next++}`;
      edges[eid] = { id: eid, a: id, b: end };
    }
  }
  // A road plate on its own (no neighbours) still gets a short road across it.
  for (const [at, id] of nodeAt) {
    const [px, pz] = at.split(",").map(Number) as [number, number];
    if ([isRoad(px + 1, pz), isRoad(px - 1, pz), isRoad(px, pz + 1), isRoad(px, pz - 1)].some(Boolean)) continue;
    const m = middle(px, pz);
    const end = `n${next++}`;
    nodes[end] = { id: end, x: m.x + PLATE_STUDS / 2, z: m.z };
    const start = nodes[id] as RoadNode;
    nodes[id] = { ...start, x: m.x - PLATE_STUDS / 2 };
    const eid = `e${next++}`;
    edges[eid] = { id: eid, a: id, b: end };
  }
  return {
    tiles: { width: tw, depth: td, ground: tileGround, zones: tileGround.map(() => "none") },
    roads: { nodes, edges, next },
  };
}

/** How close (studs) a road's end must come to another road's end to join it. */
export const ROAD_SNAP = 10;
/** The shortest road worth building, studs. */
export const ROAD_MIN = 12;

/** A quadratic curve split at t: two curves that together trace the same path (de Casteljau). */
function splitCurve(a: Point, c: Point, b: Point, t: number): [Point, Point, Point, Point, Point] {
  const lerp = (p: Point, q: Point, s: number): Point => ({ x: p.x + (q.x - p.x) * s, z: p.z + (q.z - p.z) * s });
  const ac = lerp(a, c, t);
  const cb = lerp(c, b, t);
  return [a, ac, lerp(ac, cb, t), cb, b];
}

const pointOnCurve = (a: Point, c: Point, b: Point, t: number): Point => {
  const u = 1 - t;
  return { x: u * u * a.x + 2 * u * t * c.x + t * t * b.x, z: u * u * a.z + 2 * u * t * c.z + t * t * b.z };
};

/** Where on a road (its curve parameter) is nearest a point, and how far it is. */
function nearestOn(roads: Roads, edge: RoadEdge, p: Point): { t: number; d: number } {
  const a = roads.nodes[edge.a];
  const b = roads.nodes[edge.b];
  if (a === undefined || b === undefined) return { t: 0, d: Number.POSITIVE_INFINITY };
  const c = edge.bend ?? { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 };
  let best = { t: 0, d: Number.POSITIVE_INFINITY };
  for (let i = 0; i <= 64; i++) {
    const t = i / 64;
    const q = pointOnCurve(a, c, b, t);
    const d = Math.hypot(q.x - p.x, q.z - p.z);
    if (d < best.d) best = { t, d };
  }
  return best;
}

/** Splits a road at t with a new node there; returns the new roads and the node's ID. */
function splitEdge(roads: Roads, edge: RoadEdge, t: number): { roads: Roads; node: string } {
  const a = roads.nodes[edge.a] as RoadNode;
  const b = roads.nodes[edge.b] as RoadNode;
  const c = edge.bend ?? { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 };
  const [, c1, m, c2] = splitCurve(a, c, b, t);
  let next = roads.next;
  const node = `n${next++}`;
  const e1 = `e${next++}`;
  const e2 = `e${next++}`;
  const { [edge.id]: _gone, ...edges } = roads.edges;
  const at = { x: Math.round(m.x * 2) / 2, z: Math.round(m.z * 2) / 2 };
  return {
    node,
    roads: {
      nodes: { ...roads.nodes, [node]: { id: node, ...at } },
      edges: {
        ...edges,
        [e1]: { id: e1, a: edge.a, b: node, ...(edge.bend === undefined ? {} : { bend: c1 }) },
        [e2]: { id: e2, a: node, b: edge.b, ...(edge.bend === undefined ? {} : { bend: c2 }) },
      },
      next,
    },
  };
}

/** Where two segments cross (strictly inside both), as fractions along each. */
function crossing(p: Point, q: Point, r: Point, s: Point): { u: number; v: number } | undefined {
  const d = (q.x - p.x) * (s.z - r.z) - (q.z - p.z) * (s.x - r.x);
  if (Math.abs(d) < 1e-9) return undefined;
  const u = ((r.x - p.x) * (s.z - r.z) - (r.z - p.z) * (s.x - r.x)) / d;
  const v = ((r.x - p.x) * (q.z - p.z) - (r.z - p.z) * (q.x - p.x)) / d;
  return u >= 0 && u < 1 && v >= 0 && v < 1 ? { u, v } : undefined;
}

/**
 * A new road from `from` to `to` (through `bend` if curved), joined to the network: an end near
 * another road's end joins it, an end on another road splits it into a T, and wherever the new
 * road crosses one a crossroads is made. Returns the new network or why it can't be built.
 */
export function buildRoad(
  roads: Roads,
  from: Point,
  to: Point,
  bend: Point | undefined,
  size: { width: number; depth: number },
): Roads | string {
  const inside = (p: Point) => p.x >= 0 && p.z >= 0 && p.x <= size.width && p.z <= size.depth;
  if (![from, to, ...(bend === undefined ? [] : [bend])].every((p) => Number.isFinite(p.x) && Number.isFinite(p.z))) {
    return "a road needs two ends";
  }
  if (!inside(from) || !inside(to)) return "a road must stay inside the town";
  if (Math.hypot(to.x - from.x, to.z - from.z) < ROAD_MIN) return `a road is at least ${ROAD_MIN} studs long`;
  if (bend !== undefined) {
    // A curve that folds back on itself is no road: the turn through its bend must be under about 110°.
    const ux = bend.x - from.x;
    const uz = bend.z - from.z;
    const vx = to.x - bend.x;
    const vz = to.z - bend.z;
    const cos = (ux * vx + uz * vz) / (Math.hypot(ux, uz) * Math.hypot(vx, vz) || 1);
    if (cos < -0.35) return "that bend is too sharp";
  }
  let net = roads;
  /** The node for an end: an existing end nearby, a T on a road it lands on, or a new node. */
  const endAt = (p: Point): string => {
    const near = Object.values(net.nodes)
      .map((n) => ({ n, d: Math.hypot(n.x - p.x, n.z - p.z) }))
      .filter((x) => x.d <= ROAD_SNAP)
      .sort((x, y) => x.d - y.d)[0];
    if (near !== undefined) return near.n.id;
    const on = Object.values(net.edges)
      .map((e) => ({ e, ...nearestOn(net, e, p) }))
      .filter((x) => x.d <= ROAD_WIDTH / 2 && x.t > 0.05 && x.t < 0.95)
      .sort((x, y) => x.d - y.d)[0];
    if (on !== undefined) {
      const split = splitEdge(net, on.e, on.t);
      net = split.roads;
      return split.node;
    }
    const id = `n${net.next}`;
    net = { ...net, nodes: { ...net.nodes, [id]: { id, x: p.x, z: p.z } }, next: net.next + 1 };
    return id;
  };
  const a = endAt(from);
  const b = endAt(to);
  if (a === b) return "a road needs two different ends";
  const start = net.nodes[a] as RoadNode;
  const end = net.nodes[b] as RoadNode;
  if (Object.values(net.edges).some((e) => (e.a === a && e.b === b) || (e.a === b && e.b === a))) {
    return "there is a road there already";
  }
  // Crossings with roads it doesn't start or end on: split both there.
  const mine = curvePoints(start, end, bend, 2);
  const crossings: { t: number; edge: RoadEdge; s: number }[] = [];
  for (const e of Object.values(net.edges)) {
    if (e.a === a || e.b === a || e.a === b || e.b === b) continue;
    const theirs = roadPath(net, e, 2);
    for (let i = 0; i + 1 < mine.length; i++) {
      for (let j = 0; j + 1 < theirs.length; j++) {
        const hit = crossing(mine[i] as Point, mine[i + 1] as Point, theirs[j] as Point, theirs[j + 1] as Point);
        if (hit === undefined) continue;
        const t = (i + hit.u) / (mine.length - 1);
        const s = (j + hit.v) / (theirs.length - 1);
        // Not right at either road's end (that is a T or a join, handled above), and once per road.
        if (t < 0.03 || t > 0.97 || s < 0.03 || s > 0.97) continue;
        if (crossings.some((c) => c.edge.id === e.id)) continue;
        crossings.push({ t, edge: e, s });
      }
    }
  }
  crossings.sort((x, y) => x.t - y.t);
  // Split the roads crossed, and the new one at each crossing.
  let curve = { a: start as Point, c: bend ?? { x: (start.x + end.x) / 2, z: (start.z + end.z) / 2 }, b: end as Point };
  let fromNode = a;
  let consumed = 0;
  const edges: Record<string, RoadEdge> = {};
  for (const x of crossings) {
    const current = net.edges[x.edge.id];
    if (current === undefined) continue; // already split by an earlier crossing of the same road
    const split = splitEdge(net, current, x.s);
    net = split.roads;
    // The new road's remaining curve, split at this crossing.
    const local = (x.t - consumed) / (1 - consumed);
    const [, c1, , c2] = splitCurve(curve.a, curve.c, curve.b, local);
    const id = `e${net.next}`;
    net = { ...net, next: net.next + 1 };
    edges[id] = { id, a: fromNode, b: split.node, ...(bend === undefined ? {} : { bend: c1 }) };
    const m = net.nodes[split.node] as RoadNode;
    curve = { a: m, c: c2, b: curve.b };
    fromNode = split.node;
    consumed = x.t;
  }
  const last = `e${net.next}`;
  net = { ...net, next: net.next + 1 };
  edges[last] = { id: last, a: fromNode, b, ...(bend === undefined ? {} : { bend: curve.c }) };
  return { ...net, edges: { ...net.edges, ...edges } };
}

/** The network without one road; nodes left with no road go too. */
export function removeRoad(roads: Roads, edge: string): Roads | string {
  if (roads.edges[edge] === undefined) return `no road "${edge}"`;
  const { [edge]: _gone, ...edges } = roads.edges;
  const used = new Set(Object.values(edges).flatMap((e) => [e.a, e.b]));
  const nodes = Object.fromEntries(Object.entries(roads.nodes).filter(([id]) => used.has(id)));
  return { nodes, edges, next: roads.next };
}

/** The road nearest a point, within `reach` studs of its middle line. */
export function roadAt(roads: Roads, p: Point, reach = ROAD_WIDTH / 2): string | undefined {
  let best: { id: string; d: number } | undefined;
  for (const e of Object.values(roads.edges)) {
    const d = nearestOn(roads, e, p).d;
    if (d <= reach && (best === undefined || d < best.d)) best = { id: e.id, d };
  }
  return best?.id;
}

/** A piece of scenery the city grows by itself: what it is, where (town studs) and its quarter turns. */
export interface Scenery {
  readonly kind: "tree-oval" | "tree-pine" | "tree-small" | "flowers" | "lamp";
  readonly x: number;
  readonly z: number;
  readonly turns: 0 | 1 | 2 | 3;
}

/** A small, well-mixed hash of two integers to [0, 1). */
function hash01(a: number, b: number, salt: number): number {
  let h = (a * 374761393 + b * 668265263 + salt * 2246822519) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/**
 * Trees and flowers: plenty in parks, now and then on open grass well away from roads. One spot
 * per 8 by 8 studs at most, decided by a hash of where it is, so the same city always grows the
 * same scenery; never on a road, pavement, water or sand, nor within `clear` of a build's lot.
 */
export function sceneryOf(
  source: GroundSource,
  lots: readonly { readonly x: number; readonly z: number; readonly width: number; readonly depth: number }[],
  clear = 2,
): Scenery[] {
  const tiles = source.tiles;
  if (tiles === undefined) return [];
  const map = groundMap(source);
  const out: Scenery[] = [];
  const block = 8;
  const kinds: Scenery["kind"][] = ["tree-oval", "tree-pine", "tree-small", "flowers"];
  for (let bz = 0; bz + block <= map.depth; bz += block) {
    for (let bx = 0; bx + block <= map.width; bx += block) {
      const x = bx + 2 + Math.floor(hash01(bx, bz, 1) * (block - 4));
      const z = bz + 2 + Math.floor(hash01(bx, bz, 2) * (block - 4));
      const zone = tiles.zones[Math.floor(z / TILE) * tiles.width + Math.floor(x / TILE)] ?? "none";
      // In a park most spots grow something; elsewhere, open grass far from roads now and then.
      const chance = zone === "park" ? 0.7 : zone === "none" ? 0.05 : 0;
      if (hash01(bx, bz, 3) >= chance) continue;
      if (map.count("grass", x - 2, z - 2, x + 3, z + 3) < 25) continue;
      const away = zone === "park" ? 3 : 14;
      if (map.count("road", x - away, z - away, x + away + 1, z + away + 1) > 0) continue;
      if (map.count("paving", x - away, z - away, x + away + 1, z + away + 1) > 0) continue;
      if (
        lots.some((l) => x >= l.x - clear && x < l.x + l.width + clear && z >= l.z - clear && z < l.z + l.depth + clear)
      ) {
        continue;
      }
      const pick = hash01(bx, bz, 4);
      const kind =
        zone === "park" ? (kinds[Math.floor(pick * 4)] ?? "tree-oval") : pick < 0.5 ? "tree-pine" : "tree-oval";
      out.push({ kind, x, z, turns: Math.floor(hash01(bx, bz, 5) * 4) as Scenery["turns"] });
    }
  }
  // Street lamps along every road, on the verge just beyond the pavement (so walkers pass them),
  // either side in turn, kept clear of junctions, lots, water and other pavements.
  const roads = source.roads;
  if (roads !== undefined) {
    const degree = new Map<string, number>();
    for (const e of Object.values(roads.edges)) {
      degree.set(e.a, (degree.get(e.a) ?? 0) + 1);
      degree.set(e.b, (degree.get(e.b) ?? 0) + 1);
    }
    const junctions = Object.values(roads.nodes).filter((n) => (degree.get(n.id) ?? 0) >= 2);
    const edge = ROAD_WIDTH / 2 + PAVEMENT + 1;
    for (const e of Object.values(roads.edges).sort((p, q) => (p.id < q.id ? -1 : 1))) {
      const path = roadPath(roads, e, 1);
      let travelled = 0;
      let next = 18;
      let side = 1;
      for (let i = 1; i < path.length; i++) {
        const p = path[i - 1] as Point;
        const q = path[i] as Point;
        travelled += Math.hypot(q.x - p.x, q.z - p.z);
        if (travelled < next) continue;
        next += 36;
        side = -side;
        const len = Math.hypot(q.x - p.x, q.z - p.z) || 1;
        const x = Math.round(q.x + (side * (q.z - p.z) * edge) / len);
        const z = Math.round(q.z - (side * (q.x - p.x) * edge) / len);
        if (map.at(x, z) !== "grass" && map.at(x, z) !== "sand") continue;
        if (junctions.some((n) => Math.hypot(n.x - x, n.z - z) < ROAD_WIDTH)) continue;
        if (lots.some((l) => x >= l.x - 1 && x < l.x + l.width + 1 && z >= l.z - 1 && z < l.z + l.depth + 1)) continue;
        out.push({ kind: "lamp", x, z, turns: 0 });
      }
    }
  }
  return out;
}
