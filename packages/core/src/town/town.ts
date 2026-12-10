// The town: a grid of 32x32-stud baseplates (grass, road or water) and the builds placed on them.
// Builds snap to whole studs and turn in quarter turns. What a build is decides the ground it needs:
// vehicles on roads, boats on water, buildings and aircraft on grass, with buildings near a road;
// a waterfront building stands on grass with its pier over water, near a road. Small items go on
// grass or road and may overlap anything. A build's shape (the studs it really covers) decides what
// it overlaps and what ground it needs: an overhang or the gap beside a pier stays free.
// A build may also be parked in or on another (a car in a garage, a chest in a house): it then
// moves with its host and goes back to storage with it. Builds neither placed nor parked are in storage.

import { own } from "../events/own.ts";
import { accept, type Decision, type Model, reject } from "../events/store.ts";
import {
  buildRoad,
  cityOfPlates,
  GROUND_KINDS,
  type GroundKind,
  type GroundMap,
  groundMap,
  type Point,
  type Roads,
  removeRoad,
  TILE,
  TILE_KINDS,
  type TileKind,
  type Tiles,
  ZONES,
  type Zone,
} from "./city.ts";

/** Studs along each side of a baseplate. */
export const PLATE = 32;

export type PlateKind = "grass" | "road" | "water";
export type BuildId = string;
export type PlacementId = string;
export type Turns = 0 | 1 | 2 | 3;

/** What a build is, which decides where it may stand (builds are tagged with what they are). */
export type BuildType = "building" | "waterfront" | "vehicle" | "boat" | "aircraft" | "prop";
export const BUILD_TYPES: readonly BuildType[] = ["building", "waterfront", "vehicle", "boat", "aircraft", "prop"];

interface GroundRule {
  /** The ground it may cover. */
  readonly on: readonly GroundKind[];
  /** What to say when it covers another kind. */
  readonly says: string;
  /** Ground that must be near it (within NEAR studs of its lot). */
  readonly beside: readonly GroundKind[];
  /** Kept off a road's pavement, so people can walk past. */
  readonly offPavement?: true;
}

/** Ground a house can stand on: anything but road and water. */
const LAND: readonly GroundKind[] = ["grass", "sand", "paving"];

/** How close (studs) a road must be to a building: room for a front yard. */
export const NEAR = 16;

/** The ground each type needs. A build from before types (no type) needs only grass. */
const GROUND: Readonly<Record<BuildType | "untyped", GroundRule>> = {
  // A build not yet typed (a crate, say) is a lump people can't walk through either (5 Nov).
  untyped: { on: LAND, says: "builds stand on land", beside: [], offPavement: true },
  building: { on: LAND, says: "builds stand on land", beside: ["road"], offPavement: true },
  waterfront: {
    on: [...LAND, "water"],
    says: "a waterfront building stands on land and water",
    beside: ["road"],
    offPavement: true,
  },
  vehicle: { on: ["road"], says: "a vehicle goes on a road", beside: [] },
  boat: { on: ["water"], says: "a boat goes on water", beside: [] },
  aircraft: { on: LAND, says: "builds stand on land", beside: [] },
  prop: { on: [...LAND, "road"], says: "a small item goes on land, a road or another build", beside: [] },
};

/** Studs a build covers on the ground before it is turned. */
export interface Footprint {
  readonly width: number;
  readonly depth: number;
}

export interface TownBuild {
  readonly id: BuildId;
  readonly name: string;
  readonly footprint: Footprint;
  /** The treasurer's set copy this build belongs to, if any (its stage decides how the lot looks). */
  readonly set?: string;
  /** The baked model that draws it (e.g. "b3m1"), if it has one. */
  readonly model?: string;
  /** What it is. Saves from before types have none: such a build needs only grass. */
  readonly type?: BuildType;
  /**
   * The studs it covers before it is turned: one character per stud, rows (along x) joined by "/",
   * row 0 at the smallest z. "." nothing; "#" stands on the ground; "~" on the ground off its base
   * (a pier); "^" overhead only (it may hang over any ground, but a boat's must be over water too). None (saves from
   * before shapes): every stud is "#".
   */
  readonly shape?: string;
}

/** A build parked in or on another: where, in the host's own frame (its lot's middle, unturned). */
export interface Parked {
  readonly build: BuildId;
  readonly host: PlacementId;
  /** Offset of the parked build's middle from the host lot's middle, studs, before the host turns. */
  readonly x: number;
  readonly z: number;
  /** Height it rests at above the ground, studs. */
  readonly y: number;
  /** Quarter turns relative to the host. */
  readonly turns: Turns;
}

export interface Placement {
  readonly id: PlacementId;
  readonly build: BuildId;
  /** The footprint's corner with the smallest x and z, in studs from the town's corner. */
  readonly x: number;
  readonly z: number;
  readonly turns: Turns;
}

export interface TownState {
  /** Plates across (x) and deep (z); 0 until the town is founded. */
  readonly plates: { readonly width: number; readonly depth: number };
  /** Row-major (z, then x) plate kinds. */
  readonly ground: readonly PlateKind[];
  readonly builds: Readonly<Record<BuildId, TownBuild>>;
  readonly placements: Readonly<Record<PlacementId, Placement>>;
  /** The next placement ID's number. */
  readonly nextPlacement: number;
  /** Builds parked in or on placed ones, by build. Absent in saves from before parking. */
  readonly parked?: Readonly<Record<BuildId, Parked>>;
  /**
   * A city's ground, in tiles of TILE studs (made from the plates by make-city). While present,
   * it and the roads decide the ground and the plates only the town's size.
   */
  readonly tiles?: Tiles;
  /** A city's roads (absent for a baseplate town). */
  readonly roads?: Roads;
}

