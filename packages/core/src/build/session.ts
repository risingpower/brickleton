// Building a model part by part: the Build screen proposes, this decides. A part goes on only where
// placement (fit.ts) says it can: joined to the model or to the mat's studs (ground.ts), or resting on the studs if it
// has no way onto them, and not through either. A
// part joined under the model, where it would go into the mat, lifts the whole model to stand on it, as a builder
// lifts a model to press a part on underneath. A placed part can be picked up and put somewhere else, unless a part
// stands on it. A piece built apart (a booklet's sub-build) is picked up whole and put on as one, by the same rules.
// Every change is an event, and the assembly is the fold of them, so a build can be undone, replayed or saved as it
// stands.
import { type ConnectorLookup, computeConnections } from "../assembly/connections.ts";
import { partIdCounter, partIdFor } from "../assembly/ids.ts";
import {
  ASSEMBLY_FORMAT,
  ASSEMBLY_VERSION,
  type Assembly,
  type Connection,
  type LDrawColour,
  type Part,
  type PartId,
  type Transform,
} from "../assembly/types.ts";
import { accept, type Model, reject } from "../events/store.ts";
import { composePose, type FitPart, type Fitter, type M3, type Pose, type V3 } from "./fit.ts";
import { groundNear, onTheMat, restsOnMat, STUD_TOPS } from "./ground.ts";

export interface BuildState {
  readonly assembly: Assembly;
}

export type BuildCommand =
  | {
      readonly kind: "add-part";
      readonly ldraw: string;
      readonly colour: LDrawColour;
      readonly transform: Transform;
      /**
       * Put on where it touches the model without joining it, as a booklet sometimes has a part set in place for a
       * later part to hold (a hint says where). Never through a part or into the mat.
       */
      readonly loose?: boolean;
      /**
       * The parts of a piece being built apart on the mat, when it goes on that piece: a part put on under it lifts only
       * the piece, not the model beside it.
       */
      readonly piece?: readonly PartId[];
    }
  | { readonly kind: "remove-part"; readonly part: PartId }
  /** Picks a placed part up and puts it down at `transform`, turned or flipped as that has it. */
  | { readonly kind: "move-part"; readonly part: PartId; readonly transform: Transform }
  /**
   * Picks several placed parts up together (a piece built apart) and puts them down moved by `by`, as one: each part's
   * new place is `by` after its old one, so the piece keeps its shape.
   */
  | { readonly kind: "move-group"; readonly parts: readonly PartId[]; readonly by: Transform }
  | { readonly kind: "recolour"; readonly part: PartId; readonly colour: LDrawColour }
  | { readonly kind: "rename"; readonly name: string };

export type BuildEvent =
  | { readonly type: "build.part-added"; readonly part: Part; readonly connections: readonly Connection[] }
  /**
   * The model moved up (LDU), to stand on a part put on underneath: the piece the part joined (`parts`), or, with no
   * `parts`, every part.
   */
  | { readonly type: "build.lifted"; readonly by: number; readonly parts?: readonly PartId[] }
  | { readonly type: "build.part-removed"; readonly part: PartId }
  /** A part put somewhere else: its new place, and what it is joined to there (its old joins go). */
  | {
      readonly type: "build.part-moved";
      readonly part: PartId;
      readonly transform: Transform;
      readonly connections: readonly Connection[];
    }
  /** Parts put somewhere else together: each one's new place, and what the piece is joined to there. */
  | {
      readonly type: "build.group-moved";
      readonly moves: readonly { readonly part: PartId; readonly transform: Transform }[];
      readonly connections: readonly Connection[];
    }
  | { readonly type: "build.part-recoloured"; readonly part: PartId; readonly colour: LDrawColour }
  | { readonly type: "build.renamed"; readonly name: string };

/** An empty assembly to build in. */
export function emptyAssembly(id: string, name: string, tags: readonly string[] = ["custom"]): Assembly {
  return {
    format: ASSEMBLY_FORMAT,
    version: ASSEMBLY_VERSION,
    id,
    name,
    parts: [],
    connections: [],
    tags: [...tags],
    state: { parts: {} },
    nextPartId: 0,
  };
}

export const poseOfTransform = (t: Transform): Pose => ({
  r: [t[3], t[4], t[5], t[6], t[7], t[8], t[9], t[10], t[11]] as M3,
  t: [t[0], t[1], t[2]],
});

export const transformOfPose = (p: Pose): Transform => [p.t[0], p.t[1], p.t[2], ...p.r];

export const fitPartOf = (part: Pick<Part, "ldraw" | "colour" | "transform">): FitPart => ({
  ldraw: part.ldraw,
  colour: part.colour,
  pose: poseOfTransform(part.transform),
});

