// Choosing the session that holds a model's current build. The checker saves its whole state
// on every change (checker/static/app.js save()), so the newest file of a session is the build
// so far, and the newest session is the current build.

import type { Model } from "./models.ts";

export interface SessionName {
  readonly file: string;
  /** Model key from the file name; absent for the oldest files ("session-<time>.json"). */
  readonly model?: string;
  /** Written by an automatic builder ("auto-" prefix), not by a person. */
  readonly auto: boolean;
  /** ISO time the session started, from the file name. */
  readonly startedAt: string;
}

const NAME = /^(auto-)?(?:([A-Za-z0-9_]+)-)?session-(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})(?:-(\d{3}))?Z?\.json$/;

/** Parses a checker session file name; undefined for any other file. */
export function parseSessionName(file: string): SessionName | undefined {
  const m = NAME.exec(file);
  if (m === null) return undefined;
  const [, auto, model, date, hh, mm, ss, ms] = m;
  return {
    file,
    ...(model === undefined ? {} : { model }),
    auto: auto !== undefined,
    startedAt: `${date}T${hh}:${mm}:${ss}.${ms ?? "000"}Z`,
  };
}

/** What the chooser needs from a session file once it has been read. */
export interface SessionCandidate {
  readonly name: SessionName;
  readonly model: string | undefined;
  readonly demo: boolean;
  readonly auto: boolean;
  /** Parts the session has on the model (used by `pick: "furthest"`). */
  readonly progress: number;
}

export interface Choice {
  readonly chosen?: SessionCandidate;
  /** Every candidate for the model, newest first, with why it was or was not used. */
  readonly considered: readonly { readonly file: string; readonly verdict: string }[];
}

export interface ChoiceOptions {
  /** Treat demo sessions like any other (by default they are used only when nothing else exists). */
  readonly includeDemo?: boolean;
  /**
   * "furthest" (default): the session with the most parts on the model, newest first among equals,
   *   so a rebuild in progress never hides a finished build.
   * "newest": the newest session is the current build
   * (for when a fresh session in another browser has superseded a finished build).
   */
  readonly pick?: "newest" | "furthest";
}

function newestFirst(a: SessionCandidate, b: SessionCandidate): number {
  if (a.name.startedAt !== b.name.startedAt) return a.name.startedAt < b.name.startedAt ? 1 : -1;
  return a.name.file < b.name.file ? 1 : a.name.file > b.name.file ? -1 : 0;
}

/**
 * The newest session for the model, preferring real builds: automatic builds are never used,
 * demo sessions (the checker's demo mode, which loads the hand-verified reference build) only
 * when no other session exists, unless `includeDemo`.
 */
export function chooseSession(
  key: string,
  candidates: readonly SessionCandidate[],
  options: ChoiceOptions = {},
): Choice {
  const mine = candidates.filter((c) => c.model === key).sort(newestFirst);
  const furthest = options.pick !== "newest";
  const order = (list: SessionCandidate[]): SessionCandidate[] =>
    furthest ? [...list].sort((a, b) => b.progress - a.progress || newestFirst(a, b)) : list;
  const eligible = order(mine.filter((c) => !c.auto));
  const real = options.includeDemo === true ? eligible : eligible.filter((c) => !c.demo);
  const chosen = real[0] ?? eligible[0];
  const used = furthest ? "used (most parts on the model)" : "used (newest)";
  const passed = furthest ? "ignored (fewer parts on the model)" : "ignored (older)";
  const considered = mine.map((c) => ({
    file: c.name.file,
    verdict:
      c === chosen
        ? c.demo && options.includeDemo !== true
          ? "used (demo session: no other session exists)"
          : used
        : c.auto
          ? "ignored (automatic build)"
          : c.demo && options.includeDemo !== true
            ? "ignored (demo session)"
            : passed,
  }));
  return chosen === undefined ? { considered } : { chosen, considered };
}

/** The model a session belongs to: its `model` field, else its file name, else the steps it placed. */
export function modelOfSession(
  fieldModel: string | undefined,
  name: SessionName,
  steps: readonly string[],
  models: readonly Model[],
): string | undefined {
  if (fieldModel !== undefined) return fieldModel;
  if (name.model !== undefined) return name.model;
  const owners = new Set(steps.map((step) => models.find((m) => m.roles.has(step))?.key));
  if (owners.size !== 1) return undefined;
  const [owner] = owners;
  return owner;
}
