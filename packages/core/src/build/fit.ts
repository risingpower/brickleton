// Legal placements of a part (or a group of parts) onto a model, from LDCad connectors. A port of the booklet
// reader's reader/place.py, kept to the same rules and search order so the two give the same answers:
//
// - A placement joins one connector of the new unit to a compatible free connector of the model: male into female,
//   matched section by section (a round plate's stud has a wide collar before the stud proper; a beam hole has a
//   counterbore before the hole). The matched sections' starts coincide and the axes align, with 4 turns about the
//   axis. A male may not go deeper than a blind female allows. Pins' shafts fill technic holes from either face.
// - Generic connectors with a group (a tyre onto its rim), hinges (finger rows that interleave, at 8 angles) and
//   clips gripping bars (along the bar every 4 LDU, at 8 angles, either way round) are joined too.
// - Placements whose voxels overlap the model are rejected. A part's voxels are a visual hull from six directions
//   with stud-sized male sections cut out, so seated parts touch but don't collide.
// - Placements that fill the same space with the same connectors are one placement (pose keys), so a part's own
//   symmetry doesn't multiply them.
//
// Coordinates are LDraw units, -Y up. Not ported: the reader's incremental and multi-process search (they only make
// it faster, with the same answers), and its hand-written shadow files for parts the LDCad library lacks.
//
// The reader samples triangle surfaces at random (numpy, seed 0) to build the voxel hull; pcg64.ts is that generator,
// so the voxels are the same. tests/fixtures/fit holds the reader's answers, and the parts tests compare.
import type { ConnectorSpec } from "../assembly/connections.ts";
import { parseSections } from "../assembly/connections.ts";
import { seedZeroRandom } from "./pcg64.ts";

export type V3 = readonly [number, number, number];
/** Row-major 3x3 rotation. */
export type M3 = readonly [number, number, number, number, number, number, number, number, number];

/** A rigid transform, part frame to model frame. */
export interface Pose {
  readonly r: M3;
  readonly t: V3;
}

/** What placement needs of a part: its connectors and its triangles (9 numbers per triangle, LDU, part frame). */
export interface FitShape {
  readonly connectors: readonly ConnectorSpec[];
  readonly triangles: ArrayLike<number>;
}

export type FitLookup = (ldraw: string) => FitShape | undefined;

export interface FitPart {
  readonly ldraw: string;
  readonly colour: number;
  readonly pose: Pose;
}

export interface Candidate {
  readonly pose: Pose;
  /** Connectors joined by the placement. 0 for a part waiting beside the model. */
  readonly joins: number;
  /** The way a booklet draws the part waiting to go on: out from the model along the joined connector. */
  readonly away: V3;
}

const COINCIDE = 0.6; // LDU tolerance for two connector starts to count as joined
const RADIUS_TOL = 0.6;
const DEPTH_TOL = 0.5;
const STUD_PAD = 0.5; // LDU added to male cylinders when cutting them out of the body
const CUT_RADIUS = 6.5; // only stud-, bar- and pin-sized male sections are cut out
const ACCEPTS: Readonly<Record<string, readonly string[]>> = { R: ["R", "A"], S: ["R"], A: ["A"] };
const CLOSED_FEMALE = new Set(["one", "two", "B"]);
const BAR_MIN_LENGTH = 8; // a round male section at least this long can go through a clip (a stud can't)
const VOXEL = 2;
const OVERLAP_FRACTION = 0.05; // shared voxels (share of the smaller part) tolerated as contact
const OVERLAP_MIN_VOXELS = 6;
const FACE_EPS = 1e-6;
const SYMMETRY_DIFF = 0.02;
const HINGE_STEPS = 8;
const CLIP_STEP = 4;
const CLIP_TURNS = 8;
const ADJ_PITCH = 10;
const ADJ_MIN_CONTACT = 4;
const ADJ_FACE_SHARE = 0.25;

// ---- small linear algebra ---------------------------------------------------------------------------------------

const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a: V3): number => Math.hypot(a[0], a[1], a[2]);
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const neg = (a: V3): V3 => [-a[0], -a[1], -a[2]];

const g = (a: ArrayLike<number>, i: number): number => a[i] ?? 0;
const det3 = (m: ArrayLike<number>): number =>
  g(m, 0) * (g(m, 4) * g(m, 8) - g(m, 5) * g(m, 7)) -
  g(m, 1) * (g(m, 3) * g(m, 8) - g(m, 5) * g(m, 6)) +
  g(m, 2) * (g(m, 3) * g(m, 7) - g(m, 4) * g(m, 6));

function mul(a: M3, b: M3): M3 {
  const o: number[] = [];
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++)
      o.push(g(a, i * 3) * g(b, j) + g(a, i * 3 + 1) * g(b, 3 + j) + g(a, i * 3 + 2) * g(b, 6 + j));
  return o as unknown as M3;
}
const apply = (m: M3, v: V3): V3 => [
  m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
  m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
  m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
];
const transpose = (m: M3): M3 => [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];
const column = (m: M3, j: number): V3 => [g(m, j), g(m, 3 + j), g(m, 6 + j)];
const IDENTITY3: M3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const FLIP: M3 = [1, 0, 0, 0, -1, 0, 0, 0, -1]; // 180 degrees about a connector's x axis

export const IDENTITY_POSE: Pose = { r: IDENTITY3, t: [0, 0, 0] };

/** `outer` after `inner`. */
export const composePose = (outer: Pose, inner: Pose): Pose => ({
  r: mul(outer.r, inner.r),
  t: add(apply(outer.r, inner.t), outer.t),
});

function rotY(quarterTurns: number): M3 {
  const [c, s] = (
    [
      [1, 0],
      [0, 1],
      [-1, 0],
      [0, -1],
    ] as const
  )[((quarterTurns % 4) + 4) % 4] ?? [1, 0];
  return [c, 0, s, 0, 1, 0, -s, 0, c];
}

/** Python's round(): halves go to the even neighbour. */
function roundHalfEven(x: number): number {
  const r = Math.round(x);
  return Math.abs(x % 1) === 0.5 && r % 2 !== 0 ? r - 1 : r;
}
const roundTo = (x: number, places: number): number => {
  const k = 10 ** places;
  return roundHalfEven(x * k) / k + 0;
};

function axisAngle(axis: V3, angle: number): M3 {
  const [x, y, z] = axis;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const t = 1 - c;
  return [
    t * x * x + c,
    t * x * y - s * z,
    t * x * z + s * y,
    t * x * y + s * z,
    t * y * y + c,
    t * y * z - s * x,
    t * x * z - s * y,
    t * y * z + s * x,
    t * z * z + c,
  ].map((v) => roundTo(v, 12)) as unknown as M3;
}

