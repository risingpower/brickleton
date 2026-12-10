// Where the part in hand can go, worked out off the main thread so the Build screen stays smooth. Asked
// about a region (the part under the pointer), it searches the parts near it only, and keeps a placement only if
// every part it could touch was in the search: so each answer is one the whole model would give too. Building a set,
// it also ranks the hints: where a known build of the model has the part in hand, best first, or, live from
// booklet-reader, which of the reader's ranked places fit here.
import {
  boxOf,
  type FitPart,
  Fitter,
  groundNear,
  groupAt,
  type Hint,
  type HintPart,
  joinsMat,
  onTheMat,
  type Pose,
  type ReaderPlace,
  rankHints,
  readerHints,
  restsOnMat,
  STUD_TOPS,
  type V3,
  withGround,
} from "@brickleton/core";
import { decodePartMesh, type PartMesh } from "@brickleton/parts";

export interface SpotRequest {
  readonly kind: "spots";
  readonly id: number;
  readonly model: readonly FitPart[];
  readonly ldraw: string;
  readonly colour: number;
  /** Search near this box (LDraw), or the whole model. */
  readonly around?: readonly [V3, V3];
  /** Also where it stands on the mat's studs in this box (LDraw). */
  readonly ground?: readonly [V3, V3];
  /** A piece in hand instead of one part: its parts in its own frame (where it can go is then a pose of them all). */
  readonly unit?: readonly FitPart[];
}

export interface Spot {
  readonly pose: Pose;
  /** The middle of the part's box where it would go. */
  readonly centre: V3;
  /** How far the model goes up to stand on it, if it goes under the model (LDU). */
  readonly lift?: number;
  /** A hint's place where the part is set against the model, joined by nothing yet (added `loose`). */
  readonly loose?: boolean;
}

export interface SpotReply {
  readonly id: number;
  readonly spots: readonly Spot[];
}

export interface HintRequest {
  readonly kind: "hints";
  readonly id: number;
  readonly model: readonly FitPart[];
  readonly ldraw: string;
  readonly colour: number;
  /** The known build's parts (of every kind: they line it up with the model). */
  readonly parts: readonly HintPart[];
  readonly order: readonly (readonly [string, number])[];
  readonly step: string;
}

export interface ReaderHintRequest {
  readonly kind: "reader-hints";
  readonly id: number;
  readonly model: readonly FitPart[];
  readonly ldraw: string;
  readonly colour: number;
  readonly step: string;
  /** The reader's frame on the mat (its first part's pose). */
  readonly frame: Pose;
  readonly places: readonly ReaderPlace[];
  /** Place index and rank, as the reader gave them. */
  readonly ranks: readonly (readonly [number, number])[];
}

export interface HintReply {
  readonly id: number;
  readonly hints: readonly Hint[];
}

const meshes = new Map<string, PartMesh | undefined>();
async function load(id: string): Promise<void> {
  const response = await fetch(`/local-data/parts/${encodeURIComponent(id)}.bkpm`).catch(() => undefined);
  meshes.set(id, response?.ok ? decodePartMesh(await response.arrayBuffer()) : undefined);
}

const fitter = new Fitter(
  withGround((id) => {
    const mesh = meshes.get(id);
    return mesh === undefined ? undefined : { connectors: mesh.connectors, triangles: mesh.fit ?? [] };
  }),
);

const MARGIN = 4; // LDU: as fits() pads a part's box

function spots(request: SpotRequest): Spot[] {
  if (request.unit !== undefined) return pieceSpots({ ...request, unit: request.unit });
  const unit: FitPart[] = [
    { ldraw: request.ldraw, colour: request.colour, pose: { r: [1, 0, 0, 0, 1, 0, 0, 0, 1], t: [0, 0, 0] } },
  ];
  let near: readonly FitPart[] = request.model;
  if (request.around !== undefined) {
    const [ulo, uhi] = fitter.bounds(unit[0] as FitPart);
    const reach = Math.max(uhi[0] - ulo[0], uhi[1] - ulo[1], uhi[2] - ulo[2]) + MARGIN;
    near = fitter.nearby(request.model, request.around[0], request.around[1], reach);
  }
  const searched = new Set(near);
  const ground = request.ground === undefined ? [] : groundNear(request.ground[0], request.ground[1], 0);
  const out: Spot[] = [];
  for (const c of fitter.candidates([...near, ...ground], unit)) {
    if (c.joins === 0) continue;
    const placed: FitPart = { ...(unit[0] as FitPart), pose: c.pose };
    const [lo, hi] = fitter.bounds(placed);
    if (request.around !== undefined && !fitter.nearby(request.model, lo, hi, MARGIN).every((p) => searched.has(p))) {
      continue;
    }
    // The mat, as the build decides it: never into it (under the model, the model lifts), and clear of its studs.
    let mat = onTheMat(fitter, placed, false);
    if (typeof mat === "string" && near.length > 0) mat = onTheMat(fitter, placed, fitter.fits(near, placed));
    if (typeof mat === "string") continue;
    const centre: V3 = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2];
    out.push(mat > 0 ? { pose: c.pose, centre, lift: mat } : { pose: c.pose, centre });
  }
  // A part turned a way it can't go onto the studs rests on top of them (a base with wheel holders, a brick on its
  // side, an axle lying down): under the pointer's tile, every stud, every way round it can't join.
  const tile = request.ground;
  if (tile !== undefined) {
    for (const { r } of fitter.firstPoses(unit)) {
      if (joinsMat(fitter, request.ldraw, r)) continue;
      const low = fitter.lowest({ ...(unit[0] as FitPart), pose: { r, t: [0, 0, 0] } });
      for (let x = Math.ceil((tile[0][0] - 10) / 20) * 20 + 10; x <= tile[1][0]; x += 20) {
        for (let z = Math.ceil((tile[0][2] - 10) / 20) * 20 + 10; z <= tile[1][2]; z += 20) {
          const pose: Pose = { r, t: [x, STUD_TOPS - low, z] };
          const placed: FitPart = { ...(unit[0] as FitPart), pose };
          if (!restsOnMat(fitter, near, placed)) continue;
          const [lo, hi] = fitter.bounds(placed);
          out.push({ pose, centre: [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2] });
        }
      }
    }
  }
  return out;
}