const COLOUR_CODE = (c: number): boolean => Number.isSafeInteger(c) && c >= 0;
const NEAR = 4; // LDU: as fits() looks for the parts a placement can touch
const TOUCH = 1; // LDU: a part set in place without joining must come this near the model

const TRANSFORM = (t: readonly number[]): boolean => t.length === 12 && t.every(Number.isFinite);
const ON_MAT = 0.5; // LDU: a part whose lowest point is this close to the mat's top or its studs' tops stands on the mat

/**
 * The parts that stand: on the mat (on its studs or resting on their tops), or joined, part to part, to one that does.
 */
export function supported(fitter: Fitter, parts: readonly Part[], connections: readonly Connection[]): Set<PartId> {
  const standing = new Set<PartId>();
  const queue: PartId[] = [];
  for (const p of parts) {
    const low = fitter.lowest(fitPartOf(p));
    if (Math.abs(low) <= ON_MAT || Math.abs(low - STUD_TOPS) <= ON_MAT) {
      standing.add(p.id);
      queue.push(p.id);
    }
  }
  const ids = new Set(parts.map((p) => p.id));
  for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
    for (const c of connections) {
      const other = c.a === id ? c.b : c.b === id ? c.a : undefined;
      if (other !== undefined && ids.has(other) && !standing.has(other)) {
        standing.add(other);
        queue.push(other);
      }
    }
  }
  return standing;
}

const lifted = (t: Transform, by: number): Transform => [t[0], t[1] - by, ...t.slice(2)] as unknown as Transform;

/** The parts joined, part to part, to any of `from` (and those): the piece they are in. */
export function pieceOf(connections: readonly Connection[], from: readonly PartId[]): Set<PartId> {
  const piece = new Set(from);
  const queue = [...from];
  for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
    for (const c of connections) {
      const other = c.a === id ? c.b : c.b === id ? c.a : undefined;
      if (other !== undefined && !piece.has(other)) {
        piece.add(other);
        queue.push(other);
      }
    }
  }
  return piece;
}

/**
 * The parts in pieces: each piece the parts that touch one another (their boxes within `margin` LDU), whether or not
 * the joins between them are recorded (a tyre on its rim, an axle through a bush). In the order the parts come.
 */
export function clustersOf<P extends Pick<Part, "ldraw" | "colour" | "transform">>(
  fitter: Fitter,
  parts: readonly P[],
  margin = 0.5,
): P[][] {
  const fit = parts.map(fitPartOf);
  const group = parts.map((_, i) => i);
  const root = (i: number): number => {
    let r = i;
    while (group[r] !== r) r = group[r] ?? r;
    return r;
  };
  fit.forEach((f, i) => {
    const [lo, hi] = fitter.bounds(f);
    for (const near of fitter.nearby(fit, lo, hi, margin)) {
      const j = fit.indexOf(near);
      if (j !== i) group[root(j)] = root(i);
    }
  });
  const out = new Map<number, P[]>();
  parts.forEach((p, i) => {
    const r = root(i);
    out.set(r, [...(out.get(r) ?? []), p]);
  });
  return [...out.values()];
}

const clean = (v: number): number => Math.round(v * 1000) / 1000 + 0;
/** `by` after `t`: where a part at `t` goes when its piece is moved by `by`. */
export function movedBy(by: Transform, t: Transform): Transform {
  const p = composePose(poseOfTransform(by), poseOfTransform(t));
  return transformOfPose({ r: p.r.map(clean) as unknown as M3, t: p.t.map(clean) as unknown as V3 });
}

/**
 * Whether the parts `group` (a piece) can go where they are among `rest`, as one: through nothing and not into the mat,
 * and joined to the rest or standing on the mat by at least one of them (as a part on its own would be). If so, their
 * joins to the rest, and how far the model goes up to stand on the piece (one joined to it that reaches under it).
 */
