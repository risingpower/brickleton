// The building mat: a baseplate the model stands on. Its studs are connectors like any part's, so a part
// put down on the mat lands on the stud grid, beside the model as well as on it, and nothing goes through the mat. A
// part with no way onto studs (a vehicle base, with wheel holders underneath) rests on top of them instead, as it
// would on a real baseplate, as does a part turned a way it can't go onto them (a brick on its side).
// The mat is cut into tiles, each a made-up part of studs only (no body: nothing is built under it), so placement
// searches only the few tiles near the pointer. The mat's top is at y = 0 (LDraw, -Y up); its studs are centred on
// odd multiples of 10 LDU, as a baseplate of an even number of studs centred on the origin has them.
import type { ConnectorSpec } from "../assembly/connections.ts";
import type { FitLookup, FitPart, FitShape, Fitter, M3, V3 } from "./fit.ts";

/** The mat's size in studs, each way (the Build screen draws it this size). */
export const BUILD_MAT_STUDS = 48;
/** The made-up part one tile of the mat is. */
export const GROUND = "brickleton:mat-tile";

const PITCH = 20; // LDU per stud
const STUD_RADIUS = 6;
const STUD_HEIGHT = 4;
const SLACK = 1; // LDU: a part's edge may come this close over a stud's side, as real parts' walls are thin
const IN_SOCKET = 0.6; // LDU: a stud this close to a female cylinder's axis is in it
const TILE_STUDS = 4;
const TILE = TILE_STUDS * PITCH;
const HALF_MAT = (BUILD_MAT_STUDS * PITCH) / 2;
const I3: M3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];

const stud = (x: number, z: number): ConnectorSpec => ({
  kind: "cyl",
  gender: "M",
  caps: "one",
  secs: "R 6 4",
  pos: [x, 0, z],
  ori: I3,
});

const TILE_SHAPE: FitShape = {
  connectors: Array.from({ length: TILE_STUDS * TILE_STUDS }, (_, i) =>
    stud(
      ((i % TILE_STUDS) - (TILE_STUDS - 1) / 2) * PITCH,
      (Math.floor(i / TILE_STUDS) - (TILE_STUDS - 1) / 2) * PITCH,
    ),
  ),
  triangles: [],
};

/** A part lookup that also knows the mat's tiles. */
export const withGround =
  (lookup: FitLookup): FitLookup =>
  (ldraw) =>
    ldraw === GROUND ? TILE_SHAPE : lookup(ldraw);

/** The mat's tiles that come within `margin` LDU of the box lo..hi (only x and z matter: the mat is flat). */
export function groundNear(lo: V3, hi: V3, margin: number): FitPart[] {
  const tiles: FitPart[] = [];
  const first = (v: number): number => Math.max(0, Math.floor((v + HALF_MAT) / TILE));
  const last = (v: number): number => Math.min(BUILD_MAT_STUDS / TILE_STUDS - 1, Math.floor((v + HALF_MAT) / TILE));
  for (let i = first(lo[0] - margin); i <= last(hi[0] + margin); i++) {
    for (let k = first(lo[2] - margin); k <= last(hi[2] + margin); k++) {
      const centre = (n: number): number => -HALF_MAT + (n + 0.5) * TILE;
      tiles.push({ ldraw: GROUND, colour: 0, pose: { r: I3, t: [centre(i), 0, centre(k)] } });
    }
  }
  return tiles;
}

const BELOW = 0.5; // LDU a part may reach below the mat's top (or the studs' tops) and still stand on it
/** The height of the mat's stud tops (LDU, -Y up): where a part that can't go on studs rests. */
export const STUD_TOPS = -STUD_HEIGHT;

/**
 * Whether a placed part keeps clear of the mat's studs: every stud under its shape (in the stud's height above the
 * mat) goes into one of its female cylinders. A part off the grid would stand on studs' sides or through them, as a
 * 1x2 brick can join one stud by its middle but can't stand that way on a baseplate.
 */
