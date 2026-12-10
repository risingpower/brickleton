// Hints for the Build screen's step-by-step build, as data/import/<set>/hints.json (core's BookletHints): a
// known build of each model, each part where it ends up and on the step it is put on. The known build is the reader's
// hand-checked reference (tests/reference/<set>_<model>.json) where there is one, else the build in its checker (the
// session `import-reader set` would use). A reference that stops part way is carried on from the checker's build,
// lined up with it by the parts they share. Reads only the reader's files, read-only; writes only under `out`.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  anchorOf,
  type BookletHints,
  type BookletSteps,
  composePose,
  type FitPart,
  fromRowMajor4x4,
  type HintPart,
  inversePose,
  type ModelHints,
  poseOfTransform,
  transformOfPose,
} from "@brickleton/core";
import { partsOnModel } from "./fold.ts";
import { normaliseLDrawId, type Placement, parseLayout, parseSession, type Session } from "./formats.ts";
import { SourceReader, setNumber, stringify } from "./import-set.ts";
import { type Model, modelsOf } from "./models.ts";
import { chooseSession, modelOfSession, parseSessionName, type SessionCandidate } from "./sessions.ts";

export interface HintsOptions {
  readonly readerRoot: string;
  readonly out: string;
  /** The steps the Build screen shows (importSteps): a part goes on the step whose tray wants it. */
  readonly steps?: BookletSteps;
}

/**
 * Each part on the step whose tray wants it, as the Build screen's tray does. The reader lists a sub-assembly's parts
 * sometimes on its sub-steps and sometimes all on the main step that attaches it: a part built on a sub-step whose tray
 * doesn't want it goes on that main step.
 */
export function onTraySteps(
  parts: readonly HintPart[],
  model: Model,
  steps: BookletSteps["models"][number],
): HintPart[] {
  const wanted = new Map<string, number>();
  const key = (step: string, p: HintPart): string => `${step}|${p.ldraw}|${p.colour}`;
  for (const s of steps.steps) for (const p of s.parts) wanted.set(`${s.id}|${p.ldraw}|${p.colour}`, p.qty);
  const take = (step: string, p: HintPart): boolean => {
    const left = wanted.get(key(step, p)) ?? 0;
    if (left <= 0) return false;
    wanted.set(key(step, p), left - 1);
    return true;
  };
  return parts.map((p) => {
    if (take(p.step, p)) return p;
    const role = model.roles.get(p.step);
    const main = role?.kind === "sub" ? model.roles.get(role.attachId)?.step.stepId : undefined;
    return main !== undefined && take(main, p) ? { ...p, step: main } : p;
  });
}

/**
 * A build's parts where they end up, in build order, each on the step it is put on. Main-step and attach placements
 * hold model-space parts (fold.ts); sub-step placements hold the same parts in the sub-assembly's own space, so they
 * only say which sub-step each attached part was put on.
 */
export function hintPartsOf(placements: readonly Placement[], model: Model): HintPart[] {
  const onSub = new Map<string, { ldraw: string; colour: number; step: string }[]>();
  const out: HintPart[] = [];
  for (const placement of placements) {
    const role = model.roles.get(placement.step);
    if (role === undefined || placement.aside) continue;
    if (role.kind === "sub") {
      const list = onSub.get(role.attachId) ?? [];
      for (const [ldraw, colour] of placement.parts) {
        list.push({ ldraw: normaliseLDrawId(ldraw), colour, step: role.step.stepId });
      }
      onSub.set(role.attachId, list);
      continue;
    }
    const subs = onSub.get(placement.step) ?? [];
    for (const [id, colour, matrix] of placement.parts) {
      const ldraw = normaliseLDrawId(id);
      const from = subs.findIndex((s) => s.ldraw === ldraw && s.colour === colour);
      const [sub] = from >= 0 ? subs.splice(from, 1) : [];
      out.push({ ldraw, colour, step: sub?.step ?? role.step.stepId, transform: fromRowMajor4x4(matrix) });
    }
  }
  return out;
}

/** A reference build file: [step id, [[part, colour, 4x4 row-major]]] in build order. */
function referencePlacements(json: unknown): Placement[] | undefined {
  const list = typeof json === "object" && json !== null ? (json as { placements?: unknown }).placements : undefined;
  if (!Array.isArray(list)) return undefined;
  const out: Placement[] = [];
  for (const row of list as unknown[]) {
    if (!Array.isArray(row) || typeof row[0] !== "string" || !Array.isArray(row[1])) return undefined;
    const parts = (row[1] as unknown[]).map((p) => p as [string, number, number[]]);
    if (!parts.every((p) => Array.isArray(p) && typeof p[0] === "string" && Number.isSafeInteger(p[1]))) {
      return undefined;
    }
    out.push({ step: row[0], key: "reference", part: null, colour: null, parts, aside: false, free: false });
  }
  return out;
}

