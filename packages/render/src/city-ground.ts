import {
  curvePoints,
  PAVEMENT,
  type Point,
  ROAD_WIDTH,
  type Roads,
  roadPath,
  TILE,
  type TileKind,
  type Tiles,
  type Zone,
} from "@brickleton/core/read";
import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  type Object3D,
  Vector2,
} from "three";
import { studNormalMap } from "./ground.ts";

// A city's ground: tiles of grass, sand, paving and water (studded like baseplates, water glossy
// and a little lower), and roads drawn over them as strips that follow their curves: tarmac with
// pavements either side, round junctions, square dead ends and dashed white middle lines.

/** Thickness of the ground, studs (a baseplate is about a third of a plate). */
const THICKNESS = 0.16;
/** Water sits this far below the land. */
export const WATER_DROP = 0.12;
/** Base colour of city water tiles and the surrounding ocean. */
export const WATER_COLOUR = "#1f5fb5";

/** Glossy water material shared by city water tiles and the surrounding ocean so coastlines blend seamlessly. */
export function createWaterMaterial(): MeshPhysicalMaterial {
  return new MeshPhysicalMaterial({
    color: new Color(WATER_COLOUR),
    roughness: 0.22,
    metalness: 0,
    clearcoat: 0.45,
    clearcoatRoughness: 0.25,
    // Low down, a lake mirrors the pale sky white; keep its own blue.
    envMapIntensity: 0.25,
    specularIntensity: 0.35,
  });
}

export interface CityGround {
  readonly root: Object3D;
  /** Draws a city `width` by `depth` studs (its corner at `corner`, world studs). */
  set(corner: Point, tiles: Tiles, roads: Roads | undefined): void;
  /** Shows the zones as tints (while zoning; `only` one zone, while placing a build that suits it), or hides them. */
  showZones(shown: boolean, only?: Zone): void;
  /** A road being drawn (town studs): from, to and an optional bend; undefined clears it. */
  previewRoad(from: Point | undefined, to?: Point, bend?: Point): void;
  /** Tiles about to be painted (indices) in a colour; empty clears them. */
  previewTiles(tiles: readonly number[], kind: TileKind | Zone | undefined): void;
}

function plastic(colour: string, roughness = 0.32): MeshPhysicalMaterial {
  return new MeshPhysicalMaterial({
    color: new Color(colour),
    roughness,
    metalness: 0,
    clearcoat: 0.25,
    clearcoatRoughness: 0.3,
  });
}

const ZONE_COLOURS: Readonly<Record<Zone, string>> = {
  none: "#ffffff",
  homes: "#f2c82f",
  shops: "#2f9bff",
  industry: "#a06bd6",
  park: "#2fcf6b",
};

const TILE_COLOURS: Readonly<Record<TileKind, string>> = {
  grass: "#3f8f3b",
  sand: "#d8c38f",
  paving: "#b9bcb6",
  water: WATER_COLOUR,
};

/** Quads accumulated into one geometry (positions, normals, stud UVs). */
class Quads {
  readonly positions: number[] = [];
  readonly normals: number[] = [];
  readonly uvs: number[] = [];
  readonly indices: number[] = [];

  /** A flat rectangle at height y, x0..x1 by z0..z1, facing up. */
  top(x0: number, z0: number, x1: number, z1: number, y: number): void {
    this.quad(
      [x0, y, z0],
      [x0, y, z1],
      [x1, y, z1],
      [x1, y, z0],
      [0, 1, 0],
      [
        [x0, z0],
        [x0, z1],
        [x1, z1],
        [x1, z0],
      ],
    );
  }

  /** A vertical face from a to b (on the ground plane) between heights y0 and y1, facing `normal`. */
  side(a: Point, b: Point, y0: number, y1: number, normal: [number, number, number]): void {
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    this.quad([a.x, y1, a.z], [a.x, y0, a.z], [b.x, y0, b.z], [b.x, y1, b.z], normal, [
      [0, y1],
      [0, y0],
      [len, y0],
      [len, y1],
    ]);
  }

