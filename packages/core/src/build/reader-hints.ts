// Live hints from booklet-reader's checker, for a model nobody has built yet: the reader ranks where the
// part in hand goes by how well each place explains the booklet's drawing of the step. Brickleton asks its local
// server the question its own checker page asks (POST /api/snaps for the places, POST /api/hints for their ranks, the
// same request to both) and offers the ranked places it can check fit here. This file only shapes the question and
// reads the answer; the Build screen sends it through the dev server.
//
// The checker builds a sub-assembly on its own (its "sub" steps, one chain per mini build) and puts it on at an
// "attach" step; the Build screen builds one in place on the model. So a part put on at a sub-step is asked about, and
// told about, as part of its chain's attach step: the model then is the model as the attach step's drawing shows it.
// The checker's model starts with its first part where its own frame has it (unturned, at the origin), so the model
// is sent in that frame (its first part's pose undone) and the reader's places are brought back.
import type { LDrawColour } from "../assembly/types.ts";
import { composePose, type FitPart, type Fitter, type M3, type Pose } from "./fit.ts";
import type { Hint } from "./hints.ts";
import { inversePose } from "./hints.ts";

/** One of the checker's steps for a model (GET /api/session), as far as a hint request needs it. */
export interface CheckerStep {
  readonly id: string;
  readonly kind: "main" | "sub" | "attach";
  /** A sub-step's mini build ("<step>#<n>"); an attach step's is the mini build it puts on. */
  readonly chain: string | null;
}

/** A part of the model on the mat, with the step (Brickleton's steps file) it was put on. */
export interface SteppedPart extends FitPart {
  readonly step: string;
}

/** The checker's part row: LDraw name, colour, and a row-major 4 x 4 transform (LDraw axes and units). */
export type CheckerPart = readonly [string, number, readonly number[]];

export interface ReaderRequest {
  readonly step: string;
  readonly history: readonly (readonly [string, readonly CheckerPart[]])[];
  readonly unit: readonly CheckerPart[];
}

/** One place the checker found for the part (POST /api/snaps), as far as a hint needs it. */
export interface ReaderPlace {
  readonly m: readonly number[];
  readonly loose?: boolean;
}

type Obj = Readonly<Record<string, unknown>>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const field = (o: Obj, key: string): unknown => (Object.hasOwn(o, key) ? o[key] : undefined);

const I16 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] as const;

/** The checker's steps from its GET /api/session reply, or none if it isn't one. */
export function parseCheckerSteps(json: unknown): CheckerStep[] | undefined {
  const list = isObj(json) ? field(json, "steps") : undefined;
  if (!Array.isArray(list)) return undefined;
  const steps: CheckerStep[] = [];
  for (const s of list as unknown[]) {
    const id = isObj(s) ? field(s, "id") : undefined;
    const kind = isObj(s) ? field(s, "kind") : undefined;
    if (!isObj(s) || typeof id !== "string") return undefined;
    if (kind !== "main" && kind !== "sub" && kind !== "attach") return undefined;
    const own = field(s, "chain");
    let chain = typeof own === "string" ? own : null;
    if (kind === "attach") {
      // An attach step's one item is its mini build: "sub-assembly", with the chain it puts on.
      const items = field(s, "items");
      const sub = (Array.isArray(items) ? (items as unknown[]) : []).find(
        (it) => isObj(it) && typeof field(it, "chain") === "string",
      );
      chain = isObj(sub) ? (field(sub, "chain") as string) : null;
    }
    steps.push({ id, kind, chain });
  }
  return steps;
}

/** A pose as the checker writes a transform: a row-major 4 x 4, its translation in the last column. */
export function matrixOfPose(p: Pose): number[] {
  const r = p.r;
  return [r[0], r[1], r[2], p.t[0], r[3], r[4], r[5], p.t[1], r[6], r[7], r[8], p.t[2], 0, 0, 0, 1];
}

/** The pose of a checker transform, or none if it isn't a 4 x 4 of numbers. */
export function poseOfMatrix(m: readonly number[]): Pose | undefined {
  if (m.length !== 16 || m.some((v) => typeof v !== "number" || !Number.isFinite(v))) return undefined;
  const r: M3 = [m[0] ?? 0, m[1] ?? 0, m[2] ?? 0, m[4] ?? 0, m[5] ?? 0, m[6] ?? 0, m[8] ?? 0, m[9] ?? 0, m[10] ?? 0];
  return { r, t: [m[3] ?? 0, m[7] ?? 0, m[11] ?? 0] };
}

/** Rounds away float noise, as the checker's own page sends whole LDU and exact quarter turns. */
const tidy = (v: number): number => {
  const r = Math.round(v * 1e4) / 1e4;
  return Object.is(r, -0) ? 0 : r;
};

/**
 * The question to ask the reader about the part in hand on `step`, and the frame its answer comes back in (checker to
 * mat). None when there's nothing to judge by (an empty model: the reader would rank a first part against the
 * drawing alone, with no frame to bring it back to) or the checker doesn't know the step.
 */
