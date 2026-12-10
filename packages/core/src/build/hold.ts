// The part in hand on the Build screen, held as a person holds a brick: it stays the way they turned it
// (R turns it about the vertical, T tilts it, F turns it over) and goes where the pointer is, by the connection it
// is held by (Q and E move that along the part, so a long part can overhang). Placement judges that one way round
// only: of the places the part can go near the pointer, those turned the held way, with the held point on the face
// pointed at. It never turns the part another way or moves it somewhere else to make it fit.
import { composePose, type FitPart, type Fitter, type M3, type Pose, type V3 } from "./fit.ts";

export const UPRIGHT: M3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];

const mul = (a: M3, b: M3): M3 =>
  [0, 1, 2].flatMap((i) =>
    [0, 1, 2].map(
      (j) =>
        (a[i * 3] ?? 0) * (b[j] ?? 0) + (a[i * 3 + 1] ?? 0) * (b[3 + j] ?? 0) + (a[i * 3 + 2] ?? 0) * (b[6 + j] ?? 0),
    ),
  ) as unknown as M3;
const apply = (m: M3, v: V3): V3 => [
  m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
  m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
  m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
];
const clean = (m: M3): M3 => m.map((v) => Math.round(v) + 0) as unknown as M3;

// Quarter turns of the model (LDraw axes, -Y up), applied after the part's own turn.
const ABOUT_UP: M3 = [0, 0, 1, 0, 1, 0, -1, 0, 0];
const ABOUT_ACROSS: M3 = [1, 0, 0, 0, 0, -1, 0, 1, 0];

/** The held part a quarter turn about the vertical (R; back is the other way). */
export const turned = (r: M3, back = false): M3 =>
  clean(mul(back ? mul(ABOUT_UP, mul(ABOUT_UP, ABOUT_UP)) : ABOUT_UP, r));
/** The held part tipped a quarter turn about the left-right axis (T; back is the other way). */
export const tilted = (r: M3, back = false): M3 =>
  clean(mul(back ? mul(ABOUT_ACROSS, mul(ABOUT_ACROSS, ABOUT_ACROSS)) : ABOUT_ACROSS, r));
/** The held part turned over (F). */
export const flipped = (r: M3): M3 => clean(mul(mul(ABOUT_ACROSS, ABOUT_ACROSS), r));

/** What the pointer is on: a point on a face of the model or the mat, and the face's outward normal (LDraw). */
export interface Aim {
  readonly point: V3;
  readonly normal: V3;
}

/** The part in hand: which part, the way it's held, and the connection it's held by (part frame), if one's chosen. */
export interface Held {
  readonly ldraw: string;
  readonly colour: number;
  readonly r: M3;
  readonly grab?: V3;
}

const ON_FACE = 6; // LDU: a part's side this near the face pointed at is on it (a stud's height, and a little)
const REACH = 16; // LDU: the held point this near the pointer is under it (the stud grid is 20 apart)
const TAKES_IN = 2; // LDU: a place whose box comes this near the point pointed at takes it in
const FLAT = 0.95; // a face whose normal is this near an axis is flat; less, it's round (a pin, an axle, a wheel)
const WRAPS = 4; // LDU: a part goes on this far past a flat face pointed at, both ways, to wrap round it

/** The face's normal snapped to the nearest axis, so a sloped face counts as the way it mostly faces. */
const axisOf = (n: V3): V3 => {
  const [x, y, z] = [Math.abs(n[0]), Math.abs(n[1]), Math.abs(n[2])];
  const k = x >= y && x >= z ? 0 : y >= z ? 1 : 2;
  return [0, 1, 2].map((i) => (i === k ? Math.sign(n[k] ?? 1) || 1 : 0)) as unknown as V3;
};
/** A point's two coordinates across a face with this (axis) normal. */
const across = (p: V3, n: V3): [number, number] =>
  n[0] !== 0 ? [p[1], p[2]] : n[1] !== 0 ? [p[0], p[2]] : [p[0], p[1]];

/**
 * The points the held part can be held by, facing a face with this normal: its connections turned the held way, seen
 * across the face (each place once), a row at a time along the part's length. None for a part without connections (it's held by its middle).
 */