/** A rotation taking unit vector a onto unit vector b. */
function align(a: V3, b: V3): M3 {
  const v = cross(a, b);
  const c = dot(a, b);
  if (norm(v) < 1e-9) {
    if (c > 0) return IDENTITY3;
    const perp = cross(a, Math.abs(a[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]);
    return axisAngle(scale(perp, 1 / norm(perp)), Math.PI);
  }
  const vx: M3 = [0, -v[2], v[1], v[2], 0, -v[0], -v[1], v[0], 0];
  const vx2 = mul(vx, vx);
  const k = 1 / (1 + c);
  return IDENTITY3.map((e, i) => e + (vx[i] ?? 0) + (vx2[i] ?? 0) * k) as unknown as M3;
}

/** The 24 rotations that map the coordinate axes onto themselves, in the reader's order. */
function axisRotations(): M3[] {
  const out: M3[] = [];
  const perms = [
    [0, 1, 2],
    [0, 2, 1],
    [1, 0, 2],
    [1, 2, 0],
    [2, 0, 1],
    [2, 1, 0],
  ];
  for (const perm of perms)
    for (let s = 0; s < 8; s++) {
      const r = [0, 0, 0, 0, 0, 0, 0, 0, 0];
      for (let row = 0; row < 3; row++) r[row * 3 + (perm[row] ?? 0)] = (s >> (2 - row)) & 1 ? -1 : 1;
      if (det3(r) > 0) out.push(r as unknown as M3);
    }
  return out;
}
const ROTATIONS = axisRotations();

// ---- connectors -------------------------------------------------------------------------------------------------

interface Section {
  readonly shape: string; // R | S | A
  readonly radius: number;
  readonly length: number;
}

/** A cylinder connector in some frame. Its sections run from `base` along `direction` (minus ori's Y column). */
class Socket {
  readonly gender: "M" | "F";
  readonly secs: readonly Section[];
  readonly caps: string;
  readonly base: V3;
  readonly ori: M3;
  readonly direction: V3;
  readonly total: number;
  constructor(gender: "M" | "F", secs: readonly Section[], caps: string, base: V3, ori: M3) {
    this.gender = gender;
    this.secs = secs;
    this.caps = caps;
    this.base = base;
    this.ori = ori;
    this.direction = neg(column(ori, 1));
    this.total = secs.reduce((sum, s) => sum + s.length, 0);
  }
  startOf(i: number): V3 {
    let along = 0;
    for (let k = 0; k < i; k++) along += this.secs[k]?.length ?? 0;
    return add(this.base, scale(this.direction, along));
  }
  get far(): V3 {
    return add(this.base, scale(this.direction, this.total));
  }
  moved(p: Pose): Socket {
    return new Socket(this.gender, this.secs, this.caps, add(apply(p.r, this.base), p.t), mul(p.r, this.ori));
  }
}

/** A generic connector with a group. Its axis is ori's Y column. */
interface Gen {
  readonly gender: "M" | "F";
  readonly group: string;
  readonly pos: V3;
  readonly ori: M3;
}

/** A hinge: a row of fingers along an axis. `seq` holds the finger widths, alternating from `gender`. */
interface Fgr {
  readonly gender: string;
  readonly seq: readonly number[];
  readonly radius: number;
  readonly group: string;
  readonly centre: V3;
  readonly axis: V3;
}

/** A clip: grips a bar of the same radius along `axis`. */
interface Clip {
  readonly radius: number;
  readonly length: number;
  readonly centre: V3;
  readonly axis: V3;
}

interface Bar {
  readonly start: V3;
  readonly d: V3;
  readonly length: number;
  readonly radius: number;
}

/** A connector's rotation and the scale along its own axes, with a mirror turned into a proper rotation. */
function frameOf(c: ConnectorSpec): { ori: M3; s: V3 } {
  const o = c.ori;
  const s: V3 = [Math.hypot(o[0], o[3], o[6]), Math.hypot(o[1], o[4], o[7]), Math.hypot(o[2], o[5], o[8])];
  const r = [...o].map((v, i) => v / (s[i % 3] || 1));
  if (det3(r) < 0) for (const i of [0, 3, 6]) r[i] = -(r[i] ?? 0);
  return { ori: r as unknown as M3, s };
}

function socketsOf(connectors: readonly ConnectorSpec[]): Socket[] {
  const out: Socket[] = [];
  for (const c of connectors) {
    if (c.kind !== "cyl" || !c.secs) continue;
    const { ori, s } = frameOf(c);
    const unit = s.every((v) => Math.abs(v - 1) <= 1e-3);
    const raw = parseSections(c.secs).map((x) =>
      unit ? x : { shape: x.shape, radius: x.radius * s[0], length: x.length * s[1] },
    );
    if (raw.length === 0) continue;
    const total = raw.reduce((sum, x) => sum + x.length, 0);
    const y = column(ori, 1);
    let base: V3 = [...c.pos];
    if (c.center) base = add(base, scale(y, total / 2));
    // Flared sections (_L / L_) are compressible pin tips; drop them but keep their length.
    let lead = 0;
    const secs: Section[] = [];
    for (const x of raw) {
      if (x.shape.includes("L")) {
        if (secs.length === 0) lead += x.length;
        continue;
      }
      secs.push({ shape: x.shape.charAt(0), radius: x.radius, length: x.length });
    }
    if (secs.length === 0) continue;
    base = sub(base, scale(y, lead));
    out.push(new Socket(c.gender, secs, (c.caps ?? "one").trim(), base, ori));
  }
  return out;
}

/** A generic connector's group. Ungrouped box connectors (a canopy and its frame) pair with an identical box. */
function genGroup(c: ConnectorSpec): string {
  if (c.group) return c.group;
  const bounding = (c.bounding ?? "")
    .split(/\s+/)
    .filter((t) => t !== "")
    .join(" ");
  return bounding.startsWith("box ") ? `box:${bounding.slice(4)}` : "";
}

/** Quarter turns about the axis that map a connector onto itself: a box with two different sides fits 2 ways. */
function genTurns(group: string): number[] {
  if (group.startsWith("box:")) {
    const [x, , z] = group.slice(4).split(" ").map(Number);
    if (x !== z) return [0, 2];
  }
  return [0, 1, 2, 3];
}

function gensOf(connectors: readonly ConnectorSpec[]): Gen[] {
  const out: Gen[] = [];
  for (const c of connectors) {
    if (c.kind !== "gen") continue;
    const group = genGroup(c);
    if (group) out.push({ gender: c.gender, group, pos: [...c.pos], ori: frameOf(c).ori });
  }
  return out;
}

function fgrsOf(connectors: readonly ConnectorSpec[]): Fgr[] {
  const out: Fgr[] = [];
  for (const c of connectors) {
    if (c.kind !== "fgr") continue;
    const seq = (c.seq ?? "")
      .split(/\s+/)
      .filter((t) => t !== "")
      .map(Number);
    if (seq.length === 0) continue;
    out.push({
      gender: c.gender,
      seq,
      radius: c.radius || 4,
      group: c.group ?? "",
      centre: [...c.pos],
      axis: column(frameOf(c).ori, 1),
    });
  }
  return out;
}

function clipsOf(connectors: readonly ConnectorSpec[]): Clip[] {
  const out: Clip[] = [];
  for (const c of connectors) {
    if (c.kind !== "clp") continue;
    const axis = column(frameOf(c).ori, 1);
    const length = c.length || 8;
    out.push({ radius: c.radius || 4, length, centre: sub(c.pos, scale(axis, c.center ? 0 : length / 2)), axis });
  }
  return out;
}

function barSegments(sockets: readonly Socket[]): Bar[] {
  const out: Bar[] = [];
  for (const so of sockets) {
    if (so.gender !== "M") continue;
    so.secs.forEach((x, i) => {
      if (x.shape === "R" && x.length >= BAR_MIN_LENGTH)
        out.push({ start: so.startOf(i), d: so.direction, length: x.length, radius: x.radius });
    });
  }
  return out;
}

const movedFgr = (f: Fgr, p: Pose): Fgr => ({ ...f, centre: add(apply(p.r, f.centre), p.t), axis: apply(p.r, f.axis) });
const movedGen = (g: Gen, p: Pose): Gen => ({ ...g, pos: add(apply(p.r, g.pos), p.t), ori: mul(p.r, g.ori) });
const movedClip = (c: Clip, p: Pose): Clip => ({
  ...c,
  centre: add(apply(p.r, c.centre), p.t),
  axis: apply(p.r, c.axis),
});

function clipOnBar(c: Clip, bar: Bar): boolean {
  if (Math.abs(bar.radius - c.radius) > RADIUS_TOL || Math.abs(dot(c.axis, bar.d)) < 0.999) return false;
  const rel = sub(c.centre, bar.start);
  const t = dot(rel, bar.d);
  const off = sub(rel, scale(bar.d, t));
  return norm(off) <= COINCIDE && c.length / 2 - 0.5 <= t && t <= bar.length - c.length / 2 + 0.5;
}

const sameSeq = (a: readonly number[], b: readonly number[]): boolean =>
  a.length === b.length && a.every((v, i) => v === b[i]);

/** Fingers that interleave: the same row with the opposite starting gender, or one filling the other's middle gap. */
function fgrFit(a: Fgr, b: Fgr): boolean {
  if (Math.abs(a.radius - b.radius) > 0.01 || a.group !== b.group) return false;
  if (sameSeq(a.seq, b.seq) && a.gender !== b.gender) return true;
  for (const [x, y] of [
    [a, b],
    [b, a],
  ] as const) {
    if (
      x.gender === y.gender &&
      y.seq.length === x.seq.length + 2 &&
      sameSeq(y.seq.slice(1, -1), x.seq) &&
      y.seq[0] === y.seq[y.seq.length - 1]
    )
      return true;
  }
  return false;
}

const fgrJoined = (a: Fgr, b: Fgr): boolean =>
  fgrFit(a, b) && norm(sub(a.centre, b.centre)) <= COINCIDE * 2 && Math.abs(dot(a.axis, b.axis)) > 0.999;

const genJoined = (a: Gen, b: Gen): boolean =>
  a.group === b.group &&
  a.gender !== b.gender &&
  norm(sub(a.pos, b.pos)) <= COINCIDE &&
  Math.abs(dot(column(a.ori, 1), column(b.ori, 1))) > 0.999;

const accepts = (female: string, male: string): boolean => (ACCEPTS[female] ?? []).includes(male);

/** (female section, male section) where the male enters the female: the earliest pair that fits. */
function match(female: Socket, male: Socket): [number, number] | undefined {
  if (female.gender !== "F" || male.gender !== "M") return undefined;
  let best: [number, number] | undefined;
  female.secs.forEach((fs, j) => {
    male.secs.forEach((ms, i) => {
      if (Math.abs(fs.radius - ms.radius) <= RADIUS_TOL && accepts(fs.shape, ms.shape)) {
        if (best === undefined || i + j < best[0] + best[1]) best = [j, i];
      }
    });
  });
  if (best === undefined) return undefined;
  const [j, i] = best;
  if (CLOSED_FEMALE.has(female.caps)) {
    const depth = female.secs.slice(j).reduce((sum, s) => sum + s.length, 0);
    if ((male.secs[i]?.length ?? 0) > depth + DEPTH_TOL) return undefined;
  }
  return best;
}

/** Where a connector meets its partner, and the insertion direction there (from the male's root to its tip). */
function anchor(sock: Socket, section: number): [V3, V3] {
  if (sock.gender === "F" && sock.caps === "A") return [sock.far, neg(sock.direction)];
  return [sock.startOf(section), sock.direction];
}

type Entry = readonly [V3, V3, V3, V3]; // female point, direction, male point, direction

/** A pin's shaft through a technic hole: the male fills the hole's main section, from either face. */
function shaftEntries(f: Socket, m: Socket): Entry[] {
  if (f.caps !== "none") return [];
  let j = 0;
  f.secs.forEach((s, k) => {
    if (s.length > (f.secs[j]?.length ?? 0)) j = k;
  });
  const main = f.secs[j];
  if (main === undefined) return [];
  const starts: [V3, V3][] = [
    [f.startOf(j), f.direction],
    [f.startOf(j + 1), neg(f.direction)],
  ];
  const ways: [readonly Section[], V3[], V3][] = [[m.secs, m.secs.map((_, i) => m.startOf(i)), m.direction]];
  if (m.caps === "none") {
    const back = neg(m.direction);
    const rsecs = [...m.secs].reverse();
    let along = 0;
    const rstarts = rsecs.map((s) => {
      const p = add(m.far, scale(back, along));
      along += s.length;
      return p;
    });
    ways.push([rsecs, rstarts, back]);
  }
  const fits = (secs: readonly Section[], i: number): boolean => {
    let depth = 0;
    for (const s of secs.slice(i)) {
      if (depth >= main.length - DEPTH_TOL) break;
      if (s.radius > main.radius + RADIUS_TOL) return false;
      depth += s.length;
    }
    return true;
  };
  const out: Entry[] = [];
  for (const [pt, d] of starts)
    for (const [secs, mstarts, mdir] of ways)
      secs.forEach((s, i) => {
        if (Math.abs(main.radius - s.radius) <= RADIUS_TOL && accepts(main.shape, s.shape) && fits(secs, i))
          out.push([pt, d, mstarts[i] ?? m.base, mdir]);
      });
  return out;
}

/** A blind hole taking either free end of a bar longer than the hole is deep. */
function barEndEntries(f: Socket, m: Socket, ij: [number, number] | undefined): Entry[] {
  if (ij !== undefined || f.caps !== "one" || m.caps !== "none") return [];
  const first = m.secs[0];
  const last = m.secs[m.secs.length - 1];
  if (first === undefined || last === undefined) return [];
  for (let j = 0; j < f.secs.length; j++) {
    const fs = f.secs[j];
    if (fs === undefined) continue;
    const ends: [V3, V3, Section][] = [
      [m.base, m.direction, first],
      [m.far, neg(m.direction), last],
    ];
    const out: Entry[] = [];
    for (const [pt, d, ms] of ends)
      if (Math.abs(fs.radius - ms.radius) <= RADIUS_TOL && accepts(fs.shape, ms.shape))
        out.push([...anchor(f, j), pt, d]);
    if (out.length > 0) return out;
  }
  return [];
}

/** Ways a male enters a female. */
function entries(f: Socket, m: Socket): Entry[] {
  if (f.gender !== "F" || m.gender !== "M") return [];
  const out: Entry[] = [];
  const ij = match(f, m);
  if (ij !== undefined) out.push([...anchor(f, ij[0]), ...anchor(m, ij[1])]);
  return [...out, ...shaftEntries(f, m), ...barEndEntries(f, m, ij)];
}

function joined(a: Socket, b: Socket): boolean {
  const [f, m] = a.gender === "F" ? [a, b] : [b, a];
  return entries(f, m).some(([fp, fd, mp, md]) => norm(sub(fp, mp)) <= COINCIDE && dot(fd, md) > 0.999);
}

/** Every point where a connector may meet a partner: each section start, and the far end. */
function socketPoints(s: Socket): V3[] {
  return [...s.secs.map((_, i) => s.startOf(i)), s.far];
}

const cellKey = (x: number, y: number, z: number): string => `${x},${y},${z}`;

/** Hash grid of connector points for fast coincidence lookups. */
class SocketIndex {
  private readonly cells = new Map<string, Socket[]>();
  constructor(sockets: readonly Socket[]) {
    for (const s of sockets) {
      const keys = new Set(socketPoints(s).map((p) => cellKey(...cellOf(p))));
      for (const k of keys) {
        const list = this.cells.get(k);
        if (list) list.push(s);
        else this.cells.set(k, [s]);
      }
    }
  }
  near(s: Socket): Socket[] {
    const out = new Set<Socket>();
    for (const p of socketPoints(s)) {
      const [x, y, z] = cellOf(p);
      for (let dx = -1; dx <= 1; dx++)
        for (let dy = -1; dy <= 1; dy++)
          for (let dz = -1; dz <= 1; dz++)
            for (const o of this.cells.get(cellKey(x + dx, y + dy, z + dz)) ?? []) out.add(o);
    }
    return [...out];
  }
}
const cellOf = (p: V3): [number, number, number] => [roundHalfEven(p[0]), roundHalfEven(p[1]), roundHalfEven(p[2])];

function joins(unitSockets: readonly Socket[], index: SocketIndex): number {
  return unitSockets.filter((u) => index.near(u).some((m) => joined(u, m))).length;
}

/**
 * Sockets not already joined to another socket of the same model. A male open at both ends (an axle, a bar) stays
 * free: it carries more parts along its length.
 */
/** LDU round a part's reach that a connector it joins by must come within: its own connectors are inside the reach, and a stud more covers a twin placement whose connectors run the other way. */
const ONLY_MARGIN = 20;

/** Whether a connector's line comes within the box (its own box overlaps it). */
const reaches = (s: Socket, box: { readonly lo: V3; readonly hi: V3 }): boolean => {
  const far = s.far;
  return [0, 1, 2].every(
    (a) => Math.min(g(s.base, a), g(far, a)) <= g(box.hi, a) && Math.max(g(s.base, a), g(far, a)) >= g(box.lo, a),
  );
};

function freeSockets(sockets: readonly Socket[]): Socket[] {
  const index = new SocketIndex(sockets);
  return sockets.filter(
    (s) => (s.gender === "M" && s.caps === "none") || !index.near(s).some((o) => o !== s && joined(s, o)),
  );
}

// ---- part shapes: voxels, symmetry ------------------------------------------------------------------------------

interface PartData {
  readonly sockets: readonly Socket[];
  readonly gens: readonly Gen[];
  readonly fgrs: readonly Fgr[];
  readonly clips: readonly Clip[];
  /** Solid voxel centres, xyz flattened, part frame. */
  readonly voxels: Float64Array;
  readonly symmetries: readonly M3[];
}

/**
 * Points over each triangle's surface about 1 LDU apart, plus the vertices: the reader's samples exactly, from
 * numpy's generator with seed 0 (all the u values are drawn first, then all the v values).
 */
function surfaceSamples(tris: ArrayLike<number>): number[] {
  const n = Math.floor(tris.length / 9);
  const counts: number[] = [];
  for (let k = 0; k < n; k++) {
    const o = k * 9;
    const ab: V3 = [g(tris, o + 3) - g(tris, o), g(tris, o + 4) - g(tris, o + 1), g(tris, o + 5) - g(tris, o + 2)];
    const ac: V3 = [g(tris, o + 6) - g(tris, o), g(tris, o + 7) - g(tris, o + 1), g(tris, o + 8) - g(tris, o + 2)];
    const c = cross(ab, ac);
    const area = 0.5 * Math.sqrt(c[0] * c[0] + c[1] * c[1] + c[2] * c[2]);
    counts.push(Math.min(Math.max(Math.floor(area), 1), 2000));
  }
  const total = counts.reduce((a, b) => a + b, 0);
  const stream = seedZeroRandom(2 * total);
  const us = stream.subarray(0, total);
  const vs = stream.subarray(total);
  const out: number[] = [];
  let i = 0;
  counts.forEach((count, k) => {
    const o = k * 9;
    const a: V3 = [g(tris, o), g(tris, o + 1), g(tris, o + 2)];
    const ab: V3 = [g(tris, o + 3) - a[0], g(tris, o + 4) - a[1], g(tris, o + 5) - a[2]];
    const ac: V3 = [g(tris, o + 6) - a[0], g(tris, o + 7) - a[1], g(tris, o + 8) - a[2]];
    for (let j = 0; j < count; j++, i++) {
      let u = g(us, i);
      let v = g(vs, i);
      if (u + v > 1) {
        u = 1 - u;
        v = 1 - v;
      }
      out.push(a[0] + u * ab[0] + v * ac[0], a[1] + u * ab[1] + v * ac[1], a[2] + u * ab[2] + v * ac[2]);
    }
  });
  for (let k = 0; k < n * 9; k++) out.push(g(tris, k));
  return out;
}

/** Drops points inside stud-sized male sections (the reader's body cut). */
function cutStuds(pts: number[], sockets: readonly Socket[]): number[] {
  const keep = new Uint8Array(pts.length / 3).fill(1);
  for (const s of sockets) {
    if (s.gender !== "M") continue;
    s.secs.forEach((sec, i) => {
      if (sec.radius > CUT_RADIUS) return;
      const start = s.startOf(i);
      for (let k = 0; k < keep.length; k++) {
        if (!keep[k]) continue;
        const d: V3 = [
          (pts[k * 3] ?? 0) - start[0],
          (pts[k * 3 + 1] ?? 0) - start[1],
          (pts[k * 3 + 2] ?? 0) - start[2],
        ];
        const lx = dot(d, column(s.ori, 0));
        const ly = dot(d, column(s.ori, 1));
        const lz = dot(d, column(s.ori, 2));
        const along = -ly;
        if (along > -0.01 && along <= sec.length + 0.01 && Math.hypot(lx, lz) <= sec.radius + STUD_PAD) keep[k] = 0;
      }
    });
  }
  const out: number[] = [];
  keep.forEach((k, i) => {
    if (k) out.push(pts[i * 3] ?? 0, pts[i * 3 + 1] ?? 0, pts[i * 3 + 2] ?? 0);
  });
  return out;
}

/**
 * Solid voxel centres: a voxel is solid when its centre lies between the part's outermost surfaces along all three
 * axes (a visual hull from six directions), so recesses, sockets and hollow undersides stay empty. Cell boundaries
 * sit at odd coordinates so LDraw faces (on even ones) run through cell centres, and a centre on a face is outside.
 */
function voxelsOf(pts: number[]): Float64Array {
  const n = pts.length / 3;
  if (n === 0) return new Float64Array(0);
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let k = 0; k < n; k++)
    for (let a = 0; a < 3; a++) {
      const v = pts[k * 3 + a] ?? 0;
      if (v < (min[a] ?? 0)) min[a] = v;
      if (v > (max[a] ?? 0)) max[a] = v;
    }
  const lo = min.map((v) => Math.floor((v - VOXEL / 2) / VOXEL) * VOXEL + VOXEL / 2);
  const dims = max.map((v, a) => Math.max(Math.ceil((v - (lo[a] ?? 0)) / VOXEL), 1));
  const [dx = 1, dy = 1, dz = 1] = dims;
  const ijk = new Int32Array(n * 3);
  for (let k = 0; k < n; k++)
    for (let a = 0; a < 3; a++)
      ijk[k * 3 + a] = Math.min(Math.trunc(((pts[k * 3 + a] ?? 0) - (lo[a] ?? 0)) / VOXEL), (dims[a] ?? 1) - 1);
  const solid = new Uint8Array(dx * dy * dz).fill(1);
  const index = (i: number, j: number, k: number): number => (i * dy + j) * dz + k;
  for (let axis = 0; axis < 3; axis++) {
    const [o1, o2] = [0, 1, 2].filter((a) => a !== axis) as [number, number];
    const d1 = dims[o1] ?? 1;
    const d2 = dims[o2] ?? 1;
    const mn = new Float64Array(d1 * d2).fill(Infinity);
    const mx = new Float64Array(d1 * d2).fill(-Infinity);
    for (let k = 0; k < n; k++) {
      const c = (ijk[k * 3 + o1] ?? 0) * d2 + (ijk[k * 3 + o2] ?? 0);
      const v = pts[k * 3 + axis] ?? 0;
      if (v < (mn[c] ?? 0)) mn[c] = v;
      if (v > (mx[c] ?? 0)) mx[c] = v;
    }
    for (let i = 0; i < dx; i++)
      for (let j = 0; j < dy; j++)
        for (let k = 0; k < dz; k++) {
          const at = [i, j, k];
          const c = (at[o1] ?? 0) * d2 + (at[o2] ?? 0);
          const centre = (lo[axis] ?? 0) + ((at[axis] ?? 0) + 0.5) * VOXEL;
          if (!(centre > (mn[c] ?? 0) + FACE_EPS && centre < (mx[c] ?? 0) - FACE_EPS)) solid[index(i, j, k)] = 0;
        }
  }
  const out: number[] = [];
  for (let i = 0; i < dx; i++)
    for (let j = 0; j < dy; j++)
      for (let k = 0; k < dz; k++)
        if (solid[index(i, j, k)])
          out.push(
            (lo[0] ?? 0) + (i + 0.5) * VOXEL,
            (lo[1] ?? 0) + (j + 0.5) * VOXEL,
            (lo[2] ?? 0) + (k + 0.5) * VOXEL,
          );
  return Float64Array.from(out);
}