export function readerRequest(
  steps: readonly CheckerStep[],
  model: readonly SteppedPart[],
  hand: { readonly ldraw: string; readonly colour: LDrawColour },
  step: string,
): { readonly request: ReaderRequest; readonly frame: Pose } | undefined {
  const byId = new Map(steps.map((s, i) => [s.id, { s, i }]));
  const attachOf = new Map<string, string>();
  for (const s of steps) if (s.kind === "attach" && s.chain !== null) attachOf.set(s.chain, s.id);
  // The main-chain step a Brickleton step's parts count on: a sub-step's go on with its mini build.
  const mainStep = (id: string): string | undefined => {
    const found = byId.get(id)?.s;
    if (found === undefined) return undefined;
    return found.kind === "sub" ? (found.chain === null ? undefined : attachOf.get(found.chain)) : found.id;
  };
  const asked = mainStep(step);
  const at = asked === undefined ? undefined : byId.get(asked)?.i;
  const [first] = model;
  if (asked === undefined || at === undefined || first === undefined) return undefined;
  const frame = first.pose;
  const back = inversePose(frame);
  const rows = new Map<string, CheckerPart[]>();
  for (const p of model) {
    const on = mainStep(p.step);
    if (on === undefined) continue;
    const list = rows.get(on) ?? [];
    list.push([p.ldraw, p.colour, matrixOfPose(composePose(back, p.pose)).map(tidy)]);
    rows.set(on, list);
  }
  const history = steps
    .slice(0, at + 1)
    .filter((s) => s.kind !== "sub")
    .map((s) => [s.id, rows.get(s.id) ?? []] as const);
  return { request: { step: asked, history, unit: [[hand.ldraw, hand.colour, [...I16]]] }, frame };
}

/** The places from a POST /api/snaps reply, or none if it isn't one. */
export function parseReaderPlaces(json: unknown): ReaderPlace[] | undefined {
  const cands = isObj(json) ? field(json, "cands") : undefined;
  if (!Array.isArray(cands)) return undefined;
  const out: ReaderPlace[] = [];
  for (const c of cands as unknown[]) {
    const m = isObj(c) ? field(c, "m") : undefined;
    if (!isObj(c) || !Array.isArray(m)) return undefined;
    out.push({ m: m as number[], loose: field(c, "loose") === true });
  }
  return out;
}

/** The ranks from a POST /api/hints reply (place index to rank, 1 the best), or none if it isn't one. */
export function parseReaderRanks(json: unknown): Map<number, number> | undefined {
  const hints = isObj(json) ? field(json, "hints") : undefined;
  if (!isObj(hints)) return undefined;
  const ranks = new Map<number, number>();
  for (const [k, v] of Object.entries(hints)) {
    const i = Number(k);
    if (!Number.isInteger(i) || i < 0 || typeof v !== "number") return undefined;
    ranks.set(i, v);
  }
  return ranks;
}

const TOUCH = 1; // LDU: a part set in place comes this near the model, as hints.ts has it

/**
 * The reader's ranked places for the part in hand, brought back to the mat and kept where it fits here (joined, or set
 * in place against the model through nothing when the reader has it so), best first. A place the model already fills
 * with the same part is left out.
 */
export function readerHints(
  fitter: Fitter,
  query: {
    readonly model: readonly FitPart[];
    readonly ldraw: string;
    readonly colour: LDrawColour;
    readonly step: string;
    readonly frame: Pose;
    readonly places: readonly ReaderPlace[];
    readonly ranks: ReadonlyMap<number, number>;
    readonly limit?: number;
  },
): Hint[] {
  const limit = query.limit ?? 3;
  const kind = `${query.ldraw}|${query.colour}`;
  const taken = new Set(query.model.filter((m) => `${m.ldraw}|${m.colour}` === kind).map((m) => fitter.poseKey([m])));
  const ranked = [...query.ranks.entries()].sort((a, b) => a[1] - b[1] || a[0] - b[0]);
  const out: Hint[] = [];
  for (const [index] of ranked) {
    if (out.length >= limit) break;
    const place = query.places[index];
    const pose = place === undefined ? undefined : poseOfMatrix(place.m);
    if (place === undefined || pose === undefined) continue;
    const placed: FitPart = { ldraw: query.ldraw, colour: query.colour, pose: composePose(query.frame, pose) };
    const key = fitter.poseKey([placed]);
    if (taken.has(key)) continue;
    taken.add(key);
    if (fitter.fits(query.model, placed)) {
      out.push({ pose: placed.pose, step: query.step, rank: out.length + 1 });
      continue;
    }
    if (place.loose !== true) continue;
    const [lo, hi] = fitter.bounds(placed);
    if (fitter.nearby(query.model, lo, hi, TOUCH).length > 0 && !fitter.collides(query.model, placed)) {
      out.push({ pose: placed.pose, step: query.step, rank: out.length + 1, loose: true });
    }
  }
  return out;
}