export function grabsFacing(fitter: Fitter, held: Pick<Held, "ldraw" | "r">, normal: V3): V3[] {
  const n = axisOf(normal);
  const seen = new Set<string>();
  const out: { p: V3; k: [number, number] }[] = [];
  for (const g of fitter.grabPoints(held.ldraw)) {
    const k = across(apply(held.r, g), n).map((v) => Math.round(v)) as [number, number];
    const key = k.join(",");
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ p: g, k });
  }
  // Along the part's length first, a row at a time, so E and Q walk the held point along it.
  const spread = (i: 0 | 1): number => Math.max(...out.map((o) => o.k[i])) - Math.min(...out.map((o) => o.k[i]));
  const [row, along] = spread(0) >= spread(1) ? ([1, 0] as const) : ([0, 1] as const);
  return out.sort((a, b) => a.k[row] - b.k[row] || a.k[along] - b.k[along]).map((o) => o.p);
}

/** The middle of a part, part frame: where it's held until Q or E picks a connection. */
const middleOf = (fitter: Fitter, held: Pick<Held, "ldraw" | "colour">): V3 => {
  const [lo, hi] = fitter.bounds({ ldraw: held.ldraw, colour: held.colour, pose: { r: UPRIGHT, t: [0, 0, 0] } });
  return [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2];
};

/** The held point, part frame: the connection chosen (if it faces this face), else the part's middle. */
export function grabOf(fitter: Fitter, held: Held, normal: V3): V3 {
  if (held.grab === undefined) return middleOf(fitter, held);
  const n = axisOf(normal);
  const want = across(apply(held.r, held.grab), n);
  const same = grabsFacing(fitter, held, normal).find((g) => {
    const k = across(apply(held.r, g), n);
    return Math.abs(k[0] - want[0]) < 1 && Math.abs(k[1] - want[1]) < 1;
  });
  return same ?? middleOf(fitter, held);
}

/**
 * The next (or, back, the previous) point to hold the part by (E and Q): its middle, then each of its connections
 * across the face, in reading order. "middle" for its middle.
 */
export function nextGrab(fitter: Fitter, held: Held, normal: V3, back = false): V3 | "middle" {
  const grabs = grabsFacing(fitter, held, normal);
  if (grabs.length === 0) return "middle";
  const now = held.grab === undefined ? -1 : grabs.indexOf(grabOf(fitter, held, normal));
  const all = grabs.length + 1; // the middle is -1
  const i = ((now + 1 + (back ? all - 1 : 1)) % all) - 1;
  return grabs[i] ?? "middle";
}

/**
 * How far a placed part's side facing away from the normal is from the face (0: it sits on the face), by its shape
 * (its box reaches as far as its connectors, which an axle's or a pin's run past its plastic).
 */
function offFace(fitter: Fitter, part: FitPart, aim: Aim, n: V3): number {
  const [lo, hi] = fitter.shapeBounds(part) ?? fitter.bounds(part);
  const k = n[0] !== 0 ? 0 : n[1] !== 0 ? 1 : 2;
  // The part's nearest extent along the normal: its back side, against the face.
  const back = (n[k] ?? 0) > 0 ? (lo[k] ?? 0) : (hi[k] ?? 0);
  return Math.abs(back - (aim.point[k] ?? 0));
}

/**
 * Where the held part goes, of the places it can go near the pointer (`places`, as placement found them): turned the
 * held way, on the face pointed at, with the held point the nearest the pointer and under it. None if it can't go
 * there that way round.
 */
export function placeHeld(fitter: Fitter, held: Held, places: readonly Pose[], aim: Aim): Pose | undefined {
  const n = axisOf(aim.normal);
  const grab = grabOf(fitter, held, aim.normal);
  const at = across(aim.point, n);
  let best: Pose | undefined;
  let bestD = REACH;
  for (const pose of places) {
    if (!fitter.sameWay(held.ldraw, pose.r, held.r)) continue;
    // A symmetric part found turned another way that looks the same is held the held way, where that puts it.
    const r = held.r;
    const part: FitPart = { ldraw: held.ldraw, colour: held.colour, pose };
    if (offFace(fitter, part, aim, n) > ON_FACE) continue;
    const [lo, hi] = fitter.bounds(part);
    const centre: V3 = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2];
    const [hlo, hhi] = fitter.bounds({ ...part, pose: { r, t: [0, 0, 0] } });
    const hcentre: V3 = [(hlo[0] + hhi[0]) / 2, (hlo[1] + hhi[1]) / 2, (hlo[2] + hhi[2]) / 2];
    const t: V3 = [centre[0] - hcentre[0], centre[1] - hcentre[1], centre[2] - hcentre[2]];
    const g = apply(r, grab);
    const k = across([g[0] + t[0], g[1] + t[1], g[2] + t[2]], n);
    const d = Math.hypot(k[0] - at[0], k[1] - at[1]);
    if (d < bestD) {
      bestD = d;
      best = { r, t };
    }
  }
  const flat = Math.max(Math.abs(aim.normal[0]), Math.abs(aim.normal[1]), Math.abs(aim.normal[2])) >= FLAT;
  // On a flat face it goes round the point only if it wraps right round it: a wheel over a pin's flat end.
  return best ?? around(fitter, held, places, aim, flat ? n : undefined);
}