  /** A flat disc at height y round (cx, cz), facing up: CircleGeometry(r, segments) laid flat, as triangles. */
  disc(cx: number, cz: number, r: number, y: number, segments = 32): void {
    const base = this.positions.length / 3;
    this.positions.push(cx, y, cz);
    this.normals.push(0, 1, 0);
    this.uvs.push(0.5, 0.5);
    for (let s = 0; s <= segments; s++) {
      const a = (s / segments) * Math.PI * 2;
      const x = Math.cos(a);
      const z = Math.sin(a);
      this.positions.push(cx + r * x, y, cz - r * z);
      this.normals.push(0, 1, 0);
      this.uvs.push((x + 1) / 2, (z + 1) / 2);
    }
    for (let i = 1; i <= segments; i++) this.indices.push(base + i, base + i + 1, base);
  }

  quad(a: number[], b: number[], c: number[], d: number[], n: [number, number, number], uv: [number, number][]): void {
    const base = this.positions.length / 3;
    for (const p of [a, b, c, d]) this.positions.push(p[0] ?? 0, p[1] ?? 0, p[2] ?? 0);
    for (let i = 0; i < 4; i++) this.normals.push(...n);
    for (const [u, v] of uv) this.uvs.push(u, v);
    this.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  geometry(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(new Float32Array(this.positions), 3));
    g.setAttribute("normal", new BufferAttribute(new Float32Array(this.normals), 3));
    g.setAttribute("uv", new BufferAttribute(new Float32Array(this.uvs), 2));
    g.setIndex(this.indices);
    g.computeBoundingSphere();
    return g;
  }
}

/** Rectangles of same-kind tiles: runs along each row, merged down while rows repeat. */
export function tileRects<K>(
  width: number,
  depth: number,
  kindAt: (tx: number, tz: number) => K,
): { kind: K; tx: number; tz: number; w: number; d: number }[] {
  const out: { kind: K; tx: number; tz: number; w: number; d: number }[] = [];
  const open = new Map<string, { kind: K; tx: number; tz: number; w: number; d: number }>();
  for (let tz = 0; tz < depth; tz++) {
    const runs: { kind: K; tx: number; w: number }[] = [];
    for (let tx = 0; tx < width; ) {
      const kind = kindAt(tx, tz);
      let w = 1;
      while (tx + w < width && kindAt(tx + w, tz) === kind) w++;
      runs.push({ kind, tx, w });
      tx += w;
    }
    const next = new Map<string, { kind: K; tx: number; tz: number; w: number; d: number }>();
    for (const r of runs) {
      const key = `${String(r.kind)}:${r.tx}:${r.w}`;
      const rect = open.get(key);
      if (rect !== undefined) {
        rect.d++;
        next.set(key, rect);
        open.delete(key);
      } else next.set(key, { kind: r.kind, tx: r.tx, tz, w: r.w, d: 1 });
    }
    for (const rect of open.values()) out.push(rect);
    open.clear();
    for (const [k, v] of next) open.set(k, v);
  }
  for (const rect of open.values()) out.push(rect);
  return out;
}

/** A strip `half` studs either side of a path, at height y. */
function strip(q: Quads, path: readonly Point[], half: number, y: number): void {
  const left = (i: number): Point => {
    const p = path[Math.max(0, i - 1)] as Point;
    const n = path[Math.min(path.length - 1, i + 1)] as Point;
    const dx = n.x - p.x;
    const dz = n.z - p.z;
    const len = Math.hypot(dx, dz) || 1;
    return { x: dz / len, z: -dx / len };
  };
  for (let i = 0; i + 1 < path.length; i++) {
    const a = path[i] as Point;
    const b = path[i + 1] as Point;
    const la = left(i);
    const lb = left(i + 1);
    const a1 = [a.x + la.x * half, y, a.z + la.z * half];
    const a2 = [a.x - la.x * half, y, a.z - la.z * half];
    const b1 = [b.x + lb.x * half, y, b.z + lb.z * half];
    const b2 = [b.x - lb.x * half, y, b.z - lb.z * half];
    q.quad(
      a1,
      a2,
      b2,
      b1,
      [0, 1, 0],
      [
        [a1[0] ?? 0, a1[2] ?? 0],
        [a2[0] ?? 0, a2[2] ?? 0],
        [b2[0] ?? 0, b2[2] ?? 0],
        [b1[0] ?? 0, b1[2] ?? 0],
      ],
    );
  }
}

