// A set's models and their steps, as booklet-reader splits them. Ported (not imported) from
// reader/build.py booklet_models and checker/server.py Proto.build_steps.

import type { Layout, LayoutStep } from "./formats.ts";

/** How a step's placements relate to the finished model. */
export type StepRole =
  /** A main step: its placements are in model space. */
  | { readonly kind: "main"; readonly step: LayoutStep }
  /** A sub-step: its placements build a sub-assembly in its own space, attached later as one unit. */
  | { readonly kind: "sub"; readonly step: LayoutStep; readonly attachId: string };

export interface Model {
  /** "b<booklet>m<model>", numbered as booklet-reader numbers them. */
  readonly key: string;
  readonly booklet: number;
  /** Main and sub-steps in build order. */
  readonly steps: readonly LayoutStep[];
  /** Placement step id -> role. Attach screens ("<id>" or "<id>#<g>") map to their main step. */
  readonly roles: ReadonlyMap<string, StepRole>;
  /** Main steps, in order. */
  readonly mainSteps: readonly LayoutStep[];
}

/** Main/sub steps in build order, split into models where main numbering restarts (reader/build.py:198). */
function bookletModels(layout: Layout, booklet: number): LayoutStep[][] {
  const models: LayoutStep[][] = [];
  let current: LayoutStep[] = [];
  for (const page of layout.pages) {
    if (page.booklet !== booklet || page.pageType !== "steps") continue;
    const byNumber = (a: LayoutStep, b: LayoutStep): number => a.number - b.number;
    const mains = page.steps.filter((s) => s.context === "main").sort(byNumber);
    const subs = page.steps.filter((s) => s.context === "subassembly").sort(byNumber);
    for (const step of mains) {
      if (step.number === 1 && current.length > 0) {
        models.push(current);
        current = [];
      }
      current.push(step);
    }
    current.push(...subs);
  }
  if (current.length > 0) models.push(current);
  return models;
}

/**
 * Roles of a model's steps (checker/server.py build_steps): a main step followed by sub-steps
 * owns them; the sub-steps split into groups where their numbering restarts at 1, and group g
 * is attached on the screen "<main id>" (g = 0) or "<main id>#<g>".
 */
function rolesOf(steps: readonly LayoutStep[]): Map<string, StepRole> {
  const roles = new Map<string, StepRole>();
  let owner: LayoutStep | undefined;
  let group = -1;
  let groupSize = 0;
  for (const step of steps) {
    if (step.context === "main") {
      roles.set(step.stepId, { kind: "main", step });
      owner = step;
      group = -1;
      groupSize = 0;
    } else if (step.context === "subassembly" && owner !== undefined) {
      if (group < 0 || (step.number === 1 && groupSize > 0)) {
        group += 1;
        groupSize = 0;
        if (group > 0) roles.set(`${owner.stepId}#${group}`, { kind: "main", step: owner });
      }
      groupSize += 1;
      const attachId = group === 0 ? owner.stepId : `${owner.stepId}#${group}`;
      roles.set(step.stepId, { kind: "sub", step, attachId });
    }
  }
  return roles;
}

export function modelsOf(layout: Layout): Model[] {
  const booklets = [...new Set(layout.pages.map((p) => p.booklet))].sort((a, b) => a - b);
  return booklets.flatMap((booklet) =>
    bookletModels(layout, booklet).map((steps, index) => ({
      key: `b${booklet}m${index + 1}`,
      booklet,
      steps,
      roles: rolesOf(steps),
      mainSteps: steps.filter((s) => s.context === "main"),
    })),
  );
}