export type TownCommand =
  | { readonly kind: "found"; readonly width: number; readonly depth: number; readonly ground?: readonly PlateKind[] }
  | { readonly kind: "set-plate"; readonly px: number; readonly pz: number; readonly plate: PlateKind }
  /** Turns a baseplate town into a city: tiles and a road network (city.ts cityOfPlates). */
  | { readonly kind: "make-city" }
  /** Paints city tiles (indices, row-major) with a ground, a zone, or both. */
  | {
      readonly kind: "paint-tiles";
      readonly tiles: readonly number[];
      readonly ground?: TileKind;
      readonly zone?: Zone;
    }
  | { readonly kind: "build-road"; readonly from: Point; readonly to: Point; readonly bend?: Point }
  | { readonly kind: "remove-road"; readonly edge: string }
  /** Puts the road network back as it was (undo); refused if a build would lose the road it needs. */
  | { readonly kind: "set-roads"; readonly roads: Roads }
  /** Makes the town bigger to the east (+x) and south (+z), in plates; new ground is grass. */
  | { readonly kind: "grow"; readonly east: number; readonly south: number }
  | { readonly kind: "add-build"; readonly build: TownBuild }
  | { readonly kind: "set-type"; readonly build: BuildId; readonly type: BuildType }
  | { readonly kind: "set-shape"; readonly build: BuildId; readonly shape: string }
  | { readonly kind: "place"; readonly build: BuildId; readonly x: number; readonly z: number; readonly turns: Turns }
  | {
      readonly kind: "move";
      readonly placement: PlacementId;
      readonly x: number;
      readonly z: number;
      readonly turns: Turns;
    }
  | { readonly kind: "store"; readonly placement: PlacementId }
  | {
      readonly kind: "park";
      readonly build: BuildId;
      readonly host: PlacementId;
      readonly x: number;
      readonly z: number;
      readonly y: number;
      readonly turns: Turns;
    }
  | { readonly kind: "unpark"; readonly build: BuildId }
  | {
      /** Open a crate: the build (a set with no model yet) becomes its generated stand-in. */
      readonly kind: "unpack";
      readonly build: BuildId;
      readonly model: string;
      readonly footprint: Footprint;
      readonly type?: BuildType;
      readonly shape?: string;
    };

export type TownEvent =
  | {
      readonly type: "town.founded";
      readonly width: number;
      readonly depth: number;
      readonly ground: readonly PlateKind[];
    }
  | { readonly type: "town.plate-set"; readonly px: number; readonly pz: number; readonly plate: PlateKind }
  | { readonly type: "town.city-made"; readonly tiles: Tiles; readonly roads: Roads }
  | {
      readonly type: "town.tiles-painted";
      readonly tiles: readonly number[];
      readonly ground?: TileKind;
      readonly zone?: Zone;
    }
  /** The whole road network after a change (roads are few; the full network keeps replay simple). */
  | { readonly type: "town.roads-set"; readonly roads: Roads }
  | { readonly type: "town.grown"; readonly width: number; readonly depth: number }
  | { readonly type: "town.build-added"; readonly build: TownBuild }
  | { readonly type: "town.type-set"; readonly build: BuildId; readonly buildType: BuildType }
  | { readonly type: "town.shape-set"; readonly build: BuildId; readonly shape: string }
  | { readonly type: "town.placed"; readonly placement: Placement }
  | {
      readonly type: "town.moved";
      readonly placement: PlacementId;
      readonly x: number;
      readonly z: number;
      readonly turns: Turns;
    }
  | { readonly type: "town.stored"; readonly placement: PlacementId }
  | { readonly type: "town.parked"; readonly parked: Parked }
  | { readonly type: "town.unparked"; readonly build: BuildId }
  | {
      readonly type: "town.unpacked";
      readonly build: BuildId;
      readonly model: string;
      readonly footprint: Footprint;
      readonly buildType?: BuildType;
      readonly shape?: string;
    };

export const EMPTY_TOWN: TownState = {
  plates: { width: 0, depth: 0 },
  ground: [],
  builds: {},
  placements: {},
  nextPlacement: 0,
  parked: {},
};

/** Largest town, in plates per side: 64 plates is 2048 studs, about 16 m of baseplate. */
export const MAX_PLATES = 64;

export interface Rect {
  readonly x: number;
  readonly z: number;
  readonly width: number;
  readonly depth: number;
}

/** The ground a build covers at a pose: its footprint, turned. */
export function footprintAt(footprint: Footprint, x: number, z: number, turns: Turns): Rect {
  const odd = turns % 2 === 1;
  return { x, z, width: odd ? footprint.depth : footprint.width, depth: odd ? footprint.width : footprint.depth };
}

export type ShapeCell = "#" | "~" | "^";

/** A stud a build covers, in town studs, and what it is. */
export interface CoveredStud {
  readonly x: number;
  readonly z: number;
  readonly cell: ShapeCell;
}