/**
 * Where a piece in hand can go: as one part can, joined to the model (near the box asked about) or the mat's studs,
 * through nothing, and never into the mat (put on under the model, the model lifts to stand on it).
 */
function pieceSpots(request: SpotRequest & { readonly unit: readonly FitPart[] }): Spot[] {
  const unit = request.unit;
  let near: readonly FitPart[] = request.model;
  if (request.around !== undefined) {
    const [ulo, uhi] = boxOf(fitter, unit);
    const reach = Math.max(uhi[0] - ulo[0], uhi[1] - ulo[1], uhi[2] - ulo[2]) + MARGIN;
    near = fitter.nearby(request.model, request.around[0], request.around[1], reach);
  }
  const searched = new Set(near);
  const ground = request.ground === undefined ? [] : groundNear(request.ground[0], request.ground[1], 0);
  const out: Spot[] = [];
  for (const c of fitter.candidates([...near, ...ground], unit)) {
    if (c.joins === 0) continue;
    const placed = groupAt(unit, c.pose);
    const [lo, hi] = boxOf(fitter, placed);
    if (request.around !== undefined && !fitter.nearby(request.model, lo, hi, MARGIN).every((p) => searched.has(p))) {
      continue;
    }
    // Never into the mat; under the model (joined to it), the model lifts to stand on it.
    const mats = placed.map((p) => onTheMat(fitter, p, true));
    if (mats.some((m) => typeof m === "string")) continue;
    const lift = Math.max(0, ...mats.map((m) => (typeof m === "number" ? m : 0)));
    if (lift > 0 && near.length === 0) continue;
    const centre: V3 = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2];
    out.push(lift > 0 ? { pose: c.pose, centre, lift } : { pose: c.pose, centre });
  }
  return out;
}

/**
 * The model's parts as the same objects request after request (a message brings copies), so the Fitter's per-part
 * work (voxel keys and boxes, kept by object) carries over from one pointer move to the next.
 */
const known = new Map<string, FitPart>();
function same(part: FitPart): FitPart {
  const key = `${part.ldraw}|${part.colour}|${part.pose.r.join(",")}|${part.pose.t.join(",")}`;
  const was = known.get(key);
  if (was !== undefined) return was;
  if (known.size > 20_000) known.clear();
  known.set(key, part);
  return part;
}

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<SpotRequest | HintRequest | ReaderHintRequest>) => void) | null;
  postMessage(message: SpotReply | HintReply): void;
};
let queue: Promise<void> = Promise.resolve();
scope.onmessage = (event) => {
  const request = event.data;
  queue = queue.then(async () => {
    const unit = request.kind === "spots" ? (request.unit ?? []) : [];
    // A piece in hand is its parts; one part in hand is `ldraw`.
    const held = request.kind === "spots" && request.unit !== undefined ? [] : [request.ldraw];
    const ids = [...new Set([...request.model.map((p) => p.ldraw), ...held, ...unit.map((p) => p.ldraw)])].filter(
      (id) => !meshes.has(id),
    );
    await Promise.all(ids.map(load));
    const model = request.model.map(same);
    if (request.kind === "spots") {
      scope.postMessage({ id: request.id, spots: spots({ ...request, model }) });
      return;
    }
    const hints =
      request.kind === "hints"
        ? rankHints(fitter, { ...request, model, order: new Map(request.order) })
        : readerHints(fitter, { ...request, model, ranks: new Map(request.ranks) });
    scope.postMessage({ id: request.id, hints });
  });
};