/** The square turns (of 24) that map the part's vertices onto themselves about the centre of its box. */
function symmetriesOf(tris: ArrayLike<number>): M3[] {
  const n = Math.floor(tris.length / 3);
  if (n === 0) return ROTATIONS;
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let k = 0; k < n; k++)
    for (let a = 0; a < 3; a++) {
      const v = tris[k * 3 + a] ?? 0;
      if (v < (min[a] ?? 0)) min[a] = v;
      if (v > (max[a] ?? 0)) max[a] = v;
    }
  const c = min.map((v, a) => (v + (max[a] ?? 0)) / 2);
  const base: V3[] = [];
  const seen = new Set<string>();
  for (let k = 0; k < n; k++) {
    const p: V3 = [0, 1, 2].map((a) => roundHalfEven(2 * ((tris[k * 3 + a] ?? 0) - (c[a] ?? 0))) + 0) as unknown as V3;
    const key = p.join(",");
    if (!seen.has(key)) {
      seen.add(key);
      base.push(p);
    }
  }
  return ROTATIONS.filter((r) => {
    const turned = new Set(
      base.map((p) =>
        apply(r, p)
          .map((v) => v + 0)
          .join(","),
      ),
    );
    let differ = 0;
    for (const k of turned) if (!seen.has(k)) differ++;
    for (const k of seen) if (!turned.has(k)) differ++;
    return differ <= SYMMETRY_DIFF * 2 * seen.size;
  });
}

