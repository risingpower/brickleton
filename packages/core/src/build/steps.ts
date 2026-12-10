// Building a set step by step: a set's booklet steps as the Build screen reads them, from the file
// `pnpm import-reader steps <set>` writes (data/import/<set>/steps.json). Booklet-reader reads the booklet; this is
// only what each step asks for. The parts placed on a step are counted against it, so the tray shows what is left.
// Version 2 adds each step's `maybe`: what a piece the reader couldn't identify is probably. Version 1 still reads.

export const STEPS_FORMAT = "brickleton-steps";
export const STEPS_VERSION = 2;

export interface StepPart {
  readonly ldraw: string;
  readonly colour: number;
  readonly qty: number;
}

export interface BookletStep {
  /** The reader's step id. */
  readonly id: string;
  /** The number printed in the booklet. */
  readonly number: number;
  /** A sub-assembly step (built apart in the booklet; here it is built in place on the model). */
  readonly sub: boolean;
  /** The booklet page's picture, a file name beside steps.json under pages/, when the reader has one. */
  readonly page: string | null;
  /** Where the step's number is on the page, as fractions of its width and height. */
  readonly at: readonly [number, number] | null;
  readonly parts: readonly StepPart[];
  /** Pieces the reader could not identify on this step. */
  readonly unknown: number;
  /**
   * What those pieces probably are, likeliest first: the set's parts that no step claims. `qty` is how many the
   * set has spare. Empty when nothing is unidentified.
   */
  readonly maybe: readonly StepPart[];
}

export interface BookletModel {
  /** "b<booklet>m<model>", as the reader numbers them. */
  readonly key: string;
  readonly steps: readonly BookletStep[];
}

export interface BookletSteps {
  readonly format: typeof STEPS_FORMAT;
  readonly version: typeof STEPS_VERSION;
  /** "60009-1" */
  readonly set: string;
  readonly models: readonly BookletModel[];
}

type Obj = Readonly<Record<string, unknown>>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const field = (o: Obj, key: string): unknown => (Object.hasOwn(o, key) ? o[key] : undefined);
const isCount = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;
const isFraction = (v: unknown): v is number => typeof v === "number" && v >= 0 && v <= 1;
const NAME = /^[\w.-]+$/;

/** Reads a steps file, or says what is wrong with it. */
export function parseBookletSteps(
  json: unknown,
): { readonly ok: true; readonly steps: BookletSteps } | { readonly ok: false; readonly errors: readonly string[] } {
  const errors: string[] = [];
  const bad = (path: string, what: string): void => {
    errors.push(`${path}: ${what}`);
  };
  if (!isObj(json)) return { ok: false, errors: ["$: not an object"] };
  if (field(json, "format") !== STEPS_FORMAT) bad("$.format", `not "${STEPS_FORMAT}"`);
  const version = field(json, "version");
  if (version !== 1 && version !== STEPS_VERSION) bad("$.version", `not 1 or ${STEPS_VERSION}`);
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
    const steps = field(m, "steps");
    if (!Array.isArray(steps)) {
      bad(`${path}.steps`, "not an array");
      continue;
    }
    for (const [j, s] of steps.entries()) {
      const sp = `${path}.steps[${j}]`;
      if (!isObj(s)) {
        bad(sp, "not an object");
        continue;
      }
      if (typeof field(s, "id") !== "string") bad(`${sp}.id`, "not a string");
      if (!isCount(field(s, "number"))) bad(`${sp}.number`, "not a count");
      if (typeof field(s, "sub") !== "boolean") bad(`${sp}.sub`, "not true or false");
      const page = field(s, "page");
      if (page !== null && !(typeof page === "string" && NAME.test(page))) bad(`${sp}.page`, "not a file name or null");
      const at = field(s, "at");
      if (at !== null && !(Array.isArray(at) && at.length === 2 && at.every(isFraction))) {
        bad(`${sp}.at`, "not two fractions or null");
      }
      if (!isCount(field(s, "unknown"))) bad(`${sp}.unknown`, "not a count");
      checkParts(field(s, "parts"), `${sp}.parts`, bad);
      if (version !== 1) checkParts(field(s, "maybe"), `${sp}.maybe`, bad);
    }
  }
  if (errors.length > 0) return { ok: false, errors };
  const read = json as unknown as BookletSteps;
  if (version === STEPS_VERSION) return { ok: true, steps: read };
  // Version 1 had no `maybe`.
  return {
    ok: true,
    steps: {
      ...read,
      version: STEPS_VERSION,
      models: read.models.map((m) => ({ ...m, steps: m.steps.map((s) => ({ ...s, maybe: [] })) })),
    },
  };
}