/**
 * Where the held part goes round a round thing pointed at, as it can't sit on its face (a wheel on a pin, a clip on a
 * bar, a part on an axle): the held-way place whose shape takes in the point pointed at, nearest by its middle. With
 * `wraps` (a flat face's axis), only a place that goes on past the point both ways along it, so it wraps round what
 * is pointed at (a wheel over a pin's flat end) rather than sitting beside it.
 */
function around(fitter: Fitter, held: Held, places: readonly Pose[], aim: Aim, wraps?: V3): Pose | undefined {
  const k = wraps === undefined ? undefined : wraps[0] !== 0 ? 0 : wraps[1] !== 0 ? 1 : 2;
  let best: Pose | undefined;
  let bestD = Number.POSITIVE_INFINITY;
  for (const pose of places) {
    if (!fitter.sameWay(held.ldraw, pose.r, held.r)) continue;
    const [lo, hi] = fitter.bounds({ ldraw: held.ldraw, colour: held.colour, pose });
    if (
      ![0, 1, 2].every(
        (a) => (lo[a] ?? 0) - TAKES_IN <= (aim.point[a] ?? 0) && (aim.point[a] ?? 0) <= (hi[a] ?? 0) + TAKES_IN,
      )
    ) {
      continue;
    }
    if (
      k !== undefined &&
      !((lo[k] ?? 0) + WRAPS <= (aim.point[k] ?? 0) && (aim.point[k] ?? 0) <= (hi[k] ?? 0) - WRAPS)
    )
      continue;
    const d = Math.hypot(...[0, 1, 2].map((a) => ((lo[a] ?? 0) + (hi[a] ?? 0)) / 2 - (aim.point[a] ?? 0)));
    if (d >= bestD) continue;
    // Held the held way: a symmetric twin is moved to where it fills the same space.
    const [hlo, hhi] = fitter.bounds({ ldraw: held.ldraw, colour: held.colour, pose: { r: held.r, t: [0, 0, 0] } });
    bestD = d;
    best = {
      r: held.r,
      t: [0, 1, 2].map((a) => ((lo[a] ?? 0) + (hi[a] ?? 0)) / 2 - ((hlo[a] ?? 0) + (hhi[a] ?? 0)) / 2) as unknown as V3,
    };
  }
  return best;
}

/**
 * Where the held part would be, held at the pointer the held way, when it can't go there: the held point over the
 * point pointed at (on the stud grid), its back side on the face. For showing it red.
 */
export function heldAt(fitter: Fitter, held: Held, aim: Aim): Pose {
  const n = axisOf(aim.normal);
  const grab = apply(held.r, grabOf(fitter, held, aim.normal));
  const k = n[0] !== 0 ? 0 : n[1] !== 0 ? 1 : 2;
  const snap = (v: number): number => Math.round(v / 10) * 10;
  const t = [0, 1, 2].map((a) => (a === k ? 0 : snap(aim.point[a] ?? 0) - (grab[a] ?? 0))) as unknown as V3;
  const [lo, hi] = fitter.bounds({ ldraw: held.ldraw, colour: held.colour, pose: { r: held.r, t } });
  const back = (n[k] ?? 0) > 0 ? (lo[k] ?? 0) : (hi[k] ?? 0);
  const out = [...t];
  out[k] = (aim.point[k] ?? 0) - back;
  return { r: held.r, t: out as unknown as V3 };
}

