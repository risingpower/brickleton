// Generated stand-ins: a rough build of a set made from its own
// parts list, shown once its crate is opened until a twin exists. It approximates the set; it is
// not a copy of the official design. Basic bricks always look generic, so the set's own
// distinctive parts (windows, doors, wheels, hulls, slopes and the rest) go where they read best.
//
// Pure: the same parts list always gives the same stand-in. Everything is laid out on a stud grid
// from each part's measured bounds (LDraw units: 20 a stud, 24 a brick, 8 a plate, -y up), so no
// part's origin conventions matter. Where the set has too few basic bricks or plates to close a
// wall or a floor, plain filler parts in the set's own main colour fill in; those are tagged so the
// stand-in never claims parts the set does not have.

import { partIdFor } from "../assembly/ids.ts";
import { ASSEMBLY_FORMAT, ASSEMBLY_VERSION, type Assembly, type Part, type Transform } from "../assembly/types.ts";

/** One line of the set's parts list, with the part's measured bounds (LDU, unrotated). */
export interface StandInPart {
  readonly part: string;
  readonly colour: number;
  readonly quantity: number;
  /** e.g. "Brick 1 x 4", "Window 1 x 2 x 2 with Glass". */
  readonly name: string;
  /** Rebrickable's category, e.g. "Bricks", "Windows and Doors". */
  readonly category: string;
  readonly bounds: Bounds;
}

export interface Bounds {
  readonly min: readonly [number, number, number];
  readonly max: readonly [number, number, number];
}

/** Plain parts the generator may add (any colour), with their bounds. */
export interface StandInFillers {
  /** Bricks 1 x n. */
  readonly bricks: readonly FillerPart[];
  /** Plates 1 x n and larger rectangles. */
  readonly plates: readonly FillerPart[];
}

export interface FillerPart {
  readonly part: string;
  readonly name: string;
  readonly bounds: Bounds;
}

export interface StandInInput {
  readonly setNumber: string;
  readonly name: string;
  readonly parts: readonly StandInPart[];
  readonly fillers: StandInFillers;
}

export type StandInKind = "building" | "vehicle" | "boat" | "aircraft";

export interface StandIn {
  readonly kind: StandInKind;
  readonly assembly: Assembly;
  /** How many of the placed parts are plain fillers, not from the set. */
  readonly fillers: number;
  /** What moves on a vehicle or aircraft (the reader's rig format, LDU, by part ID); none on the rest. */
  readonly rig?: StandInRig;
}

/** Moving parts, as the booklet reader writes them for a twin: wheels roll, rotors spin. */
export interface StandInRig {
  /** The way it drives, level, in its own frame (LDU axes). */
  readonly forward: readonly [number, number, number];
  readonly canFly: boolean;
  readonly movers: readonly {
    readonly kind: "wheel" | "propeller";
    readonly parts: readonly string[];
    readonly pivot: readonly [number, number, number];
    readonly axis: readonly [number, number, number];
    readonly radius: number;
  }[];
}

export const STANDIN_TAG = "standin";
export const FILLER_TAG = "filler";

const STUD = 20;
const BRICK = 24;
const PLATE = 8;

/** Turns about y: 0, a quarter (x goes to -z), a half, three quarters. */
type Turn = 0 | 1 | 2 | 3;
const ROTATIONS: Readonly<
  Record<Turn, readonly [number, number, number, number, number, number, number, number, number]>
> = {
  0: [1, 0, 0, 0, 1, 0, 0, 0, 1],
  1: [0, 0, 1, 0, 1, 0, -1, 0, 0],
  2: [-1, 0, 0, 0, 1, 0, 0, 0, -1],
  3: [0, 0, -1, 0, 1, 0, 1, 0, 0],
};

/** A point turned: the rotation applied to (x, y, z). */
function turn(t: Turn, x: number, y: number, z: number): [number, number, number] {
  const [a, b, c, d, e, f, g, h, i] = ROTATIONS[t];
  return [a * x + b * y + c * z, d * x + e * y + f * z, g * x + h * y + i * z];
}

/** Whole studs a part needs along x and z (at least 1; a part a hair over a stud gets the next one). */
function studsOf(b: Bounds): { w: number; d: number } {
  return {
    w: Math.max(1, Math.ceil((b.max[0] - b.min[0] - 1) / STUD)),
    d: Math.max(1, Math.ceil((b.max[2] - b.min[2] - 1) / STUD)),
  };
}