function checkParts(parts: unknown, path: string, bad: (path: string, what: string) => void): void {
  if (!Array.isArray(parts)) {
    bad(path, "not an array");
    return;
  }
  for (const [k, p] of parts.entries()) {
    const pp = `${path}[${k}]`;
    if (!isObj(p)) {
      bad(pp, "not an object");
      continue;
    }
    const ldraw = field(p, "ldraw");
    if (typeof ldraw !== "string" || ldraw === "") bad(`${pp}.ldraw`, "not a part id");
    if (!isCount(field(p, "colour"))) bad(`${pp}.colour`, "not a colour code");
    const qty = field(p, "qty");
    if (!isCount(qty) || qty === 0) bad(`${pp}.qty`, "not a positive count");
  }
}

/** What a step still wants, given the parts put on while on it: its parts less those placed, in its order. */
export function stillToPlace(
  step: BookletStep,
  placed: readonly { readonly ldraw: string; readonly colour: number }[],
): StepPart[] {
  const used = new Map<string, number>();
  for (const p of placed) used.set(`${p.ldraw}|${p.colour}`, (used.get(`${p.ldraw}|${p.colour}`) ?? 0) + 1);
  const left: StepPart[] = [];
  for (const part of step.parts) {
    const key = `${part.ldraw}|${part.colour}`;
    const take = Math.min(part.qty, used.get(key) ?? 0);
    used.set(key, (used.get(key) ?? 0) - take);
    if (part.qty > take) left.push({ ...part, qty: part.qty - take });
  }
  return left;
}

/**
 * What a step still wants, given the parts put on while on it: its parts left (as `stillToPlace`), how many of its
 * unidentified pieces are still to find, and the likely candidates for them. A placed part the step doesn't list
 * but that is one of its candidates counts as one of the unidentified pieces. `known` is what a known build of the
 * model puts on this step: what it has beyond the step's listed parts comes first among the candidates.
 */
export function stepNeeds(
  step: BookletStep,
  placed: readonly { readonly ldraw: string; readonly colour: number }[],
  known: readonly { readonly ldraw: string; readonly colour: number }[] = [],
): { readonly left: StepPart[]; readonly unknown: number; readonly maybe: StepPart[] } {
  const left = stillToPlace(step, placed);
  // The placed parts the listed parts didn't take.
  const extra = new Map<string, number>();
  for (const p of placed) extra.set(`${p.ldraw}|${p.colour}`, (extra.get(`${p.ldraw}|${p.colour}`) ?? 0) + 1);
  for (const part of step.parts) {
    const key = `${part.ldraw}|${part.colour}`;
    extra.set(key, Math.max(0, (extra.get(key) ?? 0) - part.qty));
  }
  // The known build's parts on this step that the listed parts don't account for, then the step's own candidates.
  const candidates: StepPart[] = [];
  for (const part of countOf(known)) {
    const listed = step.parts.find((l) => l.ldraw === part.ldraw && l.colour === part.colour)?.qty ?? 0;
    if (part.qty > listed) candidates.push({ ...part, qty: part.qty - listed });
  }
  for (const part of step.maybe) {
    if (!candidates.some((c) => c.ldraw === part.ldraw && c.colour === part.colour)) candidates.push(part);
  }
  let unknown = step.unknown;
  const maybe: StepPart[] = [];
  for (const part of candidates) {
    const key = `${part.ldraw}|${part.colour}`;
    const used = Math.min(part.qty, unknown, extra.get(key) ?? 0);
    unknown -= used;
    extra.set(key, (extra.get(key) ?? 0) - used);
    if (part.qty > used) maybe.push({ ...part, qty: part.qty - used });
  }
  return { left, unknown, maybe: unknown > 0 ? maybe : [] };
}

