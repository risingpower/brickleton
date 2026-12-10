// Play: the town comes alive. Cars drive laps of the roads and park back where they were put,
// boats potter about the water, aircraft take off now and then, circle and land. A tap sends a
// vehicle off at once; a selected vehicle can be driven or flown by hand. Every vehicle's home is
// the spot the player put it: nothing here is saved or changes the town.
//
// A fixed-tick, seeded simulation: the same town, seed and inputs give the same run. Positions are
// town studs (x, z from the town's corner) with y up; a heading is the direction of travel as an
// angle from +z towards +x, so the direction is (sin h, cos h).

import type { BrickletonScenery } from "../town/brickleton-island.ts";
import { groundMap, ROAD_WIDTH, roadPath, type Scenery, sceneryOf, TILE } from "../town/city.ts";
import {
  type BuildId,
  coveredAt,
  footprintAt,
  PLATE,
  type PlacementId,
  plateAt,
  type Rect,
  type TownState,
} from "../town/town.ts";

/** Ticks per second. */
export const PLAY_HZ = 30;
const DT = 1 / PLAY_HZ;

/** Driving speeds, studs a second (the reader's play mode: 160 LDU/s is 8 studs/s). */
const CAR_SPEED = 8;
const BOAT_SPEED = 3.2;
const AIR_SPEED = 10;
const CRUISE_HEIGHT = 26;
/**
 * Driving by hand: a car's top speed (quicker than the town's traffic), how hard it pulls away and
 * brakes, and how it slows when let go, studs a second (a second squared). Boats are slower at all of it.
 */
const DRIVE_TOP = 12;
const PULL = 7;
const BRAKE = 9;
const COAST = 3;
/** Slower than this, a car stops at a tree or a person rather than knocking them over. */
const KNOCK_SPEED = 1.5;
/** How long something knocked down stays down before it builds itself again, and the rebuild, seconds. */
const KNOCKED_PERSON = 4;
const KNOCKED_SCENERY = 15;
export const REBUILD = 1.2;
/** The longest a car wanders before turning for home, studs (about twenty seconds). */
const TRIP = 160;
/** How far a boat keeps from the shore on its way (its hull is wider than its middle), studs. */
const SHORE = 2;
/** Walking pace, studs a second, and how far from a road's middle the pavement's middle is. */
const WALK = 1.6;
const PAVE = 14;
/** How far left of a road's middle cars keep (UK: they drive on the left). */
const LANE = 7;

/** A building's lot: its middle and half its size, town studs. */
type Lot = Point & { readonly half: { readonly w: number; readonly d: number } };

/** An errand: the nodes to the building's road, the approach along it, and which pavement or lane. */
interface Errand {
  readonly path: number[];
  readonly on: NonNullable<ReturnType<typeof attach>>;
  readonly lot: Lot;
  readonly offset: number;
  /** To a grand opening: watched from outside, not gone into. */
  readonly party: boolean;
}

export type AgentKind = "car" | "boat" | "aircraft" | "person";

export type AgentMode =
  /** Parked at home, waiting for its next trip. */
  | "home"
  /** Out on a trip, on autopilot. */
  | "out"
  /** On its way back home. */
  | "returning"
  /** Driven or flown by the player. */
  | "driven"
  /** Where the player stopped driving it: it waits a moment, then carries on from there. */
  | "left";

/** What the screen needs to draw one vehicle. */
export interface AgentView {
  readonly build: BuildId;
  readonly placement: PlacementId;
  readonly kind: AgentKind;
  readonly mode: AgentMode;
  /** Middle of its lot, town studs, and its height above the ground. */
  readonly x: number;
  readonly z: number;
  readonly y: number;
  /** Direction of travel (see the file note); the model's own forward points this way. */
  readonly heading: number;
  /** Nose down is positive, radians (a helicopter leans into its speed). */
  readonly pitch: number;
  /** Signed speed, studs a second (negative when reversing). */
  readonly speed: number;
  /** Distance travelled, studs: wheels roll with it. */
  readonly odometer: number;
  /** Rotor angle, radians: rotors and propellers turn with it. */
  readonly rotor: number;
  /** Whether it is off the ground. */
  readonly airborne: boolean;
  /** Indoors on an errand: not drawn. */
  readonly hidden: boolean;
  /** Tyres sliding (braking hard, or turning hard at speed): they leave marks. */
  readonly skid: boolean;
  /** A person knocked over by a driven car: in pieces, then building themselves again. */
  readonly knocked?: Knock;
}

/** Something knocked down: seconds since, seconds till it stands whole again, and the blow. */
export interface Knock {
  readonly since: number;
  readonly left: number;
  /** The way it was sent (a heading) and how fast the car was going, studs a second. */
  readonly heading: number;
  readonly speed: number;
}

/** Any scenery item the play sim can knock over and walk around (standard town or Brickleton Island). */
export type PlayScenery = Scenery | BrickletonScenery;

/** A tree, palm, umbrella, lifeguard stand, flower bed or lamp knocked down by a driven car (town studs). */
export interface KnockedScenery extends Knock {
  readonly kind: PlayScenery["kind"];
  readonly x: number;
  readonly z: number;
  readonly turns: PlayScenery["turns"];
}

/** What the sim needs to know about a vehicle beyond the town's facts. */
export interface VehicleInfo {
  /**
   * Its forward direction in its own unturned frame, as a heading (0: +z, π/2: +x). The bake works
   * it out from the parts (wheels, windscreen); default: along the footprint's longer side, +x.
   */
  readonly forward?: number;
  /** Whether it flies (rotors or propellers on a vertical axis). Default: aircraft fly. */
  readonly canFly?: boolean;
}

export type DriveSide = "left" | "right";

export interface PlayOptions {
  readonly seed?: number;
  readonly vehicles?: Readonly<Record<BuildId, VehicleInfo>>;
  /** People out walking: who, and where they start (town studs). They walk the pavements. */
  readonly people?: readonly Walker[];
  /** Which side of the road cars keep to (default `"left"`, UK; `"right"` for US). */
  readonly driveSide?: DriveSide;
  /** Computes the town's knockable scenery for a given state and placed lots (default: `sceneryOf`). */
  readonly scenery?: (town: TownState, lots: readonly Rect[]) => readonly PlayScenery[];
}

export interface Walker {
  readonly id: string;
  readonly start: { readonly x: number; readonly z: number };
}

/** The player's controls for a driven vehicle, each from -1 to 1. */
export interface DriveInput {
  readonly throttle: number;
  readonly steer: number;
  /** Up and down, for a vehicle that flies. */
  readonly climb: number;
}

export type PlayEvent =
  | { readonly type: "set-off"; readonly build: BuildId }
  | { readonly type: "home"; readonly build: BuildId }
  | { readonly type: "took-off"; readonly build: BuildId }
  | { readonly type: "landed"; readonly build: BuildId }
  | { readonly type: "honk"; readonly build: BuildId }
  /** A person tapped: they stop and wave. */
  | { readonly type: "wave"; readonly build: BuildId }
  /** A car out on the roads tapped again: it speeds off and an aircraft gives chase. */
  | { readonly type: "chase"; readonly build: BuildId; readonly by?: BuildId }
  /** A person watching a grand opening cheers (a wave). */
  | { readonly type: "cheer"; readonly build: BuildId }
  /** Smoke at a building, and the fire engine called out to it (if the town has one). */
  | { readonly type: "smoke"; readonly build: BuildId; readonly engine?: BuildId }
  /** The smoke is out: put out by the fire engine, or gone by itself. */
  | { readonly type: "fire-out"; readonly build: BuildId; readonly engine?: BuildId }
  /** A driven vehicle knocks something over (`who`: the person). */
  | {
      readonly type: "knock";
      readonly build: BuildId;
      readonly what: "person" | PlayScenery["kind"];
      readonly who?: BuildId;
    }
  /** A driven vehicle runs into something it can't knock over, and bounces off. */
  | { readonly type: "bump"; readonly build: BuildId; readonly speed: number };

export interface Play {
  /** Advances one tick (1 / PLAY_HZ seconds). */
  step(): void;
  readonly tick: () => number;
  agents(): readonly AgentView[];
  agent(build: BuildId): AgentView | undefined;
  /**
   * A tap on a vehicle: a car beeps and sets off, an aircraft takes off, a boat casts off. On a
   * building: whoever is inside on an errand comes out and waves.
   */
  tap(build: BuildId): void;
  /** Hands a vehicle to the player (undefined: back to autopilot, which takes it home). */
  drive(build: BuildId | undefined): void;
  driving(): BuildId | undefined;
  input(controls: DriveInput): void;
  /** A changed town: routes are worked out again; vehicles whose home moved or went go home at once. */
  setTown(town: TownState, vehicles?: Readonly<Record<BuildId, VehicleInfo>>): void;
  /**
   * Evening (true) or day: in the evening most people go home and indoors and the vehicles go home
   * and stay there (a tap still sends one out); in the morning everyone comes out again.
   */
  setEvening(on: boolean): void;
  /** Everything back home and still (editing pauses play). */
  sendHome(): void;
  /**
   * A grand opening at a build: for a while, people walk over to stand outside and cheer, and cars
   * call by.
   */
  celebrate(build: BuildId): void;
  /**
   * Smoke at a building: the fire engine (a car named for fire) drives there with its siren, traffic
   * pulling over, stays till it is out, and goes home; a few people come to watch. The sim also starts
   * one now and then by itself, when the town has a fire engine.
   */
  alarm(build: BuildId): void;
  /** Smoke under way: where, the engine called out, and whether it is there yet. */
  incident(): { readonly build: BuildId; readonly engine?: BuildId; readonly arrived: boolean } | undefined;
  /** Who is out walking (people come and go with their sets). */
  setPeople(people: readonly Walker[]): void;
  /** Trees, flowers and lamps knocked down and not yet built again. */
  knocked(): readonly KnockedScenery[];
  /** Events since the last call. */
  drain(): PlayEvent[];
}

// ---------------------------------------------------------------------------------------------
// Seeded randomness

/** mulberry32: small, fast and good enough for play. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------------------------------------
// Geometry

interface Point {
  readonly x: number;
  readonly z: number;
}

const wrap = (a: number): number => {
  let r = a % (2 * Math.PI);
  if (r > Math.PI) r -= 2 * Math.PI;
  if (r < -Math.PI) r += 2 * Math.PI;
  return r;
};
const headingTo = (from: Point, to: Point): number => Math.atan2(to.x - from.x, to.z - from.z);
const approach = (value: number, target: number, rate: number): number =>
  value + (target - value) * Math.min(1, rate * DT);
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
/** Steadily towards a target, by at most `by`. */
const toward = (value: number, target: number, by: number): number =>
  value < target ? Math.min(target, value + by) : Math.max(target, value - by);

/**
 * The roads as a graph: nodes (junctions, corners, ends) and, from each, the ways out with the
 * road's middle line from here to there. From a city's road network, or from road plates
 * (each plate's middle a node, joined to the road plates beside it).
 */
/** A road out of a node: where it goes, and its middle line. */
type Way = { readonly to: number; readonly path: readonly Point[] };

interface Net {
  readonly at: ReadonlyMap<number, Point>;
  readonly out: ReadonlyMap<number, readonly { readonly to: number; readonly path: readonly Point[] }[]>;
}

function netOf(town: TownState): Net {
  const at = new Map<number, Point>();
  const out = new Map<number, { to: number; path: Point[] }[]>();
  const join = (a: number, b: number, path: Point[]) => {
    out.set(a, [...(out.get(a) ?? []), { to: b, path }]);
    out.set(b, [...(out.get(b) ?? []), { to: a, path: [...path].reverse() }]);
  };
  if (town.roads !== undefined) {
    const ids = Object.keys(town.roads.nodes).sort();
    const index = new Map(ids.map((id, i) => [id, i]));
    for (const id of ids) {
      const n = town.roads.nodes[id];
      if (n !== undefined) at.set(index.get(id) as number, { x: n.x, z: n.z });
    }
    for (const e of Object.values(town.roads.edges).sort((p, q) => (p.id < q.id ? -1 : 1))) {
      const a = index.get(e.a);
      const b = index.get(e.b);
      if (a === undefined || b === undefined) continue;
      join(a, b, roadPath(town.roads, e, 3));
    }
    return { at, out };
  }
  const { width, depth } = town.plates;
  const road = (px: number, pz: number) => plateAt(town, px, pz) === "road";
  const middle = (px: number, pz: number): Point => ({ x: (px + 0.5) * PLATE, z: (pz + 0.5) * PLATE });
  for (let pz = 0; pz < depth; pz++) {
    for (let px = 0; px < width; px++) {
      if (!road(px, pz)) continue;
      at.set(pz * width + px, middle(px, pz));
      if (!out.has(pz * width + px)) out.set(pz * width + px, []);
      if (road(px + 1, pz)) join(pz * width + px, pz * width + px + 1, [middle(px, pz), middle(px + 1, pz)]);
      if (road(px, pz + 1)) join(pz * width + px, (pz + 1) * width + px, [middle(px, pz), middle(px, pz + 1)]);
    }
  }
  return { at, out };
}

/** The point `d` studs back from a path's end, and the heading of travel there. */
/**
 * A walker's way across a junction, between the ends of its zebra crossings (`zebra` studs out
 * along each road, either side, a pavement's middle out from the road's): from the end on side
 * `fromSide` of road `from` to the end on side `toSide` of road `to` (sides as seen walking in
 * towards the junction). Rounding a corner to the next road's end is free; crossing a zebra
 * costs one; the cheapest way wins. Undefined if a road is too short to have a zebra.
 */
