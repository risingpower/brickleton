// Folding a checker session into the parts on the model.
//
// Session semantics (checker/static/app.js, read not run):
// - Every placement on a main step, or on an attach screen, holds model-space parts
//   (`parts: transform(unit, m)`, app.js:609-623). An attach placement's unit is the whole
//   sub-assembly built so far (`unitFor` / `subModel`, app.js:211-213, 233), so it already
//   holds every part of the sub-assembly.
// - A placement on a sub-step holds parts in the sub-assembly's own space (the sub chain is
//   built on its own: `history`/`sameChain`, app.js:198-207). Those parts reach the model only
//   through the attach placement, so they are not added again here.
// - `aside: true` marks "Noted as placed (no snap)" (app.js:621-624): counted as placed, but with
//   no pose and no parts. Taking a part back off the model, and undo, remove the placement
//   outright (app.js:667, 1001), so the file never holds them.
// - Swapped callout parts already show in `part`/`colour` and in `parts` (withOverride, app.js:224-230).
// - Matrices are row-major 4x4 in LDraw axes and LDU (-Y up, app.js:1-3, 22-30), translation in
//   the last column, the same layout reader/ldraw/parse.py ref_matrix builds from a type-1 line.

import { fromRowMajor4x4, type Part, partIdFor } from "@brickleton/core";
import { normaliseLDrawId, type Placement, type Session } from "./formats.ts";
import type { Model } from "./models.ts";

export interface FoldCounts {
  readonly total: number;
  /** Placements on main steps and attach screens, whose parts are on the model. */
  readonly onModel: number;
  /** Placements on sub-steps (their parts arrive with the attach placement). */
  readonly subAssembly: number;
  /** "Noted as placed" without a pose: dropped, no parts. */
  readonly aside: number;
  /** Sub-step placements whose sub-assembly was never attached: not on the model. */
  readonly unattached: number;
}

export interface Fold {
  readonly parts: readonly Part[];
  readonly counts: FoldCounts;
  /** Parts (ldraw, colour) of aside placements, by callout part. */
  readonly asideParts: readonly { readonly ldraw: string; readonly colour: number | null }[];
  /** Parts built into sub-assemblies that were never attached. */
  readonly unattachedParts: readonly { readonly ldraw: string; readonly colour: number }[];
  /** The last main step that has a placement on the model, and its index among main steps (1-based). */
  readonly lastMainStep?: { readonly stepId: string; readonly number: number; readonly index: number };
}

export class FoldError extends Error {}

/** Parts a session has on the model (without building them), for choosing between sessions. */
export function partsOnModel(session: Session, model: Model): number {
  return session.placements.reduce(
    (sum, p) => (!p.aside && model.roles.get(p.step)?.kind === "main" ? sum + p.parts.length : sum),
    0,
  );
}

/** The model's parts in build order, with stable IDs p0, p1, ... */
export function foldSession(session: Session, model: Model): Fold {
  const parts: Part[] = [];
  const attached = new Set<string>();
  const subPlacements: { placement: Placement; attachId: string }[] = [];
  const asideParts: { ldraw: string; colour: number | null }[] = [];
  let onModel = 0;
  let aside = 0;
  let lastMain: Fold["lastMainStep"];

  session.placements.forEach((placement, index) => {
    const role = model.roles.get(placement.step);
    if (role === undefined) {
      throw new FoldError(`placement ${index} is on step "${placement.step}", which is not a step of ${model.key}`);
    }
    if (placement.aside) {
      aside += 1;
      if (placement.parts.length > 0) {
        throw new FoldError(`placement ${index} is aside but holds parts; this importer does not know what that means`);
      }
      asideParts.push({ ldraw: normaliseLDrawId(placement.part ?? "unknown"), colour: placement.colour });
      return;
    }
    if (role.kind === "sub") {
      subPlacements.push({ placement, attachId: role.attachId });
      return;
    }
    onModel += 1;
    attached.add(placement.step);
    const mainIndex = model.mainSteps.indexOf(role.step);
    if (placement.parts.length > 0 && (lastMain === undefined || mainIndex + 1 > lastMain.index)) {
      lastMain = { stepId: role.step.stepId, number: role.step.number, index: mainIndex + 1 };
    }
    for (const [ldraw, colour, matrix] of placement.parts) {
      let transform: Part["transform"];
      try {
        transform = fromRowMajor4x4(matrix);
      } catch (error) {
        throw new FoldError(`placement ${index}: ${error instanceof Error ? error.message : String(error)}`);
      }
      parts.push({
        id: partIdFor(parts.length),
        ldraw: normaliseLDrawId(ldraw),
        colour,
        transform,
        step: placement.step,
      });
    }
  });

  const unattached = subPlacements.filter((s) => !attached.has(s.attachId));
  return {
    parts,
    counts: {
      total: session.placements.length,
      onModel,
      subAssembly: subPlacements.length,
      aside,
      unattached: unattached.length,
    },
    asideParts,
    unattachedParts: unattached.flatMap((s) =>
      s.placement.parts.map(([ldraw, colour]) => ({ ldraw: normaliseLDrawId(ldraw), colour })),
    ),
    ...(lastMain === undefined ? {} : { lastMainStep: lastMain }),
  };
}