export function placePiece(
  fitter: Fitter,
  rest: readonly Part[],
  group: readonly Part[],
): string | { readonly lift: number; readonly connections: readonly Connection[] } {
  const connectors: ConnectorLookup = (ldraw) => fitter.connectors(ldraw);
  const model = rest.map(fitPartOf);
  let lift = 0;
  // Joined to the model as a whole, it goes where the piece's own search would put it (an axle's shaft in a hole, a
  // bush in the hole's countersink); else none of it goes through the model.
  const onModel = model.length > 0 && fitter.fitsGroup(model, group.map(fitPartOf));
  let standing = onModel;
  for (const part of group) {
    const placed = fitPartOf(part);
    const joined = model.length > 0 && fitter.fits(model, placed);
    if (!onModel && model.length > 0 && fitter.collides(model, placed)) return "it would go through the model there";
    // On the model and reaching under it, the model lifts to stand on it, as for a part put on underneath.
    const mat = onTheMat(fitter, placed, joined || onModel);
    if (typeof mat === "string" || (mat > 0 && !onModel)) return "it would go into the mat there";
    lift = Math.max(lift, mat);
    if (joined) standing = true;
    else if (!standing) {
      const [lo, hi] = fitter.bounds(placed);
      const low = fitter.lowest(placed);
      if (
        (Math.abs(low) <= ON_MAT && fitter.fits(groundNear(lo, hi, NEAR), placed)) ||
        restsOnMat(fitter, model, placed)
      ) {
        standing = true;
      }
    }
  }
  if (!standing) return "it doesn't join anything there: put it on the model or on the mat's studs";
  const ids = new Set(group.map((p) => p.id));
  const near = rest.filter((p) =>
    group.some((g) => fitter.nearby([fitPartOf(p)], ...fitter.bounds(fitPartOf(g)), NEAR).length > 0),
  );
  const connections = computeConnections([...near, ...group], connectors).filter((c) => ids.has(c.a) !== ids.has(c.b));
  return { lift, connections };
}

