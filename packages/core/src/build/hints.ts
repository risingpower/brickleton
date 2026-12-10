// Hints for building a set step by step: where the part in hand goes, from a known build of the model that
// booklet-reader hands over (its hand-checked reference build, else the build made in its checker). `pnpm import-reader
// steps <set>` writes them beside the steps (data/import/<set>/hints.json). The known build is in its own frame; the
// build on the mat is wherever its first part was put, so the two are lined up by the parts they share. A hint is
// offered only where the part fits now: joined to the model and not through it.
import type { LDrawColour, Transform } from "../assembly/types.ts";
import { composePose, type FitPart, type Fitter, type M3, type Pose, type V3 } from "./fit.ts";
import { poseOfTransform } from "./session.ts";

export const HINTS_FORMAT = "brickleton-hints";
export const HINTS_VERSION = 1;

/** One part of the known build, where it ends up on the model. */
export interface HintPart {
  readonly ldraw: string;
  readonly colour: LDrawColour;
  /** The step it is put on when building step by step (a sub-assembly's parts on their sub-steps). */
  readonly step: string;
  /** Translation then rotation (row-major), LDraw axes and units, as an assembly keeps a part's. */
  readonly transform: Transform;
}

export interface ModelHints {
  /** "b<booklet>m<model>", as the steps file has it. */
  readonly key: string;
  /** Where the known build came from: the reader's hand-checked reference, or a build in its checker. */
  readonly source: "reference" | "session";
  /** The parts in build order. */
  readonly parts: readonly HintPart[];
}

export interface BookletHints {
  readonly format: typeof HINTS_FORMAT;
  readonly version: typeof HINTS_VERSION;
  /** "60009-1" */
  readonly set: string;
  readonly models: readonly ModelHints[];
}

/** A place to put the part in hand: rank 1 is the best guess. */
export interface Hint {
  readonly pose: Pose;
  readonly step: string;
  readonly rank: number;
  /**
   * The known build has it set in place against the model, joined by nothing yet (a later part holds it): it goes on
   * as an add-part `loose`.
   */
  readonly loose?: boolean;
}

const TOUCH = 1; // LDU: a part set in place comes this near the model (as the build's rules have it)

type Obj = Readonly<Record<string, unknown>>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const field = (o: Obj, key: string): unknown => (Object.hasOwn(o, key) ? o[key] : undefined);

/** Reads a hints file, or says what is wrong with it. */
export function parseBookletHints(
  json: unknown,
): { readonly ok: true; readonly hints: BookletHints } | { readonly ok: false; readonly errors: readonly string[] } {
  const errors: string[] = [];
  const bad = (path: string, what: string): void => {
    errors.push(`${path}: ${what}`);
  };
  if (!isObj(json)) return { ok: false, errors: ["$: not an object"] };
  if (field(json, "format") !== HINTS_FORMAT) bad("$.format", `not "${HINTS_FORMAT}"`);
  if (field(json, "version") !== HINTS_VERSION) bad("$.version", `not ${HINTS_VERSION}`);
  if (typeof field(json, "set") !== "string") bad("$.set", "not a string");
  const models = field(json, "models");
  if (!Array.isArray(models)) bad("$.models", "not an array");
  for (const [i, m] of (Array.isArray(models) ? models : []).entries()) {
    const path = `$.models[${i}]`;
    if (!isObj(m)) {
      bad(path, "not an object");
      continue;
    }
    if (typeof field(m, "key") !== "string") bad(`${path}.key`, "not a string");
    const source = field(m, "source");
    if (source !== "reference" && source !== "session") bad(`${path}.source`, 'not "reference" or "session"');
    const parts = field(m, "parts");
    if (!Array.isArray(parts)) {
      bad(`${path}.parts`, "not an array");
      continue;
    }
    for (const [k, p] of parts.entries()) {
      const pp = `${path}.parts[${k}]`;
      if (!isObj(p)) {
        bad(pp, "not an object");
        continue;
      }
      const ldraw = field(p, "ldraw");
      if (typeof ldraw !== "string" || ldraw === "") bad(`${pp}.ldraw`, "not a part id");
      const colour = field(p, "colour");
      if (!Number.isSafeInteger(colour) || (colour as number) < 0) bad(`${pp}.colour`, "not a colour code");
      if (typeof field(p, "step") !== "string") bad(`${pp}.step`, "not a string");
      const t = field(p, "transform");
      if (!Array.isArray(t) || t.length !== 12 || !t.every((v) => typeof v === "number" && Number.isFinite(v))) {
        bad(`${pp}.transform`, "not 12 numbers");
      }
    }
  }
  return errors.length > 0 ? { ok: false, errors } : { ok: true, hints: json as unknown as BookletHints };
}