function zebraWay(
  ways: readonly { readonly to: number; readonly path: readonly Point[] }[],
  zebra: number,
  from: { readonly path: readonly Point[] },
  fromSide: number,
  to: { readonly path: readonly Point[] },
  toSide: number,
): Point[] | undefined {
  const ends = ways.flatMap((w) => {
    const b = pointBack([...w.path].reverse(), zebra);
    if (b === undefined) return [];
    const left = { x: Math.cos(b.h), z: -Math.sin(b.h) };
    return [PAVE, -PAVE].map((s) => ({ w, s, p: { x: b.p.x + left.x * s, z: b.p.z + left.z * s } }));
  });
  const start = ends.findIndex((e) => e.w === from && e.s === Math.sign(fromSide) * PAVE);
  const goal = ends.findIndex((e) => e.w === to && e.s === Math.sign(toSide) * PAVE);
  if (start < 0 || goal < 0) return undefined;
  // Each end's corner: the nearest end of another road (both ways round).
  const links = ends.map(() => [] as { j: number; cost: number }[]);
  ends.forEach((e, i) => {
    const across = ends.findIndex((f) => f.w === e.w && f.s === -e.s);
    if (across >= 0) links[i]?.push({ j: across, cost: 1 });
    let best = -1;
    for (const [j, f] of ends.entries())
      if (f.w !== e.w && (best < 0 || dist(f.p, e.p) < dist((ends[best] as (typeof ends)[number]).p, e.p))) best = j;
    if (best >= 0) {
      links[i]?.push({ j: best, cost: 0 });
      links[best]?.push({ j: i, cost: 0 });
    }
  });
  const cost = ends.map(() => Number.POSITIVE_INFINITY);
  const prev = ends.map(() => -1);
  const done = ends.map(() => false);
  cost[start] = 0;
  for (;;) {
    let i = -1;
    for (const [k, c] of cost.entries())
      if (!done[k] && c < Number.POSITIVE_INFINITY && (i < 0 || c < (cost[i] ?? 0))) i = k;
    if (i < 0 || i === goal) break;
    done[i] = true;
    for (const { j, cost: c } of links[i] ?? []) {
      if ((cost[i] ?? 0) + c < (cost[j] ?? 0)) {
        cost[j] = (cost[i] ?? 0) + c;
        prev[j] = i;
      }
    }
  }
  if (cost[goal] === Number.POSITIVE_INFINITY) return undefined;
  const out: Point[] = [];
  for (let i = goal; i >= 0; i = prev[i] ?? -1) out.unshift((ends[i] as (typeof ends)[number]).p);
  return out;
}

const dist = (p: Point, q: Point) => Math.hypot(p.x - q.x, p.z - q.z);

function pointBack(path: readonly Point[], d: number): { p: Point; h: number } | undefined {
  let left = d;
  for (let i = path.length - 1; i > 0; i--) {
    const b = path[i] as Point;
    const a = path[i - 1] as Point;
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    if (left <= len) {
      const t = len === 0 ? 0 : left / len;
      return { p: { x: b.x + (a.x - b.x) * t, z: b.z + (a.z - b.z) * t }, h: headingTo(a, b) };
    }
    left -= len;
  }
  return undefined;
}

/** Shortest path of nodes from `from` to `to` (both included), or undefined. */
function pathBetween(net: Net, from: number, to: number): number[] | undefined {
  const back = new Map<number, number>([[from, from]]);
  const queue = [from];
  for (let i = 0; i < queue.length; i++) {
    const at = queue[i] as number;
    if (at === to) break;
    for (const { to: n } of net.out.get(at) ?? []) {
      if (back.has(n)) continue;
      back.set(n, at);
      queue.push(n);
    }
  }
  if (!back.has(to)) return undefined;
  const path = [to];
  while (path[0] !== from) path.unshift(back.get(path[0] as number) as number);
  return path;
}

/** A road's middle line moved `offset` studs to the left of travel (UK: drive on the left). */
function lane(path: readonly Point[], offset = LANE): Point[] {
  return path.map((p, i) => {
    const prev = path[Math.max(0, i - 1)] as Point;
    const next = path[Math.min(path.length - 1, i + 1)] as Point;
    const h = headingTo(prev, next);
    // Left of travel is the heading turned a quarter anticlockwise seen from above (+y): (cos h, -sin h).
    return { x: p.x + Math.cos(h) * offset, z: p.z - Math.sin(h) * offset };
  });
}

/**
 * Keeps a pedestrian pavement line dry across bridges: where an offset segment passes over water,
 * subdivides it and tucks the wet points onto the bridge edge (inside the road deck). Untouched on
 * dry roads.
 */
function dryLane(
  offsetPts: readonly Point[],
  roadPts: readonly Point[],
  offset: number,
  onWater: (p: Point) => boolean,
): Point[] {
  if (offsetPts.length === 0) return [];
  const edge = Math.sign(offset) * (ROAD_WIDTH / 2 - 1.5);
  const tuck = (road: Point, off: Point): Point => {
    if (!onWater(off)) return off;
    const d = Math.hypot(off.x - road.x, off.z - road.z);
    if (d < 1e-6) return road;
    const scale = Math.abs(edge) / d;
    return { x: road.x + (off.x - road.x) * scale, z: road.z + (off.z - road.z) * scale };
  };
  const out: Point[] = [tuck(roadPts[0] as Point, offsetPts[0] as Point)];
  for (let i = 0; i + 1 < offsetPts.length; i++) {
    const r0 = roadPts[i] as Point;
    const r1 = roadPts[i + 1] as Point;
    const o0 = offsetPts[i] as Point;
    const o1 = offsetPts[i + 1] as Point;
    const len = Math.hypot(r1.x - r0.x, r1.z - r0.z);
    const steps = len > 8 ? Math.ceil(len / 6) : 1;
    let wet = false;
    for (let s = 0; s <= steps && !wet; s++) {
      const t = s / steps;
      if (onWater({ x: o0.x + (o1.x - o0.x) * t, z: o0.z + (o1.z - o0.z) * t })) wet = true;
    }
    if (!wet) {
      out.push(o1);
      continue;
    }
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      out.push(
        tuck(
          { x: r0.x + (r1.x - r0.x) * t, z: r0.z + (r1.z - r0.z) * t },
          { x: o0.x + (o1.x - o0.x) * t, z: o0.z + (o1.z - o0.z) * t },
        ),
      );
    }
  }
  return out;
}

/** The lane along a path of nodes. At a dead end the path turns back on itself and so changes lanes. */
function laneOf(net: Net, nodes: readonly number[], offset = LANE): Point[] {
  const out: Point[] = [];
  for (let i = 0; i + 1 < nodes.length; i++) {
    const way = net.out.get(nodes[i] as number)?.find((w) => w.to === nodes[i + 1]);
    if (way !== undefined) out.push(...lane(way.path, offset));
  }
  return out;
}

/**
 * Where a spot meets the roads: the road nearest it, the way along it that the spot faces, the
 * lane from the spot to the node ahead, and the lane from the node behind up to the spot.
 */
function attach(
  net: Net,
  p: Point,
  heading: number,
  offset = LANE,
  reach = PLATE * 0.75,
  onWater?: (p: Point) => boolean,
): { from: number; to: number; ahead: Point[]; behind: Point[]; middle: Point } | undefined {
  let best: { from: number; to: number; path: readonly Point[]; i: number; d: number } | undefined;
  for (const [from, ways] of net.out) {
    for (const way of ways) {
      for (let i = 0; i < way.path.length; i++) {
        const q = way.path[i] as Point;
        const d = Math.hypot(q.x - p.x, q.z - p.z);
        const next = way.path[Math.min(way.path.length - 1, i + 1)] as Point;
        const prev = way.path[Math.max(0, i - 1)] as Point;
        const along = Math.cos(wrap(headingTo(prev, next) - heading));
        // The way it faces wins a tie between the two directions of one road.
        const score = d - along * 0.5;
        if (best === undefined || score < best.d) best = { from, to: way.to, path: way.path, i, d: score };
      }
    }
  }
  // Only the road the spot is on: a car on a road of its own goes nowhere.
  if (best === undefined || best.d > reach) return undefined;
  const path = lane(best.path, offset);
  const ahead = path.slice(best.i);
  const behind = path.slice(0, best.i + 1);
  return {
    from: best.from,
    to: best.to,
    ahead: onWater === undefined ? ahead : dryLane(ahead, best.path.slice(best.i), offset, onWater),
    behind: onWater === undefined ? behind : dryLane(behind, best.path.slice(0, best.i + 1), offset, onWater),
    middle: best.path[best.i] as Point,
  };
}

// ---------------------------------------------------------------------------------------------
// Agents

interface Home {
  readonly placement: PlacementId;
  readonly x: number;
  readonly z: number;
  readonly heading: number;
  /** Half the length and width of the vehicle, studs. */
  readonly half: { readonly long: number; readonly side: number };
}

interface Agent {
  readonly build: BuildId;
  readonly kind: AgentKind;
  readonly canFly: boolean;
  home: Home;
  mode: AgentMode;
  x: number;
  z: number;
  y: number;
  heading: number;
  pitch: number;
  speed: number;
  odometer: number;
  rotor: number;
  rotorSpeed: number;
  /** Ticks to wait at home before the next trip. */
  wait: number;
  /** The route being followed (lane points), and how far along it. */
  route: Point[];
  along: number;
  /** Roads still to wander before turning for home. */
  legs: number;
  /** The odometer when this trip began: a trip is a few hundred studs at most. */
  tripStart: number;
  /** Plate it is heading for, and the one before it. */
  plate: number | undefined;
  previous: number | undefined;
  /**
   * An errand to a building: where along its route it arrives (a car stops there a while, a person
   * goes in), and the road it carries on along afterwards.
   */
  errand:
    | {
        readonly at: number;
        readonly from: number;
        readonly to: number;
        readonly into?: Point;
        /** A grand opening: they stand outside facing this point, not go in. */
        readonly watch?: Point;
        /** A stroll in a park: they stop a few seconds on the grass, then walk back. */
        readonly stroll?: true;
        /** Home for the night: indoors till morning. */
        readonly home?: true;
        /** A fire engine's call-out: it stays till the smoke is out. */
        readonly fire?: true;
      }
    | undefined;
  /** Ticks left stopped outside on an errand (a car), indoors or watching an opening (a person). */
  stopped: number;
  inside: number;
  watching: number;
  /** A person who goes home for the evening. */
  bedtime: boolean;
  /** Ticks it has been held up; past a limit it squeezes by. */
  stuck: number;
  ghost: number;
  /** Ticks left of a chase: a car being chased speeds, and traffic pulls over for it. */
  chase: number;
  /** A fire engine on a call-out: it hurries, and traffic pulls over for it. */
  siren: boolean;
  /** An aircraft chasing a car: which. */
  quarry: BuildId | undefined;
  /** A person: which pavement (left of travel +PAVE, right -PAVE). Anyone: their own pace (a person's in studs a second, a vehicle's as a share of the usual speed). */
  side: number;
  pace: number;
  /** Aircraft: the stage of the flight. */
  flight: "parked" | "spin-up" | "climb" | "cruise" | "descend" | "spin-down";
  flightTicks: number;
  skid: boolean;
  /** Knocked over: ticks since and in all, the blow, and where they come to rest. */
  knock: { ticks: number; of: number; heading: number; speed: number; from: Point; to: Point } | undefined;
}

function homeOf(town: TownState, build: BuildId, info: VehicleInfo | undefined): Home | undefined {
  const b = town.builds[build];
  const p = Object.values(town.placements).find((q) => q.build === build);
  if (b === undefined || p === undefined) return undefined;
  const area = footprintAt(b.footprint, p.x, p.z, p.turns);
  const longX = b.footprint.width >= b.footprint.depth;
  const forward = info?.forward ?? (longX ? Math.PI / 2 : 0);
  // A quarter turn of the lot turns the model a quarter about +y: heading + π/2 per turn (three.js
  // turns x towards -z, which is the heading's sense here).
  const heading = wrap(forward + (p.turns * Math.PI) / 2);
  const along = Math.abs(Math.sin(forward)) > 0.7 ? b.footprint.width : b.footprint.depth;
  const across = Math.abs(Math.sin(forward)) > 0.7 ? b.footprint.depth : b.footprint.width;
  return {
    placement: p.id,
    x: area.x + area.width / 2,
    z: area.z + area.depth / 2,
    heading,
    half: { long: along / 2, side: across / 2 },
  };
}

const KIND: Readonly<Record<string, AgentKind>> = { vehicle: "car", boat: "boat", aircraft: "aircraft" };