/** The rules of a build, using `fitter` for where parts can go (keep one per build: it learns each part's shape). */
export function buildModel(fitter: Fitter, start: Assembly): Model<BuildState, BuildCommand, BuildEvent> {
  const connectors: ConnectorLookup = (ldraw) => fitter.connectors(ldraw);
  /** Whether `part` can go where it is among `parts`: how far the model lifts to stand on it, and its joins. */
  const placement = (
    parts: readonly Part[],
    part: Part,
    loose = false,
  ): string | { readonly lift: number; readonly connections: readonly Connection[] } => {
    const placed = fitPartOf(part);
    const model = parts.map(fitPartOf);
    const [lo, hi] = fitter.bounds(placed);
    let onModel = model.length > 0 && fitter.fits(model, placed);
    if (!onModel && loose && model.length > 0) {
      // Set in place against the model: touching it, through nothing.
      if (fitter.nearby(model, lo, hi, TOUCH).length === 0) return "it doesn't touch the model there";
      if (fitter.collides(model, placed)) return "it would go through the model there";
      onModel = true;
    }
    const mat = onTheMat(fitter, placed, onModel);
    if (typeof mat === "string") return mat;
    if (
      !onModel &&
      !fitter.fits([...model, ...groundNear(lo, hi, NEAR)], placed) &&
      !restsOnMat(fitter, model, placed)
    ) {
      return "it doesn't fit there: it must join the model or the mat's studs, and not go through them";
    }
    // Its connections, found among the parts near it (the only ones it can touch).
    const near = parts.filter((p) => fitter.nearby([fitPartOf(p)], lo, hi, NEAR).length > 0);
    const connections = computeConnections([...near, part], connectors).filter(
      (c) => c.a === part.id || c.b === part.id,
    );
    return { lift: mat, connections };
  };
  return {
    initial: { assembly: start },
    decide(state, command) {
      const { assembly } = state;
      const known = (id: PartId) => assembly.parts.some((p) => p.id === id);
      switch (command.kind) {
        case "add-part": {
          if (!fitter.knows(command.ldraw)) return reject(`no part "${command.ldraw}"`);
          if (!COLOUR_CODE(command.colour)) return reject("a colour is an LDraw colour code");
          if (!TRANSFORM(command.transform)) return reject("a transform is 12 numbers");
          const part: Part = {
            id: partIdFor(assembly.nextPartId),
            ldraw: command.ldraw,
            colour: command.colour,
            transform: [...command.transform] as unknown as Transform,
          };
          const put = placement(assembly.parts, part, command.loose === true);
          if (typeof put === "string") return reject(put);
          const added: BuildEvent = { type: "build.part-added", part, connections: put.connections };
          if (put.lift <= 0) return accept(added);
          // On a piece built apart, the piece goes up to stand on it; the model beside it stays where it is.
          const piece = command.piece?.filter((id) => known(id));
          return accept<BuildEvent>(
            added,
            piece === undefined || piece.length === 0
              ? { type: "build.lifted", by: put.lift }
              : { type: "build.lifted", by: put.lift, parts: [...piece, part.id] },
          );
        }
        case "move-part": {
          const was = assembly.parts.find((p) => p.id === command.part);
          if (was === undefined) return reject(`no part "${command.part}"`);
          if (!TRANSFORM(command.transform)) return reject("a transform is 12 numbers");
          const rest = assembly.parts.filter((p) => p.id !== was.id);
          const restJoins = assembly.connections.filter((c) => c.a !== was.id && c.b !== was.id);
          const standing = supported(fitter, assembly.parts, assembly.connections);
          const left = supported(fitter, rest, restJoins);
          const resting = rest.filter((p) => standing.has(p.id) && !left.has(p.id)).length;
          if (resting > 0) {
            return reject(
              resting === 1
                ? "a part stands on it: move that one first"
                : `${resting} parts stand on it: move those first`,
            );
          }
          const part: Part = { ...was, transform: [...command.transform] as unknown as Transform };
          const put = placement(rest, part);
          if (typeof put === "string") return reject(put);
          if (put.lift > 0) return reject("to put it underneath the model, remove it and add it there");
          return accept({
            type: "build.part-moved",
            part: was.id,
            transform: part.transform,
            connections: put.connections,
          });
        }
        case "move-group": {
          if (!TRANSFORM(command.by)) return reject("a move is 12 numbers");
          const ids = new Set(command.parts);
          if (ids.size === 0) return reject("nothing to move");
          const missing = command.parts.find((id) => !known(id));
          if (missing !== undefined) return reject(`no part "${missing}"`);
          const rest = assembly.parts.filter((p) => !ids.has(p.id));
          const restJoins = assembly.connections.filter((c) => !ids.has(c.a) && !ids.has(c.b));
          const standing = supported(fitter, assembly.parts, assembly.connections);
          const left = supported(fitter, rest, restJoins);
          if (rest.some((p) => standing.has(p.id) && !left.has(p.id))) {
            return reject("something stands on it: move that first");
          }
          const group = assembly.parts
            .filter((p) => ids.has(p.id))
            .map((p) => ({ ...p, transform: movedBy(command.by, p.transform) }));
          const put = placePiece(fitter, rest, group);
          if (typeof put === "string") return reject(put);
          const moved: BuildEvent = {
            type: "build.group-moved",
            moves: group.map((p) => ({ part: p.id, transform: p.transform })),
            connections: put.connections,
          };
          // Put on under the model: the whole model goes up to stand on it.
          return put.lift > 0 ? accept<BuildEvent>(moved, { type: "build.lifted", by: put.lift }) : accept(moved);
        }
        case "remove-part":
          if (!known(command.part)) return reject(`no part "${command.part}"`);
          return accept({ type: "build.part-removed", part: command.part });
        case "recolour":
          if (!known(command.part)) return reject(`no part "${command.part}"`);
          if (!COLOUR_CODE(command.colour)) return reject("a colour is an LDraw colour code");
          return accept({ type: "build.part-recoloured", part: command.part, colour: command.colour });
        case "rename": {
          const name = command.name.trim();
          if (name === "" || name.length > 80) return reject("a name is 1 to 80 characters");
          return accept({ type: "build.renamed", name });
        }
      }
    },
    evolve(state, event) {
      const { assembly } = state;
      switch (event.type) {
        case "build.part-added":
          return {
            assembly: {
              ...assembly,
              parts: [...assembly.parts, event.part],
              connections: [...assembly.connections, ...event.connections],
              nextPartId: Math.max(assembly.nextPartId, (partIdCounter(event.part.id) ?? -1) + 1),
            },
          };
        case "build.part-moved":
          return {
            assembly: {
              ...assembly,
              parts: assembly.parts.map((p) => (p.id === event.part ? { ...p, transform: event.transform } : p)),
              connections: [
                ...assembly.connections.filter((c) => c.a !== event.part && c.b !== event.part),
                ...event.connections,
              ],
            },
          };
        case "build.lifted": {
          const only = event.parts === undefined ? undefined : new Set(event.parts);
          return {
            assembly: {
              ...assembly,
              parts: assembly.parts.map((p) =>
                only === undefined || only.has(p.id) ? { ...p, transform: lifted(p.transform, event.by) } : p,
              ),
            },
          };
        }
        case "build.group-moved": {
          const to = new Map(event.moves.map((m) => [m.part, m.transform]));
          return {
            assembly: {
              ...assembly,
              parts: assembly.parts.map((p) => {
                const t = to.get(p.id);
                return t === undefined ? p : { ...p, transform: t };
              }),
              connections: [...assembly.connections.filter((c) => to.has(c.a) === to.has(c.b)), ...event.connections],
            },
          };
        }
        case "build.part-removed": {
          const { [event.part]: _gone, ...rest } = assembly.state.parts;
          return {
            assembly: {
              ...assembly,
              parts: assembly.parts.filter((p) => p.id !== event.part),
              connections: assembly.connections.filter((c) => c.a !== event.part && c.b !== event.part),
              state: { ...assembly.state, parts: rest },
            },
          };
        }
        case "build.part-recoloured":
          return {
            assembly: {
              ...assembly,
              parts: assembly.parts.map((p) => (p.id === event.part ? { ...p, colour: event.colour } : p)),
            },
          };
        case "build.renamed":
          return { assembly: { ...assembly, name: event.name } };
      }
    },
  };
}