const norm = (name: string) => name.replace(/\s+/g, " ").trim();

/** "Brick 1 x 4" -> [1, 4]; "Plate 2 x 6" -> [2, 6]; anything else -> undefined. */
function rectOf(name: string, word: "Brick" | "Plate" | "Tile"): [number, number] | undefined {
  const m = new RegExp(`^${word} (\\d+) x (\\d+)$`).exec(norm(name));
  return m ? [Number(m[1]), Number(m[2])] : undefined;
}

/** Parts never placed: minifig pieces, stickers, string, figures, non-buildable bits. */
const NEVER = [
  "Minifig",
  "Minidoll",
  "Stickers",
  "String, Bands and Reels",
  "Non-Buildable Figures (Duplo, Fabuland, etc)",
  "Non-System Parts",
  "Pen & Watch",
  "Electronics",
  "Large Buildable Figures",
];

type Role = "brick" | "plate" | "tile" | "opening" | "slope" | "wheel" | "tyre" | "hull" | "windscreen" | "detail";

function roleOf(p: StandInPart): Role | undefined {
  if (NEVER.some((c) => p.category.startsWith(c))) return undefined;
  const name = norm(p.name);
  if (rectOf(name, "Brick")?.[0] === 1) return "brick";
  if (rectOf(name, "Plate") !== undefined || p.category === "Baseplates") return "plate";
  if (rectOf(name, "Tile") !== undefined) return "tile";
  if (
    p.category === "Windows and Doors" &&
    /^(Window|Door Frame|Door 1 x)/.test(name) &&
    !/Glass for|Shutter/.test(name)
  )
    return "opening";
  if (p.category === "Windows and Doors") return undefined;
  if (p.category === "Bricks Sloped" && /^Slope/.test(name)) return "slope";
  if (p.category === "Wheels and Tyres") return /^Tyre|^Tire/.test(name) ? "tyre" : "wheel";
  if (/Hull|Boat/.test(name) && p.category.startsWith("Transportation - Sea")) return "hull";
  if (p.category === "Windscreens and Fuselage") return "windscreen";
  return "detail";
}

/** Set names that say it's a vehicle (a van has windows, but it is not a building). */
const VEHICLE_NAME = /\b(Van|Truck|Lorry|Car|Bus|Jeep|Buggy|Tractor|Train|Tram|Ambulance|Pickup|Trailer|Racer)\b/i;

/**
 * What the stand-in is, from its parts (and its name, if given): a hull makes a boat, rotors or
 * propellers an aircraft, four wheels a vehicle.
 */
export function standInKind(parts: readonly StandInPart[], name = ""): StandInKind {
  const count = (test: (p: StandInPart) => boolean) => parts.filter(test).reduce((n, p) => n + p.quantity, 0);
  const roles = (r: Role) => count((p) => roleOf(p) === r);
  const wheels = Math.max(roles("tyre"), roles("wheel"));
  // A set named for a vehicle, with wheels to stand on, is that vehicle, windows and all.
  if (wheels >= 4 && VEHICLE_NAME.test(name)) return "vehicle";
  // Windows and doors mean a building (a set with a station and its vehicles reads as the station).
  if (roles("opening") >= 2) return "building";
  if (roles("hull") > 0) return "boat";
  if (count((p) => /Rotor|Propeller/.test(p.name)) > 0) return "aircraft";
  if (wheels >= 4) return "vehicle";
  return "building";
}

/** The parts still to place: quantity left per line. */
class Stock {
  readonly lines: readonly StandInPart[];
  private readonly left: number[];
  constructor(lines: readonly StandInPart[]) {
    this.lines = lines;
    this.left = lines.map((l) => l.quantity);
  }
  /** Lines with some left whose role is `role`, in a fixed order (most first, then part and colour). */
  of(role: Role): number[] {
    return this.lines
      .map((_, i) => i)
      .filter((i) => (this.left[i] ?? 0) > 0 && roleOf(this.lines[i] as StandInPart) === role)
      .sort((a, b) => (this.left[b] ?? 0) - (this.left[a] ?? 0) || cmp(this.lines[a], this.lines[b]));
  }
  has(i: number): boolean {
    return (this.left[i] ?? 0) > 0;
  }
  count(i: number): number {
    return this.left[i] ?? 0;
  }
  copy(): Stock {
    const c = new Stock(this.lines);
    c.left.splice(0, c.left.length, ...this.left);
    return c;
  }
  take(i: number): StandInPart {
    this.left[i] = (this.left[i] ?? 0) - 1;
    return this.lines[i] as StandInPart;
  }
}