// ---- occupancy --------------------------------------------------------------------------------------------------

const KEY_X = 1e10;
const KEY_Y = 1e5;

/** Sorted unique integer keys of the world voxels a placed part fills, on the grid shifted by `offset` LDU. */
function worldKeys(voxels: Float64Array, p: Pose, offset = 0): Float64Array {
  const out = new Float64Array(voxels.length / 3);
  const [r0, r1, r2, r3, r4, r5, r6, r7, r8] = p.r;
  const [t0, t1, t2] = p.t;
  for (let k = 0; k < out.length; k++) {
    const v0 = voxels[k * 3] ?? 0;
    const v1 = voxels[k * 3 + 1] ?? 0;
    const v2 = voxels[k * 3 + 2] ?? 0;
    const x = Math.floor((r0 * v0 + r1 * v1 + r2 * v2 + t0 + offset) / VOXEL) + 50000;
    const y = Math.floor((r3 * v0 + r4 * v1 + r5 * v2 + t1 + offset) / VOXEL) + 50000;
    const z = Math.floor((r6 * v0 + r7 * v1 + r8 * v2 + t2 + offset) / VOXEL) + 50000;
    out[k] = x * KEY_X + y * KEY_Y + z;
  }
  out.sort();
  let w = 0;
  for (let k = 0; k < out.length; k++) if (k === 0 || out[k] !== out[w - 1]) out[w++] = out[k] ?? 0;
  return out.slice(0, w);
}

function worldBounds(voxels: Float64Array, p: Pose): [V3, V3] {
  if (voxels.length === 0)
    return [
      [Infinity, Infinity, Infinity],
      [-Infinity, -Infinity, -Infinity],
    ];
  // apply then add, written out (the same arithmetic in the same order, without an array per voxel).
  const [r0, r1, r2, r3, r4, r5, r6, r7, r8] = p.r;
  const [t0, t1, t2] = p.t;
  let lx = Infinity;
  let ly = Infinity;
  let lz = Infinity;
  let hx = -Infinity;
  let hy = -Infinity;
  let hz = -Infinity;
  for (let k = 0; k < voxels.length / 3; k++) {
    const v0 = voxels[k * 3] ?? 0;
    const v1 = voxels[k * 3 + 1] ?? 0;
    const v2 = voxels[k * 3 + 2] ?? 0;
    const x = r0 * v0 + r1 * v1 + r2 * v2 + t0;
    const y = r3 * v0 + r4 * v1 + r5 * v2 + t1;
    const z = r6 * v0 + r7 * v1 + r8 * v2 + t2;
    lx = Math.min(lx, x);
    ly = Math.min(ly, y);
    lz = Math.min(lz, z);
    hx = Math.max(hx, x);
    hy = Math.max(hy, y);
    hz = Math.max(hz, z);
  }
  return [
    [lx - VOXEL, ly - VOXEL, lz - VOXEL],
    [hx + VOXEL, hy + VOXEL, hz + VOXEL],
  ];
}

const contains = (sorted: Float64Array, key: number): boolean => {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((sorted[mid] ?? 0) < key) lo = mid + 1;
    else hi = mid;
  }
  return lo < sorted.length && sorted[lo] === key;
};

/** The voxels a model fills, per part, for collision tests. */
class Occupancy {
  readonly keys: Float64Array[];
  readonly lo: V3[];
  readonly hi: V3[];
  /** Which parts fill each key, worked out the first time sharedCounts() needs it. */
  private owners: Map<number, number[]> | undefined;
  private readonly shifted = new Map<number, Float64Array>();
  private readonly fitter: Fitter;
  private readonly parts: readonly FitPart[];
  constructor(fitter: Fitter, parts: readonly FitPart[]) {
    this.fitter = fitter;
    this.parts = parts;
    this.keys = parts.map((p) => fitter.voxelKeys(p, false));
    const bounds = parts.map((p) => fitter.voxelBounds(p));
    this.lo = bounds.map((b) => b[0]);
    this.hi = bounds.map((b) => b[1]);
  }