/** Dashes down a path's middle: `dash` long every `every` studs, starting `from` in. */
function dashes(q: Quads, path: readonly Point[], y: number, skipStart: number, skipEnd: number): void {
  const dash = 3;
  const every = 6;
  const halfWidth = 0.3;
  let total = 0;
  const lengths = path.slice(1).map((p, i) => {
    const prev = path[i] as Point;
    const l = Math.hypot(p.x - prev.x, p.z - prev.z);
    total += l;
    return l;
  });
  const at = (s: number): { p: Point; dir: Point } => {
    let left = s;
    for (let i = 0; i < lengths.length; i++) {
      const l = lengths[i] ?? 0;
      const a = path[i] as Point;
      const b = path[i + 1] as Point;
      if (left <= l || i === lengths.length - 1) {
        const t = l === 0 ? 0 : Math.min(1, left / l);
        return {
          p: { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t },
          dir: { x: (b.x - a.x) / (l || 1), z: (b.z - a.z) / (l || 1) },
        };
      }
      left -= l;
    }
    return { p: path[0] as Point, dir: { x: 1, z: 0 } };
  };
  for (let s = skipStart + 1.5; s + dash < total - skipEnd; s += every) {
    const { p, dir } = at(s);
    const e = { x: p.x + dir.x * dash, z: p.z + dir.z * dash };
    const n = { x: dir.z * halfWidth, z: -dir.x * halfWidth };
    q.quad(
      [p.x + n.x, y, p.z + n.z],
      [p.x - n.x, y, p.z - n.z],
      [e.x - n.x, y, e.z - n.z],
      [e.x + n.x, y, e.z + n.z],
      [0, 1, 0],
      [
        [0, 0],
        [0, 1],
        [1, 1],
        [1, 0],
      ],
    );
  }
}

/** A zebra crossing across a road, `from` studs along it from its start: white bars along the road. */
function zebra(q: Quads, path: readonly Point[], from: number, y: number, clear: (c: Point) => boolean): void {
  let travelled = 0;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1] as Point;
    const b = path[i] as Point;
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    if (travelled + len < from) {
      travelled += len;
      continue;
    }
    const t = len === 0 ? 0 : (from - travelled) / len;
    const c = { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t };
    const d = { x: (b.x - a.x) / (len || 1), z: (b.z - a.z) / (len || 1) };
    const n = { x: d.z, z: -d.x };
    // Where roads meet at a shallow angle the crossing would lie in the other road: leave it out.
    if (!clear(c)) return;
    // Bars 2 studs wide, 2 apart, 6 long (along the road), across the whole carriageway.
    for (let k = -ROAD_WIDTH / 2 + 2; k <= ROAD_WIDTH / 2 - 2; k += 4) {
      const m = { x: c.x + n.x * k, z: c.z + n.z * k };
      const half = { x: n.x, z: n.z };
      const along = { x: d.x * 3, z: d.z * 3 };
      // Wound to face up.
      q.quad(
        [m.x - half.x - along.x, y, m.z - half.z - along.z],
        [m.x - half.x + along.x, y, m.z - half.z + along.z],
        [m.x + half.x + along.x, y, m.z + half.z + along.z],
        [m.x + half.x - along.x, y, m.z + half.z - along.z],
        [0, 1, 0],
        [
          [0, 0],
          [0, 1],
          [1, 1],
          [1, 0],
        ],
      );
    }
    return;
  }
}