function cmp(a: StandInPart | undefined, b: StandInPart | undefined): number {
  const x = `${a?.part} ${a?.colour}`;
  const y = `${b?.part} ${b?.colour}`;
  return x < y ? -1 : x > y ? 1 : 0;
}

/** The set's main colour: the colour with the most basic bricks and plates (by studs). */
function mainColour(parts: readonly StandInPart[]): number {
  const studs = new Map<number, number>();
  for (const p of parts) {
    const r = roleOf(p);
    if (r !== "brick" && r !== "plate") continue;
    const { w, d } = studsOf(p.bounds);
    studs.set(p.colour, (studs.get(p.colour) ?? 0) + w * d * p.quantity);
  }
  let best = { colour: 15, studs: -1 };
  for (const [colour, n] of [...studs].sort((a, b) => a[0] - b[0])) if (n > best.studs) best = { colour, studs: n };
  return best.colour;
}

/**
 * The colour of `role` lines with the most studs left (each line's studs from `size`), and those
 * studs; ties go to the lower colour number. Undefined when there are none.
 */
function mostOf(
  stock: Stock,
  role: Role,
  size: (s: { w: number; d: number }) => number,
  except?: number,
): { colour: number; studs: number } | undefined {
  const studs = new Map<number, number>();
  for (const i of stock.of(role)) {
    const p = stock.lines[i] as StandInPart;
    if (p.colour === except) continue;
    studs.set(p.colour, (studs.get(p.colour) ?? 0) + size(studsOf(p.bounds)) * stock.count(i));
  }
  let best: { colour: number; studs: number } | undefined;
  for (const [colour, n] of [...studs].sort((a, b) => a[0] - b[0]))
    if (best === undefined || n > best.studs) best = { colour, studs: n };
  return best;
}

/** Placed parts so far, with the cells each one takes on its layer. */
class Builder {
  readonly parts: Part[] = [];
  fillers = 0;
  /** Each placed set part's role, the middle of its box (LDU) and its height. */
  readonly placed = new Map<
    string,
    { role: Role | undefined; name: string; middle: [number, number, number]; height: number }
  >();

  /** Put `part` turned `t`, its turned box's x-z middle at (cx, cz) studs, its bottom at `bottomY` LDU. */
  put(
    p: { part: string; colour: number; bounds: Bounds },
    t: Turn,
    cx: number,
    cz: number,
    bottomY: number,
    filler = false,
  ): void {
    const c = [
      (p.bounds.min[0] + p.bounds.max[0]) / 2,
      p.bounds.max[1],
      (p.bounds.min[2] + p.bounds.max[2]) / 2,
    ] as const;
    const [rx, ry, rz] = turn(t, c[0], c[1], c[2]);
    const r = ROTATIONS[t];
    const transform: Transform = [cx * STUD - rx, bottomY - ry, cz * STUD - rz, ...r];
    if (filler) this.fillers++;
    const height = p.bounds.max[1] - p.bounds.min[1];
    if ("category" in p) {
      const set = p as StandInPart;
      this.placed.set(partIdFor(this.parts.length), {
        role: roleOf(set),
        name: set.name,
        middle: [cx * STUD, bottomY - height / 2, cz * STUD],
        height,
      });
    }
    this.parts.push({
      id: partIdFor(this.parts.length),
      ldraw: p.part,
      colour: p.colour,
      transform: transform.map(tidy) as unknown as Transform,
    });
  }
}

const tidy = (n: number) => (Object.is(n, -0) ? 0 : Math.round(n * 1000) / 1000);

/** Occupancy on a grid of studs (x along, z across). */
class Grid {
  readonly w: number;
  readonly d: number;
  private readonly cells: boolean[];
  constructor(w: number, d: number) {
    this.w = w;
    this.d = d;
    this.cells = new Array<boolean>(w * d).fill(false);
  }
  free(x: number, z: number, w: number, d: number): boolean {
    if (x < 0 || z < 0 || x + w > this.w || z + d > this.d) return false;
    for (let i = x; i < x + w; i++) for (let k = z; k < z + d; k++) if (this.cells[k * this.w + i]) return false;
    return true;
  }
  take(x: number, z: number, w: number, d: number): void {
    for (let i = x; i < x + w; i++) for (let k = z; k < z + d; k++) this.cells[k * this.w + i] = true;
  }
}