  /** Per model part, how many of `keys` it also fills. */
  sharedCounts(keys: ArrayLike<number>): number[] {
    if (this.owners === undefined) {
      const owners = new Map<number, number[]>();
      this.keys.forEach((keys, i) => {
        for (const k of keys) {
          const list = owners.get(k);
          if (list) list.push(i);
          else owners.set(k, [i]);
        }
      });
      this.owners = owners;
    }
    const out = this.keys.map(() => 0);
    for (let i = 0; i < keys.length; i++)
      for (const o of this.owners.get(keys[i] ?? Number.NaN) ?? []) out[o] = (out[o] ?? 0) + 1;
    return out;
  }

  /** How many of `keys` (sorted, each once, as worldKeys gives them) model part `i` also fills: sharedCounts()[i]. */
  private sharedWith(keys: Float64Array, i: number): number {
    const mine = this.keys[i];
    if (mine === undefined) return 0;
    let a = 0;
    let b = 0;
    let n = 0;
    while (a < keys.length && b < mine.length) {
      const x = keys[a] ?? 0;
      const y = mine[b] ?? 0;
      if (x < y) a++;
      else if (y < x) b++;
      else {
        n++;
        a++;
        b++;
      }
    }
    return n;
  }

  collides(placed: readonly FitPart[]): boolean {
    for (const part of placed) {
      const voxels = this.fitter.data(part.ldraw).voxels;
      const [plo, phi] = worldBounds(voxels, part.pose);
      const near: number[] = [];
      this.lo.forEach((lo, i) => {
        const hi = this.hi[i] ?? lo;
        if ([0, 1, 2].every((a) => (lo[a] ?? 0) < g(phi, a) && (hi[a] ?? 0) > g(plo, a))) near.push(i);
      });
      if (near.length === 0) continue;
      const keys = worldKeys(voxels, part.pose);
      // LDraw shapes omit the small reliefs real parts fit together with, so a sliver of shared voxels is contact.
      // Only the parts near it can share a voxel with it (their boxes are padded by one), so only theirs are counted.
      const over = near.filter((i) => {
        const limit = Math.max(OVERLAP_MIN_VOXELS, OVERLAP_FRACTION * Math.min(keys.length, this.keys[i]?.length ?? 0));
        return this.sharedWith(keys, i) > limit;
      });
      if (over.length === 0) continue;
      // A 2-LDU grid can't be mirror-symmetric about the model's centre line, so a contact can count double on one
      // side; the same overlap on a grid shifted by half a voxel must agree before it counts.
      const mine = worldKeys(voxels, part.pose, VOXEL / 2);
      for (const i of over) {
        let other = this.shifted.get(i);
        if (other === undefined) {
          const p = this.parts[i];
          other = p ? this.fitter.voxelKeys(p, true) : new Float64Array(0);
          this.shifted.set(i, other);
        }
        const lim = Math.max(OVERLAP_MIN_VOXELS, OVERLAP_FRACTION * Math.min(mine.length, other.length));
        let count = 0;
        for (const k of mine) if (contains(other, k)) count++;
        if (count > lim) return true;
      }
    }
    return false;
  }
}

// ---- the search -------------------------------------------------------------------------------------------------

const transformed = (unit: readonly FitPart[], p: Pose): FitPart[] =>
  unit.map((u) => ({ ...u, pose: composePose(p, u.pose) }));

const poseBytes = (p: Pose): string =>
  [...p.r, ...p.t]
    .map((v) => (Object.is(roundTo(v, 6) - 0, -0) || (v < 0 && roundTo(v, 6) === 0) ? "-0" : roundTo(v, 6)))
    .join(",");

const without = <T>(list: readonly T[], i: number): T[] => [...list.slice(0, i), ...list.slice(i + 1)];

/** Finds legal placements. Keeps what it works out per part shape, so reuse one for a whole build. */
export class Fitter {
  private readonly cache = new Map<string, PartData>();
  private readonly lookup: FitLookup;
  constructor(lookup: FitLookup) {
    this.lookup = lookup;
  }

  data(ldraw: string): PartData {
    let d = this.cache.get(ldraw);
    if (d === undefined) {
      const shape = this.lookup(ldraw) ?? { connectors: [], triangles: [] };
      const sockets = socketsOf(shape.connectors);
      d = {
        sockets,
        gens: gensOf(shape.connectors),
        fgrs: fgrsOf(shape.connectors),
        clips: clipsOf(shape.connectors),
        voxels: voxelsOf(cutStuds(surfaceSamples(shape.triangles), sockets)),
        symmetries: symmetriesOf(shape.triangles),
      };
      this.cache.set(ldraw, d);
    }
    return d;
  }

  private sockets(unit: readonly FitPart[]): Socket[] {
    return unit.flatMap((p) => this.data(p.ldraw).sockets.map((s) => s.moved(p.pose)));
  }

  private owners(unit: readonly FitPart[]): number[] {
    return unit.flatMap((p, i) => this.data(p.ldraw).sockets.map(() => i));
  }

  /** Signature of the space a placed unit fills, so symmetric twins dedupe and poses that differ don't. */
  poseKey(unit: readonly FitPart[]): string {
    const keys = unit.map((part) => {
      const d = this.data(part.ldraw);
      const r = part.pose.r;
      const t = part.pose.t;
      const n = d.voxels.length / 3;
      const sum = [0, 0, 0];
      const lo = [Infinity, Infinity, Infinity];
      const hi = [-Infinity, -Infinity, -Infinity];
      if (n === 0) {
        for (let a = 0; a < 3; a++) {
          lo[a] = 0;
          hi[a] = 0;
        }
      } else {
        // apply then add, written out (the same arithmetic in the same order, without an array per voxel).
        const [r0, r1, r2, r3, r4, r5, r6, r7, r8] = r;
        const [t0, t1, t2] = t;
        const v = d.voxels;
        let sx = 0;
        let sy = 0;
        let sz = 0;
        let lx = Infinity;
        let ly = Infinity;
        let lz = Infinity;
        let hx = -Infinity;
        let hy = -Infinity;
        let hz = -Infinity;
        for (let k = 0; k < n; k++) {
          const v0 = v[k * 3] ?? 0;
          const v1 = v[k * 3 + 1] ?? 0;
          const v2 = v[k * 3 + 2] ?? 0;
          const x = r0 * v0 + r1 * v1 + r2 * v2 + t0;
          const y = r3 * v0 + r4 * v1 + r5 * v2 + t1;
          const z = r6 * v0 + r7 * v1 + r8 * v2 + t2;
          sx += x;
          sy += y;
          sz += z;
          lx = Math.min(lx, x);
          ly = Math.min(ly, y);
          lz = Math.min(lz, z);
          hx = Math.max(hx, x);
          hy = Math.max(hy, y);
          hz = Math.max(hz, z);
        }
        sum.splice(0, 3, sx, sy, sz);
        lo.splice(0, 3, lx, ly, lz);
        hi.splice(0, 3, hx, hy, hz);
      }
      const shape = [...sum.map((v) => v / Math.max(n, 1)), ...lo, ...hi].map((v) => roundHalfEven(v / 2) + 0);
      const studs = d.sockets
        .map((s) =>
          add(apply(r, s.base), t)
            .map((v) => roundHalfEven(v * 2) + 0)
            .join(","),
        )
        .sort();
      const orientation = d.symmetries
        .map((sym) => mul(r, sym).map((v) => roundTo(v, 3) + 0))
        .reduce<number[] | undefined>((best, o) => {
          if (best === undefined) return o;
          for (let i = 0; i < 9; i++)
            if ((o[i] ?? 0) !== (best[i] ?? 0)) return (o[i] ?? 0) < (best[i] ?? 0) ? o : best;
          return best;
        }, undefined);
      return `${part.ldraw}|${part.colour}|${shape.join(",")}|${studs.join(";")}|${(orientation ?? []).join(",")}`;
    });
    return keys.sort().join("#");
  }

  /** Legal placements of `unit` onto `model`, in the reader's order. */
  candidates(model: readonly FitPart[], unit: readonly FitPart[]): Candidate[] {
    const mSockets = this.sockets(model);
    const index = new SocketIndex(mSockets);
    const seen = new Set<string>();
    const out: Candidate[] = [];
    for (const c of this.socketPoses(model, unit, mSockets, index)) {
      if (seen.has(c.key)) continue;
      seen.add(c.key);
      out.push(c.candidate);
    }
    out.push(...this.hingeCandidates(model, unit, index, seen));
    for (const c of this.clipPoses(model, unit, index)) {
      if (seen.has(c.key)) continue;
      seen.add(c.key);
      out.push(c.candidate);
    }
    out.push(...this.genCandidates(model, unit, index, seen));
    return out;
  }