export function clearOfStuds(fitter: Fitter, part: FitPart): boolean {
  const span = fitter.spanBetween(part, -STUD_HEIGHT + SLACK, 0 + SLACK);
  if (span === undefined) return true;
  const [x0, x1, z0, z1] = span;
  const reach = STUD_RADIUS - SLACK;
  const openings = fitter.openings(part).filter((o) => Math.abs(o[1]) <= SLACK);
  const first = (v: number): number => Math.ceil((v - PITCH / 2) / PITCH) * PITCH + PITCH / 2;
  for (let x = first(Math.max(x0 - reach, -HALF_MAT)); x <= Math.min(x1 + reach, HALF_MAT); x += PITCH) {
    for (let z = first(Math.max(z0 - reach, -HALF_MAT)); z <= Math.min(z1 + reach, HALF_MAT); z += PITCH) {
      if (!openings.some((o) => Math.hypot(o[0] - x, o[2] - z) <= IN_SOCKET)) return false;
    }
  }
  return true;
}

/**
 * How a placement meets the mat, joined to the model (`onModel`) or not: how far the model must be lifted to stand on
 * it (0 if it stays), or why it can't go there. Nothing goes into the mat or its studs. A part joined under the model
 * lifts the model to stand it on the mat, or on the studs' tops where it would stand across them. A part off the model
 * stands on the studs (clear of the rest) or not at all.
 */
export function onTheMat(fitter: Fitter, placed: FitPart, onModel: boolean): number | string {
  const low = fitter.lowest(placed);
  if (low <= STUD_TOPS + BELOW) return 0; // above the studs: nothing there to meet
  if (low <= BELOW && clearOfStuds(fitter, placed)) return 0;
  if (!onModel) return low <= BELOW ? ACROSS : "it can't go into the mat: put it on the mat's studs or on the model";
  const toMat = Math.max(0, low);
  const { r, t } = placed.pose;
  return toMat > BELOW && clearOfStuds(fitter, { ...placed, pose: { r, t: [t[0], t[1] - toMat, t[2]] } })
    ? toMat
    : low - STUD_TOPS;
}
const ACROSS = "it can't stand there: it would sit across the mat's studs";

const joinable = new WeakMap<Fitter, Map<string, readonly M3[]>>();
/** The turns a part stands on the mat's studs in (tried on one tile of them, clear of the others). */
function matTurns(fitter: Fitter, ldraw: string): readonly M3[] {
  let known = joinable.get(fitter);
  if (known === undefined) {
    known = new Map();
    joinable.set(fitter, known);
  }
  let turns = known.get(ldraw);
  if (turns === undefined) {
    const tile: FitPart = { ldraw: GROUND, colour: 0, pose: { r: I3, t: [0, 0, 0] } };
    const unit: FitPart = { ldraw, colour: 0, pose: { r: I3, t: [0, 0, 0] } };
    turns = fitter
      .candidates([tile], [unit])
      .filter((c) => c.joins > 0 && onTheMat(fitter, { ...unit, pose: c.pose }, false) === 0)
      .map((c) => c.pose.r);
    known.set(ldraw, turns);
  }
  return turns;
}

/**
 * Whether a part has any way to stand on the mat's studs, or, given `r`, any way turned so (or turned a way that
 * looks the same); if not, it rests on top of them.
 */
export function joinsMat(fitter: Fitter, ldraw: string, r?: M3): boolean {
  const turns = matTurns(fitter, ldraw);
  return r === undefined ? turns.length > 0 : turns.some((t) => fitter.sameWay(ldraw, t, r));
}

/**
 * Whether a placed part rests on the mat's stud tops, going through nothing, as one does that can't stand on the
 * studs the way it's turned (a vehicle base; a brick on its side; an axle lying down).
 */
export function restsOnMat(fitter: Fitter, model: readonly FitPart[], placed: FitPart): boolean {
  return (
    !joinsMat(fitter, placed.ldraw, placed.pose.r) &&
    Math.abs(fitter.lowest(placed) - STUD_TOPS) <= BELOW &&
    !fitter.collides(model, placed)
  );
}