/**
 * Cover a w x d area of studs at height `bottomY` with the set's plates (biggest first, either way
 * round), then fill what is left with filler plates in `colour`. With `only`, just the set's plates
 * in that colour.
 */
function deck(
  b: Builder,
  stock: Stock,
  fillers: readonly FillerPart[],
  colour: number,
  x0: number,
  z0: number,
  w: number,
  d: number,
  bottomY: number,
  roles: readonly Role[] = ["plate"],
  only?: number,
): void {
  const grid = new Grid(w, d);
  const candidates = roles
    .flatMap((r) => stock.of(r))
    .filter((i) => only === undefined || stock.lines[i]?.colour === only)
    .map((i) => ({ i, ...studsOf(stock.lines[i]?.bounds as Bounds) }))
    .sort((a, b2) => b2.w * b2.d - a.w * a.d);
  for (let z = 0; z < d; z++) {
    for (let x = 0; x < w; x++) {
      if (!grid.free(x, z, 1, 1)) continue;
      const got = candidates.find((c) => stock.has(c.i) && (grid.free(x, z, c.w, c.d) || grid.free(x, z, c.d, c.w)));
      if (got !== undefined) {
        const along = grid.free(x, z, got.w, got.d);
        const [pw, pd] = along ? [got.w, got.d] : [got.d, got.w];
        grid.take(x, z, pw, pd);
        b.put(stock.take(got.i), along ? 0 : 1, x0 + x + pw / 2, z0 + z + pd / 2, bottomY);
        continue;
      }
      const filler = [...fillers]
        .map((f) => ({ f, ...studsOf(f.bounds) }))
        .sort((a, b2) => b2.w * b2.d - a.w * a.d)
        .find((f) => grid.free(x, z, f.w, f.d) || grid.free(x, z, f.d, f.w));
      if (filler === undefined) continue;
      const along = grid.free(x, z, filler.w, filler.d);
      const [pw, pd] = along ? [filler.w, filler.d] : [filler.d, filler.w];
      grid.take(x, z, pw, pd);
      b.put({ ...filler.f, colour }, along ? 0 : 1, x0 + x + pw / 2, z0 + z + pd / 2, bottomY, true);
    }
  }
}

interface Side {
  /** Where the run starts, studs, and which way it runs: +x (along) or +z. */
  readonly x: number;
  readonly z: number;
  readonly alongX: boolean;
  readonly length: number;
  /** The turn that faces a part's front (-z) outward on this side. */
  readonly out: Turn;
}

/**
 * Walls round a w x d floor, `courses` bricks high from `bottomY`: openings (windows, doors) first,
 * the door on the front, then the set's 1 x n bricks course by course (alternate courses start
 * short, like running bond), filler bricks in `colour` where the set runs out.
 */