/** Parts as a step lists them: one entry per part and colour, with how many, in first-seen order. */
function countOf(parts: readonly { readonly ldraw: string; readonly colour: number }[]): StepPart[] {
  const list: StepPart[] = [];
  for (const p of parts) {
    const at = list.findIndex((l) => l.ldraw === p.ldraw && l.colour === p.colour);
    const was = list[at];
    if (was !== undefined) list[at] = { ...was, qty: was.qty + 1 };
    else list.push({ ldraw: p.ldraw, colour: p.colour, qty: 1 });
  }
  return list;
}

/**
 * The booklet's pieces built apart (its sub-builds), as indices into the model's steps. A booklet draws a piece built
 * apart in a frame of smaller steps beside a step; the piece is those smaller steps. Where they list no parts of their
 * own, the reader has listed the frame's parts on the step beside it, so that step is the piece's too (it then has
 * nothing of its own for the model). A callout's steps count up from 1, so one counting from 1 again is another
 * piece. Only pieces with something to build, once something is on the model to build them apart from.
 */
export function subBuilds(model: BookletModel): number[][] {
  const has = (i: number): boolean => (model.steps[i]?.parts.length ?? 0) + (model.steps[i]?.unknown ?? 0) > 0;
  const runs: number[][] = [];
  model.steps.forEach((s, i) => {
    if (!s.sub) return;
    const last = runs.at(-1);
    const before = model.steps[i - 1];
    // A callout's steps count up from 1: one counting from 1 again is the next callout.
    if (last !== undefined && last.at(-1) === i - 1 && before !== undefined && s.number > before.number) last.push(i);
    else runs.push([i]);
  });
  const out: number[][] = [];
  for (const run of runs) {
    const first = run[0] ?? 0;
    const piece = run.some(has)
      ? run
      : first > 0 && !(model.steps[first - 1]?.sub ?? true) && has(first - 1)
        ? [first - 1, ...run]
        : undefined;
    // Built apart from the model: only once something is on the model (a callout that is the whole model isn't).
    const start = piece?.[0] ?? 0;
    if (piece !== undefined && model.steps.slice(0, start).some((_, i) => has(i))) out.push(piece);
  }
  return out;
}

/** A piece built apart as one step: all its steps' parts, unidentified pieces and candidates, under its first step. */
export function asOneStep(model: BookletModel, steps: readonly number[]): BookletStep | undefined {
  const all = steps.map((i) => model.steps[i]).filter((s): s is BookletStep => s !== undefined);
  const [first] = all;
  if (first === undefined) return undefined;
  const sum = (lists: readonly (readonly StepPart[])[]): StepPart[] => {
    const out: StepPart[] = [];
    for (const p of lists.flat()) {
      const at = out.findIndex((o) => o.ldraw === p.ldraw && o.colour === p.colour);
      const was = out[at];
      if (was !== undefined) out[at] = { ...was, qty: was.qty + p.qty };
      else out.push({ ...p });
    }
    return out;
  };
  return {
    ...first,
    parts: sum(all.map((s) => s.parts)),
    unknown: all.reduce((n, s) => n + s.unknown, 0),
    // Each step's candidates are the set's spares: the same pieces, so the most any step offers.
    maybe: all
      .flatMap((s) => s.maybe)
      .reduce<StepPart[]>((out, p) => {
        const was = out.find((o) => o.ldraw === p.ldraw && o.colour === p.colour);
        if (was === undefined) out.push({ ...p });
        else out.splice(out.indexOf(was), 1, { ...was, qty: Math.max(was.qty, p.qty) });
        return out;
      }, []),
  };
}