/** Whether a shape string fits a footprint and uses only the four cell characters. */
export function validShape(shape: string, footprint: Footprint): boolean {
  const rows = shape.split("/");
  return rows.length === footprint.depth && rows.every((r) => r.length === footprint.width && /^[.#~^]*$/.test(r));
}

/** The studs a build covers at a pose, turned with it about its lot's middle, as the town draws it. */
export function coveredAt(build: TownBuild, x: number, z: number, turns: Turns): CoveredStud[] {
  const { width, depth } = build.footprint;
  const rows = build.shape?.split("/");
  const area = footprintAt(build.footprint, x, z, turns);
  const out: CoveredStud[] = [];
  for (let j = 0; j < depth; j++) {
    for (let i = 0; i < width; i++) {
      const cell = rows === undefined ? "#" : rows[j]?.[i];
      if (cell === undefined || cell === ".") continue;
      // The stud's middle from the lot's middle, turned (a quarter turn takes x, z to z, -x).
      const cx = i + 0.5 - width / 2;
      const cz = j + 0.5 - depth / 2;
      const [rx, rz] = turns === 0 ? [cx, cz] : turns === 1 ? [cz, -cx] : turns === 2 ? [-cx, -cz] : [-cz, cx];
      out.push({
        x: x + Math.round(rx + area.width / 2 - 0.5),
        z: z + Math.round(rz + area.depth / 2 - 0.5),
        cell: cell as ShapeCell,
      });
    }
  }
  return out;
}

function overlaps(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.z < b.z + b.depth && b.z < a.z + a.depth;
}

const PLATE_KINDS: readonly PlateKind[] = ["grass", "road", "water"];

export function plateAt(state: TownState, px: number, pz: number): PlateKind | undefined {
  if (px < 0 || pz < 0 || px >= state.plates.width || pz >= state.plates.depth) return undefined;
  return state.ground[pz * state.plates.width + px];
}

/** Why a build cannot stand at this pose, or undefined if it can. `ignore` skips one placement (when moving it). */
export function whyNot(
  state: TownState,
  build: BuildId,
  x: number,
  z: number,
  turns: Turns,
  ignore?: PlacementId,
): string | undefined {
  const known = own(state.builds, build);
  if (known === undefined) return `no build "${build}"`;
  return whyNotAs(state, known, known.type, x, z, turns, ignore);
}

/** whyNot for a build taken as `type` (undefined: grass only, as before types). */
function whyNotAs(
  state: TownState,
  known: TownBuild,
  type: BuildType | undefined,
  x: number,
  z: number,
  turns: Turns,
  ignore?: PlacementId,
): string | undefined {
  if (![x, z].every(Number.isInteger)) return "builds snap to whole studs";
  if (![0, 1, 2, 3].includes(turns)) return "turns are quarter turns, 0 to 3";
  const area = footprintAt(known.footprint, x, z, turns);
  if (x < 0 || z < 0 || x + area.width > state.plates.width * PLATE || z + area.depth > state.plates.depth * PLATE) {
    return "outside the town";
  }
  const ground = GROUND[type ?? "untyped"];
  const studs = coveredAt(known, x, z, turns);
  // Small items overlap anything; nothing else overlaps anything but small items, stud by stud.
  if (type !== "prop") {
    const mine = new Set(studs.map((c) => `${c.x},${c.z}`));
    for (const other of Object.values(state.placements)) {
      if (other.id === ignore) continue;
      const otherBuild = own(state.builds, other.build);
      if (otherBuild === undefined || otherBuild.type === "prop") continue;
      if (!overlaps(area, footprintAt(otherBuild.footprint, other.x, other.z, other.turns))) continue;
      if (coveredAt(otherBuild, other.x, other.z, other.turns).some((c) => mine.has(`${c.x},${c.z}`))) {
        return `overlaps ${otherBuild.name}`;
      }
    }
  }
  const map = groundMap(state);
  const pier = type === "waterfront" && studs.some((c) => c.cell === "~");
  const covered = new Set<GroundKind>();
  for (const c of studs) {
    // Overhead only: it may hang over anything, but a boat is on the water all over.
    if (c.cell === "^" && type !== "boat") continue;
    const plate = map.at(c.x, c.z);
    if (plate === undefined) return "outside the town";
    if (ground.offPavement && map.pavement(c.x, c.z)) return "on the pavement: buildings keep off it";
    covered.add(plate);
    if (pier) {
      // The house on land, its pier over the water.
      if (c.cell === "#" && !LAND.includes(plate)) return `on ${plate}: a waterfront building's house stands on land`;
      if (c.cell === "~" && plate !== "water") return `on ${plate}: a waterfront building's pier goes over water`;
    } else if (!ground.on.includes(plate)) return `on ${plate}: ${ground.says}`;
  }
  const missing = ground.beside.filter((kind) => !nearKind(state, area, kind, NEAR));
  const what = type === "waterfront" ? "a waterfront building" : "a building";
  if (missing.length > 0) return `${what} needs a ${missing.join(" and ")} near it`;
  // A waterfront building without a known pier: some grass, and water under it or beside it.
  if (type === "waterfront" && !pier) {
    if (!LAND.some((k) => covered.has(k))) return "a waterfront building needs land under it";
    if (!covered.has("water") && !nearKind(state, area, "water", 1)) {
      return "a waterfront building needs water under or beside it";
    }
  }
  return undefined;
}

/**
 * Whether ground of `kind` is within `reach` studs of a lot (its sides or corners). A pavement
 * counts as the road it runs beside: a house fronting the pavement is by the road.
 */
function nearKind(state: TownState, area: Rect, kind: GroundKind, reach: number): boolean {
  const map = groundMap(state);
  const box = [area.x - reach, area.z - reach, area.x + area.width + reach, area.z + area.depth + reach] as const;
  const n = map.count(kind, ...box) + (kind === "road" ? map.count("paving", ...box) : 0);
  return n > 0;
}

/** Every spot a build fits at one turn, and what stands in the way of spots whose ground would suit. */
export interface Spots {
  /** Corners (x, z) where whyNot says nothing, row by row from the town's corner. */
  readonly fits: readonly { readonly x: number; readonly z: number }[];
  /** Builds standing on spots that would otherwise fit, the most in the way first. */
  readonly blockers: readonly { readonly build: BuildId; readonly name: string; readonly spots: number }[];
}

/**
 * All the spots a build fits at `turns` in one pass over the town: the same rules as whyNot (a
 * spot is in `fits` exactly when whyNot finds nothing wrong there), fast enough to run while the
 * player places it, so the game can show where it can go and what is in the way.
 */
export function spotsFor(state: TownState, build: BuildId, turns: Turns, ignore?: PlacementId): Spots {
  const known = own(state.builds, build);
  if (known === undefined) return { fits: [], blockers: [] };
  const type = known.type;
  const ground = GROUND[type ?? "untyped"];
  const width = state.plates.width * PLATE;
  const depth = state.plates.depth * PLATE;
  const area0 = footprintAt(known.footprint, 0, 0, turns);
  const cells = coveredAt(known, 0, 0, turns);
  const pier = type === "waterfront" && cells.some((c) => c.cell === "~");
  // Who stands on each stud (an index into `others`), for builds this one may not overlap.
  const others = Object.values(state.placements).filter((p) => p.id !== ignore);
  const owner = new Int32Array(width * depth).fill(-1);
  if (type !== "prop") {
    others.forEach((p, k) => {
      const b = own(state.builds, p.build);
      if (b === undefined || b.type === "prop") return;
      for (const c of coveredAt(b, p.x, p.z, p.turns)) {
        if (c.x >= 0 && c.z >= 0 && c.x < width && c.z < depth) owner[c.z * width + c.x] = k;
      }
    });
  }
  const map = groundMap(state);
  // The studs whyNot would look at (overhead ones only for a boat), as offsets from the lot's corner.
  const stood = cells.filter((c) => c.cell !== "^" || type === "boat");
  const waterfront = type === "waterfront";
  // Every other type asks the same of each stud it stands on, so ask each stud of the town once: 1 where it may not
  // stand. Summed over rectangles, a lot that covers its whole footprint is judged in four lookups.
  const bad = waterfront ? undefined : badStuds(map, ground);
  const whole = bad !== undefined && stood.length === area0.width * area0.depth;
  const sum = whole ? summed(bad, width, depth) : undefined;
  // Likewise who stands where: a lot over no one's studs fits without asking whose they are.
  const takenSum =
    cells.length === area0.width * area0.depth
      ? summed(
          owner.map((k) => (k >= 0 ? 1 : 0)),
          width,
          depth,
        )
      : undefined;
  const w1 = width + 1;
  const fits: { x: number; z: number }[] = [];
  const blocked = new Map<number, number>();
  for (let z = 0; z + area0.depth <= depth; z++) {
    for (let x = 0; x + area0.width <= width; x++) {
      const x1 = x + area0.width;
      const z1 = z + area0.depth;
      let ok = true;
      // The ground under it, for a waterfront building's rules (only asked of those).
      let covered: Set<GroundKind> | undefined;
      if (sum !== undefined) {
        ok =
          (sum[z1 * w1 + x1] ?? 0) - (sum[z * w1 + x1] ?? 0) - (sum[z1 * w1 + x] ?? 0) + (sum[z * w1 + x] ?? 0) === 0;
      } else if (bad !== undefined) {
        for (const c of stood) {
          if (bad[(z + c.z) * width + x + c.x] !== 0) {
            ok = false;
            break;
          }
        }
      } else {
        covered = new Set<GroundKind>();
        for (const c of stood) {
          const plate = map.at(x + c.x, z + c.z);
          if (plate === undefined) {
            ok = false;
            break;
          }
          if (ground.offPavement && map.pavement(x + c.x, z + c.z)) {
            ok = false;
            break;
          }
          covered.add(plate);
          if (pier ? (c.cell === "~" ? plate !== "water" : !LAND.includes(plate)) : !ground.on.includes(plate)) {
            ok = false;
            break;
          }
        }
      }
      if (!ok) continue;
      const area: Rect = { x, z, width: area0.width, depth: area0.depth };
      if (ground.beside.some((kind) => !nearKind(state, area, kind, NEAR))) continue;
      if (type === "waterfront" && !pier) {
        if (!LAND.some((k) => covered?.has(k))) continue;
        if (!covered?.has("water") && !nearKind(state, area, "water", 1)) continue;
      }
      if (
        takenSum !== undefined &&
        (takenSum[z1 * w1 + x1] ?? 0) -
          (takenSum[z * w1 + x1] ?? 0) -
          (takenSum[z1 * w1 + x] ?? 0) +
          (takenSum[z * w1 + x] ?? 0) ===
          0
      ) {
        fits.push({ x, z });
        continue;
      }
      const inTheWay = new Set<number>();
      for (const c of cells) {
        const k = owner[(z + c.z) * width + (x + c.x)] ?? -1;
        if (k >= 0) inTheWay.add(k);
      }
      if (inTheWay.size === 0) fits.push({ x, z });
      else for (const k of inTheWay) blocked.set(k, (blocked.get(k) ?? 0) + 1);
    }
  }
  const blockers = [...blocked.entries()]
    .sort((a, b) => b[1] - a[1])
    .flatMap(([k, spots]) => {
      const p = others[k];
      const b = p === undefined ? undefined : own(state.builds, p.build);
      return b === undefined ? [] : [{ build: b.id, name: b.name, spots }];
    });
  return { fits, blockers };
}

/** 1 for each stud of the town a build of this ground rule may not stand on (spotsFor's per-stud test, all at once). */
function badStuds(map: GroundMap, ground: (typeof GROUND)[keyof typeof GROUND]): Uint8Array {
  const allowed = new Uint8Array(GROUND_KINDS.length);
  ground.on.forEach((kind) => {
    allowed[GROUND_KINDS.indexOf(kind)] = 1;
  });
  const bad = new Uint8Array(map.width * map.depth);
  for (let k = 0; k < bad.length; k++) {
    const off =
      allowed[map.kinds[k] ?? 0] !== 1 || (ground.offPavement && map.pavement(k % map.width, (k / map.width) | 0));
    bad[k] = off ? 1 : 0;
  }
  return bad;
}

/** Summed-area table of a width x depth grid: entry (z, x) of a (width + 1)-wide table sums the grid above and left. */
function summed(grid: ArrayLike<number>, width: number, depth: number): Int32Array {
  const w1 = width + 1;
  const sum = new Int32Array(w1 * (depth + 1));
  for (let z = 0; z < depth; z++) {
    let row = 0;
    for (let x = 0; x < width; x++) {
      row += grid[z * width + x] ?? 0;
      sum[(z + 1) * w1 + x + 1] = (sum[z * w1 + x + 1] ?? 0) + row;
    }
  }
  return sum;
}

/**
 * The first pose, scanning stud rows from the town's corner, where a build fits at `turns`, or
 * undefined if it fits nowhere. Deterministic, so a new arrival always lands in the same place.
 */
export function firstFit(state: TownState, build: BuildId, turns: Turns): { x: number; z: number } | undefined {
  const known = own(state.builds, build);
  if (known === undefined) return undefined;
  const area = footprintAt(known.footprint, 0, 0, turns);
  for (let z = 0; z + area.depth <= state.plates.depth * PLATE; z++) {
    for (let x = 0; x + area.width <= state.plates.width * PLATE; x++) {
      if (whyNot(state, build, x, z, turns) === undefined) return { x, z };
    }
  }
  return undefined;
}

/** How far out of its way a build goes to stand in the zone it suits, studs. */
const ZONE_REACH = 160;

/**
 * The pose where a build fits at `turns` whose middle is nearest (x, z) (town studs), or undefined if it fits nowhere.
 * The first such pose row by row on a tie, so it is deterministic. For putting a new arrival where the player is looking.
 * A build that suits a zone (zoneFor) goes to the nearest spot mostly in that zone, if one is within ZONE_REACH.
 */

export function nearestFit(
  state: TownState,
  build: BuildId,
  turns: Turns,
  x: number,
  z: number,
): { x: number; z: number } | undefined {
  const known = own(state.builds, build);
  if (known === undefined) return undefined;
  const area = footprintAt(known.footprint, 0, 0, turns);
  const zone = zoneFor(known);
  let best: { x: number; z: number } | undefined;
  let bestDistance = Number.POSITIVE_INFINITY;
  // In the zone it suits, if there is room for it there not too far off; else simply the nearest.
  let suited: { x: number; z: number } | undefined;
  let suitedDistance = ZONE_REACH;
  for (const fit of spotsFor(state, build, turns).fits) {
    const d = Math.hypot(fit.x + area.width / 2 - x, fit.z + area.depth / 2 - z);
    if (d < bestDistance) {
      bestDistance = d;
      best = fit;
    }
    if (zone !== undefined && d < suitedDistance && zoneShare(state, known, fit.x, fit.z, turns, zone) >= 0.5) {
      suitedDistance = d;
      suited = fit;
    }
  }
  return suited ?? best;
}

/**
 * What a build's name says it is, as a zone it suits: a home, a shop, industry
 * or a park. A suggestion only: nothing stops it going elsewhere. Undefined when the name doesn't say,
 * and for anything but buildings and small items (a vehicle's place is the road).
 */
const ZONE_WORDS: readonly (readonly [Exclude<Zone, "none">, RegExp])[] = [
  ["park", /\b(park|garden|playground|picnic|fountain|zoo|campsite)\b/i],
  ["homes", /\b(house|houses|home|cottage|bungalow|villa|cabin|apartments?|flats?|townhouse|family)\b/i],
  [
    "shops",
    /\b(shop|store|market|supermarket|bakery|caf[eé]|coffee|pizzeria|restaurant|diner|bank|hotel|boutique|florist|kiosk|stall|ice cream|cinema|mall|salon|toy)\b/i,
  ],
  [
    "industry",
    /\b(factory|garage|workshop|depot|warehouse|construction|crane|power|recycling|mine|mining|quarry|dock|harbou?r|port|fuel|petrol|gas station|cargo|post office|lumber|sawmill)\b/i,
  ],
];
export function zoneFor(build: Pick<TownBuild, "name" | "type">): Exclude<Zone, "none"> | undefined {
  if (build.type !== "building" && build.type !== "waterfront" && build.type !== "prop") return undefined;
  for (const [zone, words] of ZONE_WORDS) {
    if (build.type === "prop" && zone !== "park") continue;
    if (words.test(build.name)) return zone;
  }
  return undefined;
}

/** The share (0 to 1) of the studs a build stands on (its base, not a pier or an overhang) that are in a zone. */
export function zoneShare(state: TownState, build: TownBuild, x: number, z: number, turns: Turns, zone: Zone): number {
  const tiles = state.tiles;
  if (tiles === undefined) return 0;
  const base = coveredAt(build, x, z, turns).filter((c) => c.cell === "#");
  if (base.length === 0) return 0;
  let n = 0;
  for (const c of base) {
    if (tiles.zones[Math.floor(c.z / TILE) * tiles.width + Math.floor(c.x / TILE)] === zone) n++;
  }
  return n / base.length;
}

/** Builds that are neither placed nor parked. */
export function inStorage(state: TownState): TownBuild[] {
  const placed = new Set(Object.values(state.placements).map((p) => p.build));
  return Object.values(state.builds).filter((b) => !placed.has(b.id) && own(state.parked ?? {}, b.id) === undefined);
}

/** Types that never go inside another build. */
const NEVER_PARKED: readonly (BuildType | undefined)[] = ["building", "waterfront"];

/** A road network as given (to put one back), or why it isn't one: every road's ends must be nodes. */
function validRoads(roads: Roads): Roads | string {
  for (const e of Object.values(roads.edges)) {
    if (roads.nodes[e.a] === undefined || roads.nodes[e.b] === undefined) return "a road ends at no junction";
  }
  const ids = [...Object.keys(roads.nodes), ...Object.keys(roads.edges)].map((id) => Number(id.slice(1)));
  if (!Number.isInteger(roads.next) || ids.some((n) => !(n < roads.next))) return "the road numbers don't add up";
  return roads;
}

function validFootprint(f: Footprint): boolean {
  return [f.width, f.depth].every((n) => Number.isInteger(n) && n >= 1 && n <= MAX_PLATES * PLATE);
}

function decide(state: TownState, command: TownCommand): Decision<TownEvent> {
  const founded = state.plates.width > 0;
  switch (command.kind) {
    case "found": {
      if (founded) return reject("the town is already founded");
      const { width, depth } = command;
      if (![width, depth].every((n) => Number.isInteger(n) && n >= 1 && n <= MAX_PLATES)) {
        return reject(`a town is 1 to ${MAX_PLATES} plates each way`);
      }
      const ground = command.ground ?? new Array<PlateKind>(width * depth).fill("grass");
      if (ground.length !== width * depth) return reject("ground must have one plate per cell");
      if (!ground.every((k) => PLATE_KINDS.includes(k))) return reject("plates are grass, road or water");
      return accept({ type: "town.founded", width, depth, ground: [...ground] });
    }
    case "set-plate": {
      if (!founded) return reject("found the town first");
      if (state.tiles !== undefined) return reject("this town is a city: paint its tiles and build roads instead");
      if (!PLATE_KINDS.includes(command.plate)) return reject("plates are grass, road or water");
      const current = plateAt(state, command.px, command.pz);
      if (current === undefined) return reject("outside the town");
      if (current === command.plate) return reject(`already ${command.plate}`);
      // The ground under a build never changes from under it.
      const plate: Rect = { x: command.px * PLATE, z: command.pz * PLATE, width: PLATE, depth: PLATE };
      for (const p of Object.values(state.placements)) {
        const b = own(state.builds, p.build);
        if (b && overlaps(plate, footprintAt(b.footprint, p.x, p.z, p.turns))) {
          return reject(`${b.name} stands there`);
        }
      }
      // Nor does the ground a build needs near it (a house's road, a waterfront's water).
      const ground = [...state.ground];
      ground[command.pz * state.plates.width + command.px] = command.plate;
      const after: TownState = { ...state, ground };
      for (const p of Object.values(state.placements)) {
        const b = own(state.builds, p.build);
        if (b && whyNotAs(after, b, b.type, p.x, p.z, p.turns, p.id) !== undefined) {
          return reject(`${b.name} needs that ${current} near it`);
        }
      }
      return accept({ type: "town.plate-set", px: command.px, pz: command.pz, plate: command.plate });
    }
    case "make-city": {
      if (!founded) return reject("found the town first");
      if (state.tiles !== undefined) return reject("it is a city already");
      const city = cityOfPlates(state.plates.width, state.plates.depth, state.ground);
      // Builds that can't stand where they are on the city's ground go back to storage with it.
      const after: TownState = { ...state, ...city };
      const stored = Object.values(state.placements).filter((p) => {
        const b = own(state.builds, p.build);
        return b !== undefined && whyNotAs(after, b, b.type, p.x, p.z, p.turns, p.id) !== undefined;
      });
      return accept(
        { type: "town.city-made", tiles: city.tiles, roads: city.roads },
        ...stored.map((p): TownEvent => ({ type: "town.stored", placement: p.id })),
      );
    }
    case "paint-tiles": {
      const t = state.tiles;
      if (t === undefined) return reject("make the town a city first");
      if (command.ground === undefined && command.zone === undefined) return reject("paint a ground or a zone");
      if (command.ground !== undefined && !TILE_KINDS.includes(command.ground)) {
        return reject("tiles are grass, water, sand or paving");
      }
      if (command.zone !== undefined && !ZONES.includes(command.zone)) return reject(`no zone "${command.zone}"`);
      if (command.tiles.length === 0) return reject("no tiles to paint");
      if (!command.tiles.every((i) => Number.isInteger(i) && i >= 0 && i < t.ground.length)) {
        return reject("a tile is outside the town");
      }
      const tiles = [...new Set(command.tiles)].sort((a, b) => a - b);
      if (command.ground !== undefined) {
        // The ground under a build, and the ground it needs near it, never changes from under it.
        const ground = [...t.ground];
        for (const i of tiles) ground[i] = command.ground;
        const after: TownState = { ...state, tiles: { ...t, ground } };
        for (const p of Object.values(state.placements)) {
          const b = own(state.builds, p.build);
          if (b === undefined) continue;
          const area = footprintAt(b.footprint, p.x, p.z, p.turns);
          const under = tiles.some((i) => {
            const tx = (i % t.width) * TILE;
            const tz = Math.floor(i / t.width) * TILE;
            return overlaps(area, { x: tx, z: tz, width: TILE, depth: TILE });
          });
          if (under) return reject(`${b.name} stands there`);
          if (whyNotAs(after, b, b.type, p.x, p.z, p.turns, p.id) !== undefined) {
            return reject(`${b.name} needs the ground there as it is`);
          }
        }
      }
      return accept({
        type: "town.tiles-painted",
        tiles,
        ...(command.ground === undefined ? {} : { ground: command.ground }),
        ...(command.zone === undefined ? {} : { zone: command.zone }),
      });
    }
    case "build-road":
    case "remove-road":
    case "set-roads": {
      if (state.tiles === undefined) return reject("make the town a city first");
      const roads = state.roads ?? { nodes: {}, edges: {}, next: 0 };
      const next =
        command.kind === "build-road"
          ? buildRoad(roads, command.from, command.to, command.bend, {
              width: state.plates.width * PLATE,
              depth: state.plates.depth * PLATE,
            })
          : command.kind === "remove-road"
            ? removeRoad(roads, command.edge)
            : validRoads(command.roads);
      if (typeof next === "string") return reject(next);
      // A road can't run through a build, and taking one away can't strand what needs it.
      const after: TownState = { ...state, roads: next };
      for (const p of Object.values(state.placements)) {
        const b = own(state.builds, p.build);
        if (b === undefined) continue;
        const why = whyNotAs(after, b, b.type, p.x, p.z, p.turns, p.id);
        if (why !== undefined) {
          return reject(command.kind === "remove-road" ? `${b.name} needs that road` : `${b.name} is in the way`);
        }
      }
      return accept({ type: "town.roads-set", roads: next });
    }
    case "grow": {
      if (!founded) return reject("found the town first");
      const { east, south } = command;
      if (![east, south].every((n) => Number.isInteger(n) && n >= 0) || east + south === 0) {
        return reject("grow by whole plates, east or south");
      }
      const width = state.plates.width + east;
      const depth = state.plates.depth + south;
      if (width > MAX_PLATES || depth > MAX_PLATES) return reject(`a town is at most ${MAX_PLATES} plates each way`);
      return accept({ type: "town.grown", width, depth });
    }
    case "add-build": {
      const { build } = command;
      if (own(state.builds, build.id) !== undefined) return reject(`build "${build.id}" is already in town`);
      if (build.id.length === 0 || build.name.length === 0) return reject("a build needs an ID and a name");
      if (!validFootprint(build.footprint)) return reject("a footprint is a whole number of studs each way");
      if (build.type !== undefined && !BUILD_TYPES.includes(build.type)) return reject(`no build type "${build.type}"`);
      if (build.shape !== undefined && !validShape(build.shape, build.footprint)) {
        return reject("a shape has one row of studs per stud of depth, each as wide as the footprint");
      }
      return accept({ type: "town.build-added", build });
    }
    case "set-type": {
      const known = own(state.builds, command.build);
      if (known === undefined) return reject(`no build "${command.build}"`);
      if (!BUILD_TYPES.includes(command.type)) return reject(`no build type "${command.type}"`);
      if (known.type === command.type) return reject(`already ${command.type}`);
      if (own(state.parked ?? {}, known.id) !== undefined && NEVER_PARKED.includes(command.type)) {
        return reject("a building can't be inside another build; take it out first");
      }
      // A placed build must still be able to stand where it is.
      const placed = Object.values(state.placements).find((p) => p.build === known.id);
      if (placed !== undefined) {
        const why = whyNotAs(state, known, command.type, placed.x, placed.z, placed.turns, placed.id);
        if (why !== undefined) return reject(`${why}; move it or put it in storage first`);
      }
      return accept({ type: "town.type-set", build: known.id, buildType: command.type });
    }
    case "set-shape": {
      const known = own(state.builds, command.build);
      if (known === undefined) return reject(`no build "${command.build}"`);
      if (!validShape(command.shape, known.footprint)) {
        return reject("a shape has one row of studs per stud of depth, each as wide as the footprint");
      }
      if (known.shape === command.shape) return reject("it already has that shape");
      const placed = Object.values(state.placements).find((p) => p.build === known.id);
      if (placed !== undefined) {
        const why = whyNotAs(
          state,
          { ...known, shape: command.shape },
          known.type,
          placed.x,
          placed.z,
          placed.turns,
          placed.id,
        );
        if (why !== undefined) return reject(`${why}; move it or put it in storage first`);
      }
      return accept({ type: "town.shape-set", build: known.id, shape: command.shape });
    }
    case "place": {
      if (!founded) return reject("found the town first");
      if (Object.values(state.placements).some((p) => p.build === command.build)) {
        return reject("that build is already placed; move it instead");
      }
      if (own(state.parked ?? {}, command.build) !== undefined) return reject("it is parked; take it out first");
      const why = whyNot(state, command.build, command.x, command.z, command.turns);
      if (why !== undefined) return reject(why);
      const placement: Placement = {
        id: `l${state.nextPlacement.toString(36)}`,
        build: command.build,
        x: command.x,
        z: command.z,
        turns: command.turns,
      };
      return accept({ type: "town.placed", placement });
    }
    case "move": {
      const placement = own(state.placements, command.placement);
      if (placement === undefined) return reject(`no placement "${command.placement}"`);
      if (placement.x === command.x && placement.z === command.z && placement.turns === command.turns) {
        return reject("it is already there");
      }
      const why = whyNot(state, placement.build, command.x, command.z, command.turns, placement.id);
      if (why !== undefined) return reject(why);
      return accept({ type: "town.moved", placement: placement.id, x: command.x, z: command.z, turns: command.turns });
    }
    case "store": {
      if (own(state.placements, command.placement) === undefined) return reject(`no placement "${command.placement}"`);
      return accept({ type: "town.stored", placement: command.placement });
    }
    case "park": {
      const known = own(state.builds, command.build);
      if (known === undefined) return reject(`no build "${command.build}"`);
      if (NEVER_PARKED.includes(known.type)) return reject("a building can't go inside another build");
      if (Object.values(state.placements).some((p) => p.build === known.id)) {
        return reject("it is out in town; put it in storage first");
      }
      if (own(state.parked ?? {}, known.id) !== undefined) return reject("it is already parked");
      const host = own(state.placements, command.host);
      const hostBuild = host === undefined ? undefined : own(state.builds, host.build);
      if (host === undefined || hostBuild === undefined) return reject(`no placement "${command.host}"`);
      if (hostBuild.type === "prop") return reject("nothing goes inside a small item");
      const { x, z, y, turns } = command;
      if (![x, z, y].every(Number.isFinite) || y < 0) return reject("a parked build needs a place inside its host");
      if (![0, 1, 2, 3].includes(turns)) return reject("turns are quarter turns, 0 to 3");
      if (Math.abs(x) > hostBuild.footprint.width / 2 || Math.abs(z) > hostBuild.footprint.depth / 2) {
        return reject(`that is outside ${hostBuild.name}`);
      }
      return accept({ type: "town.parked", parked: { build: known.id, host: host.id, x, z, y, turns } });
    }
    case "unpark": {
      if (own(state.parked ?? {}, command.build) === undefined) return reject("it isn't parked");
      return accept({ type: "town.unparked", build: command.build });
    }
    case "unpack": {
      const known = own(state.builds, command.build);
      if (known === undefined) return reject(`no build "${command.build}"`);
      if (known.model !== undefined) return reject("it isn't a crate; it is already built");
      if (command.model === "") return reject("a stand-in needs a model");
      if (!validFootprint(command.footprint)) return reject("a footprint is a whole number of studs each way");
      if (command.type !== undefined && !BUILD_TYPES.includes(command.type))
        return reject(`no build type "${command.type}"`);
      if (command.shape !== undefined && !validShape(command.shape, command.footprint)) {
        return reject("a shape has one row of studs per stud of depth, each as wide as the footprint");
      }
      if (own(state.parked ?? {}, known.id) !== undefined) return reject("it is parked; take it out first");
      const unpacked: TownBuild = {
        ...known,
        model: command.model,
        footprint: command.footprint,
        ...(command.type === undefined ? {} : { type: command.type }),
        ...(command.shape === undefined ? {} : { shape: command.shape }),
      };
      // Placed, it must still stand where it is, with nothing parked in the crate it was.
      const placed = Object.values(state.placements).find((p) => p.build === known.id);
      if (placed !== undefined) {
        if (Object.values(state.parked ?? {}).some((p) => p.host === placed.id)) {
          return reject("take out what is in it first");
        }
        const why = whyNotAs(state, unpacked, unpacked.type, placed.x, placed.z, placed.turns, placed.id);
        if (why !== undefined) return reject(`${why}; put it in storage first`);
      }
      return accept({
        type: "town.unpacked",
        build: known.id,
        model: command.model,
        footprint: command.footprint,
        ...(command.type === undefined ? {} : { buildType: command.type }),
        ...(command.shape === undefined ? {} : { shape: command.shape }),
      });
    }
  }
}

function evolve(state: TownState, event: TownEvent): TownState {
  switch (event.type) {
    case "town.founded":
      return { ...state, plates: { width: event.width, depth: event.depth }, ground: [...event.ground] };
    case "town.plate-set": {
      const ground = [...state.ground];
      ground[event.pz * state.plates.width + event.px] = event.plate;
      return { ...state, ground };
    }
    case "town.city-made":
      return { ...state, tiles: event.tiles, roads: event.roads };
    case "town.tiles-painted": {
      const t = state.tiles;
      if (t === undefined) return state;
      const ground = event.ground === undefined ? t.ground : [...t.ground];
      const zones = event.zone === undefined ? t.zones : [...t.zones];
      for (const i of event.tiles) {
        if (event.ground !== undefined) (ground as TileKind[])[i] = event.ground;
        if (event.zone !== undefined) (zones as Zone[])[i] = event.zone;
      }
      return { ...state, tiles: { ...t, ground, zones } };
    }
    case "town.roads-set":
      return { ...state, roads: event.roads };
    case "town.grown": {
      const { width, depth } = event;
      const old = state.plates;
      const ground: PlateKind[] = [];
      for (let pz = 0; pz < depth; pz++)
        for (let px = 0; px < width; px++)
          ground.push(px < old.width && pz < old.depth ? (state.ground[pz * old.width + px] ?? "grass") : "grass");
      const t = state.tiles;
      if (t === undefined) return { ...state, plates: { width, depth }, ground };
      const per = PLATE / TILE;
      const tw = width * per;
      const td = depth * per;
      const tg: TileKind[] = [];
      const tzs: Zone[] = [];
      for (let tz = 0; tz < td; tz++) {
        for (let tx = 0; tx < tw; tx++) {
          const inside = tx < t.width && tz < t.depth;
          tg.push(inside ? (t.ground[tz * t.width + tx] ?? "grass") : "grass");
          tzs.push(inside ? (t.zones[tz * t.width + tx] ?? "none") : "none");
        }
      }
      return { ...state, plates: { width, depth }, ground, tiles: { width: tw, depth: td, ground: tg, zones: tzs } };
    }
    case "town.build-added":
      return { ...state, builds: { ...state.builds, [event.build.id]: event.build } };
    case "town.type-set": {
      const build = own(state.builds, event.build);
      if (build === undefined) return state;
      return { ...state, builds: { ...state.builds, [build.id]: { ...build, type: event.buildType } } };
    }
    case "town.placed":
      return {
        ...state,
        placements: { ...state.placements, [event.placement.id]: event.placement },
        nextPlacement: state.nextPlacement + 1,
      };
    case "town.moved": {
      const placement = own(state.placements, event.placement);
      if (placement === undefined) return state;
      return {
        ...state,
        placements: {
          ...state.placements,
          [placement.id]: { ...placement, x: event.x, z: event.z, turns: event.turns },
        },
      };
    }
    case "town.stored": {
      const { [event.placement]: _removed, ...placements } = state.placements;
      // What was parked in it goes back to storage with it.
      const parked = Object.fromEntries(
        Object.entries(state.parked ?? {}).filter(([, p]) => p.host !== event.placement),
      );
      return { ...state, placements, parked };
    }
    case "town.shape-set": {
      const build = own(state.builds, event.build);
      if (build === undefined) return state;
      return { ...state, builds: { ...state.builds, [build.id]: { ...build, shape: event.shape } } };
    }
    case "town.parked":
      return { ...state, parked: { ...(state.parked ?? {}), [event.parked.build]: event.parked } };
    case "town.unparked": {
      const { [event.build]: _removed, ...parked } = state.parked ?? {};
      return { ...state, parked };
    }
    case "town.unpacked": {
      const build = own(state.builds, event.build);
      if (build === undefined) return state;
      const unpacked: TownBuild = {
        ...build,
        model: event.model,
        footprint: event.footprint,
        ...(event.buildType === undefined ? {} : { type: event.buildType }),
        ...(event.shape === undefined ? {} : { shape: event.shape }),
      };
      return { ...state, builds: { ...state.builds, [build.id]: unpacked } };
    }
  }
}

export const townModel: Model<TownState, TownCommand, TownEvent> = { initial: EMPTY_TOWN, decide, evolve };