export function createCityGround(): CityGround {
  const root = new Group();
  root.name = "city-ground";
  const studs = studNormalMap(8, 64);
  const studded = (colour: string): MeshPhysicalMaterial => {
    const m = plastic(colour);
    const map = studs.clone();
    map.repeat.set(1 / 8, 1 / 8);
    map.needsUpdate = true;
    m.normalMap = map;
    m.normalScale = new Vector2(1, 1);
    return m;
  };
  const materials: Record<TileKind, MeshPhysicalMaterial> = {
    grass: studded(TILE_COLOURS.grass),
    sand: studded(TILE_COLOURS.sand),
    paving: plastic(TILE_COLOURS.paving, 0.6),
    // Glossy, but not so glossy the sun turns a lake white.
    water: createWaterMaterial(),
  };
  const sideMaterial = plastic("#2f6f2c", 0.5);
  sideMaterial.side = DoubleSide;
  const tarmac = plastic("#5b5f63", 0.55);
  const pavement = plastic("#a7aaa6", 0.6);
  const lines = plastic("#f2f3f2", 0.4);
  // Pavement, tarmac and markings lie a hair apart (0.02 studs), less than the depth buffer can tell apart from far
  // off, where they flickered in streaks. Each layer is also pulled towards the camera in depth, so the upper wins.
  [pavement, tarmac, lines].forEach((m, i) => {
    m.polygonOffset = true;
    m.polygonOffsetFactor = -(i + 1);
    m.polygonOffsetUnits = -(i + 1) * 4;
  });
  let meshes: Object3D[] = [];
  let zoneMesh: Mesh | undefined;
  let corner: Point = { x: 0, z: 0 };
  let current: { tiles: Tiles } | undefined;
  // One material each for the previews, reused as the pointer moves.
  const roadPreview = new MeshBasicMaterial({
    color: "#2f6bff",
    transparent: true,
    opacity: 0.45,
    depthWrite: false,
    side: DoubleSide,
  });
  const tilePreview = new MeshBasicMaterial({ transparent: true, opacity: 0.6, depthWrite: false });
  const previewRoot = new Group();
  root.add(previewRoot);

  const clear = (): void => {
    for (const m of meshes) {
      root.remove(m);
      if (m instanceof Mesh) m.geometry.dispose();
    }
    meshes = [];
  };

  const add = (geometry: BufferGeometry, material: MeshPhysicalMaterial | MeshBasicMaterial, shadow = true): Mesh => {
    const mesh = new Mesh(geometry, material);
    mesh.position.set(corner.x, 0, corner.z);
    mesh.receiveShadow = shadow;
    root.add(mesh);
    meshes.push(mesh);
    return mesh;
  };

  /** The one zone shown, or every zone. */
  let zoneOnly: Zone | undefined;
  const zoneGeometry = (tiles: Tiles): BufferGeometry => {
    const q = new Quads();
    const colours: number[] = [];
    for (const r of tileRects(tiles.width, tiles.depth, (tx, tz) => tiles.zones[tz * tiles.width + tx] ?? "none")) {
      if (r.kind === "none" || (zoneOnly !== undefined && r.kind !== zoneOnly)) continue;
      q.top(r.tx * TILE, r.tz * TILE, (r.tx + r.w) * TILE, (r.tz + r.d) * TILE, 0.06);
      const c = new Color(ZONE_COLOURS[r.kind]);
      for (let i = 0; i < 4; i++) colours.push(c.r, c.g, c.b);
    }
    const g = q.geometry();
    g.setAttribute("color", new BufferAttribute(new Float32Array(colours), 3));
    return g;
  };
  const zoneMaterial = new MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    opacity: 0.35,
    depthWrite: false,
  });

  return {
    root,
    set(at, tiles, roads) {
      clear();
      corner = at;
      current = { tiles };
      // The ground, one geometry per kind, with sides where water drops below the land.
      const quads = new Map<TileKind, Quads>();
      const kindAt = (tx: number, tz: number): TileKind => tiles.ground[tz * tiles.width + tx] ?? "grass";
      for (const r of tileRects(tiles.width, tiles.depth, kindAt)) {
        const q = quads.get(r.kind) ?? new Quads();
        quads.set(r.kind, q);
        q.top(r.tx * TILE, r.tz * TILE, (r.tx + r.w) * TILE, (r.tz + r.d) * TILE, r.kind === "water" ? -WATER_DROP : 0);
      }
      // Banks: wherever land meets water, a little wall down to the water.
      const banks = new Quads();
      for (let tz = 0; tz < tiles.depth; tz++) {
        for (let tx = 0; tx < tiles.width; tx++) {
          if (kindAt(tx, tz) === "water") continue;
          const x0 = tx * TILE;
          const z0 = tz * TILE;
          if (tx + 1 < tiles.width && kindAt(tx + 1, tz) === "water")
            banks.side({ x: x0 + TILE, z: z0 + TILE }, { x: x0 + TILE, z: z0 }, -WATER_DROP - 0.3, 0, [1, 0, 0]);
          if (tx > 0 && kindAt(tx - 1, tz) === "water")
            banks.side({ x: x0, z: z0 }, { x: x0, z: z0 + TILE }, -WATER_DROP - 0.3, 0, [-1, 0, 0]);
          if (tz + 1 < tiles.depth && kindAt(tx, tz + 1) === "water")
            banks.side({ x: x0, z: z0 + TILE }, { x: x0 + TILE, z: z0 + TILE }, -WATER_DROP - 0.3, 0, [0, 0, 1]);
          if (tz > 0 && kindAt(tx, tz - 1) === "water")
            banks.side({ x: x0 + TILE, z: z0 }, { x: x0, z: z0 }, -WATER_DROP - 0.3, 0, [0, 0, -1]);
        }
      }
      for (const [kind, q] of quads) add(q.geometry(), materials[kind]);
      // The base under everything, so the town is a slab, not a sheet: with the banks, one mesh of sides.
      // Coastal water tiles at the outer edge drop to -WATER_DROP so they blend seamlessly into a surrounding ocean.
      const base = banks;
      const w = tiles.width * TILE;
      const d = tiles.depth * TILE;
      for (let tx = 0; tx < tiles.width; tx++) {
        const x0 = tx * TILE;
        const x1 = x0 + TILE;
        base.side(
          { x: x0, z: 0 },
          { x: x1, z: 0 },
          -THICKNESS - 0.3,
          kindAt(tx, 0) === "water" ? -WATER_DROP : 0,
          [0, 0, -1],
        );
        base.side(
          { x: x1, z: d },
          { x: x0, z: d },
          -THICKNESS - 0.3,
          kindAt(tx, tiles.depth - 1) === "water" ? -WATER_DROP : 0,
          [0, 0, 1],
        );
      }
      for (let tz = 0; tz < tiles.depth; tz++) {
        const z0 = tz * TILE;
        const z1 = z0 + TILE;
        base.side(
          { x: 0, z: z1 },
          { x: 0, z: z0 },
          -THICKNESS - 0.3,
          kindAt(0, tz) === "water" ? -WATER_DROP : 0,
          [-1, 0, 0],
        );
        base.side(
          { x: w, z: z0 },
          { x: w, z: z1 },
          -THICKNESS - 0.3,
          kindAt(tiles.width - 1, tz) === "water" ? -WATER_DROP : 0,
          [1, 0, 0],
        );
      }
      add(base.geometry(), sideMaterial);

      // Roads: pavements, then tarmac, then junctions, then the middle lines.
      if (roads !== undefined) {
        const degree = new Map<string, number>();
        for (const e of Object.values(roads.edges)) {
          degree.set(e.a, (degree.get(e.a) ?? 0) + 1);
          degree.set(e.b, (degree.get(e.b) ?? 0) + 1);
        }
        const walk = new Quads();
        const road = new Quads();
        const mark = new Quads();
        for (const e of Object.values(roads.edges)) {
          const path = roadPath(roads, e, 1.5);
          strip(walk, path, ROAD_WIDTH / 2 + PAVEMENT, 0.02);
          strip(road, path, ROAD_WIDTH / 2, 0.04);
          // Junctions get a zebra crossing on each road into them, so the middle line stops short.
          const junction = (id: string) => ((degree.get(id) ?? 0) >= 3 ? ROAD_WIDTH / 2 + 9 : 0);
          dashes(mark, path, 0.06, junction(e.a), junction(e.b));
          // A crossing in the clear: not within another road's tarmac (its own road aside).
          const clear = (c: Point) =>
            Object.values(roads.edges).every(
              (o) =>
                o.id === e.id ||
                roadPath(roads, o, 2).every((p) => Math.hypot(p.x - c.x, p.z - c.z) > ROAD_WIDTH / 2 + 2),
            );
          if ((degree.get(e.a) ?? 0) >= 3) zebra(mark, path, ROAD_WIDTH / 2 + 4, 0.06, clear);
          if ((degree.get(e.b) ?? 0) >= 3) zebra(mark, [...path].reverse(), ROAD_WIDTH / 2 + 4, 0.06, clear);
        }
        // Round junctions and bends: a disc of tarmac on a disc of pavement at every node met by two or more roads,
        // in the pavement's and the tarmac's own meshes (one draw each, however many junctions).
        for (const n of Object.values(roads.nodes)) {
          if ((degree.get(n.id) ?? 0) < 2) continue;
          walk.disc(n.x, n.z, ROAD_WIDTH / 2 + PAVEMENT, 0.021);
          road.disc(n.x, n.z, ROAD_WIDTH / 2, 0.041);
        }
        add(walk.geometry(), pavement);
        add(road.geometry(), tarmac);
        add(mark.geometry(), lines);
      }
      if (zoneMesh !== undefined) {
        zoneMesh.geometry.dispose();
        zoneMesh.geometry = zoneGeometry(tiles);
        zoneMesh.position.set(corner.x, 0, corner.z);
      }
    },
    showZones(shown, only) {
      if (!shown) {
        if (zoneMesh !== undefined) zoneMesh.visible = false;
        return;
      }
      if (current === undefined) return;
      if (zoneMesh === undefined) {
        zoneOnly = only;
        zoneMesh = new Mesh(zoneGeometry(current.tiles), zoneMaterial);
        zoneMesh.renderOrder = 2;
        root.add(zoneMesh);
      } else if (zoneOnly !== only) {
        zoneOnly = only;
        zoneMesh.geometry.dispose();
        zoneMesh.geometry = zoneGeometry(current.tiles);
      }
      zoneMesh.position.set(corner.x, 0, corner.z);
      zoneMesh.visible = true;
    },
    previewRoad(from, to, bend) {
      for (const c of [...previewRoot.children]) {
        previewRoot.remove(c);
        if (c instanceof Mesh) c.geometry.dispose();
      }
      if (from === undefined || to === undefined) return;
      const q = new Quads();
      strip(q, curvePoints(from, to, bend, 1.5), ROAD_WIDTH / 2, 0.08);
      const mesh = new Mesh(q.geometry(), roadPreview);
      mesh.position.set(corner.x, 0, corner.z);
      previewRoot.add(mesh);
    },
    previewTiles(tiles, kind) {
      for (const c of [...previewRoot.children]) {
        previewRoot.remove(c);
        if (c instanceof Mesh) c.geometry.dispose();
      }
      if (tiles.length === 0 || kind === undefined || current === undefined) return;
      const width = current.tiles.width;
      const q = new Quads();
      for (const i of tiles) {
        const tx = i % width;
        const tz = Math.floor(i / width);
        q.top(tx * TILE, tz * TILE, (tx + 1) * TILE, (tz + 1) * TILE, 0.1);
      }
      const colour = kind in TILE_COLOURS ? TILE_COLOURS[kind as TileKind] : ZONE_COLOURS[kind as Zone];
      tilePreview.color.set(colour);
      const mesh = new Mesh(q.geometry(), tilePreview);
      mesh.position.set(corner.x, 0, corner.z);
      previewRoot.add(mesh);
    },
  };
}