function walls(
  b: Builder,
  stock: Stock,
  fillers: readonly FillerPart[],
  colour: number,
  w: number,
  d: number,
  courses: number,
  bottomY: number,
): void {
  const sides: Side[] = [
    { x: 0, z: 0, alongX: true, length: w, out: 0 },
    { x: 0, z: d - 1, alongX: true, length: w, out: 2 },
    { x: 0, z: 1, alongX: false, length: d - 2, out: 1 },
    { x: w - 1, z: 1, alongX: false, length: d - 2, out: 3 },
  ];
  const grids = sides.map((s) => new Grid(s.length, courses));
  // Openings: a door (the tallest) on the front first, then windows round the sides, one course up.
  const openings = stock
    .of("opening")
    .map((i) => {
      const p = stock.lines[i] as StandInPart;
      const { w: ow, d: od } = studsOf(p.bounds);
      const height = Math.max(1, Math.round((p.bounds.max[1] - p.bounds.min[1]) / BRICK));
      // Openings are thin one way: that way faces out.
      return { i, width: Math.max(ow, od), wide: ow >= od, height };
    })
    .sort((a, c) => c.height - a.height);
  let sideAt = 0;
  for (const o of openings) {
    for (let tries = 0; tries < sides.length && stock.has(o.i); tries++) {
      const s = sideAt % sides.length;
      const side = sides[s] as Side;
      const grid = grids[s] as Grid;
      const course = o.height >= courses ? 0 : sideAt === 0 && o.height >= 3 ? 0 : 1;
      if (course + o.height > courses) {
        sideAt++;
        continue;
      }
      // Spread along the side: try the middle, then outward, a stud of wall at each end.
      const slots = [...Array(Math.max(0, side.length - o.width - 1)).keys()]
        .map((k) => k + 1)
        .sort((a, c) => Math.abs(a + o.width / 2 - side.length / 2) - Math.abs(c + o.width / 2 - side.length / 2));
      const at = slots.find(
        (k) => grid.free(k, course, o.width, o.height) && grid.free(k - 1, course, o.width + 2, o.height),
      );
      if (at !== undefined) {
        grid.take(at, course, o.width, o.height);
        const t = ((side.out + (o.wide ? 0 : 1)) % 4) as Turn;
        const mid = at + o.width / 2;
        const [cx, cz] = side.alongX ? [side.x + mid, side.z + 0.5] : [side.x + 0.5, side.z + mid];
        b.put(stock.take(o.i), t, cx, cz, bottomY - course * BRICK);
      }
      sideAt++;
    }
  }
  const bricks = () =>
    stock
      .of("brick")
      .map((i) => ({ i, length: Math.max(...Object.values(studsOf(stock.lines[i]?.bounds as Bounds))) }))
      .filter(
        (x) => Math.abs((stock.lines[x.i]?.bounds.max[1] ?? 0) - (stock.lines[x.i]?.bounds.min[1] ?? 0) - 28) <= 1,
      );
  const fillerBricks = fillers.map((f) => ({ f, length: Math.max(...Object.values(studsOf(f.bounds))) }));
  for (let course = 0; course < courses; course++) {
    // Walls in one colour (`colour`, the fillers' too): the set's bricks in that colour, then
    // fillers. The bottom course may be a plinth in another colour, if the set has enough to close it.
    let courseColour = colour;
    if (course === 0) {
      const open = grids.reduce((n, g) => n + [...Array(g.w).keys()].filter((k) => g.free(k, 0, 1, 1)).length, 0);
      const plinth = mostOf(stock, "brick", (s) => Math.max(s.w, s.d), colour);
      if (plinth !== undefined && plinth.studs >= open) courseColour = plinth.colour;
    }
    for (const [s, side] of sides.entries()) {
      const grid = grids[s] as Grid;
      let k = 0;
      let first = true;
      while (k < side.length) {
        if (!grid.free(k, course, 1, 1)) {
          k++;
          continue;
        }
        let run = 0;
        while (k + run < side.length && grid.free(k + run, course, 1, 1)) run++;
        // Alternate courses start with a short brick so joints do not line up.
        const short = first && course % 2 === 1;
        const fits = bricks().filter((x) => x.length <= run);
        const same = fits.filter((x) => stock.lines[x.i]?.colour === courseColour);
        const pool = same.length > 0 ? same : fits.filter((x) => stock.lines[x.i]?.colour === colour);
        const own = short ? pool.sort((a, c) => a.length - c.length)[0] : pool.sort((a, c) => c.length - a.length)[0];
        const length =
          own?.length ??
          fillerBricks
            .filter((x) => x.length <= run)
            .sort((a, c) => (short ? a.length - c.length : c.length - a.length))[0]?.length;
        if (length === undefined) break;
        const mid = k + length / 2;
        const [cx, cz] = side.alongX ? [side.x + mid, side.z + 0.5] : [side.x + 0.5, side.z + mid];
        const t: Turn = side.alongX ? 0 : 1;
        if (own !== undefined) b.put(stock.take(own.i), t, cx, cz, bottomY - course * BRICK);
        else {
          const f = fillerBricks.find((x) => x.length === length)?.f as FillerPart;
          b.put({ ...f, colour }, t, cx, cz, bottomY - course * BRICK, true);
        }
        grid.take(k, course, length, 1);
        k += length;
        first = false;
      }
    }
  }
}

/**
 * The set's slopes along the front and back edges of a w x d top at `bottomY`, facing out, as far
 * as they go. Returns the studs of the top they took (rows from the front and from the back).
 */