/** Why the held part can't go where it is: what it bumps into (`name` says which part that is), or no join. */
export function whyNotHeld(
  fitter: Fitter,
  model: readonly FitPart[],
  part: FitPart,
  name: (part: FitPart) => string,
  otherWays: boolean,
): string {
  const [lo, hi] = fitter.bounds(part);
  const bumped = fitter.nearby(model, lo, hi, 2).find((p) => fitter.collides([p], part));
  if (bumped !== undefined) return `it bumps into the ${name(bumped)}`;
  if (fitter.lowest(part) > 0.5) return "it would go into the mat";
  return otherWays ? "it doesn't fit this way round: R turns it, T tilts it" : "there's nothing for it to join there";
}

/**
 * A piece in hand (several parts built apart, picked up whole): its parts in the piece's own frame, and the way it's
 * held, turned as a single part is (R, T, F).
 */
export interface HeldGroup {
  readonly parts: readonly FitPart[];
  readonly r: M3;
}

/** The parts of a piece put at `pose`. */
export const groupAt = (parts: readonly FitPart[], pose: Pose): FitPart[] =>
  parts.map((p) => ({ ...p, pose: composePose(pose, p.pose) }));

/** The box the parts fill together (as bounds() has one part's). */
export function boxOf(fitter: Fitter, parts: readonly FitPart[]): [V3, V3] {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const p of parts) {
    const [l, h] = fitter.bounds(p);
    for (let a = 0; a < 3; a++) {
      lo[a] = Math.min(lo[a] ?? 0, l[a] ?? 0);
      hi[a] = Math.max(hi[a] ?? 0, h[a] ?? 0);
    }
  }
  return [lo as unknown as V3, hi as unknown as V3];
}

const middle = ([lo, hi]: readonly [V3, V3]): V3 => [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2];
const PIECE_REACH = 10; // LDU: the pointer this far past a piece's side is still over it

/**
 * Where the piece in hand goes, of the places it can go near the pointer (`places`, poses of its parts as `parts`
 * has them): turned the held way (or a way that fills the same space). Best, one with its side on the face pointed
 * at and the pointer over it, its middle nearest the pointer; else, given the line of sight (`ray`), one the pointer
 * is over as the person sees it, its middle nearest that line (a piece that hangs over the mat, or goes on by a side);
 * else one whose box takes in the point pointed at, its middle nearest it. None if it can't go there that way round.
 */
export function placeGroup(
  fitter: Fitter,
  held: HeldGroup,
  places: readonly Pose[],
  aim: Aim,
  ray?: { readonly origin: V3; readonly dir: V3 },
): Pose | undefined {
  const n = axisOf(aim.normal);
  const k = n[0] !== 0 ? 0 : n[1] !== 0 ? 1 : 2;
  const at = across(aim.point, n);
  const heldMiddle = middle(boxOf(fitter, groupAt(held.parts, { r: held.r, t: [0, 0, 0] })));
  let onFace: { pose: Pose; d: number } | undefined;
  let takesIn: { pose: Pose; d: number } | undefined;
  let seen: { pose: Pose; d: number } | undefined;
  for (const pose of places) {
    const placed = groupAt(held.parts, pose);
    const box = boxOf(fitter, placed);
    const [lo, hi] = box;
    const c = middle(box);
    if (ray !== undefined && throughBox(ray, lo, hi)) {
      // Under the pointer, as the person sees it: the place whose middle is nearest the line they look along.
      const t: V3 = [c[0] - heldMiddle[0], c[1] - heldMiddle[1], c[2] - heldMiddle[2]];
      if (heldWay(fitter, held, placed, pose, t)) {
        const d = offRay(ray, c);
        if (seen === undefined || d < seen.d) seen = { pose: { r: held.r, t }, d };
      }
    }
    // Near the point pointed at at all: the piece's box takes it in (a piece goes on in many ways, not only flat on
    // a face).
    if (
      ![0, 1, 2].every(
        (a) => (lo[a] ?? 0) - TAKES_IN <= (aim.point[a] ?? 0) && (aim.point[a] ?? 0) <= (hi[a] ?? 0) + TAKES_IN,
      )
    ) {
      continue;
    }
    const t: V3 = [c[0] - heldMiddle[0], c[1] - heldMiddle[1], c[2] - heldMiddle[2]];
    if (!heldWay(fitter, held, placed, pose, t)) continue;
    // Best: its side against the face pointed at, the pointer over it, its middle nearest the pointer across the face.
    const back = (n[k] ?? 0) > 0 ? (lo[k] ?? 0) : (hi[k] ?? 0);
    const [l0, l1] = across(lo, n);
    const [h0, h1] = across(hi, n);
    const over =
      at[0] >= l0 - PIECE_REACH && at[0] <= h0 + PIECE_REACH && at[1] >= l1 - PIECE_REACH && at[1] <= h1 + PIECE_REACH;
    if (Math.abs(back - (aim.point[k] ?? 0)) <= ON_FACE && over) {
      const mc = across(c, n);
      const d = Math.hypot(mc[0] - at[0], mc[1] - at[1]);
      if (onFace === undefined || d < onFace.d) onFace = { pose: { r: held.r, t }, d };
      continue;
    }
    // Else: the place whose middle is nearest the point.
    const d = Math.hypot(c[0] - aim.point[0], c[1] - aim.point[1], c[2] - aim.point[2]);
    if (takesIn === undefined || d < takesIn.d) takesIn = { pose: { r: held.r, t }, d };
  }
  return (onFace ?? seen ?? takesIn)?.pose;
}