const asFit = (parts: readonly HintPart[]): FitPart[] =>
  parts.map((p) => ({ ldraw: p.ldraw, colour: p.colour, pose: poseOfTransform(p.transform) }));

export function importHints(
  set: string,
  options: HintsOptions,
): { hints: BookletHints; written: string[]; summary: string } {
  if (!/^[0-9]+(-[0-9]+)?$/.test(set)) throw new Error(`not a set number: ${set}`);
  const reader = new SourceReader(options.readerRoot);
  const bare = set.replace(/-1$/, "");
  const run = `data/runs/${bare}`;
  const models = modelsOf(parseLayout(reader.json(`${run}/layout.json`), `${run}/layout.json`));
  const keys = new Set(models.map((m) => m.key));

  // The checker's builds, chosen as `import-reader set` chooses them.
  const sessions: { candidate: SessionCandidate; session: Session }[] = [];
  for (const file of reader.has(`${run}/proto`) ? reader.list(`${run}/proto`) : []) {
    const name = parseSessionName(file);
    if (name === undefined || name.auto || (name.model !== undefined && !keys.has(name.model))) continue;
    const session = parseSession(reader.json(`${run}/proto/${file}`), `${run}/proto/${file}`);
    const key = modelOfSession(
      session.model,
      name,
      session.placements.map((p) => p.step),
      models,
    );
    const owner = models.find((m) => m.key === key);
    if (owner === undefined) continue;
    const progress = partsOnModel(session, owner);
    sessions.push({ candidate: { name, model: key, demo: session.demo, auto: false, progress }, session });
  }

  const out: ModelHints[] = [];
  const lines: string[] = [];
  for (const model of models) {
    const chosen = chooseSession(
      model.key,
      sessions.map((s) => s.candidate),
    ).chosen;
    const session = sessions.find((s) => s.candidate === chosen)?.session;
    const trays = options.steps?.models.find((m) => m.key === model.key);
    const placed = (list: readonly Placement[]): HintPart[] => {
      const parts = hintPartsOf(list, model);
      return trays === undefined ? parts : onTraySteps(parts, model, trays);
    };
    const fromSession = session === undefined ? [] : placed(session.placements);
    const refRel = `tests/reference/${bare}_${model.key}.json`;
    const refPlacements = reader.has(refRel) ? referencePlacements(reader.json(refRel)) : undefined;
    const fromReference = refPlacements === undefined ? [] : placed(refPlacements);

    if (fromReference.length === 0) {
      if (fromSession.length === 0) continue;
      out.push({ key: model.key, source: "session", parts: fromSession });
      lines.push(`${model.key}: ${fromSession.length} parts from the checker's build`);
      continue;
    }
    // Steps the reference doesn't reach come from the checker's build, turned into the reference's frame.
    const order = new Map(model.steps.map((s, i) => [s.stepId, i]));
    const reached = Math.max(...fromReference.map((p) => order.get(p.step) ?? -1));
    const beyond = fromSession.filter((p) => (order.get(p.step) ?? -1) > reached);
    const anchor = beyond.length === 0 ? undefined : anchorOf(fromReference, asFit(fromSession));
    const carried =
      anchor === undefined
        ? []
        : beyond.map((p) => ({
            ...p,
            transform: transformOfPose(composePose(inversePose(anchor), poseOfTransform(p.transform))),
          }));
    out.push({ key: model.key, source: "reference", parts: [...fromReference, ...carried] });
    lines.push(
      `${model.key}: ${fromReference.length} parts from the reference build` +
        (carried.length > 0 ? `, ${carried.length} more from the checker's build` : ""),
    );
  }

  const hints: BookletHints = { format: "brickleton-hints", version: 1, set: setNumber(set), models: out };
  const importDir = join(options.out, "import", set);
  mkdirSync(importDir, { recursive: true });
  const target = join(importDir, "hints.json");
  writeFileSync(target, stringify(hints));
  return {
    hints,
    written: [target],
    summary: lines.length > 0 ? `hints: ${lines.join("; ")}` : "hints: no model has a known build",
  };
}