function eaves(b: Builder, stock: Stock, w: number, d: number, bottomY: number, only?: number): Grid {
  const grid = new Grid(w, d);
  for (const out of [0, 2] as const) {
    let x = 0;
    while (x < w) {
      const got = stock
        .of("slope")
        .filter((i) => only === undefined || stock.lines[i]?.colour === only)
        .map((i) => ({ i, ...studsOf(stock.lines[i]?.bounds as Bounds) }))
        // A slope n wide and 1 or 2 deep, run along the edge.
        .find((s) => s.w <= w - x && s.d <= 2 && grid.free(x, out === 0 ? 0 : d - s.d, s.w, s.d));
      if (got === undefined) break;
      const rowZ = out === 0 ? 0 : d - got.d;
      grid.take(x, rowZ, got.w, got.d);
      b.put(stock.take(got.i), out as Turn, x + got.w / 2, rowZ + got.d / 2, bottomY);
      x += got.w;
    }
  }
  return grid;
}

/**
 * The set's distinctive parts on a w x d top at `bottomY` (studs taken in `grid` are skipped),
 * biggest first, each on its own studs; parts that do not fit are left out.
 */
function details(
  b: Builder,
  stock: Stock,
  roles: readonly Role[],
  x0: number,
  z0: number,
  grid: Grid,
  bottomY: number,
  limit: number,
): void {
  const lines = roles
    .flatMap((r) => stock.of(r))
    .map((i) => ({ i, ...studsOf(stock.lines[i]?.bounds as Bounds) }))
    .sort((a, c) => c.w * c.d - a.w * a.d || a.i - c.i);
  let placed = 0;
  for (const line of lines) {
    while (stock.has(line.i) && placed < limit) {
      let spot: { x: number; z: number; t: Turn } | undefined;
      for (let z = 0; z < grid.d && spot === undefined; z++) {
        for (let x = 0; x < grid.w && spot === undefined; x++) {
          if (grid.free(x, z, line.w, line.d)) spot = { x, z, t: 0 };
          else if (grid.free(x, z, line.d, line.w)) spot = { x, z, t: 1 };
        }
      }
      if (spot === undefined) break;
      const [pw, pd] = spot.t === 0 ? [line.w, line.d] : [line.d, line.w];
      grid.take(spot.x, spot.z, pw, pd);
      b.put(stock.take(line.i), spot.t, x0 + spot.x + pw / 2, z0 + spot.z + pd / 2, bottomY);
      placed++;
    }
  }
}