/** Whether a place of the piece is held the held way: turned so, or turned another way that fills the same space. */
const heldWay = (fitter: Fitter, held: HeldGroup, placed: readonly FitPart[], pose: Pose, t: V3): boolean =>
  pose.r.every((v, i) => Math.abs(v - (held.r[i] ?? 0)) < 1e-3) ||
  fitter.poseKey(placed) === fitter.poseKey(groupAt(held.parts, { r: held.r, t }));

/** Whether a line of sight passes through a box (LDraw). */
function throughBox(ray: { readonly origin: V3; readonly dir: V3 }, lo: V3, hi: V3): boolean {
  let enter = Number.NEGATIVE_INFINITY;
  let leave = Number.POSITIVE_INFINITY;
  for (let a = 0; a < 3; a++) {
    const o = ray.origin[a] ?? 0;
    const d = ray.dir[a] ?? 0;
    const min = (lo[a] ?? 0) - TAKES_IN;
    const max = (hi[a] ?? 0) + TAKES_IN;
    if (Math.abs(d) < 1e-9) {
      if (o < min || o > max) return false;
      continue;
    }
    const t0 = (min - o) / d;
    const t1 = (max - o) / d;
    enter = Math.max(enter, Math.min(t0, t1));
    leave = Math.min(leave, Math.max(t0, t1));
  }
  return enter <= leave && leave >= 0;
}

/** How far a point is from a line of sight. */
function offRay(ray: { readonly origin: V3; readonly dir: V3 }, p: V3): number {
  const v: V3 = [p[0] - ray.origin[0], p[1] - ray.origin[1], p[2] - ray.origin[2]];
  const len = Math.hypot(ray.dir[0], ray.dir[1], ray.dir[2]) || 1;
  const u: V3 = [ray.dir[0] / len, ray.dir[1] / len, ray.dir[2] / len];
  const along = v[0] * u[0] + v[1] * u[1] + v[2] * u[2];
  return Math.hypot(v[0] - u[0] * along, v[1] - u[1] * along, v[2] - u[2] * along);
}

/** Where the piece in hand would be, held at the pointer, when it can't go there: its middle over the point, its side on the face. */
export function groupHeldAt(fitter: Fitter, held: HeldGroup, aim: Aim): Pose {
  const n = axisOf(aim.normal);
  const k = n[0] !== 0 ? 0 : n[1] !== 0 ? 1 : 2;
  const c = middle(boxOf(fitter, groupAt(held.parts, { r: held.r, t: [0, 0, 0] })));
  const snap = (v: number): number => Math.round(v / 10) * 10;
  const t = [0, 1, 2].map((a) => (a === k ? 0 : snap(aim.point[a] ?? 0) - (c[a] ?? 0))) as unknown as V3;
  const [lo, hi] = boxOf(fitter, groupAt(held.parts, { r: held.r, t }));
  const back = (n[k] ?? 0) > 0 ? (lo[k] ?? 0) : (hi[k] ?? 0);
  const out = [...t];
  out[k] = (aim.point[k] ?? 0) - back;
  return { r: held.r, t: out as unknown as V3 };
}