/** The pose that undoes `p`. */
export function inversePose(p: Pose): Pose {
  const r = p.r;
  const rt: M3 = [r[0], r[3], r[6], r[1], r[4], r[7], r[2], r[5], r[8]];
  const t = p.t;
  return {
    r: rt,
    t: [
      -(rt[0] * t[0] + rt[1] * t[1] + rt[2] * t[2]),
      -(rt[3] * t[0] + rt[4] * t[1] + rt[5] * t[2]),
      -(rt[6] * t[0] + rt[7] * t[1] + rt[8] * t[2]),
    ],
  };
}

/** Quarter turns about the part's own up axis: a first part that looks the same turned may be lined up either way. */
const TURNS: readonly Pose[] = [
  { r: [1, 0, 0, 0, 1, 0, 0, 0, 1], t: [0, 0, 0] },
  { r: [0, 0, 1, 0, 1, 0, -1, 0, 0], t: [0, 0, 0] },
  { r: [-1, 0, 0, 0, 1, 0, 0, 0, -1], t: [0, 0, 0] },
  { r: [0, 0, -1, 0, 1, 0, 1, 0, 0], t: [0, 0, 0] },
];

const NEAR = 0.5; // LDU: positions closer than this are the same
const sameSpot = (a: V3, b: V3): boolean =>
  Math.abs(a[0] - b[0]) < NEAR && Math.abs(a[1] - b[1]) < NEAR && Math.abs(a[2] - b[2]) < NEAR;
const kindOf = (p: { readonly ldraw: string; readonly colour: number }): string => `${p.ldraw}|${p.colour}`;

/**
 * How the known build lines up with the model on the mat: the frame (known build to mat) in which the most of the
 * model's parts stand where the known build has the same part. Tried from each place the model's first part has in
 * the known build. None for an empty model, or a first part the known build doesn't have.
 */
export function anchorOf(parts: readonly HintPart[], model: readonly FitPart[]): Pose | undefined {
  return anchorsOf(parts, model)[0];
}

/**
 * Every way the known build lines up with the model best (as anchorOf), in the order found: a model the known build
 * has more than once (a booklet's "2x" piece) lines up as well with each copy.
 */
export function anchorsOf(parts: readonly HintPart[], model: readonly FitPart[]): Pose[] {
  const [first] = model;
  if (first === undefined) return [];
  const byKind = new Map<string, V3[]>();
  for (const p of parts) {
    const list = byKind.get(kindOf(p)) ?? [];
    list.push([p.transform[0], p.transform[1], p.transform[2]]);
    byKind.set(kindOf(p), list);
  }
  const found: { pose: Pose; score: number }[] = [];
  for (const h of parts) {
    if (kindOf(h) !== kindOf(first)) continue;
    const back = inversePose(poseOfTransform(h.transform));
    for (const turn of TURNS) {
      const anchor = composePose(composePose(first.pose, turn), back);
      // How many of the model's parts stand where the known build, so lined up, has one of the same.
      const home = inversePose(anchor);
      let score = 0;
      for (const m of model) {
        const at = composePose(home, m.pose).t;
        if ((byKind.get(kindOf(m)) ?? []).some((t) => sameSpot(t, at))) score++;
      }
      found.push({ pose: anchor, score });
    }
  }
  // The best only (a piece turned on its own first part lines up worse); of equal ones, the first found first, as
  // anchorOf always took.
  const best = Math.max(...found.map((f) => f.score));
  return found.filter((f) => f.score === best).map((f) => f.pose);
}