/** Studs of 1 x n bricks in the parts list (their wall length). */
function brickStuds(parts: readonly StandInPart[]): number {
  return parts
    .filter((p) => roleOf(p) === "brick")
    .reduce((n, p) => n + Math.max(...Object.values(studsOf(p.bounds))) * p.quantity, 0);
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const even = (n: number) => 2 * Math.round(n / 2);

function building(b: Builder, stock: Stock, input: StandInInput, colour: number): void {
  const total = input.parts.reduce((n, p) => n + p.quantity, 0);
  const w = clamp(even(Math.sqrt(total) * 1.1), 8, 24);
  const d = clamp(even(w * 0.6), 6, 16);
  const perimeter = 2 * w + 2 * (d - 2);
  const tallest = Math.max(
    0,
    ...stock
      .of("opening")
      .map((i) => Math.round(((stock.lines[i]?.bounds.max[1] ?? 0) - (stock.lines[i]?.bounds.min[1] ?? 0)) / BRICK)),
  );
  const courses = clamp(Math.max(Math.round(brickStuds(input.parts) / perimeter), tallest + 1), 3, 8);
  // One wall colour (the set's commonest brick colour), which the fillers share.
  const wall = mostOf(stock, "brick", (s) => Math.max(s.w, s.d))?.colour ?? colour;
  const roofY = -PLATE - courses * BRICK;
  // The roof is on show, so it is one colour: the set's commonest plate colour if its plates
  // cover the roof with no fillers (tried on a copy), else the wall colour. The floor below takes
  // what plates are left.
  const roofPlates = mostOf(stock, "plate", (s) => s.w * s.d);
  const trial = new Builder();
  if (roofPlates !== undefined)
    deck(trial, stock.copy(), input.fillers.plates, wall, 0, 0, w, d, roofY, ["plate"], roofPlates.colour);
  const roofColour = roofPlates !== undefined && trial.fillers === 0 ? roofPlates.colour : wall;
  deck(b, stock, input.fillers.plates, wall, 0, 0, w, d, roofY, ["plate"], roofColour);
  deck(b, stock, input.fillers.plates, wall, 0, 0, w, d, 0);
  walls(b, stock, input.fillers.bricks, wall, w, d, courses, -PLATE);
  // Eaves in the commonest slope colour; the rest of the set's odds stay in the box, as a roof
  // strewn with them read as clutter.
  eaves(b, stock, w, d, roofY - PLATE, mostOf(stock, "slope", (s) => s.w)?.colour);
}

/** A chassis on wheels with a cab: the set's tyres and wheels at the corners, its windscreen in front. */
function vehicle(b: Builder, stock: Stock, input: StandInInput, colour: number, wheels: boolean): void {
  const total = input.parts.reduce((n, p) => n + p.quantity, 0);
  const w = clamp(even(Math.sqrt(total) * 0.9), 8, 16);
  const d = clamp(even(w * 0.4), 4, 6);
  // Wheels: tyres if the set has them, else wheels; four, two each side, a stud in from each end.
  const round = wheels ? [...stock.of("tyre"), ...stock.of("wheel")] : [];
  let lift = 0;
  if (wheels && round.length > 0) {
    const i = round[0] as number;
    const p = stock.lines[i] as StandInPart;
    const size = {
      x: p.bounds.max[0] - p.bounds.min[0],
      y: p.bounds.max[1] - p.bounds.min[1],
      z: p.bounds.max[2] - p.bounds.min[2],
    };
    // The axle runs along the part's thinnest side: turn that across the chassis (z).
    const t: Turn = size.x < size.z ? 1 : 0;
    const across = Math.min(size.x, size.z) / STUD;
    lift = size.y / 2;
    for (const [x, side] of [
      [1.5, -1],
      [w - 1.5, -1],
      [1.5, 1],
      [w - 1.5, 1],
    ] as const) {
      const at = round.find((k) => stock.has(k));
      if (at === undefined) break;
      const z = side < 0 ? -across / 2 : d + across / 2;
      b.put(stock.take(at), t, x, z, 0);
    }
  }
  const floorY = -Math.max(0, lift - PLATE);
  deck(b, stock, input.fillers.plates, colour, 0, 0, w, d, floorY);
  // The cab: walls two courses high over the back two thirds, the windscreen at its front.
  const cab = Math.max(3, Math.round(w * 0.6));
  const sub = new Builder();
  walls(sub, stock, input.fillers.bricks, colour, cab, d, 2, floorY - PLATE);
  for (const part of sub.parts) {
    const [x, y, z, ...r] = part.transform;
    b.parts.push({
      ...part,
      id: partIdFor(b.parts.length),
      transform: [x + (w - cab) * STUD, y, z, ...r] as unknown as Transform,
    });
  }
  b.fillers += sub.fillers;
  // The set's windscreen, if one is no wider than the chassis: turned to face -x (the front),
  // just ahead of the cab.
  let screenDepth = 0;
  const screen = stock.of("windscreen").find((i) => {
    const { w: sw, d: sd } = studsOf((stock.lines[i] as StandInPart).bounds);
    return Math.max(sw, sd) <= d;
  });
  if (screen !== undefined) {
    const { w: sw, d: sd } = studsOf((stock.lines[screen] as StandInPart).bounds);
    // Windscreens face -z and span x: a quarter turn faces them to -x, spanning z.
    const depth = Math.min(sw, sd);
    const t: Turn = sw >= sd ? 1 : 0;
    if (depth < w - cab) {
      screenDepth = depth;
      b.put(stock.take(screen), t, w - cab - depth / 2, d / 2, floorY - PLATE);
    }
  }
  const roofY = floorY - PLATE - 2 * BRICK;
  const roof = new Grid(cab, d);
  deck(b, stock, input.fillers.plates, colour, w - cab, 0, cab, d, roofY);
  details(b, stock, ["detail", "slope", "tile"], w - cab, 0, roof, roofY - PLATE, 30);
  // Whatever fits goes on the open front deck too.
  details(
    b,
    stock,
    ["detail", "slope", "tile"],
    0,
    0,
    new Grid(Math.max(0, w - cab - screenDepth), d),
    floorY - PLATE,
    30,
  );
}

/** A hull (the set's own) with a small cabin on its deck; without a hull, a flat-bottomed boat. */
function boat(b: Builder, stock: Stock, input: StandInInput, colour: number): void {
  const hulls = stock.of("hull");
  const hull = hulls[0];
  if (hull === undefined) {
    vehicle(b, stock, input, colour, false);
    return;
  }
  const p = stock.take(hull);
  const { w: hw, d: hd } = studsOf(p.bounds);
  // The hull runs along x.
  const t: Turn = hw >= hd ? 0 : 1;
  const [w, d] = t === 0 ? [hw, hd] : [hd, hw];
  b.put(p, t, w / 2, d / 2, 0);
  const deckY = -(p.bounds.max[1] - p.bounds.min[1]);
  const cabW = clamp(Math.round(w / 3), 3, 8);
  const cabD = clamp(d - 2, 3, 6);
  const sub = new Builder();
  walls(sub, stock, input.fillers.bricks, colour, cabW, cabD, 2, 0);
  deck(sub, stock, input.fillers.plates, colour, 0, 0, cabW, cabD, -2 * BRICK);
  const dx = (w - cabW) / 2;
  const dz = (d - cabD) / 2;
  for (const part of sub.parts) {
    const [x, y, z, ...r] = part.transform;
    b.parts.push({
      ...part,
      id: partIdFor(b.parts.length),
      transform: [x + dx * STUD, y + deckY, z + dz * STUD, ...r] as unknown as Transform,
    });
  }
  b.fillers += sub.fillers;
  details(b, stock, ["detail", "windscreen", "slope"], dx, dz, new Grid(cabW, cabD), deckY - 2 * BRICK - PLATE, 20);
}

/**
 * A vehicle's or aircraft's moving parts: the wheels it stands on roll about the axle (across the
 * chassis, z), rotors spin about the vertical. It is laid out along x with its front at -x.
 */
function rigOf(b: Builder): StandInRig {
  const movers: StandInRig["movers"][number][] = [];
  for (const [id, p] of [...b.placed].sort((x, y) => (x[0] < y[0] ? -1 : 1))) {
    // Wheels on the ground (their bottom at the chassis' foot), not any odd ones on a deck.
    if ((p.role === "tyre" || p.role === "wheel") && Math.abs(p.middle[1] + p.height / 2) < 1)
      movers.push({ kind: "wheel", parts: [id], pivot: p.middle, axis: [0, 0, 1], radius: p.height / 2 });
    else if (/Rotor|Propeller/.test(p.name))
      movers.push({ kind: "propeller", parts: [id], pivot: p.middle, axis: [0, -1, 0], radius: 0 });
  }
  return { forward: [-1, 0, 0], canFly: movers.some((m) => m.kind === "propeller"), movers };
}

/** Lay out a stand-in from a set's parts list. */
export function generateStandIn(input: StandInInput): StandIn {
  // Lines in a fixed order, so the same list in any order gives the same stand-in.
  const lines = [...input.parts].filter((p) => p.quantity > 0).sort(cmp);
  const stock = new Stock(lines);
  const colour = mainColour(lines);
  const kind = standInKind(lines, input.name);
  const b = new Builder();
  if (kind === "building") building(b, stock, { ...input, parts: lines }, colour);
  else if (kind === "boat") boat(b, stock, { ...input, parts: lines }, colour);
  else vehicle(b, stock, { ...input, parts: lines }, colour, kind === "vehicle");
  const rig = kind === "vehicle" || kind === "aircraft" ? rigOf(b) : undefined;
  const id = `standin-${input.setNumber}`;
  const assembly: Assembly = {
    format: ASSEMBLY_FORMAT,
    version: ASSEMBLY_VERSION,
    id,
    name: `${input.name} (stand-in)`,
    parts: b.parts,
    connections: [],
    tags: [
      STANDIN_TAG,
      `set:${input.setNumber}`,
      `type:${kind}`,
      ...(b.fillers > 0 ? [`${FILLER_TAG}s:${b.fillers}`] : []),
    ],
    state: { parts: {} },
    nextPartId: b.parts.length,
    provenance: {
      importer: "@brickleton/core standin",
      source: `rebrickable inventory of ${input.setNumber}`,
      note: `Generated from the set's parts list: ${b.parts.length - b.fillers} of its parts, ${b.fillers} filler parts.`,
    },
  };
  return { kind, assembly, fillers: b.fillers, ...(rig === undefined ? {} : { rig }) };
}