  private socketPoses(
    model: readonly FitPart[],
    unit: readonly FitPart[],
    mSockets: readonly Socket[],
    index: SocketIndex,
  ): { candidate: Candidate; key: string }[] {
    const owners = this.owners(model);
    const position = new Map(mSockets.map((s, i) => [s, i]));
    const uSockets = this.sockets(unit);
    const occupied = new Occupancy(this, model);
    const beside = new Map<number, Occupancy>();
    const seen = new Set<string>();
    const tried = new Set<string>();
    const out: { candidate: Candidate; key: string }[] = [];
    for (const ms of freeSockets(mSockets)) {
      if (this.only !== undefined && !reaches(ms, this.only)) continue;
      const owner = owners[position.get(ms) ?? 0] ?? 0;
      for (const us of uSockets) {
        const [f, mm] = ms.gender === "F" ? [ms, us] : [us, ms];
        const firstShaft = match(f, mm) !== undefined ? 1 : 0;
        entries(f, mm).forEach(([fp, fd, mp, md], e) => {
          // A shaft fills the hole (whose inside the voxel hull may fill in) and a collar seats in its countersink:
          // the hole's own part is left out of the collision test.
          const leftOut = e >= firstShaft ? owner : undefined;
          const [mPt, mDir, uPt, uDir] = ms === f ? [fp, fd, mp, md] : [mp, md, fp, fd];
          const same = dot(mDir, ms.direction) * dot(uDir, us.direction) > 0;
          const away = ms.gender === "M" ? ms.direction : neg(ms.direction);
          for (let k = 0; k < 4; k++) {
            const r = mul(mul(ms.ori, same ? rotY(k) : mul(FLIP, rotY(k))), transpose(us.ori));
            const pose: Pose = { r, t: sub(mPt, apply(r, uPt)) };
            const tkey = `${poseBytes(pose)}|${leftOut === undefined}`;
            if (tried.has(tkey)) continue;
            tried.add(tkey);
            let occ = occupied;
            if (leftOut !== undefined) {
              let b = beside.get(leftOut);
              if (b === undefined) {
                b = new Occupancy(this, without(model, leftOut));
                beside.set(leftOut, b);
              }
              occ = b;
            }
            const placed = transformed(unit, pose);
            const key = this.poseKey(placed);
            if (seen.has(key) || this.elsewhere(key)) continue;
            if (occ.collides(placed)) continue;
            const n = joins(this.sockets(placed), index);
            if (n) {
              seen.add(key);
              out.push({ candidate: { pose, joins: n, away }, key });
            }
          }
        });
      }
    }
    return out;
  }

  private genCandidates(
    model: readonly FitPart[],
    unit: readonly FitPart[],
    index: SocketIndex,
    seen: Set<string>,
  ): Candidate[] {
    const owned = model.flatMap((p, i) => this.data(p.ldraw).gens.map((g) => [i, movedGen(g, p.pose)] as const));
    const mGens = owned.map(([, g]) => g);
    const uGens = unit.flatMap((p) => this.data(p.ldraw).gens.map((g) => movedGen(g, p.pose)));
    if (mGens.length === 0 || uGens.length === 0) return [];
    const out: Candidate[] = [];
    for (const [owner, mg] of owned) {
      if (mGens.some((o) => o !== mg && genJoined(mg, o))) continue;
      // Parts joined this way interlock (a tyre's inner lip sits inside the rim), so the owner is left out.
      const others = new Occupancy(this, without(model, owner));
      for (const ug of uGens) {
        if (ug.group !== mg.group || ug.gender === mg.gender) continue;
        for (const k of genTurns(mg.group)) {
          const r = mul(mul(mg.ori, rotY(k)), transpose(ug.ori));
          const pose: Pose = { r, t: sub(mg.pos, apply(r, ug.pos)) };
          const placed = transformed(unit, pose);
          const key = this.poseKey(placed);
          if (seen.has(key) || this.elsewhere(key) || others.collides(placed)) continue;
          const placedGens = placed.flatMap((p) => this.data(p.ldraw).gens.map((g) => movedGen(g, p.pose)));
          const n =
            joins(this.sockets(placed), index) + placedGens.filter((g) => mGens.some((o) => genJoined(g, o))).length;
          seen.add(key);
          const axis = column(mg.ori, 1);
          out.push({ pose, joins: n, away: mg.gender === "M" ? axis : neg(axis) });
        }
      }
    }
    return out;
  }

  private fgrsOf(unit: readonly FitPart[]): [number, Fgr][] {
    return unit.flatMap((p, i) => this.data(p.ldraw).fgrs.map((f) => [i, movedFgr(f, p.pose)] as [number, Fgr]));
  }

  /** Collision with the part whose hinge or clip this is, ignoring the knuckle within a few LDU of the axis. */
  private hingeClash(own: Occupancy, placed: readonly FitPart[], f: Fgr): boolean {
    const reach = f.radius + 6;
    for (const part of placed) {
      const v = this.data(part.ldraw).voxels;
      if (v.length === 0) continue;
      const far: number[] = [];
      for (let k = 0; k < v.length / 3; k++) {
        const w = add(apply(part.pose.r, [v[k * 3] ?? 0, v[k * 3 + 1] ?? 0, v[k * 3 + 2] ?? 0]), part.pose.t);
        const off = sub(w, f.centre);
        if (norm(sub(off, scale(f.axis, dot(off, f.axis)))) > reach) far.push(...w);
      }
      const keys = worldKeys(Float64Array.from(far), IDENTITY_POSE);
      if (keys.length === 0) continue;
      const shared = own.sharedCounts(keys).reduce((a, b) => a + b, 0);
      if (shared > Math.max(OVERLAP_MIN_VOXELS, OVERLAP_FRACTION * Math.min(keys.length, own.keys[0]?.length ?? 0)))
        return true;
    }
    return false;
  }

  private hingeCandidates(
    model: readonly FitPart[],
    unit: readonly FitPart[],
    index: SocketIndex,
    seen: Set<string>,
  ): Candidate[] {
    const owned = this.fgrsOf(model);
    const uFgrs = this.fgrsOf(unit);
    if (owned.length === 0 || uFgrs.length === 0) return [];
    const mFgrs = owned.map(([, f]) => f);
    const out: Candidate[] = [];
    for (const [owner, mf] of owned) {
      if (mFgrs.some((o) => o !== mf && fgrJoined(mf, o))) continue;
      let others: Occupancy | undefined;
      let own: Occupancy | undefined;
      for (const [, uf] of uFgrs) {
        if (!fgrFit(mf, uf)) continue;
        for (const flip of [false, true]) {
          const base = align(uf.axis, flip ? neg(mf.axis) : mf.axis);
          for (let k = 0; k < HINGE_STEPS; k++) {
            const r = mul(axisAngle(mf.axis, (2 * Math.PI * k) / HINGE_STEPS), base);
            const pose: Pose = { r, t: sub(mf.centre, apply(r, uf.centre)) };
            const placed = transformed(unit, pose);
            const key = this.poseKey(placed);
            if (seen.has(key) || this.elsewhere(key)) continue;
            if (others === undefined || own === undefined) {
              others = new Occupancy(this, without(model, owner));
              const ownPart = model[owner];
              own = new Occupancy(this, ownPart ? [ownPart] : []);
            }
            if (others.collides(placed) || this.hingeClash(own, placed, mf)) continue;
            const n =
              joins(this.sockets(placed), index) +
              this.fgrsOf(placed).filter(([, f]) => mFgrs.some((o) => fgrJoined(f, o))).length;
            seen.add(key);
            out.push({ pose, joins: n, away: mf.axis });
          }
        }
      }
    }
    return out;
  }

  private clipsOf(unit: readonly FitPart[]): [number, Clip][] {
    return unit.flatMap((p, i) => this.data(p.ldraw).clips.map((c) => [i, movedClip(c, p.pose)] as [number, Clip]));
  }

  private barsOf(unit: readonly FitPart[]): [number, Bar][] {
    return unit.flatMap((p, i) =>
      barSegments(this.data(p.ldraw).sockets.map((s) => s.moved(p.pose))).map((b) => [i, b] as [number, Bar]),
    );
  }

  private clipJoins(placed: readonly FitPart[], bars: readonly Bar[], clips: readonly Clip[]): number {
    let n = 0;
    for (const [, c] of this.clipsOf(placed)) for (const b of bars) if (clipOnBar(c, b)) n++;
    for (const c of clips) for (const [, b] of this.barsOf(placed)) if (clipOnBar(c, b)) n++;
    return n;
  }