export interface HintQuery {
  /** The known build. */
  readonly parts: readonly HintPart[];
  /** The model so far, in the order it was built. */
  readonly model: readonly FitPart[];
  /** The part in hand. */
  readonly ldraw: string;
  readonly colour: LDrawColour;
  /** Each step's place in the build order, and the step being built. */
  readonly order: ReadonlyMap<string, number>;
  readonly step: string;
  /** How many to give (3 by default). */
  readonly limit?: number;
}

/**
 * Where the part in hand goes, best first: the known build's places for it that the model doesn't fill yet and where
 * it fits now (joined, or set in place against the model as the known build has it, `loose`). Places on the step being built come first, then the nearest steps, each in build order. Lined up by
 * `anchor` (anchorOf) when given, so a caller can work it out once per model.
 */
export function rankHints(fitter: Fitter, query: HintQuery, anchor = anchorOf(query.parts, query.model)): Hint[] {
  if (anchor === undefined) return [];
  const kind = `${query.ldraw}|${query.colour}`;
  const taken = new Set(query.model.filter((m) => kindOf(m) === kind).map((m) => fitter.poseKey([m])));
  const current = query.order.get(query.step) ?? 0;
  const placesFor = query.parts
    .map((p, index) => ({ p, index, at: query.order.get(p.step) ?? Number.POSITIVE_INFINITY }))
    .filter(({ p }) => kindOf(p) === kind)
    .sort(
      (a, b) =>
        Number(a.at !== current) - Number(b.at !== current) ||
        Math.abs(a.at - current) - Math.abs(b.at - current) ||
        a.at - b.at ||
        a.index - b.index,
    );
  const limit = query.limit ?? 3;
  const out: Hint[] = [];
  for (const { p } of placesFor) {
    if (out.length >= limit) break;
    const placed: FitPart = {
      ldraw: query.ldraw,
      colour: query.colour,
      pose: composePose(anchor, poseOfTransform(p.transform)),
    };
    const key = fitter.poseKey([placed]);
    if (taken.has(key)) continue;
    taken.add(key);
    if (fitter.fits(query.model, placed)) {
      out.push({ pose: placed.pose, step: p.step, rank: out.length + 1 });
      continue;
    }
    // Not joined to anything yet, but set in place against the model, through nothing: the booklet's way.
    const [lo, hi] = fitter.bounds(placed);
    if (fitter.nearby(query.model, lo, hi, TOUCH).length > 0 && !fitter.collides(query.model, placed)) {
      out.push({ pose: placed.pose, step: p.step, rank: out.length + 1, loose: true });
    }
  }
  return out;
}

/** A ray from the eye through the pointer: where it starts and which way it goes (LDraw axes). */
export interface Ray {
  readonly origin: V3;
  readonly dir: V3;
}

const GLOW_MARGIN = 2; // LDU: a glow's box is this much bigger, so its edge is easy to point at

/**
 * Which glowing hint the pointer is on: of the hints' boxes (LDraw) the ray goes through, the one it reaches first,
 * as the person sees it, not the best-ranked of those behind one another. None if it misses them all.
 */
export function hintOnRay(boxes: readonly (readonly [V3, V3])[], ray: Ray): number | undefined {
  let best: number | undefined;
  let nearest = Number.POSITIVE_INFINITY;
  boxes.forEach(([lo, hi], i) => {
    let enter = Number.NEGATIVE_INFINITY;
    let leave = Number.POSITIVE_INFINITY;
    for (let a = 0; a < 3; a++) {
      const o = ray.origin[a] ?? 0;
      const d = ray.dir[a] ?? 0;
      const min = (lo[a] ?? 0) - GLOW_MARGIN;
      const max = (hi[a] ?? 0) + GLOW_MARGIN;
      if (Math.abs(d) < 1e-9) {
        if (o < min || o > max) return;
        continue;
      }
      const t0 = (min - o) / d;
      const t1 = (max - o) / d;
      enter = Math.max(enter, Math.min(t0, t1));
      leave = Math.min(leave, Math.max(t0, t1));
    }
    if (enter > leave || leave < 0) return;
    const at = Math.max(enter, 0);
    if (at < nearest) {
      nearest = at;
      best = i;
    }
  });
  return best;
}