export function createPlay(initial: TownState, options: PlayOptions = {}): Play {
  const random = rng(options.seed ?? 1);
  const driveLane = options.driveSide === "right" ? -LANE : LANE;
  let vehicles = options.vehicles ?? {};
  let town = initial;
  let roads = netOf(town);
  let ground = groundMap(town);
  // True when a pavement point is on or within 4 studs of water (e.g. a bridge over a bay):
  // pedestrians tuck onto the bridge deck before reaching the shoreline so they never step into water.
  const isWater = (p: Point): boolean => {
    const x = Math.floor(p.x);
    const z = Math.floor(p.z);
    return ground.count("water", x - 4, z - 4, x + 5, z + 5) > 0;
  };
  const sceneryFor = options.scenery ?? sceneryOf;
  /** The town's lots, and its trees, flowers and lamps (worked out when first wanted, after each town change). */
  let scenery: { lots: Rect[]; all: readonly PlayScenery[]; lamps: Point[] } | undefined;
  const sceneryNow = () => {
    if (scenery === undefined) {
      const lots = Object.values(town.placements).flatMap((p) => {
        const b = town.builds[p.build];
        return b === undefined ? [] : [footprintAt(b.footprint, p.x, p.z, p.turns)];
      });
      const all = sceneryFor(town, lots);
      scenery = { lots, all, lamps: all.filter((t) => t.kind === "lamp" || t.kind === "lamp-deco") };
    }
    return scenery;
  };
  const lampsNow = (): Point[] => sceneryNow().lamps;
  let blocked = new Set<string>();
  const agents = new Map<BuildId, Agent>();
  const events: PlayEvent[] = [];
  let tick = 0;
  let driven: BuildId | undefined;
  let evening = false;
  /** A grand opening under way: the build people head for, and ticks left. */
  let party: { build: BuildId; ticks: number } | undefined;
  /** Smoke at a building: ticks it has gone on, the fire engine called out, and whether it is there. */
  let incident: { build: BuildId; ticks: number; engine: BuildId | undefined; arrived: boolean } | undefined;
  /** Smoke now and then, on dice of its own so it never shifts the rest of the town's. */
  const smokeDice = rng(((options.seed ?? 1) ^ 0x5eed5) >>> 0);
  const smokeGap = (): number => Math.round(PLAY_HZ * (180 + smokeDice() * 240));
  let nextSmoke = smokeGap();
  let controls: DriveInput = { throttle: 0, steer: 0, climb: 0 };
  /** Scenery knocked down, by where it stands ("x,z"): ticks since and in all, and the blow. */
  const fallen = new Map<string, { item: PlayScenery; ticks: number; of: number; heading: number; speed: number }>();
  let people: readonly Walker[] = options.people ?? [];

  /** Studs covered by things a vehicle must not drive into: every placed build but vehicles and small items. */
  const blockedStuds = (): Set<string> => {
    const out = new Set<string>();
    for (const p of Object.values(town.placements)) {
      const b = town.builds[p.build];
      if (b === undefined || b.type === "prop" || (b.type !== undefined && KIND[b.type] !== undefined)) continue;
      for (const c of coveredAt(b, p.x, p.z, p.turns)) if (c.cell !== "^") out.add(`${c.x},${c.z}`);
    }
    return out;
  };

  const rebuild = (): void => {
    roads = netOf(town);
    blocked = blockedStuds();
    const parked = town.parked ?? {};
    const seen = new Set<BuildId>();
    for (const b of Object.values(town.builds).sort((p, q) => (p.id < q.id ? -1 : 1))) {
      const kind = b.type === undefined ? undefined : KIND[b.type];
      if (kind === undefined || parked[b.id] !== undefined) continue;
      const home = homeOf(town, b.id, vehicles[b.id]);
      if (home === undefined) continue;
      seen.add(b.id);
      const known = agents.get(b.id);
      if (known !== undefined) {
        const moved = known.home.x !== home.x || known.home.z !== home.z || known.home.heading !== home.heading;
        known.home = home;
        if (moved) goHome(known);
        continue;
      }
      const agent: Agent = {
        build: b.id,
        kind,
        canFly: vehicles[b.id]?.canFly ?? kind === "aircraft",
        home,
        mode: "home",
        x: home.x,
        z: home.z,
        y: 0,
        heading: home.heading,
        pitch: 0,
        speed: 0,
        odometer: 0,
        rotor: 0,
        rotorSpeed: 0,
        wait: 0,
        route: [],
        along: 0,
        legs: 0,
        tripStart: 0,
        plate: undefined,
        previous: undefined,
        stuck: 0,
        ghost: 0,
        flight: "parked",
        flightTicks: 0,
        side: driveLane,
        // Some drivers are a little quicker than others.
        pace: 0.85 + random() * 0.3,
        chase: 0,
        siren: false,
        quarry: undefined,
        errand: undefined,
        stopped: 0,
        inside: 0,
        watching: 0,
        bedtime: false,
        skid: false,
        knock: undefined,
      };
      agent.wait = firstWait(agent);
      agents.set(b.id, agent);
    }
    for (const w of people) {
      seen.add(w.id);
      const known = agents.get(w.id);
      const home: Home = { placement: "", x: w.start.x, z: w.start.z, heading: 0, half: { long: 0.8, side: 0.8 } };
      if (known !== undefined) {
        known.home = home;
        continue;
      }
      agents.set(w.id, {
        build: w.id,
        kind: "person",
        canFly: false,
        home,
        mode: "home",
        x: home.x,
        z: home.z,
        y: 0,
        heading: random() * 2 * Math.PI,
        pitch: 0,
        speed: 0,
        odometer: 0,
        rotor: 0,
        rotorSpeed: 0,
        // They set off one by one, not in a clump.
        wait: Math.round(PLAY_HZ * random() * 20),
        route: [],
        along: 0,
        legs: 0,
        tripStart: 0,
        plate: undefined,
        previous: undefined,
        stuck: 0,
        ghost: 0,
        flight: "parked",
        flightTicks: 0,
        side: random() < 0.5 ? PAVE : -PAVE,
        pace: WALK * (0.8 + random() * 0.4),
        chase: 0,
        siren: false,
        quarry: undefined,
        errand: undefined,
        stopped: 0,
        inside: 0,
        watching: 0,
        // Someone who arrives in the evening goes home like everyone else.
        bedtime: evening && random() < 0.75,
        skid: false,
        knock: undefined,
      });
    }
    for (const id of [...agents.keys()]) if (!seen.has(id)) agents.delete(id);
    if (driven !== undefined && !agents.has(driven)) driven = undefined;
  };

  const firstWait = (a: Agent): number =>
    Math.round(PLAY_HZ * (a.kind === "aircraft" ? 8 + random() * 20 : 1 + random() * 10));
  const nextWait = (a: Agent): number =>
    Math.round(PLAY_HZ * (a.kind === "aircraft" ? 25 + random() * 35 : 6 + random() * 20));

  const goHome = (a: Agent): void => {
    a.mode = "home";
    a.x = a.home.x;
    a.z = a.home.z;
    a.y = 0;
    a.heading = a.home.heading;
    a.pitch = 0;
    a.speed = 0;
    a.route = [];
    a.along = 0;
    a.flight = "parked";
    a.rotorSpeed = 0;
    a.chase = 0;
    // A fire engine called out and not there yet sets off again (editing sent everything home).
    a.siren = incident !== undefined && incident.engine === a.build && !incident.arrived;
    a.quarry = undefined;
    a.errand = undefined;
    a.stopped = 0;
    a.inside = 0;
    a.watching = 0;
    a.wait = nextWait(a);
    a.skid = false;
    a.knock = undefined;
  };

  // --- Cars ---------------------------------------------------------------------------------

  /** Sets a car off: from its spot onto the lane of the road it stands on, then wandering. */
  const setOff = (a: Agent): void => {
    const on = attach(roads, a, a.heading, driveLane);
    // Nowhere worth going: no road, or a stub too short to turn round on.
    if (on === undefined || reachable(on.from) < 6 * a.home.half.long) {
      a.wait = nextWait(a);
      return;
    }
    a.mode = "out";
    a.legs = 3 + Math.floor(random() * 7);
    a.tripStart = a.odometer;
    a.plate = on.to;
    a.previous = on.from;
    a.route = [{ x: a.x, z: a.z }, ...clear(on.ahead)];
    a.along = 0;
    events.push({ type: "set-off", build: a.build });
  };

  /**
   * Lane points with those at a dead end left out: a car turns round short of the end of a road,
   * which may be the very edge of the tarmac.
   */
  const clear = (points: readonly Point[]): Point[] => {
    const ends = [...roads.out].filter(([, ways]) => ways.length === 1).flatMap(([n]) => roads.at.get(n) ?? []);
    if (ends.length === 0) return [...points];
    return points.filter((p) => ends.every((e) => Math.hypot(p.x - e.x, p.z - e.z) > LANE + 3));
  };

  /** Studs of road reachable from a node. */
  const reachable = (from: number): number => {
    const seen = new Set([from]);
    const queue = [from];
    let length = 0;
    for (let i = 0; i < queue.length; i++) {
      for (const w of roads.out.get(queue[i] as number) ?? []) {
        length += routeLength(w.path) / 2;
        if (seen.has(w.to)) continue;
        seen.add(w.to);
        queue.push(w.to);
      }
    }
    return length;
  };

  /** Adds the next road to a wandering car's route: onward if it can, back only at a dead end. */
  /** The town's buildings, as places to go: each lot's middle (town studs). */
  const places = (): Lot[] =>
    Object.values(town.placements).flatMap((p) => {
      const b = town.builds[p.build];
      return b === undefined || (b.type !== "building" && b.type !== "waterfront") ? [] : [lotOf(p)];
    });
  const lotOf = (p: TownState["placements"][string]): Lot => {
    const b = town.builds[p.build];
    const area = b === undefined ? { x: p.x, z: p.z, width: 0, depth: 0 } : footprintAt(b.footprint, p.x, p.z, p.turns);
    return {
      x: area.x + area.width / 2,
      z: area.z + area.depth / 2,
      half: { w: area.width / 2, d: area.depth / 2 },
    };
  };
  /** Where the grand opening is, if one is under way and its build stands in town. */
  const partyLot = (): Lot | undefined => {
    const at = party === undefined ? undefined : Object.values(town.placements).find((p) => p.build === party?.build);
    return at === undefined ? undefined : lotOf(at);
  };

  /** Where the smoke is, if there is some and its build stands in town. */
  const incidentLot = (): Lot | undefined => {
    const at =
      incident === undefined ? undefined : Object.values(town.placements).find((p) => p.build === incident?.build);
    return at === undefined ? undefined : lotOf(at);
  };
  const near = (lot: Lot | undefined, p: Point): boolean =>
    lot !== undefined && Math.hypot(lot.x - p.x, lot.z - p.z) < 0.5;
  /** Whether people are still gathered where someone stands watching: a grand opening, or smoke. */
  const gathered = (watch: Point): boolean => near(partyLot(), watch) || near(incidentLot(), watch);

  /** A car named for fire: the town's fire engine. */
  const isFireEngine = (a: Agent): boolean => a.kind === "car" && /\bfire\b/i.test(town.builds[a.build]?.name ?? "");

  /** Smoke at a building: the nearest fire engine is called out, and a few people out walking come to watch. */
  const startSmoke = (build: BuildId): void => {
    if (incident !== undefined) return;
    const at = Object.values(town.placements).find((p) => p.build === build);
    const type = town.builds[build]?.type;
    if (at === undefined || (type !== "building" && type !== "waterfront")) return;
    const lot = lotOf(at);
    const engine = [...agents.values()]
      .filter((a) => isFireEngine(a) && a.mode !== "driven")
      .sort(
        (p, q) =>
          Math.hypot(p.x - lot.x, p.z - lot.z) - Math.hypot(q.x - lot.x, q.z - lot.z) || (p.build < q.build ? -1 : 1),
      )[0];
    incident = { build, ticks: 0, engine: engine?.build, arrived: false };
    if (engine !== undefined) {
      engine.siren = true;
      engine.chase = 0;
      if (engine.mode === "home") {
        engine.wait = 0;
        setOff(engine);
      } else if (engine.mode === "out") engine.legs = Math.max(engine.legs, 2);
    }
    events.push({ type: "smoke", build, ...(engine === undefined ? {} : { engine: engine.build }) });
    for (const a of [...agents.values()].sort((p, q) => (p.build < q.build ? -1 : 1))) {
      if (a.kind !== "person" || a.mode !== "out" || a.errand !== undefined || a.watching > 0) continue;
      if (Math.hypot(a.x - lot.x, a.z - lot.z) > 140 || random() < 0.5) continue;
      headFor(a, lot, true);
    }
  };

  /** The smoke is out: the engine goes home, and the watchers drift off. */
  const putOut = (): void => {
    if (incident === undefined) return;
    const { build, engine } = incident;
    const lot = incidentLot();
    incident = undefined;
    const e = engine === undefined ? undefined : agents.get(engine);
    if (e !== undefined) {
      e.siren = false;
      e.legs = 0;
    }
    for (const a of [...agents.values()].sort((p, q) => (p.build < q.build ? -1 : 1))) {
      if (a.kind === "person" && a.watching > 0 && a.errand?.watch !== undefined && near(lot, a.errand.watch)) {
        a.watching = Math.min(a.watching, 1 + Math.round(PLAY_HZ * random() * 4));
      }
    }
    events.push({ type: "fire-out", build, ...(engine === undefined ? {} : { engine }) });
  };

  /**
   * An errand to a building near `at`: the nodes to its road, and the approach along that road
   * (from attach) ending on the side the building is on. A car keeps to its left lane, so it picks
   * the direction of travel that puts that lane beside the building; a person picks the pavement.
   * Undefined if no building is near or there is no way to it.
   */
  const errandFrom = (
    at: number,
    offset: number,
    who: "car" | "person",
    to?: Lot,
    toParty = to !== undefined,
  ): Errand | undefined => {
    const here = roads.at.get(at);
    if (here === undefined) return undefined;
    // During a grand opening, people's errands are to it, and most cars', however far.
    const fete = to ?? (party !== undefined && (who === "person" || random() < 0.85) ? partyLot() : undefined);
    const near = places().filter((p) => Math.hypot(p.x - here.x, p.z - here.z) < 160);
    const lot = fete ?? near[Math.floor(random() * near.length)];
    if (lot === undefined) return undefined;
    // Measured from the lot's middle, so a big building reaches as far as a small one's front.
    const reach = 4 * PLATE + Math.max(lot.half.w, lot.half.d);
    const tries =
      who === "car"
        ? [
            { o: attach(roads, lot, 0, offset, reach), offset },
            { o: attach(roads, lot, Math.PI, offset, reach), offset },
          ]
        : [
            { o: attach(roads, lot, 0, offset, reach, isWater), offset },
            { o: attach(roads, lot, 0, -offset, reach, isWater), offset: -offset },
          ];
    const end = (o: NonNullable<ReturnType<typeof attach>>) => o.behind[o.behind.length - 1] ?? o.middle;
    const gap = (o: NonNullable<ReturnType<typeof attach>>) => Math.hypot(end(o).x - lot.x, end(o).z - lot.z);
    const best = tries
      .filter((t): t is { o: NonNullable<ReturnType<typeof attach>>; offset: number } => t.o !== undefined)
      .sort((p, q) => gap(p.o) - gap(q.o))[0];
    if (best === undefined) return undefined;
    const path = pathBetween(roads, at, best.o.from);
    const atParty = to !== undefined ? toParty : fete !== undefined;
    return path === undefined ? undefined : { path, on: best.o, lot, offset: best.offset, party: atParty };
  };

  const extend = (a: Agent): void => {
    const at = a.plate;
    if (at === undefined) return;
    // Called out to smoke: straight there by road, then home.
    if (a.siren && incident?.engine === a.build && !incident.arrived && a.errand === undefined) {
      const lot = incidentLot();
      const e = lot === undefined ? undefined : errandFrom(at, driveLane, "car", lot, false);
      if (e !== undefined) {
        a.route.push(...clear(laneOf(roads, e.path, driveLane)), ...clear(e.on.behind));
        a.errand = { at: routeLength(a.route), from: e.on.from, to: e.on.to, fire: true };
        a.route.push(...clear(e.on.ahead));
        a.previous = e.on.from;
        a.plate = e.on.to;
        a.legs = 1;
        return;
      }
    }
    // Evening: home for the night (unless it's being chased or called out).
    if (evening && a.kind === "car" && a.chase === 0 && !a.siren && a.mode === "out") {
      headHome(a);
      return;
    }
    // Now and then a car calls at a building on the way: drives to it, stops outside, drives on.
    if (
      a.kind === "car" &&
      a.chase === 0 &&
      !a.siren &&
      a.errand === undefined &&
      a.legs > 1 &&
      random() < (partyLot() !== undefined ? 0.6 : 0.25)
    ) {
      const e = errandFrom(at, driveLane, "car");
      if (e !== undefined) {
        a.route.push(...clear(laneOf(roads, e.path, driveLane)), ...clear(e.on.behind));
        a.errand = { at: routeLength(a.route), from: e.on.from, to: e.on.to };
        a.route.push(...clear(e.on.ahead));
        a.previous = e.on.from;
        a.plate = e.on.to;
        a.legs--;
        return;
      }
    }
    if (a.legs <= 0 || a.odometer - a.tripStart > TRIP) {
      headHome(a);
      return;
    }
    const all = roads.out.get(at) ?? [];
    const options = all.filter((w) => w.to !== a.previous);
    const choices = options.length > 0 ? options : all;
    if (choices.length === 0) {
      headHome(a);
      return;
    }
    // Straight on is likelier than a turn.
    const from = a.previous === undefined ? undefined : roads.at.get(a.previous);
    const here = roads.at.get(at);
    const inHeading = from === undefined || here === undefined ? undefined : headingTo(from, here);
    const straightness = (w: { path: readonly Point[] }) => {
      if (inHeading === undefined) return 0;
      const p = w.path[0] as Point;
      const q = w.path[Math.min(w.path.length - 1, 2)] as Point;
      return Math.cos(wrap(headingTo(p, q) - inHeading));
    };
    const straight = [...choices].sort((p, q) => straightness(q) - straightness(p))[0];
    const pick =
      straight !== undefined && straightness(straight) > 0.9 && random() < 0.5
        ? straight
        : (choices[Math.floor(random() * choices.length)] as (typeof choices)[number]);
    // Turning round at a dead end: round short of the end, which may be the road's very edge.
    const turning = pick.to === a.previous && here !== undefined;
    if (turning && here !== undefined) {
      while (a.route.length > 2) {
        const last = a.route[a.route.length - 1] as Point;
        if (Math.hypot(last.x - here.x, last.z - here.z) > LANE + 2) break;
        a.route.pop();
      }
    }
    a.route.push(...clear(lane(pick.path, driveLane)));
    a.previous = at;
    a.plate = pick.to;
    a.legs--;
  };

  /** Routes a car from where its route ends to the road its spot is on, along it, and into the spot. */
  const headHome = (a: Agent): void => {
    const on = attach(roads, a.home, a.home.heading, driveLane);
    const from = a.plate;
    a.mode = "returning";
    a.plate = undefined;
    const back = 1.6 * a.home.half.long;
    const behind = { x: a.home.x - Math.sin(a.home.heading) * back, z: a.home.z - Math.cos(a.home.heading) * back };
    // In from behind if there is road there; else straight in.
    const into = groundMap(town).at(Math.floor(behind.x), Math.floor(behind.z)) === "road" ? behind : a.home;
    if (on === undefined || from === undefined) {
      a.route.push(into, { x: a.home.x, z: a.home.z });
      return;
    }
    // Home along its own road from whichever end is nearer.
    const other = attach(roads, a.home, a.home.heading + Math.PI, driveLane);
    const legOf = (o: typeof on) => {
      const path = pathBetween(roads, from, o.from);
      return path === undefined
        ? undefined
        : { path, length: routeLength(laneOf(roads, path, driveLane)) + routeLength(o.behind) };
    };
    const options = [on, ...(other === undefined ? [] : [other])]
      .map((o) => ({ o, leg: legOf(o) }))
      .filter((x): x is { o: typeof on; leg: { path: number[]; length: number } } => x.leg !== undefined)
      .sort((x, y) => x.leg.length - y.leg.length);
    const best = options[0];
    // Its road is cut off from here (a road was taken away): it is simply back home.
    if (best === undefined) {
      events.push({ type: "home", build: a.build });
      goHome(a);
      return;
    }
    const way = best.o;
    a.route.push(...clear(laneOf(roads, best.leg.path, driveLane)));
    // Along its own road, stopping short of the spot, then into it.
    a.route.push(...clear(way.behind.filter((p) => Math.hypot(p.x - a.home.x, p.z - a.home.z) > back + 2)));
    // Into the spot by a way that only crosses road: from behind it if it can, else however it can.
    const last = a.route[a.route.length - 1] ?? { x: a.x, z: a.z };
    const target = into === behind ? behind : a.home;
    a.route.push(...roadWay(last, target), ...(target === behind ? roadWay(behind, a.home) : []));
    a.route.push({ x: a.home.x, z: a.home.z });
  };

  /** Whether a stud is ground of one kind with `margin` studs of it all round. */
  const passable = (kind: "road" | "water", x: number, z: number, margin: number): boolean => {
    const map = groundMap(town);
    if (margin === 0) return map.at(x, z) === kind;
    const side = 2 * margin + 1;
    return map.count(kind, x - margin, z - margin, x + margin + 1, z + margin + 1) === side * side;
  };

  /** Whether the straight line from p to q stays on ground of one kind (`margin` studs clear of anything else). */
  const onGround = (kind: "road" | "water", p: Point, q: Point, margin = 0): boolean => {
    const n = Math.ceil(Math.hypot(q.x - p.x, q.z - p.z));
    for (let i = 0; i <= n; i++) {
      const t = n === 0 ? 0 : i / n;
      if (!passable(kind, Math.floor(p.x + (q.x - p.x) * t), Math.floor(p.z + (q.z - p.z) * t), margin)) return false;
    }
    return true;
  };

  /**
   * The way from p to q over ground of one kind only (8-way steps within `pad` studs of the two,
   * then shortened wherever a straight line stays on it), without p; undefined if there is none.
   */
  const groundWay = (kind: "road" | "water", p: Point, q: Point, pad: number, margin = 0): Point[] | undefined => {
    if (onGround(kind, p, q, margin)) return [q];
    const map = groundMap(town);
    const x0 = Math.max(0, Math.floor(Math.min(p.x, q.x)) - pad);
    const z0 = Math.max(0, Math.floor(Math.min(p.z, q.z)) - pad);
    const x1 = Math.min(map.width - 1, Math.floor(Math.max(p.x, q.x)) + pad);
    const z1 = Math.min(map.depth - 1, Math.floor(Math.max(p.z, q.z)) + pad);
    const w = x1 - x0 + 1;
    const key = (x: number, z: number) => (z - z0) * w + (x - x0);
    const start = key(Math.floor(p.x), Math.floor(p.z));
    const goal = key(Math.floor(q.x), Math.floor(q.z));
    const back = new Int32Array(w * (z1 - z0 + 1)).fill(-1);
    back[start] = start;
    const queue = [start];
    const steps = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
      [1, 1],
      [1, -1],
      [-1, 1],
      [-1, -1],
    ] as const;
    for (let i = 0; i < queue.length && back[goal] === -1; i++) {
      const k = queue[i] as number;
      const x = (k % w) + x0;
      const z = Math.floor(k / w) + z0;
      for (const [dx, dz] of steps) {
        const nx = x + dx;
        const nz = z + dz;
        if (nx < x0 || nz < z0 || nx > x1 || nz > z1) continue;
        const n = key(nx, nz);
        // The end itself may be close to the edge (a boat's spot by a pier); the way there may not.
        if (back[n] !== -1 || (n !== goal && !passable(kind, nx, nz, margin))) continue;
        back[n] = k;
        queue.push(n);
      }
    }
    if (back[goal] === -1) return undefined;
    const cells: Point[] = [];
    for (let k = goal; k !== start; k = back[k] as number) {
      cells.unshift({ x: (k % w) + x0 + 0.5, z: Math.floor(k / w) + z0 + 0.5 });
    }
    // String-pulling: from each point, jump to the furthest later one it can see.
    const out: Point[] = [];
    let from = p;
    let i = 0;
    while (i < cells.length) {
      let j = cells.length - 1;
      while (j > i && !onGround(kind, from, cells[j] as Point, margin)) j--;
      from = cells[j] as Point;
      out.push(from);
      i = j + 1;
    }
    out[out.length - 1] = q;
    return out;
  };
  const roadWay = (p: Point, q: Point): Point[] => groundWay("road", p, q, 24) ?? [q];

  /** A point `ahead` studs further along the route than `along`, and the route's length. */
  const pointAlong = (route: readonly Point[], along: number): { p: Point; end: boolean } => {
    let left = along;
    for (let i = 0; i + 1 < route.length; i++) {
      const a = route[i] as Point;
      const b = route[i + 1] as Point;
      const len = Math.hypot(b.x - a.x, b.z - a.z);
      if (left <= len) {
        const t = len === 0 ? 0 : left / len;
        return { p: { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t }, end: false };
      }
      left -= len;
    }
    return { p: route[route.length - 1] ?? { x: 0, z: 0 }, end: true };
  };

  const routeLength = (route: readonly Point[]): number => {
    let n = 0;
    for (let i = 0; i + 1 < route.length; i++) {
      const a = route[i] as Point;
      const b = route[i + 1] as Point;
      n += Math.hypot(b.x - a.x, b.z - a.z);
    }
    return n;
  };

  /** Whether `a` should wait for `b`: b is just ahead in its path, and doesn't have to wait for a first. */
  const ahead = (a: Agent, b: Agent, reach: number): number | undefined => {
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const d = Math.hypot(dx, dz);
    if (d > reach || d === 0) return undefined;
    const fx = Math.sin(a.heading);
    const fz = Math.cos(a.heading);
    const forward = (dx * fx + dz * fz) / d;
    const side = Math.abs(dx * fz - dz * fx);
    if (forward < 0.5 || side > a.home.half.side + b.home.half.side + 1.5) return undefined;
    return d;
  };

  const stepFollow = (a: Agent, cruise: number): void => {
    const total = routeLength(a.route);
    // Keep the route topped up while wandering.
    while (a.mode === "out" && total - a.along < 40 && a.plate !== undefined) {
      const before = a.route.length;
      extend(a);
      if (a.route.length === before) break;
      if (routeLength(a.route) - a.along >= 40) break;
    }
    // Sent home while topping up (its way home was cut off): nothing more to do this tick.
    if (a.mode === "home") return;
    const length = routeLength(a.route);
    const left = length - a.along;
    const look = pointAlong(a.route, a.along + 5);
    const want = headingTo(a, look.p);
    const turn = wrap(want - a.heading);
    // Slow for bends, for the end of the route, and for whoever is ahead.
    let target = cruise * clamp(1 - Math.abs(turn) / 1.6, 0.3, 1);
    if (a.mode === "returning") target = Math.min(target, Math.max(0.6, left * 0.7));
    // A chase or a fire engine coming up behind: pull over and wait for it to pass.
    if (a.kind === "car" && a.chase === 0 && !a.siren) {
      for (const b of agents.values()) {
        if (b !== a && (b.chase > 0 || b.siren) && ahead(b, a, 30) !== undefined) target = 0;
      }
    }
    if (a.ghost > 0) a.ghost--;
    else {
      let nearest = Number.POSITIVE_INFINITY;
      for (const b of agents.values()) {
        // Parked cars are drawn up at the side: traffic goes round them.
        // Cars give way to people crossing; people keep to the pavements.
        // A car being chased doesn't wait for other cars (they pull over), but still stops for people.
        const obstacle = (b.kind === a.kind && a.chase === 0 && !a.siren) || (a.kind === "car" && b.kind === "person");
        if (b === a || !obstacle || b.y > 1 || b.mode === "home") continue;
        const d = ahead(a, b, 6 + 2 * a.home.half.long + b.home.half.long);
        if (d === undefined) continue;
        // Two that each see the other ahead: the one with the smaller name goes first.
        if (ahead(b, a, 6 + 2 * b.home.half.long + a.home.half.long) !== undefined && a.build < b.build) continue;
        nearest = Math.min(nearest, d);
      }
      if (nearest < Number.POSITIVE_INFINITY) {
        const gap = nearest - a.home.half.long * 2 - 1;
        target = Math.min(target, Math.max(0, gap * 0.8));
      }
    }
    a.stuck = target < 0.2 && left > 1 ? a.stuck + 1 : 0;
    if (a.stuck > PLAY_HZ * 4) {
      // Held up too long (a jam at a junction): squeeze by.
      a.ghost = PLAY_HZ * 2;
      a.stuck = 0;
    }
    // At the building it called at: stop outside a while, then drive on. A fire engine stays till
    // the smoke is out.
    if (a.errand !== undefined && a.along >= a.errand.at - 0.5) {
      const fire = a.errand.fire === true;
      if (a.stopped === 0) a.stopped = fire ? PLAY_HZ * 15 : Math.round(PLAY_HZ * (6 + random() * 8));
      if (fire && incident?.engine === a.build) incident.arrived = true;
      a.stopped--;
      target = 0;
      if (a.stopped <= 0) {
        a.errand = undefined;
        if (fire && incident?.engine === a.build) putOut();
      }
    }
    a.speed = approach(a.speed, target, 2.5);
    const step = a.speed * DT;
    a.heading = wrap(
      a.heading + clamp(turn, -1.8 * DT * Math.max(0.5, a.speed / 2), 1.8 * DT * Math.max(0.5, a.speed / 2)),
    );
    // Settling into its spot: turn to face the way it was put.
    if (a.mode === "returning" && left < 6) a.heading = wrap(a.heading + wrap(a.home.heading - a.heading) * 0.15);
    // Move along the route's own line, so it never wanders off it however tight the bend.
    a.along = Math.min(length, a.along + step);
    const at = pointAlong(a.route, a.along).p;
    a.x = at.x;
    a.z = at.z;
    a.odometer += step;
    if (a.mode === "returning" && left < 0.3) {
      events.push({ type: "home", build: a.build });
      goHome(a);
    }
    // Forget the stretch already driven, so routes stay short.
    if (a.along > 60 && a.route.length > 4) {
      let drop = 0;
      let cut = 0;
      while (cut + 2 < a.route.length) {
        const p = a.route[cut] as Point;
        const q = a.route[cut + 1] as Point;
        const len = Math.hypot(q.x - p.x, q.z - p.z);
        if (drop + len > a.along - 10) break;
        drop += len;
        cut++;
      }
      if (cut > 0) {
        a.route = a.route.slice(cut);
        a.along -= drop;
        // An errand's stop is measured along the route too.
        if (a.errand !== undefined) a.errand = { ...a.errand, at: a.errand.at - drop };
      }
    }
  };

  // --- People ---------------------------------------------------------------------------------

  /** A person steps onto the pavement of the road nearest where they stand, and walks. */
  const walkOff = (a: Agent): void => {
    // The pavement on the side of the road they are standing on.
    const near = (side: number) => {
      // A person may start in a lot well back from the road (a house's front yard).
      const o = attach(roads, a, a.heading, side, 3 * PLATE, isWater);
      const first = o?.ahead[0];
      return { o, side, d: first === undefined ? Number.POSITIVE_INFINITY : Math.hypot(first.x - a.x, first.z - a.z) };
    };
    const best = [near(PAVE), near(-PAVE)].sort((p, q) => p.d - q.d)[0];
    const on = best?.o;
    if (best !== undefined) a.side = best.side;
    if (on === undefined) {
      a.wait = Math.round(PLAY_HZ * 5);
      return;
    }
    a.mode = "out";
    a.plate = on.to;
    a.previous = on.from;
    a.route = [{ x: a.x, z: a.z }, ...on.ahead];
    a.along = 0;
  };

  /** Someone coming out of a building appears just outside its lot, by the edge they went in at. */
  const stepOut = (a: Agent): void => {
    const lot = places().find((p) => Math.abs(a.x - p.x) <= p.half.w && Math.abs(a.z - p.z) <= p.half.d);
    if (lot === undefined) return;
    const gaps = [
      { x: lot.x - lot.half.w - 1, z: a.z, d: a.x - (lot.x - lot.half.w) },
      { x: lot.x + lot.half.w + 1, z: a.z, d: lot.x + lot.half.w - a.x },
      { x: a.x, z: lot.z - lot.half.d - 1, d: a.z - (lot.z - lot.half.d) },
      { x: a.x, z: lot.z + lot.half.d + 1, d: lot.z + lot.half.d - a.z },
    ].sort((p, q) => p.d - q.d);
    const out = gaps[0];
    if (out === undefined) return;
    a.x = out.x;
    a.z = out.z;
  };

  /**
   * The pavement a person is actually on, walking `heading`: which side of the road that is
   * (left of travel +PAVE, right -PAVE) and the way ahead along it. Undefined off the roads.
   */
  const pavementAhead = (a: Agent, heading: number) =>
    [PAVE, -PAVE]
      .flatMap((side) => {
        const on = attach(roads, a, heading, side, PLATE * 0.75, isWater);
        const first = on?.ahead[0];
        return on === undefined || first === undefined
          ? []
          : [{ on, side, gap: Math.hypot(first.x - a.x, first.z - a.z) }];
      })
      .sort((p, q) => p.gap - q.gap)[0];

  /**
   * Corners to walk by, just outside a lot, so the way from `from` to `to` goes round it rather
   * than through it: none if the straight way is clear, else the shorter way round.
   */
  const aroundLot = (lot: Lot, from: Point, to: Point): Point[] => {
    const m = 1.5;
    const inside = (p: Point) =>
      Math.abs(p.x - lot.x) < lot.half.w + m - 0.1 && Math.abs(p.z - lot.z) < lot.half.d + m - 0.1;
    const clear = (p: Point, q: Point) => {
      const n = Math.ceil(Math.hypot(q.x - p.x, q.z - p.z) / 0.5);
      for (let i = 1; i < n; i++)
        if (inside({ x: p.x + ((q.x - p.x) * i) / n, z: p.z + ((q.z - p.z) * i) / n })) return false;
      return true;
    };
    if (clear(from, to)) return [];
    const w = lot.half.w + m;
    const d = lot.half.d + m;
    const corners = [
      { x: lot.x - w, z: lot.z - d },
      { x: lot.x + w, z: lot.z - d },
      { x: lot.x + w, z: lot.z + d },
      { x: lot.x - w, z: lot.z + d },
    ];
    const length = (ps: Point[]) =>
      ps.reduce((n, p, i) => (i === 0 ? 0 : n + Math.hypot(p.x - (ps[i - 1]?.x ?? 0), p.z - (ps[i - 1]?.z ?? 0))), 0);
    const ways: Point[][] = [];
    for (const [i, c] of corners.entries()) {
      if (clear(from, c) && clear(c, to)) ways.push([c]);
      const next = corners[(i + 1) % 4] as Point;
      const back = corners[(i + 3) % 4] as Point;
      for (const c2 of [next, back]) if (clear(from, c) && clear(c, c2) && clear(c2, to)) ways.push([c, c2]);
    }
    return ways.sort((p, q) => length([from, ...p, to]) - length([from, ...q, to]))[0] ?? [];
  };

  /** A person's way to an errand's building, from the end of their route: along the pavements to its door. */
  const goOnErrand = (a: Agent, e: Errand): boolean => {
    const door = e.on.behind[e.on.behind.length - 1] ?? e.on.middle;
    // A grand opening with no room left to stand: they don't go.
    const spot = e.party ? watchSpot(e.lot, door) : undefined;
    if (e.party && spot === undefined) return false;
    const was = a.side;
    a.side = e.offset;
    // Along the pavements, over each junction on the way by its zebras, as when wandering. `side`
    // is the pavement they come in on (as seen walking in), `next` the road they go on along.
    const zebra = ROAD_WIDTH / 2 + 4;
    const cross = (node: number, from: number | undefined, next: Way | undefined, side: number) => {
      const here = roads.at.get(node);
      const all = roads.out.get(node) ?? [];
      if (here === undefined || from === undefined || next === undefined || all.length < 3) return () => false;
      const near = (p: Point) => dist(p, here) < zebra;
      while (a.route.length > 2 && near(a.route[a.route.length - 1] as Point)) a.route.pop();
      const back = all.find((w) => w.to === from);
      const way = back === undefined ? undefined : zebraWay(all, zebra, back, side, next, -e.offset);
      if (way !== undefined) a.route.push(...way);
      return near;
    };
    const nodes = e.path;
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i] as number;
      const from = i === 0 ? a.previous : nodes[i - 1];
      const onward = i + 1 < nodes.length ? nodes[i + 1] : e.on.to;
      const next = roads.out.get(node)?.find((w) => w.to === onward);
      const near = cross(node, from, next, i === 0 ? was : e.offset);
      if (i + 1 < nodes.length)
        a.route.push(
          ...(next === undefined
            ? []
            : dryLane(lane(next.path, a.side), next.path, a.side, isWater).filter((p) => !near(p))),
        );
      else a.route.push(...e.on.behind.filter((p) => !near(p)));
    }
    // The lot's edge nearest the door: they walk up to it and go in.
    const { half } = e.lot;
    const into = spot ?? {
      x: clamp(door.x, e.lot.x - half.w + 1, e.lot.x + half.w - 1),
      z: clamp(door.z, e.lot.z - half.d + 1, e.lot.z + half.d - 1),
    };
    const last = a.route[a.route.length - 1] ?? { x: a.x, z: a.z };
    a.route.push(...(spot === undefined ? [] : aroundLot(e.lot, last, spot)), into);
    a.errand = {
      at: routeLength(a.route),
      from: e.on.from,
      to: e.on.to,
      into,
      ...(e.party ? { watch: { x: e.lot.x, z: e.lot.z } } : {}),
    };
    a.previous = e.on.from;
    a.plate = undefined;
    return true;
  };

  /**
   * Somewhere to stand in a park, a short walk from `from`: open park grass, clear of trees,
   * flowers, lamps and lots, reached without crossing a road or water. Undefined if none is near.
   */
  const parkSpot = (from: Point): Point | undefined => {
    const tiles = town.tiles;
    if (tiles === undefined) return undefined;
    const { lots, all } = sceneryNow();
    const inLot = (p: Point) =>
      lots.some((l) => p.x >= l.x - 1 && p.x < l.x + l.width + 1 && p.z >= l.z - 1 && p.z < l.z + l.depth + 1);
    const zone = (p: Point) => tiles.zones[Math.floor(p.z / TILE) * tiles.width + Math.floor(p.x / TILE)];
    const grass = (p: Point) =>
      [-0.8, 0.8].every((dx) =>
        [-0.8, 0.8].every((dz) => ground.at(Math.floor(p.x + dx), Math.floor(p.z + dz)) === "grass"),
      );
    for (let k = 0; k < 16; k++) {
      const angle = random() * 2 * Math.PI;
      const r = 6 + random() * 20;
      const p = { x: from.x + Math.cos(angle) * r, z: from.z + Math.sin(angle) * r };
      if (zone(p) !== "park" || !grass(p) || inLot(p)) continue;
      if (all.some((t) => Math.hypot(t.x - p.x, t.z - p.z) < 3)) continue;
      // The way there: nothing but pavement and grass underfoot, past no trees.
      const n = Math.ceil(r / 0.5);
      let ok = true;
      for (let i = 1; i <= n && ok; i++) {
        const q = { x: from.x + ((p.x - from.x) * i) / n, z: from.z + ((p.z - from.z) * i) / n };
        const kind = ground.at(Math.floor(q.x), Math.floor(q.z));
        if (
          (kind !== "grass" && kind !== "paving") ||
          inLot(q) ||
          all.some((t) => Math.hypot(t.x - q.x, t.z - q.z) < 2)
        )
          ok = false;
      }
      if (ok) return p;
    }
    return undefined;
  };

  /**
   * Somewhere to stand on a sandy beach, a short walk from `from` (e.g. off a beachfront promenade):
   * open sand, clear of palms, umbrellas, lifeguard stands and lots, reached over paving/sand without
   * crossing a road or water. Only checked on towns with sand so non-beach towns stay RNG-identical.
   */
  const beachSpot = (from: Point): Point | undefined => {
    const tiles = town.tiles;
    if (tiles === undefined || !tiles.ground.includes("sand")) return undefined;
    const { lots, all } = sceneryNow();
    const inLot = (p: Point) =>
      lots.some((l) => p.x >= l.x - 1 && p.x < l.x + l.width + 1 && p.z >= l.z - 1 && p.z < l.z + l.depth + 1);
    const sand = (p: Point) =>
      [-0.8, 0.8].every((dx) =>
        [-0.8, 0.8].every((dz) => ground.at(Math.floor(p.x + dx), Math.floor(p.z + dz)) === "sand"),
      );
    for (let k = 0; k < 16; k++) {
      const angle = random() * 2 * Math.PI;
      const r = 22 + random() * 24;
      const p = { x: from.x + Math.cos(angle) * r, z: from.z + Math.sin(angle) * r };
      if (!sand(p) || inLot(p)) continue;
      if (all.some((t) => Math.hypot(t.x - p.x, t.z - p.z) < 3)) continue;
      const n = Math.ceil(r / 0.5);
      let ok = true;
      for (let i = 1; i <= n && ok; i++) {
        const q = { x: from.x + ((p.x - from.x) * i) / n, z: from.z + ((p.z - from.z) * i) / n };
        const kind = ground.at(Math.floor(q.x), Math.floor(q.z));
        if (
          (kind !== "sand" && kind !== "paving" && kind !== "grass") ||
          inLot(q) ||
          all.some((t) => Math.hypot(t.x - q.x, t.z - q.z) < 2)
        )
          ok = false;
      }
      if (ok) return p;
    }
    return undefined;
  };

  /**
   * Sends someone walking to a lot now, whichever way round is shorter (turning round on the
   * pavement they are on, if need be): to watch a grand opening, or to go in. False (and they carry
   * on as they were) if there is no way, or no room to watch.
   */
  const headFor = (a: Agent, lot: Lot, toParty: boolean): boolean => {
    const ways = [a.heading, wrap(a.heading + Math.PI)].flatMap((heading) => {
      const way = pavementAhead(a, heading);
      const e = way === undefined ? undefined : errandFrom(way.on.to, PAVE, "person", lot, toParty);
      if (way === undefined || e === undefined) return [];
      let length = routeLength(way.on.ahead);
      for (let i = 0; i + 1 < e.path.length; i++) {
        const p = roads.at.get(e.path[i] as number);
        const q = roads.at.get(e.path[i + 1] as number);
        if (p !== undefined && q !== undefined) length += Math.hypot(q.x - p.x, q.z - p.z);
      }
      return [{ heading, way, e, length }];
    });
    const best = ways.sort((p, q) => p.length - q.length)[0];
    if (best === undefined) return false;
    const was = { route: a.route, along: a.along, side: a.side, heading: a.heading, previous: a.previous };
    a.side = best.way.side;
    a.heading = best.heading;
    a.route = [{ x: a.x, z: a.z }, ...best.way.on.ahead];
    a.along = 0;
    a.previous = best.way.on.from;
    if (goOnErrand(a, best.e)) return true;
    Object.assign(a, was);
    return false;
  };

  /** The building nearest where a person first came into town: theirs to go home to, if there is one. */
  const homeLot = (a: Agent): Lot | undefined =>
    places().sort((p, q) => Math.hypot(p.x - a.home.x, p.z - a.home.z) - Math.hypot(q.x - a.home.x, q.z - a.home.z))[0];

  /** The next stretch of pavement: on to a road from this corner, now and then crossing to the other side. */
  const extendWalk = (a: Agent): void => {
    const at = a.plate;
    if (at === undefined) return;
    // Now and then a person goes to a building: along the pavements to its door, and in.
    // Evening: home, and indoors till morning.
    if (a.bedtime && a.errand === undefined) {
      const lot = homeLot(a);
      const e = lot === undefined ? undefined : errandFrom(at, PAVE, "person", lot, false);
      if (e !== undefined && goOnErrand(a, e)) {
        // (goOnErrand set it; the check above narrowed it to undefined.)
        const errand = a.errand as Agent["errand"];
        if (errand !== undefined) a.errand = { ...errand, home: true };
        return;
      }
    }
    if (a.errand === undefined && (partyLot() !== undefined || random() < 0.2)) {
      const e = errandFrom(at, PAVE, "person");
      if (e !== undefined && goOnErrand(a, e)) return;
    }

    const all = roads.out.get(at) ?? [];
    const onward = all.filter((w) => w.to !== a.previous);
    const choices = onward.length > 0 ? onward : all;
    const pick = choices[Math.floor(random() * choices.length)];
    if (pick === undefined) return;
    const was = a.side;
    const before = a.route.length;
    if (random() < 0.3) a.side = -a.side;
    const here = roads.at.get(at);
    const came = a.previous === undefined ? undefined : roads.out.get(a.previous)?.find((w) => w.to === at);
    if (here !== undefined && came !== undefined && all.length >= 3) {
      // At a junction: stop short of the corner, then round the corners and over the zebras to
      // the pavement they go on along, crossing as few roads as they can.
      const zebra = ROAD_WIDTH / 2 + 4;
      const near = (p: Point) => Math.hypot(p.x - here.x, p.z - here.z) < zebra;
      while (a.route.length > 2 && near(a.route[a.route.length - 1] as Point)) a.route.pop();
      const back = all.find((w) => w.to === a.previous);
      const way = back === undefined ? undefined : zebraWay(all, zebra, back, was, pick, -a.side);
      if (way !== undefined) a.route.push(...way);
      else {
        const b = pointBack(came.path, zebra);
        if (b !== undefined) {
          const left = { x: Math.cos(b.h), z: -Math.sin(b.h) };
          a.route.push({ x: b.p.x + left.x * was, z: b.p.z + left.z * was });
          if (a.side !== was) a.route.push({ x: b.p.x + left.x * a.side, z: b.p.z + left.z * a.side });
        }
      }
      a.route.push(...dryLane(lane(pick.path, a.side), pick.path, a.side, isWater).filter((p) => !near(p)));
    } else a.route.push(...dryLane(lane(pick.path, a.side), pick.path, a.side, isWater));
    a.previous = at;
    a.plate = pick.to;
    // Now and then, from somewhere along this stretch beside a park or sandy beach, a stroll onto
    // the grass or sand for a few seconds.
    if (a.errand === undefined && a.route.length > before && random() < 0.25) {
      const k = before + Math.floor(random() * (a.route.length - before));
      const from = a.route[k];
      const spot = from === undefined ? undefined : parkSpot(from);
      if (spot !== undefined) {
        a.route.length = k + 1;
        a.route.push(spot);
        a.errand = { at: routeLength(a.route), from: at, to: pick.to, into: spot, stroll: true };
        a.plate = undefined;
        return;
      }
      // On beach towns (tiles with sand), also try a stroll onto the sand from partway along the stretch.
      const prevPt = a.route[Math.max(0, k - 1)];
      if (from !== undefined && prevPt !== undefined && town.tiles?.ground.includes("sand")) {
        const t = 0.25 + random() * 0.5;
        const mid = { x: prevPt.x + (from.x - prevPt.x) * t, z: prevPt.z + (from.z - prevPt.z) * t };
        const beach = beachSpot(mid);
        if (beach !== undefined) {
          a.route.length = k;
          a.route.push(mid, beach);
          a.errand = { at: routeLength(a.route), from: at, to: pick.to, into: beach, stroll: true };
          a.plate = undefined;
          return;
        }
      }
    }
    // Now and then a person stops at a corner for a few seconds.
    if (random() < 0.2) a.wait = Math.round(PLAY_HZ * (2 + random() * 5));
  };

  /**
   * Where a person stands to watch an opening: just outside the lot on the side facing `door`, in
   * the free spot nearest the door, three studs apart; a second row behind, staggered, once the
   * first is full; then round the other sides. Only on open ground (never on a pavement, road or water); undefined when there
   * is no room left.
   */
  const watchSpot = (lot: Lot, door: Point): Point | undefined => {
    const onX = Math.abs(door.x - lot.x) / Math.max(1, lot.half.w) > Math.abs(door.z - lot.z) / Math.max(1, lot.half.d);
    const taken = [...agents.values()].flatMap((b) =>
      b.errand?.watch !== undefined && b.errand.into !== undefined ? [b.errand.into] : [],
    );
    // The door's side first, then the two beside it, then the back.
    const doorOut = onX ? { x: Math.sign(door.x - lot.x) || 1, z: 0 } : { x: 0, z: Math.sign(door.z - lot.z) || 1 };
    const sides = [
      doorOut,
      { x: doorOut.z, z: doorOut.x },
      { x: -doorOut.z, z: -doorOut.x },
      { x: -doorOut.x, z: -doorOut.z },
    ];
    const spots: (Point & { rank: number })[] = [];
    for (const [k, out] of sides.entries()) {
      const across = out.x !== 0;
      const along = across ? lot.half.d : lot.half.w;
      const centre = k === 0 ? (across ? door.z - lot.z : door.x - lot.x) : 0;
      for (let row = 0; row < 3; row++) {
        for (let t = -along + 1 + (row % 2) * 1.5; t <= along - 1; t += 3) {
          const o = (across ? lot.half.w : lot.half.d) + 1.5 + row * 2;
          const p = across ? { x: lot.x + out.x * o, z: lot.z + t } : { x: lot.x + t, z: lot.z + out.z * o };
          spots.push({ ...p, rank: k * 10_000 + row * 1000 + Math.abs(t - centre) });
        }
      }
    }
    const open = (p: Point) =>
      [-0.8, 0.8].every((dx) =>
        [-0.8, 0.8].every((dz) => {
          const kind = ground.at(Math.floor(p.x + dx), Math.floor(p.z + dz));
          return kind === "grass" || kind === "sand";
        }),
      );
    const free = spots
      .filter(
        (p) =>
          open(p) &&
          taken.every((q) => Math.hypot(q.x - p.x, q.z - p.z) > 2.4) &&
          lampsNow().every((l) => Math.hypot(l.x - p.x, l.z - p.z) > 2),
      )
      .sort((p, q) => p.rank - q.rank)[0];
    return free === undefined ? undefined : { x: free.x, z: free.z };
  };

  const stepWalk = (a: Agent): void => {
    // Watching an opening: stand facing it, cheer now and then, then walk on.
    if (a.watching > 0) {
      a.watching--;
      a.speed = 0;
      if (
        a.errand?.watch !== undefined &&
        a.watching > 0 &&
        a.watching % (PLAY_HZ * 4) === 0 &&
        near(partyLot(), a.errand.watch)
      )
        events.push({ type: "cheer", build: a.build });
      if (a.watching === 0) {
        a.errand = undefined;
        a.heading = wrap(a.heading + Math.PI);
        walkOff(a);
      }
      return;
    }
    // Indoors: out again after a while, back onto the pavement.
    if (a.inside > 0) {
      a.inside--;
      if (a.inside === 0) {
        a.errand = undefined;
        a.speed = 0;
        a.heading = wrap(a.heading + Math.PI);
        stepOut(a);
        walkOff(a);
      }
      return;
    }
    if (a.errand !== undefined && a.along >= a.errand.at - 0.3) {
      const watch = a.errand.watch;
      if (a.errand.stroll) {
        a.watching = Math.round(PLAY_HZ * (3 + random() * 4));
        a.speed = 0;
      } else if (watch !== undefined && !gathered(watch)) {
        // Too late: it's over. They walk on.
        a.errand = undefined;
        walkOff(a);
      } else if (watch !== undefined) {
        // They stay till the party is over (a few seconds at least), leaving one by one; at smoke,
        // till it is out (or they lose interest).
        const opening = near(partyLot(), watch);
        a.watching =
          Math.max(PLAY_HZ * 8, opening ? (party?.ticks ?? 0) : PLAY_HZ * 40) + Math.round(PLAY_HZ * random() * 4);
        a.speed = 0;
        a.heading = Math.atan2(watch.x - a.x, watch.z - a.z);
        if (opening) events.push({ type: "cheer", build: a.build });
      }
      // Home after dark: indoors till morning. (Morning came first: an ordinary visit.)
      else a.inside = a.errand.home && evening ? Number.MAX_SAFE_INTEGER : Math.round(PLAY_HZ * (8 + random() * 15));
      return;
    }
    while (routeLength(a.route) - a.along < 12 && a.plate !== undefined) {
      const before = a.route.length;
      extendWalk(a);
      if (a.route.length === before) break;
    }
    const length = routeLength(a.route);
    const pausing = a.wait > 0;
    if (pausing) a.wait--;
    // Behind someone slower: keep a step back, and step round them after a moment.
    let room = Number.POSITIVE_INFINITY;
    if (a.ghost > 0) a.ghost--;
    else {
      for (const b of agents.values()) {
        // Someone indoors, or standing off the pavement watching an opening, is not in the way;
        // people going to an opening go as a crowd, not in a queue.
        if (b === a || b.kind !== "person" || b.mode === "home" || b.inside > 0 || b.watching > 0) continue;
        if (a.errand?.watch !== undefined && b.errand?.watch !== undefined) continue;
        const d = ahead(a, b, 4);
        if (d !== undefined) room = Math.min(room, d);
      }
    }
    const blocked = room < 2.5;
    a.stuck = blocked ? a.stuck + 1 : 0;
    if (a.stuck > PLAY_HZ * 2) {
      a.ghost = PLAY_HZ;
      a.stuck = 0;
    }
    // On the way to a grand opening, they hurry; home after dark, a little.
    const pace = a.errand?.watch !== undefined ? a.pace * 1.6 : a.errand?.home ? a.pace * 1.3 : a.pace;
    a.speed = approach(a.speed, pausing || blocked || length - a.along < 0.1 ? 0 : pace, 6);
    const step = a.speed * DT;
    a.along = Math.min(length, a.along + step);
    const raw = pointAlong(a.route, a.along).p;
    // A road ending at the town's edge: walk to the edge, not off it.
    const at = { x: clamp(raw.x, 0.5, width() - 0.5), z: clamp(raw.z, 0.5, depth() - 0.5) };
    const look = pointAlong(a.route, a.along + 1.5).p;
    if (Math.hypot(look.x - at.x, look.z - at.z) > 0.2) {
      a.heading = wrap(a.heading + clamp(wrap(headingTo(at, look) - a.heading), -4 * DT, 4 * DT));
    }
    a.x = at.x;
    a.z = at.z;
    a.odometer += step;
    if (a.along > 40 && a.route.length > 4) {
      let drop = 0;
      let cut = 0;
      while (cut + 2 < a.route.length) {
        const p = a.route[cut] as Point;
        const q = a.route[cut + 1] as Point;
        const len = Math.hypot(q.x - p.x, q.z - p.z);
        if (drop + len > a.along - 5) break;
        drop += len;
        cut++;
      }
      if (cut > 0) {
        a.route = a.route.slice(cut);
        a.along -= drop;
        // An errand's stop is measured along the route too.
        if (a.errand !== undefined) a.errand = { ...a.errand, at: a.errand.at - drop };
      }
    }
  };

  // --- Boats --------------------------------------------------------------------------------

  /** A boat's trip: a few points on open water, then home. */
  const castOff = (a: Agent): void => {
    const map = groundMap(town);
    a.mode = "out";
    const route: Point[] = [{ x: a.x, z: a.z }];
    // Out ahead first, so it leaves its spot bow first.
    const bow = { x: a.x + Math.sin(a.heading) * 8, z: a.z + Math.cos(a.heading) * 8 };
    if (onGround("water", a, bow)) route.push(bow);
    // A few stops on open water it can reach without crossing land (its own lake, not the next).
    const stops = 2 + Math.floor(random() * 3);
    const big = Math.max(map.width, map.depth);
    for (let i = 0; i < stops; i++) {
      for (let tries = 0; tries < 40; tries++) {
        const p = { x: random() * map.width, z: random() * map.depth };
        if (!openWater(p, a.home.half.long + 1)) continue;
        const way = groundWay("water", route[route.length - 1] as Point, p, big, SHORE);
        if (way === undefined) continue;
        route.push(...way);
        break;
      }
    }
    const back = 2.2 * a.home.half.long;
    const behind = { x: a.home.x - Math.sin(a.home.heading) * back, z: a.home.z - Math.cos(a.home.heading) * back };
    const target = map.at(Math.floor(behind.x), Math.floor(behind.z)) === "water" ? behind : a.home;
    route.push(...(groundWay("water", route[route.length - 1] as Point, target, big, SHORE) ?? [target]));
    if (target === behind) route.push({ x: a.home.x, z: a.home.z });
    // Rounded corners, unless rounding would take it over land.
    const rounded = smooth(route);
    const dry = rounded.some((p, i) => i > 0 && !onGround("water", rounded[i - 1] as Point, p, 1));
    a.route = dry ? route : rounded;
    a.along = 0;
    a.legs = 0;
    a.plate = undefined;
    events.push({ type: "set-off", build: a.build });
    a.mode = "returning";
  };

  const openWater = (p: Point, margin: number): boolean => {
    for (const [dx, dz] of [
      [0, 0],
      [margin, 0],
      [-margin, 0],
      [0, margin],
      [0, -margin],
    ] as const) {
      const q = { x: p.x + dx, z: p.z + dz };
      if (groundMap(town).at(Math.floor(q.x), Math.floor(q.z)) !== "water") return false;
      if (blocked.has(`${Math.floor(q.x)},${Math.floor(q.z)}`)) return false;
    }
    return true;
  };

  /** Rounds a route's corners (Chaikin), keeping its ends. */
  const smooth = (route: readonly Point[]): Point[] => {
    let pts = [...route];
    for (let pass = 0; pass < 2; pass++) {
      const out: Point[] = [pts[0] as Point];
      for (let i = 0; i + 1 < pts.length; i++) {
        const a = pts[i] as Point;
        const b = pts[i + 1] as Point;
        if (i > 0) out.push({ x: 0.75 * a.x + 0.25 * b.x, z: 0.75 * a.z + 0.25 * b.z });
        if (i + 2 < pts.length) out.push({ x: 0.25 * a.x + 0.75 * b.x, z: 0.25 * a.z + 0.75 * b.z });
      }
      out.push(pts[pts.length - 1] as Point);
      pts = out;
    }
    return pts;
  };

  // --- Aircraft -------------------------------------------------------------------------------

  const width = (): number => town.plates.width * PLATE;
  const depth = (): number => town.plates.depth * PLATE;

  /**
   * Soft outer sea/air boundary near the playable map edge: smoothly steers and slows boats and
   * airborne aircraft back toward the island instead of letting them leave the world or hard-bump.
   */
  const softOuterBoundary = (
    a: Agent,
    heading: number,
    speed: number,
    top: number,
  ): { heading: number; speed: number; nearEdge: boolean; hardMargin: number } => {
    const w = width();
    const d = depth();
    const softMargin = Math.min(20, Math.min(w, d) * 0.25);
    const hardMargin = a.kind === "boat" ? Math.min(softMargin * 0.5, Math.max(2, a.home.half.long + 1)) : 2;
    let nx = 0;
    let nz = 0;
    if (a.x < softMargin) nx += (softMargin - a.x) / softMargin;
    if (a.x > w - softMargin) nx -= (a.x - (w - softMargin)) / softMargin;
    if (a.z < softMargin) nz += (softMargin - a.z) / softMargin;
    if (a.z > d - softMargin) nz -= (a.z - (d - softMargin)) / softMargin;
    const mag = Math.hypot(nx, nz);
    if (mag <= 0) return { heading, speed, nearEdge: false, hardMargin };
    const depthFrac = Math.min(1, mag);
    const ix = nx / mag;
    const iz = nz / mag;
    const dir = speed < 0 ? -1 : 1;
    const outward = Math.max(0, -((Math.sin(heading) * ix + Math.cos(heading) * iz) * dir));
    let nextHeading = heading;
    let nextSpeed = speed;
    if (outward > 0) {
      if (speed >= 0) {
        const inwardHeading = Math.atan2(ix, iz);
        const turn = wrap(inwardHeading - heading);
        const turnRate = (a.kind === "boat" ? 2.4 : 2.8) * (0.4 + 0.6 * depthFrac);
        nextHeading = wrap(heading + clamp(turn, -turnRate * DT, turnRate * DT));
      }
      const speedCap = top * Math.max(0.2, 1 - 0.8 * depthFrac * outward);
      if (Math.abs(nextSpeed) > speedCap) {
        nextSpeed = Math.sign(nextSpeed) * approach(Math.abs(nextSpeed), speedCap, 4);
      }
    }
    return { heading: nextHeading, speed: nextSpeed, nearEdge: true, hardMargin };
  };

  const takeOff = (a: Agent): void => {
    a.mode = "out";
    a.flight = "spin-up";
    a.flightTicks = 0;
    const route: Point[] = [{ x: a.x, z: a.z }];
    const stops = 3 + Math.floor(random() * 3);
    const padX = Math.min(20, width() * 0.25);
    const padZ = Math.min(20, depth() * 0.25);
    for (let i = 0; i < stops; i++) {
      route.push({ x: padX + random() * (width() - 2 * padX), z: padZ + random() * (depth() - 2 * padZ) });
    }
    route.push({ x: a.home.x, z: a.home.z });
    a.route = smooth(route);
    a.along = 0;
    events.push({ type: "took-off", build: a.build });
  };

  /** Flies after the car it is chasing; once the chase is over, heads home over the town. */
  const chaseAfter = (a: Agent): void => {
    const car = a.quarry === undefined ? undefined : agents.get(a.quarry);
    if (car === undefined || car.chase <= 0 || car.mode === "home") {
      a.quarry = undefined;
      a.route = smooth([
        { x: a.x, z: a.z },
        { x: a.home.x, z: a.home.z },
      ]);
      a.along = 0;
      return;
    }
    // Just behind and above the car, leaning into the chase.
    const target = { x: car.x - Math.sin(car.heading) * 10, z: car.z - Math.cos(car.heading) * 10 };
    const d = Math.hypot(target.x - a.x, target.z - a.z);
    const turn = wrap(headingTo(a, target) - a.heading);
    const rawHeading = wrap(a.heading + clamp(turn, -1.8 * DT, 1.8 * DT));
    const rawSpeed = approach(a.speed, Math.min(AIR_SPEED * 1.6, d * 0.8), 1.5);
    const soft = softOuterBoundary(a, rawHeading, rawSpeed, AIR_SPEED * 1.6);
    a.heading = soft.heading;
    a.speed = soft.speed;
    a.x = clamp(a.x + Math.sin(a.heading) * a.speed * DT, soft.hardMargin, width() - soft.hardMargin);
    a.z = clamp(a.z + Math.cos(a.heading) * a.speed * DT, soft.hardMargin, depth() - soft.hardMargin);
    a.y = approach(a.y, 16, 0.8);
  };

  const stepFlight = (a: Agent): void => {
    a.flightTicks++;
    const spinning = a.flight !== "parked" && a.flight !== "spin-down";
    a.rotorSpeed = approach(a.rotorSpeed, spinning ? (a.y > 1 ? 22 + Math.abs(a.speed) / 2 : 12) : 0, 1.5);
    switch (a.flight) {
      case "spin-up":
        if (a.flightTicks > PLAY_HZ * 1.5) {
          a.flight = "climb";
          a.flightTicks = 0;
        }
        break;
      case "climb":
        a.y = Math.min(CRUISE_HEIGHT, a.y + 6 * DT);
        if (a.y > 6) {
          if (a.quarry !== undefined) chaseAfter(a);
          else cruise(a, false);
        }
        if (a.y >= CRUISE_HEIGHT) a.flight = "cruise";
        break;
      case "cruise":
        if (a.quarry !== undefined) {
          chaseAfter(a);
          break;
        }
        if (cruise(a, true)) {
          a.flight = "descend";
          a.flightTicks = 0;
        }
        break;
      case "descend": {
        // Settle over the pad, turning to face the way it was put, then down.
        a.speed = approach(a.speed, 0, 2);
        a.x = approach(a.x, a.home.x, 1.5);
        a.z = approach(a.z, a.home.z, 1.5);
        a.heading = wrap(a.heading + wrap(a.home.heading - a.heading) * Math.min(1, 1.2 * DT));
        a.y = Math.max(0, a.y - 4 * DT);
        if (a.y === 0) {
          a.flight = "spin-down";
          a.flightTicks = 0;
          events.push({ type: "landed", build: a.build });
        }
        break;
      }
      case "spin-down":
        if (a.rotorSpeed < 0.3) {
          goHome(a);
          a.x = a.home.x;
          a.z = a.home.z;
        }
        break;
      case "parked":
        break;
    }
    a.rotor += a.rotorSpeed * DT;
    // The reader's lean: nose down into its speed.
    a.pitch = approach(a.pitch, a.y > 1 ? 0.2 * (a.speed / AIR_SPEED) : 0, 3);
  };

  /** Flies along the route; true once at its end. */
  const cruise = (a: Agent, full: boolean): boolean => {
    const length = routeLength(a.route);
    const look = pointAlong(a.route, a.along + 12);
    const turn = wrap(headingTo(a, look.p) - a.heading);
    const target = (full ? AIR_SPEED : AIR_SPEED * 0.5) * clamp(1 - Math.abs(turn) / 2, 0.4, 1);
    a.speed = approach(a.speed, Math.min(target, Math.max(1, (length - a.along) * 0.5)), 1.2);
    a.heading = wrap(a.heading + clamp(turn, -1.2 * DT, 1.2 * DT));
    a.along = Math.min(length, a.along + a.speed * DT);
    const at = pointAlong(a.route, a.along).p;
    a.x = at.x;
    a.z = at.z;
    return length - a.along < 0.5;
  };

  // --- Driven by the player --------------------------------------------------------------------

  /** Whether a vehicle of this kind may stand with its middle at p, facing h. */
  const free = (a: Agent, p: Point, h: number, y: number): boolean => {
    if (y > 2) return p.x > 0 && p.z > 0 && p.x < width() && p.z < depth();
    const fx = Math.sin(h);
    const fz = Math.cos(h);
    for (const [u, v] of [
      [1, 1],
      [1, -1],
      [-1, 1],
      [-1, -1],
      [1, 0],
      [-1, 0],
      [0, 0],
    ] as const) {
      const qx = p.x + fx * u * a.home.half.long + fz * v * a.home.half.side;
      const qz = p.z + fz * u * a.home.half.long - fx * v * a.home.half.side;
      const kind = groundMap(town).at(Math.floor(qx), Math.floor(qz));
      if (kind === undefined) return false;
      // Boats keep to water; cars keep off it (a road over it is a bridge).
      if (a.kind === "boat" ? kind !== "water" : kind === "water") return false;
      if (blocked.has(`${Math.floor(qx)},${Math.floor(qz)}`)) return false;
    }
    return true;
  };

  /** Where q is from p, along heading h and across it. */
  const local = (p: Point, h: number, q: Point): { along: number; across: number } => {
    const dx = q.x - p.x;
    const dz = q.z - p.z;
    return { along: dx * Math.sin(h) + dz * Math.cos(h), across: dx * Math.cos(h) - dz * Math.sin(h) };
  };
  /** Whether q (with a reach of r) touches a vehicle standing at p facing h. */
  const touches = (a: Agent, p: Point, h: number, q: Point, r: number): boolean => {
    const { along, across } = local(p, h, q);
    return Math.abs(along) < a.home.half.long + r && Math.abs(across) < a.home.half.side + r;
  };
  const REACH: Readonly<Record<PlayScenery["kind"], number>> = {
    "tree-oval": 1.2,
    "tree-pine": 1.2,
    "tree-small": 1,
    flowers: 1,
    lamp: 0.6,
    palm: 1.2,
    "palm-tall": 1.2,
    umbrella: 1,
    "umbrella-teal": 1,
    lifeguard: 1.8,
    "lamp-deco": 0.6,
  };
  /** How much of its speed a car keeps going through each. */
  const KEEPS: Readonly<Record<PlayScenery["kind"] | "person", number>> = {
    "tree-oval": 0.55,
    "tree-pine": 0.55,
    "tree-small": 0.7,
    flowers: 0.92,
    lamp: 0.6,
    palm: 0.55,
    "palm-tall": 0.55,
    umbrella: 0.75,
    "umbrella-teal": 0.75,
    lifeguard: 0.45,
    "lamp-deco": 0.6,
    person: 0.85,
  };

  /** Whether the ground at p, facing h, is clear of things a driven car can't knock over at this speed. */
  const knockable = (a: Agent, p: Point, h: number): boolean => {
    if (a.kind !== "car" || a.y > 2) return true;
    const fast = Math.abs(a.speed) >= KNOCK_SPEED;
    for (const t of sceneryNow().all) {
      if (fallen.has(`${t.x},${t.z}`) || !touches(a, p, h, t, REACH[t.kind])) continue;
      // Too slow to knock it over: it stops the car.
      if (!fast) return false;
    }
    return true;
  };

  /** A driven car at p facing h: what it knocks over there, and how much of its speed it keeps. */
  const knockOver = (a: Agent, p: Point, h: number): void => {
    if (a.kind !== "car" || a.y > 2 || Math.abs(a.speed) < KNOCK_SPEED) return;
    const way = a.speed >= 0 ? h : wrap(h + Math.PI);
    for (const t of sceneryNow().all) {
      const key = `${t.x},${t.z}`;
      if (fallen.has(key) || !touches(a, p, h, t, REACH[t.kind])) continue;
      fallen.set(key, { item: t, ticks: 0, of: KNOCKED_SCENERY * PLAY_HZ, heading: way, speed: Math.abs(a.speed) });
      events.push({ type: "knock", build: a.build, what: t.kind });
      a.speed *= KEEPS[t.kind];
    }
    for (const b of [...agents.values()].sort((m, n) => (m.build < n.build ? -1 : 1))) {
      if (b.kind !== "person" || b.knock !== undefined || b.inside > 0 || !touches(a, p, h, b, 0.6)) continue;
      // Sent off to the side it was on, and on a little the way the car was going.
      const { across } = local(p, h, b);
      const side = across >= 0 ? 1 : -1;
      const far = 2 + Math.abs(a.speed) * 0.35;
      const sx = Math.cos(h) * side;
      const sz = -Math.sin(h) * side;
      const fx = Math.sin(way);
      const fz = Math.cos(way);
      let to: Point = { x: b.x, z: b.z };
      for (const k of [1, 0.7, 0.4]) {
        const q = {
          x: clamp(b.x + (sx * 0.8 + fx * 0.6) * far * k, 0.5, width() - 0.5),
          z: clamp(b.z + (sz * 0.8 + fz * 0.6) * far * k, 0.5, depth() - 0.5),
        };
        const under = ground.at(Math.floor(q.x), Math.floor(q.z));
        if (under !== undefined && under !== "water" && !blocked.has(`${Math.floor(q.x)},${Math.floor(q.z)}`)) {
          to = q;
          break;
        }
      }
      b.knock = {
        ticks: 0,
        of: KNOCKED_PERSON * PLAY_HZ,
        heading: Math.atan2(to.x - b.x, to.z - b.z),
        speed: Math.abs(a.speed),
        from: { x: b.x, z: b.z },
        to,
      };
      b.speed = 0;
      events.push({ type: "knock", build: a.build, what: "person", who: b.build });
      a.speed *= KEEPS.person;
    }
  };

  /** Another vehicle on the ground in the way of a driven one at p facing h. */
  const vehicleIn = (a: Agent, p: Point, h: number): boolean => {
    if (a.y > 2) return false;
    for (const b of agents.values()) {
      if (b === a || b.kind === "person" || b.y > 2 || b.inside > 0) continue;
      const reach = Math.min(b.home.half.long, b.home.half.side);
      if (touches(a, p, h, b, reach)) return true;
    }
    return false;
  };

  const stepDriven = (a: Agent): void => {
    const air = a.canFly;
    const boat = a.kind === "boat";
    const top = boat ? BOAT_SPEED * 1.6 : air ? AIR_SPEED : DRIVE_TOP;
    const airborne = a.y > 1;
    if (air) {
      a.rotorSpeed = approach(a.rotorSpeed, airborne || controls.climb > 0 ? 22 + Math.abs(a.speed) / 2 : 8, 1.5);
      a.rotor += a.rotorSpeed * DT;
      const y = clamp(a.y + controls.climb * 6 * DT, 0, 75);
      // It comes down only where it could stand (not on water or a building).
      a.y = y <= 2 && a.y > 2 && !free(a, a, a.heading, 0) ? a.y : y;
    }
    // A flier drives nowhere on the ground: it takes off first (the reader's rule).
    const canMove = !air || airborne;
    const throttle = canMove ? controls.throttle : 0;
    const scale = boat ? 0.35 : air ? 0.8 : 1;
    const v = a.speed;
    // Pulling away is quick at first and tails off near the top; backwards tops out lower.
    const pulling = throttle !== 0 && (Math.sign(throttle) === Math.sign(v) || Math.abs(v) < 0.2);
    const braking = throttle !== 0 && !pulling;
    if (pulling) {
      const limit = throttle > 0 ? top : top * 0.45;
      const pull = PULL * scale * Math.max(0.15, 1 - (Math.abs(v) / limit) ** 2);
      a.speed = toward(v, throttle * limit, pull * DT);
    } else if (braking) a.speed = toward(v, 0, BRAKE * scale * DT);
    else a.speed = toward(v, 0, (COAST + Math.abs(v) * 0.15) * scale * DT);
    const grip = 1 - 0.35 * Math.min(1, Math.abs(a.speed) / top);
    const turnRate = airborne ? 1.4 : 1.8 * grip * Math.sign(a.speed) * Math.min(1, Math.abs(a.speed) / 2);
    // Sliding: braking hard from speed, or steering hard near the top.
    a.skid =
      !airborne && !boat && ((braking && Math.abs(v) > 3) || (controls.steer !== 0 && Math.abs(a.speed) > top * 0.8));
    let h = wrap(a.heading - controls.steer * turnRate * DT);
    const soft = boat || (air && airborne) ? softOuterBoundary(a, h, a.speed, top) : undefined;
    if (soft !== undefined) {
      h = soft.heading;
      a.speed = soft.speed;
    }
    const step = a.speed * DT;
    const p = { x: a.x + Math.sin(h) * step, z: a.z + Math.cos(h) * step };
    const roomAt = (q: Point, k: number) => free(a, q, k, a.y) && knockable(a, q, k) && !vehicleIn(a, q, k);
    if (roomAt(p, h)) {
      knockOver(a, p, h);
      a.x = p.x;
      a.z = p.z;
      a.heading = h;
      a.odometer += step;
    } else if (soft?.nearEdge) {
      // Soft sea/air outer edge: gently hold inside the playable border instead of a harsh invisible-wall bump.
      const clamped = {
        x: clamp(p.x, soft.hardMargin, width() - soft.hardMargin),
        z: clamp(p.z, soft.hardMargin, depth() - soft.hardMargin),
      };
      if (roomAt(clamped, h)) {
        a.x = clamped.x;
        a.z = clamped.z;
        a.heading = h;
        a.speed *= 0.85;
      } else {
        a.speed *= 0.5;
        if (roomAt(a, h)) a.heading = h;
      }
    } else {
      // Into something it can't knock over: it bounces back a little, if there's room.
      if (Math.abs(v) > 2) events.push({ type: "bump", build: a.build, speed: Math.abs(v) });
      const back = -0.3 * a.speed;
      const q = { x: a.x + Math.sin(a.heading) * back * DT, z: a.z + Math.cos(a.heading) * back * DT };
      a.speed = Math.abs(v) > 2 && roomAt(q, a.heading) ? back : 0;
      if (roomAt(a, h)) a.heading = h;
    }
    if (air) a.pitch = approach(a.pitch, airborne ? 0.2 * (a.speed / AIR_SPEED) : 0, 3);
    else if (boat) a.pitch = 0;
  };

  /** A person knocked over: sent to where they land, down a while, then whole again and on their way. */
  const stepKnocked = (a: Agent): void => {
    const k = a.knock;
    if (k === undefined) return;
    k.ticks++;
    // Flung for the first half second, easing out.
    const t = Math.min(1, k.ticks / (PLAY_HZ * 0.5));
    const e = 1 - (1 - t) ** 2;
    a.x = k.from.x + (k.to.x - k.from.x) * e;
    a.z = k.from.z + (k.to.z - k.from.z) * e;
    if (k.ticks < k.of) return;
    a.knock = undefined;
    // Back on their way: from where they landed to where they were on their walk.
    if (a.mode !== "out" || a.route.length === 0 || a.watching > 0) return;
    let walked = 0;
    let i = 0;
    while (i + 1 < a.route.length) {
      const p = a.route[i] as Point;
      const q = a.route[i + 1] as Point;
      const len = Math.hypot(q.x - p.x, q.z - p.z);
      if (walked + len > a.along) break;
      walked += len;
      i++;
    }
    const here = pointAlong(a.route, a.along).p;
    const back = Math.hypot(here.x - a.x, here.z - a.z);
    if (a.errand !== undefined) a.errand = { ...a.errand, at: a.errand.at - a.along + back };
    a.route = [{ x: a.x, z: a.z }, here, ...a.route.slice(i + 1)];
    a.along = 0;
  };

  /** The player lets go: it stays where it is, or an aircraft in the air flies home from there. */
  const leave = (a: Agent): void => {
    a.skid = false;
    a.route = [];
    a.along = 0;
    a.errand = undefined;
    a.stopped = 0;
    if (a.canFly && a.y > 1) {
      a.mode = "out";
      a.flight = a.y >= 6 ? "cruise" : "climb";
      a.flightTicks = 0;
      a.route = smooth([
        { x: a.x, z: a.z },
        { x: a.home.x, z: a.home.z },
      ]);
      return;
    }
    a.mode = "left";
    a.speed = 0;
    a.y = 0;
    a.flight = "parked";
    a.wait = PLAY_HZ * 3;
  };

  // --- The tick --------------------------------------------------------------------------------

  const step = (): void => {
    tick++;
    if (party !== undefined && --party.ticks <= 0) party = undefined;
    if (incident !== undefined) {
      const engine = incident.engine === undefined ? undefined : agents.get(incident.engine);
      // The engine stood at it and has gone (sent home, driven, the town changed under it, or out of town): out.
      if (incident.arrived && engine?.errand?.fire !== true) putOut();
      // Out by itself after a while with nobody there to put it out (no engine, or it can't get there).
      else if (++incident.ticks > PLAY_HZ * (incident.engine === undefined ? 40 : 120) && !incident.arrived) putOut();
    } else if (--nextSmoke <= 0) {
      nextSmoke = smokeGap();
      // Only by day, not during an opening, and only in a town with a fire engine to call.
      const lots = Object.values(town.placements)
        .filter((p) => {
          const type = town.builds[p.build]?.type;
          return type === "building" || type === "waterfront";
        })
        .sort((p, q) => (p.id < q.id ? -1 : 1));
      const pick = lots[Math.floor(smokeDice() * lots.length)];
      const engine = [...agents.values()].some((a) => isFireEngine(a) && a.mode !== "driven");
      if (!evening && party === undefined && engine && pick !== undefined) startSmoke(pick.build);
    }
    for (const [key, f] of fallen) if (++f.ticks >= f.of) fallen.delete(key);
    for (const a of [...agents.values()].sort((p, q) => (p.build < q.build ? -1 : 1))) {
      if (a.mode === "driven") {
        stepDriven(a);
        continue;
      }
      if (a.knock !== undefined) {
        stepKnocked(a);
        continue;
      }
      if (a.kind === "person") {
        if (a.mode === "home") {
          if (a.wait > 0) a.wait--;
          else walkOff(a);
        } else stepWalk(a);
        continue;
      }
      if (a.mode === "left") {
        a.speed = 0;
        if (a.wait > 0) a.wait--;
        // On its way again from where it was left; a car off the roads stays put till driven or tapped.
        else if (a.kind === "car") setOff(a);
        else if (a.kind === "boat") {
          if (ground.at(Math.floor(a.x), Math.floor(a.z)) === "water") castOff(a);
          else a.wait = nextWait(a);
        } else takeOff(a);
        continue;
      }
      if (a.mode === "home") {
        if (a.siren) {
          setOff(a);
          // No road to set off on: it can't answer the call.
          if (a.mode === "home") {
            a.siren = false;
            if (incident?.engine === a.build) incident.engine = undefined;
          }
        } else if (a.wait > 0) a.wait--;
        else if (evening) a.wait = PLAY_HZ * 5;
        else if (a.kind === "car") setOff(a);
        else if (a.kind === "boat") castOff(a);
        else takeOff(a);
        continue;
      }
      if (a.kind === "aircraft") stepFlight(a);
      else {
        if (a.chase > 0) a.chase--;
        const hurry = a.chase > 0 ? 1.6 : a.siren ? 1.4 : 1;
        stepFollow(a, (a.kind === "boat" ? BOAT_SPEED : CAR_SPEED * hurry) * a.pace);
      }
    }
  };

  const view = (a: Agent): AgentView => ({
    build: a.build,
    placement: a.home.placement,
    kind: a.kind,
    mode: a.mode,
    x: a.x,
    z: a.z,
    y: a.y,
    heading: a.heading,
    pitch: a.pitch,
    speed: a.speed,
    odometer: a.odometer,
    rotor: a.rotor,
    airborne: a.y > 1,
    hidden: a.inside > 0,
    skid: a.skid,
    ...(a.knock === undefined ? {} : { knocked: knockOf(a.knock) }),
  });
  const knockOf = (k: { ticks: number; of: number; heading: number; speed: number }): Knock => ({
    since: k.ticks / PLAY_HZ,
    left: (k.of - k.ticks) / PLAY_HZ,
    heading: k.heading,
    speed: k.speed,
  });

  rebuild();

  return {
    step,
    tick: () => tick,
    agents: () => [...agents.values()].map(view),
    agent: (build) => {
      const a = agents.get(build);
      return a === undefined ? undefined : view(a);
    },
    tap(build) {
      const a = agents.get(build);
      if (a === undefined) {
        // A building: anyone indoors on an errand there comes out to say hello.
        const at = Object.values(town.placements).find((p) => p.build === build);
        if (at === undefined) return;
        const lot = lotOf(at);
        for (const b of [...agents.values()].sort((p, q) => (p.build < q.build ? -1 : 1))) {
          // Inside this lot (indoors, a stud in from its edge), not the one next door.
          if (b.inside <= 0 || Math.abs(b.x - lot.x) >= lot.half.w || Math.abs(b.z - lot.z) >= lot.half.d) continue;
          b.inside = 0;
          b.errand = undefined;
          b.speed = 0;
          b.heading = wrap(b.heading + Math.PI);
          stepOut(b);
          walkOff(b);
          b.wait = Math.round(PLAY_HZ * 2.5);
          events.push({ type: "wave", build: b.build });
        }
        return;
      }
      if (a.mode === "driven") return;
      if (a.kind === "person") {
        // Stop and wave.
        a.wait = Math.round(PLAY_HZ * 2.5);
        events.push({ type: "wave", build });
        return;
      }
      // A car already out, tapped again: a chase. It speeds off; the nearest aircraft goes after it.
      if (a.kind === "car" && (a.mode === "out" || a.mode === "returning") && a.chase === 0) {
        a.chase = PLAY_HZ * 30;
        if (a.mode === "returning" || a.legs < 4) {
          a.mode = "out";
          a.legs = 6;
          a.tripStart = a.odometer;
        }
        const fliers = [...agents.values()]
          .filter((f) => f.kind === "aircraft" && f.mode !== "driven" && f.quarry === undefined)
          .sort((p, q) => Math.hypot(p.x - a.x, p.z - a.z) - Math.hypot(q.x - a.x, q.z - a.z));
        const by = fliers[0];
        if (by !== undefined) {
          if (by.mode === "home") takeOff(by);
          by.quarry = build;
          if (by.flight === "descend" || by.flight === "spin-down") by.flight = "climb";
        }
        events.push({ type: "chase", build, ...(by === undefined ? {} : { by: by.build }) });
        return;
      }
      events.push({ type: "honk", build });
      if (a.mode === "home" || a.mode === "left") {
        if (a.kind === "car") setOff(a);
        else if (a.kind === "boat") castOff(a);
        else takeOff(a);
      }
    },
    drive(build) {
      if (driven !== undefined) {
        const was = agents.get(driven);
        if (was !== undefined) leave(was);
      }
      driven = build !== undefined && agents.has(build) ? build : undefined;
      const a = driven === undefined ? undefined : agents.get(driven);
      if (a !== undefined) {
        a.mode = "driven";
        a.route = [];
        a.flight = "parked";
        // Whatever it was calling at, the person driving has it now.
        a.errand = undefined;
        a.stopped = 0;
      }
      controls = { throttle: 0, steer: 0, climb: 0 };
    },
    driving: () => driven,
    input(next) {
      controls = {
        throttle: clamp(next.throttle, -1, 1),
        steer: clamp(next.steer, -1, 1),
        climb: clamp(next.climb, -1, 1),
      };
    },
    setTown(next, nextVehicles) {
      town = next;
      if (nextVehicles !== undefined) vehicles = nextVehicles;
      rebuild();
      ground = groundMap(town);
      scenery = undefined;
      // A party whose build has gone from town is over; so is smoke, and an engine gone loses its call.
      if (partyLot() === undefined) party = undefined;
      if (incident !== undefined && incidentLot() === undefined) putOut();
      if (incident?.engine !== undefined && !agents.has(incident.engine)) incident.engine = undefined;
      for (const a of agents.values()) {
        // Left where the player stopped: it stays unless something now stands there.
        if (a.mode === "left") {
          if (!free(a, a, a.heading, 0)) goHome(a);
          continue;
        }
        if (a.mode === "home" || a.mode === "driven" || a.kind === "aircraft") continue;
        // A car or boat whose ground went from under it goes straight home.
        const under = ground.at(Math.floor(a.x), Math.floor(a.z));
        if (a.kind !== "person" && under !== (a.kind === "boat" ? "water" : "road")) {
          goHome(a);
          continue;
        }
        if (a.kind !== "car" && a.kind !== "person") continue;
        // Someone indoors or watching stays put; they walk on from there when they're done.
        if (a.inside > 0 || a.watching > 0) continue;
        // The roads changed: the way ahead is worked out again from where it is now, and any
        // errand (measured along the old way) is dropped.
        const way = a.kind === "person" ? pavementAhead(a, a.heading) : undefined;
        const on = a.kind === "person" ? way?.on : attach(roads, a, a.heading, driveLane);
        if (way !== undefined) a.side = way.side;
        if (on === undefined) {
          goHome(a);
          continue;
        }
        a.errand = undefined;
        a.stopped = 0;
        const returning = a.mode === "returning";
        a.route = [{ x: a.x, z: a.z }, ...(a.kind === "car" ? clear(on.ahead) : on.ahead)];
        a.along = 0;
        a.plate = on.to;
        a.previous = on.from;
        if (a.kind === "car") {
          a.mode = "out";
          if (returning) a.legs = 0;
        }
      }
    },
    setPeople(next) {
      people = next;
      rebuild();
    },
    setEvening(on) {
      if (on === evening) return;
      evening = on;
      for (const a of [...agents.values()].sort((p, q) => (p.build < q.build ? -1 : 1))) {
        if (a.kind !== "person") continue;
        // Most go home, now; a few stay out late.
        a.bedtime = on && random() < 0.75;
        const lot = a.bedtime ? homeLot(a) : undefined;
        if (
          lot !== undefined &&
          a.mode === "out" &&
          a.errand === undefined &&
          a.watching === 0 &&
          headFor(a, lot, false)
        ) {
          const errand = a.errand as Agent["errand"];
          if (errand !== undefined) a.errand = { ...errand, home: true };
        }
        // Morning: out of the door again, one by one.
        if (!on && a.inside > 0 && a.errand?.home) a.inside = Math.round(PLAY_HZ * (1 + random() * 12));
      }
    },
    celebrate(build) {
      party = { build, ticks: PLAY_HZ * 120 };
      // People out walking set off for it at once.
      const lot = partyLot();
      if (lot === undefined) return;
      for (const a of [...agents.values()].sort((p, q) => (p.build < q.build ? -1 : 1))) {
        if (a.kind !== "person" || a.mode !== "out" || a.errand !== undefined || a.watching > 0) continue;
        headFor(a, lot, true);
      }
    },
    alarm(build) {
      startSmoke(build);
    },
    incident: () =>
      incident === undefined
        ? undefined
        : {
            build: incident.build,
            arrived: incident.arrived,
            ...(incident.engine === undefined ? {} : { engine: incident.engine }),
          },
    sendHome() {
      driven = undefined;
      fallen.clear();
      for (const a of agents.values()) goHome(a);
    },
    knocked: () => [...fallen.values()].map((f) => ({ ...f.item, ...knockOf(f) })),
    drain: () => events.splice(0),
  };
}