  /** A unit's clip on a model bar, or a unit's bar through a model clip: along the bar, either way, 8 angles. */
  private clipPoses(
    model: readonly FitPart[],
    unit: readonly FitPart[],
    index: SocketIndex,
  ): { candidate: Candidate; key: string }[] {
    const mClips = this.clipsOf(model);
    const mBars = this.barsOf(model);
    const pairs: [number, V3, V3, V3, V3, number][] = [];
    const along = (length: number, clip: number): number[] => {
      const out: number[] = [];
      const start = clip / 2;
      const count = Math.max(Math.ceil((length - clip / 2 + 0.01 - start) / CLIP_STEP), 0);
      for (let i = 0; i < count; i++) out.push(start + i * CLIP_STEP);
      return out;
    };
    for (const [owner, b] of mBars)
      for (const [, uc] of this.clipsOf(unit)) {
        if (Math.abs(uc.radius - b.radius) > RADIUS_TOL) continue;
        for (const t of along(b.length, uc.length))
          pairs.push([owner, add(b.start, scale(b.d, t)), b.d, uc.centre, uc.axis, b.radius]);
      }
    for (const [owner, mc] of mClips)
      for (const [, b] of this.barsOf(unit)) {
        if (Math.abs(mc.radius - b.radius) > RADIUS_TOL) continue;
        for (const t of along(b.length, mc.length))
          pairs.push([owner, mc.centre, mc.axis, add(b.start, scale(b.d, t)), b.d, b.radius]);
      }
    const bars = mBars.map(([, b]) => b);
    const clips = mClips.map(([, c]) => c);
    const occCache = new Map<number, [Occupancy, Occupancy]>();
    const seen = new Set<string>();
    const out: { candidate: Candidate; key: string }[] = [];
    for (const [owner, target, axis, localPt, localAxis, radius] of pairs) {
      const grip: Fgr = { gender: "M", seq: [], radius, group: "", centre: target, axis };
      for (const flip of [false, true]) {
        const base = align(localAxis, flip ? neg(axis) : axis);
        for (let k = 0; k < CLIP_TURNS; k++) {
          const r = mul(axisAngle(axis, (2 * Math.PI * k) / CLIP_TURNS), base);
          const pose: Pose = { r, t: sub(target, apply(r, localPt)) };
          let occ = occCache.get(owner);
          if (occ === undefined) {
            const ownPart = model[owner];
            occ = [new Occupancy(this, without(model, owner)), new Occupancy(this, ownPart ? [ownPart] : [])];
            occCache.set(owner, occ);
          }
          const placed = transformed(unit, pose);
          if (this.only !== undefined && this.elsewhere(this.poseKey(placed))) continue;
          if (occ[0].collides(placed) || this.hingeClash(occ[1], placed, grip)) continue;
          const key = this.poseKey(placed);
          if (seen.has(key)) continue;
          seen.add(key);
          const n = joins(this.sockets(placed), index) + this.clipJoins(placed, bars, clips);
          out.push({ candidate: { pose, joins: n, away: axis }, key });
        }
      }
    }
    return out;
  }

  private unitBounds(unit: readonly FitPart[]): [V3, V3] {
    const b = unit
      .map((p) => worldBounds(this.data(p.ldraw).voxels, p.pose))
      .filter(([lo]) => lo.every(Number.isFinite));
    if (b.length === 0)
      return [
        [0, 0, 0],
        [0, 0, 0],
      ];
    const lo = [0, 1, 2].map((a) => Math.min(...b.map(([l]) => l[a] ?? 0))) as unknown as V3;
    const hi = [0, 1, 2].map((a) => Math.max(...b.map(([, h]) => h[a] ?? 0))) as unknown as V3;
    return [lo, hi];
  }

  /**
   * Poses where `unit` sits against the model without connecting to it, as booklets sometimes place a part beside
   * others until a later part bridges them: one of 4 headings, level with the bottom of the model, on the half-stud
   * grid, face to face with a neighbour with an end lined up, not colliding. Only stud-built parts wait beside.
   */
  adjacent(model: readonly FitPart[], unit: readonly FitPart[], seen: Set<string> = new Set()): Candidate[] {
    const studLike = (s: Socket): boolean =>
      s.secs.some((x) => Math.abs(x.radius - 6) <= RADIUS_TOL && x.length <= 4 + DEPTH_TOL);
    if (model.length === 0 || !this.sockets(unit).some(studLike)) return [];
    const occ = new Occupancy(this, model);
    const index = new SocketIndex(this.sockets(model));
    const plo = occ.lo;
    const phi = occ.hi;
    const mlo = [0, 1, 2].map((a) => Math.min(...plo.map((v) => v[a] ?? 0)));
    const mhi = [0, 1, 2].map((a) => Math.max(...phi.map((v) => v[a] ?? 0)));
    const centre = mlo.map((v, a) => (v + (mhi[a] ?? 0)) / 2);
    const mod = (a: number, n: number): number => ((a % n) + n) % n;
    const range = (start: number, stop: number): number[] => {
      const out: number[] = [];
      const count = Math.max(Math.ceil((stop - start) / ADJ_PITCH), 0);
      for (let i = 0; i < count; i++) out.push(start + i * ADJ_PITCH);
      return out;
    };
    const out: Candidate[] = [];
    for (let k = 0; k < 4; k++) {
      const r = rotY(k);
      const turned = transformed(unit, { r, t: [0, 0, 0] });
      const [ulo, uhi] = this.unitBounds(turned);
      const size = sub(uhi, ulo);
      const sideFace = (ADJ_FACE_SHARE * (Math.min(size[0], size[2]) - 2 * VOXEL) * (size[1] - 2 * VOXEL)) / VOXEL ** 2;
      const y = roundTo((mhi[1] ?? 0) - uhi[1], 3);
      const ox = mod((mlo[0] ?? 0) - ulo[0], ADJ_PITCH);
      const oz = mod((mlo[2] ?? 0) - ulo[2], ADJ_PITCH);
      const xs = range(
        Math.floor(((mlo[0] ?? 0) - size[0] - ulo[0] - ox) / ADJ_PITCH) * ADJ_PITCH + ox,
        (mhi[0] ?? 0) - ulo[0] + ADJ_PITCH,
      );
      const zs = range(
        Math.floor(((mlo[2] ?? 0) - size[2] - ulo[2] - oz) / ADJ_PITCH) * ADJ_PITCH + oz,
        (mhi[2] ?? 0) - ulo[2] + ADJ_PITCH,
      );
      const tol = VOXEL / 2 + 0.5;
      for (const x of xs)
        for (const z of zs) {
          const t: V3 = [x, y, z];
          const lo = add(ulo, t);
          const hi = add(uhi, t);
          // Cheap pass on boxes: side-on against some model part, with one end lined up with that part's end.
          const near = plo.some((qlo, i) => {
            const qhi = phi[i] ?? qlo;
            const overlap = [0, 1, 2].map((a) => g(lo, a) < g(qhi, a) - tol && g(hi, a) > g(qlo, a) + tol);
            const touch = [0, 1, 2].map(
              (a) => Math.abs(g(lo, a) - g(qhi, a)) <= tol || Math.abs(g(hi, a) - g(qlo, a)) <= tol,
            );
            const ends = [0, 1, 2].map(
              (a) => Math.abs(g(lo, a) - g(qlo, a)) <= tol || Math.abs(g(hi, a) - g(qhi, a)) <= tol,
            );
            const sideX = touch[0] && overlap[1] && overlap[2] && ends[2];
            const sideZ = touch[2] && overlap[1] && overlap[0] && ends[0];
            return sideX || sideZ;
          });
          if (!near) continue;
          const pose: Pose = { r, t };
          const placed = transformed(unit, pose);
          const key = this.poseKey(placed);
          if (seen.has(key) || occ.collides(placed)) continue;
          if (joins(this.sockets(placed), index)) continue; // a connected pose: candidates() has it
          if (this.contact(occ, placed) < Math.max(ADJ_MIN_CONTACT, sideFace)) continue;
          seen.add(key);
          const [blo, bhi] = this.unitBounds(placed);
          const c: V3 = [(blo[0] + bhi[0]) / 2 - (centre[0] ?? 0), 0, (blo[2] + bhi[2]) / 2 - (centre[2] ?? 0)];
          out.push({ pose, joins: 0, away: scale(c, 1 / (norm(c) || 1)) });
        }
    }
    return out;
  }

  /** Voxels of `placed` face to face with the model: two voxels apart in x, y or z. */
  private contact(occ: Occupancy, placed: readonly FitPart[]): number {
    let total = 0;
    for (const part of placed) {
      const keys = worldKeys(this.data(part.ldraw).voxels, part.pose);
      for (const shift of [2 * KEY_X, -2 * KEY_X, 2 * KEY_Y, -2 * KEY_Y, 2, -2])
        total += occ.sharedCounts(keys.map((k) => k + shift)).reduce((a, b) => a + b, 0);
    }
    return total;
  }

  /** Whether placement knows the part at all. */
  knows(ldraw: string): boolean {
    return this.lookup(ldraw) !== undefined;
  }

  /** Where a part's connections are (where its cylinders and other connectors start), part frame, each place once. */
  grabPoints(ldraw: string): V3[] {
    const d = this.data(ldraw);
    const seen = new Set<string>();
    const out: V3[] = [];
    for (const p of [...d.sockets.map((s) => s.base), ...d.gens.map((gen) => gen.pos)]) {
      const key = p.map((v) => Math.round(v)).join(",");
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(p);
    }
    return out;
  }

  /** Whether two turns of a part leave it looking the same (one is the other turned by one of its symmetries). */
  sameWay(ldraw: string, a: M3, b: M3): boolean {
    return this.data(ldraw).symmetries.some((sym) => mul(a, sym).every((v, i) => Math.abs(v - (b[i] ?? 0)) < 1e-3));
  }

  /** A part's connectors, as the lookup gives them. */
  connectors(ldraw: string): readonly ConnectorSpec[] | undefined {
    return this.lookup(ldraw)?.connectors;
  }

  /**
   * The box a placed part fills (its voxels, padded by one) and reaches with its connectors, model frame, LDU. A part
   * that is all connector (an axle: its male sections are cut out of its body) still has a box.
   */
  bounds(part: FitPart): [V3, V3] {
    const [lo, hi] = worldBounds(this.data(part.ldraw).voxels, part.pose);
    const l = [...lo];
    const h = [...hi];
    for (const s of this.sockets([part]))
      for (const end of [s.base, s.far])
        for (let a = 0; a < 3; a++) {
          l[a] = Math.min(l[a] ?? 0, g(end, a));
          h[a] = Math.max(h[a] ?? 0, g(end, a));
        }
    return [l as unknown as V3, h as unknown as V3];
  }

  /**
   * A placed part's voxel keys (worldKeys, on the grid shifted by half a voxel if `shifted`), worked out once per part:
   * a model's parts are tested against again and again. Read only.
   */
  voxelKeys(part: FitPart, shifted: boolean): Float64Array {
    const cache = shifted ? this.shiftedKeyCache : this.keyCache;
    let keys = cache.get(part);
    if (keys === undefined) {
      keys = worldKeys(this.data(part.ldraw).voxels, part.pose, shifted ? VOXEL / 2 : 0);
      cache.set(part, keys);
    }
    return keys;
  }

  /** A placed part's voxel box (worldBounds), worked out once per part. Read only. */
  voxelBounds(part: FitPart): readonly [V3, V3] {
    let box = this.voxelBoxes.get(part);
    if (box === undefined) {
      box = worldBounds(this.data(part.ldraw).voxels, part.pose);
      this.voxelBoxes.set(part, box);
    }
    return box;
  }

  private readonly keyCache = new WeakMap<FitPart, Float64Array>();
  private readonly shiftedKeyCache = new WeakMap<FitPart, Float64Array>();
  private readonly voxelBoxes = new WeakMap<FitPart, readonly [V3, V3]>();

  /** bounds() of the model's parts as nearby() last saw them (a placed part's box doesn't change). */
  private readonly boxes = new WeakMap<FitPart, readonly [V3, V3]>();

  /** Whether a placed part goes through any of the model's parts near it. */
  collides(model: readonly FitPart[], part: FitPart): boolean {
    const [lo, hi] = this.bounds(part);
    return new Occupancy(this, this.nearby(model, lo, hi, 2 * VOXEL)).collides([part]);
  }

  /** Where a placed part's upright female cylinders open (their starts), model frame: what a stud below can go in. */
  openings(part: FitPart): V3[] {
    return this.sockets([part])
      .filter((s) => s.gender === "F" && Math.abs(s.direction[1]) > 0.999)
      .map((s) => s.base);
  }

  /**
   * The x and z a placed part's shape spans at heights from `top` down to `bottom` (LDU, -Y up), from the corners of
   * its triangles there: [minX, maxX, minZ, maxZ], or none if it has no shape there.
   */
  spanBetween(part: FitPart, top: number, bottom: number): [number, number, number, number] | undefined {
    const tris = this.lookup(part.ldraw)?.triangles ?? [];
    const { r, t } = part.pose;
    const span = [Infinity, -Infinity, Infinity, -Infinity];
    for (let i = 0; i + 2 < tris.length; i += 3) {
      const v: V3 = [g(tris, i), g(tris, i + 1), g(tris, i + 2)];
      const y = r[3] * v[0] + r[4] * v[1] + r[5] * v[2] + t[1];
      if (y < top || y > bottom) continue;
      const x = r[0] * v[0] + r[1] * v[1] + r[2] * v[2] + t[0];
      const z = r[6] * v[0] + r[7] * v[1] + r[8] * v[2] + t[2];
      span[0] = Math.min(span[0] ?? 0, x);
      span[1] = Math.max(span[1] ?? 0, x);
      span[2] = Math.min(span[2] ?? 0, z);
      span[3] = Math.max(span[3] ?? 0, z);
    }
    return (span[0] ?? Infinity) > (span[1] ?? -Infinity) ? undefined : (span as [number, number, number, number]);
  }

  /** The box a placed part's shape (its triangles) fills, model frame, LDU; none for a part with no shape. */
  shapeBounds(part: FitPart): [V3, V3] | undefined {
    const tris = this.lookup(part.ldraw)?.triangles ?? [];
    if (tris.length < 3) return undefined;
    const { r, t } = part.pose;
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i + 2 < tris.length; i += 3) {
      const v: V3 = [g(tris, i), g(tris, i + 1), g(tris, i + 2)];
      for (let a = 0; a < 3; a++) {
        const w = (r[a * 3] ?? 0) * v[0] + (r[a * 3 + 1] ?? 0) * v[1] + (r[a * 3 + 2] ?? 0) * v[2] + (t[a] ?? 0);
        lo[a] = Math.min(lo[a] ?? 0, w);
        hi[a] = Math.max(hi[a] ?? 0, w);
      }
    }
    return [lo as unknown as V3, hi as unknown as V3];
  }

  /** A placed part's lowest point (its largest y: -Y is up), from its shape, LDU. -Infinity for no shape. */
  lowest(part: FitPart): number {
    const tris = this.lookup(part.ldraw)?.triangles ?? [];
    const r = part.pose.r;
    let low = Number.NEGATIVE_INFINITY;
    for (let i = 0; i + 2 < tris.length; i += 3) {
      const y = r[3] * g(tris, i) + r[4] * g(tris, i + 1) + r[5] * g(tris, i + 2);
      if (y > low) low = y;
    }
    return low + part.pose.t[1];
  }

  /** The model's parts whose boxes come within `margin` LDU of the box lo..hi. */
  nearby(model: readonly FitPart[], lo: V3, hi: V3, margin: number): FitPart[] {
    return model.filter((p) => {
      let box = this.boxes.get(p);
      if (box === undefined) {
        box = this.bounds(p);
        this.boxes.set(p, box);
      }
      const [plo, phi] = box;
      return [0, 1, 2].every((a) => g(plo, a) <= g(hi, a) + margin && g(phi, a) >= g(lo, a) - margin);
    });
  }

  /**
   * Whether `part`, where it is, is one of its legal placements onto `model` (joined, not colliding). Only the parts
   * near it can touch or join it, so it is judged on those: the same answer as the whole model gives, much sooner.
   */
  fits(model: readonly FitPart[], part: FitPart): boolean {
    const [lo, hi] = this.bounds(part);
    const near = this.nearby(model, lo, hi, 2 * VOXEL);
    if (near.length === 0) return false;
    const unit: FitPart[] = [{ ...part, pose: IDENTITY_POSE }];
    const key = this.poseKey([part]);
    // Only this placement matters: the search skips the model's connectors it can't have joined by (ones nowhere near
    // where the part is) and doesn't test for collisions placements that fill other space. Every placement filling
    // this space is still tried, in the same order, so the answer is the whole search's.
    this.only = {
      key,
      lo: lo.map((v) => v - ONLY_MARGIN) as unknown as V3,
      hi: hi.map((v) => v + ONLY_MARGIN) as unknown as V3,
    };
    try {
      return this.candidates(near, unit).some((c) => c.joins > 0 && this.poseKey(transformed(unit, c.pose)) === key);
    } finally {
      this.only = undefined;
    }
  }

  /**
   * Whether `parts` (a piece), where they are, are one of the piece's legal placements onto `model`: as fits() asks of
   * one part, so a piece may go on where its search would put it (an axle's shaft in a hole, a bush in the hole's
   * countersink, a hinge round its pin) and nowhere it wouldn't.
   */
  fitsGroup(model: readonly FitPart[], parts: readonly FitPart[]): boolean {
    if (parts.length === 1) return this.fits(model, parts[0] as FitPart);
    const boxes = parts.map((p) => this.bounds(p));
    const lo = [0, 1, 2].map((a) => Math.min(...boxes.map((b) => g(b[0], a)))) as unknown as V3;
    const hi = [0, 1, 2].map((a) => Math.max(...boxes.map((b) => g(b[1], a)))) as unknown as V3;
    const near = this.nearby(model, lo, hi, 2 * VOXEL);
    if (near.length === 0) return false;
    const key = this.poseKey(parts);
    this.only = {
      key,
      lo: lo.map((v) => v - ONLY_MARGIN) as unknown as V3,
      hi: hi.map((v) => v + ONLY_MARGIN) as unknown as V3,
    };
    try {
      return this.candidates(near, parts).some((c) => c.joins > 0 && this.poseKey(transformed(parts, c.pose)) === key);
    } finally {
      this.only = undefined;
    }
  }

  /** While fits() asks about one placement: the space it fills (its key) and where it reaches. */
  private only: { readonly key: string; readonly lo: V3; readonly hi: V3 } | undefined;

  private elsewhere(key: string): boolean {
    return this.only !== undefined && key !== this.only.key;
  }

  /** Poses for the first part of a model: the 24 square orientations, symmetric ones deduped. */
  firstPoses(unit: readonly FitPart[]): Pose[] {
    const seen = new Set<string>();
    const out: Pose[] = [];
    for (const r of ROTATIONS) {
      const pose: Pose = { r, t: [0, 0, 0] };
      const key = this.poseKey(transformed(unit, pose));
      if (!seen.has(key)) {
        seen.add(key);
        out.push(pose);
      }
    }
    return out;
  }
}
