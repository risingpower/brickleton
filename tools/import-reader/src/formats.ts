// The booklet-reader files this tool reads, as typed values. Each parser checks untrusted
// JSON and throws, naming the file and the path, on anything it does not understand.
//
// Formats verified against booklet-reader's own code (read, never run):
// - session: checker/static/app.js save() (~line 1041) and checker/server.py Proto.save
// - layout: reader/build.py booklet_models (pages[].steps[] with context "main" | "subassembly")
// - callouts: checker/server.py Proto.items (items[].item_id -> assigned inventory element_id)
// - inventory: checker/server.py Proto.items / inventory_entry (lines[].ldraw_part, ldraw_color)

/** One placed LDraw part: [ldraw id, colour code, 4x4 row-major LDU matrix, translation in the last column]. */
export type PlacedPart = readonly [ldraw: string, colour: number, matrix: readonly number[]];

export interface Placement {
  /** Step id: a layout step_id, or an attach screen "<main step_id>#<group>" for groups after the first. */
  readonly step: string;
  /** Callout item id, "sub:<chain>" for a sub-assembly attach, "demo" for a demo reference placement. */
  readonly key: string;
  readonly part: string | null;
  readonly colour: number | null;
  /** Assembly-space (or, on a sub-step, sub-assembly-space) parts. Empty for an aside placement. */
  readonly parts: readonly PlacedPart[];
  /** "Noted as placed (no snap)": counted as placed, but with no pose and no parts. */
  readonly aside: boolean;
  /** Placed with a free pose (no snap data for the part). */
  readonly free: boolean;
}

export interface Swap {
  readonly from: string | null;
  readonly to: readonly string[];
}

export interface Session {
  readonly session: string;
  readonly set: string;
  readonly model?: string;
  readonly demo: boolean;
  readonly auto: boolean;
  readonly placements: readonly Placement[];
  /** Callout item id -> the child's correction (inventory element ids). */
  readonly swaps: Readonly<Record<string, Swap>>;
}

export interface LayoutItem {
  readonly itemId: string;
  readonly qty: number;
}

export interface LayoutStep {
  readonly stepId: string;
  readonly number: number;
  readonly booklet: number;
  readonly page: number;
  readonly context: string;
  readonly items: readonly LayoutItem[];
}

export interface LayoutPage {
  readonly booklet: number;
  readonly page: number;
  readonly pageType: string;
  readonly steps: readonly LayoutStep[];
}

export interface Layout {
  readonly pages: readonly LayoutPage[];
}

export interface CalloutAssignment {
  readonly itemId: string;
  readonly assigned: string | null;
}

export interface InventoryLine {
  readonly elementId: string;
  readonly qty: number;
  readonly ldrawPart: string | null;
  readonly ldrawColour: number | null;
}

class FormatError extends Error {}

type Obj = { readonly [key: string]: unknown };

function fail(file: string, path: string, message: string): never {
  throw new FormatError(`${file}: ${path}: ${message}`);
}

function obj(value: unknown, file: string, path: string): Obj {
  if (typeof value !== "object" || value === null || Array.isArray(value)) fail(file, path, "not an object");
  return value as Obj;
}

function arr(value: unknown, file: string, path: string): readonly unknown[] {
  if (!Array.isArray(value)) fail(file, path, "not an array");
  return value;
}

function str(value: unknown, file: string, path: string): string {
  if (typeof value !== "string") fail(file, path, "not a string");
  return value;
}

function strOrNull(value: unknown, file: string, path: string): string | null {
  return value === null || value === undefined ? null : str(value, file, path);
}

function num(value: unknown, file: string, path: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) fail(file, path, "not a finite number");
  return value;
}

function int(value: unknown, file: string, path: string): number {
  const n = num(value, file, path);
  if (!Number.isSafeInteger(n)) fail(file, path, "not an integer");
  return n;
}

function intOrNull(value: unknown, file: string, path: string): number | null {
  return value === null || value === undefined ? null : int(value, file, path);
}

function bool(value: unknown, file: string, path: string): boolean {
  if (value === undefined) return false;
  if (typeof value !== "boolean") fail(file, path, "not a boolean");
  return value;
}

function field(o: Obj, key: string): unknown {
  return Object.hasOwn(o, key) ? o[key] : undefined;
}

export function parseSession(json: unknown, file: string): Session {
  const root = obj(json, file, "$");
  const placements = arr(field(root, "placements"), file, "$.placements").map((value, index) => {
    const path = `$.placements[${index}]`;
    const p = obj(value, file, path);
    const parts = arr(field(p, "parts"), file, `${path}.parts`).map((row, k): PlacedPart => {
      const rowPath = `${path}.parts[${k}]`;
      const r = arr(row, file, rowPath);
      if (r.length !== 3) fail(file, rowPath, "expected [ldraw id, colour, matrix]");
      const matrix = arr(r[2], file, `${rowPath}[2]`).map((n, j) => num(n, file, `${rowPath}[2][${j}]`));
      if (matrix.length !== 16) fail(file, `${rowPath}[2]`, `expected 16 numbers, got ${matrix.length}`);
      return [str(r[0], file, `${rowPath}[0]`), int(r[1], file, `${rowPath}[1]`), matrix];
    });
    return {
      step: str(field(p, "step"), file, `${path}.step`),
      key: str(field(p, "key"), file, `${path}.key`),
      part: strOrNull(field(p, "part"), file, `${path}.part`),
      colour: intOrNull(field(p, "colour"), file, `${path}.colour`),
      parts,
      aside: bool(field(p, "aside"), file, `${path}.aside`),
      free: bool(field(p, "free"), file, `${path}.free`),
    };
  });
  const swaps: Record<string, Swap> = {};
  const rawSwaps = field(root, "swaps");
  if (rawSwaps !== undefined) {
    for (const [key, value] of Object.entries(obj(rawSwaps, file, "$.swaps"))) {
      const path = `$.swaps.${key}`;
      const s = obj(value, file, path);
      const to = field(s, "to");
      swaps[key] = {
        from: strOrNull(field(s, "from"), file, `${path}.from`),
        to: Array.isArray(to) ? to.map((e, i) => str(e, file, `${path}.to[${i}]`)) : [str(to, file, `${path}.to`)],
      };
    }
  }
  const model = field(root, "model");
  return {
    session: str(field(root, "session"), file, "$.session"),
    set: str(field(root, "set"), file, "$.set"),
    ...(model === undefined || model === null ? {} : { model: str(model, file, "$.model") }),
    demo: bool(field(root, "demo"), file, "$.demo"),
    auto: bool(field(root, "auto"), file, "$.auto"),
    placements,
    swaps,
  };
}

export function parseLayout(json: unknown, file: string): Layout {
  const root = obj(json, file, "$");
  const pages = arr(field(root, "pages"), file, "$.pages").map((value, index): LayoutPage => {
    const path = `$.pages[${index}]`;
    const p = obj(value, file, path);
    const rawSteps = field(p, "steps");
    const steps = (rawSteps === undefined ? [] : arr(rawSteps, file, `${path}.steps`)).map((sv, si): LayoutStep => {
      const sp = `${path}.steps[${si}]`;
      const s = obj(sv, file, sp);
      const rawItems = field(s, "items");
      const items = (rawItems === undefined ? [] : arr(rawItems, file, `${sp}.items`)).map((iv, ii): LayoutItem => {
        const ip = `${sp}.items[${ii}]`;
        const it = obj(iv, file, ip);
        return {
          itemId: str(field(it, "item_id"), file, `${ip}.item_id`),
          qty: int(field(it, "qty"), file, `${ip}.qty`),
        };
      });
      return {
        stepId: str(field(s, "step_id"), file, `${sp}.step_id`),
        number: int(field(s, "number"), file, `${sp}.number`),
        booklet: int(field(s, "booklet"), file, `${sp}.booklet`),
        page: int(field(s, "page"), file, `${sp}.page`),
        context: str(field(s, "context"), file, `${sp}.context`),
        items,
      };
    });
    return {
      booklet: int(field(p, "booklet"), file, `${path}.booklet`),
      page: int(field(p, "page"), file, `${path}.page`),
      pageType: str(field(p, "page_type"), file, `${path}.page_type`),
      steps,
    };
  });
  return { pages };
}

export function parseCallouts(json: unknown, file: string): CalloutAssignment[] {
  const root = obj(json, file, "$");
  return arr(field(root, "items"), file, "$.items").map((value, index) => {
    const path = `$.items[${index}]`;
    const it = obj(value, file, path);
    return {
      itemId: str(field(it, "item_id"), file, `${path}.item_id`),
      assigned: strOrNull(field(it, "assigned"), file, `${path}.assigned`),
    };
  });
}

export function parseInventory(json: unknown, file: string): InventoryLine[] {
  const root = obj(json, file, "$");
  return arr(field(root, "lines"), file, "$.lines").map((value, index) => {
    const path = `$.lines[${index}]`;
    const l = obj(value, file, path);
    return {
      elementId: str(field(l, "element_id"), file, `${path}.element_id`),
      qty: int(field(l, "qty"), file, `${path}.qty`),
      ldrawPart: strOrNull(field(l, "ldraw_part"), file, `${path}.ldraw_part`),
      ldrawColour: intOrNull(field(l, "ldraw_color"), file, `${path}.ldraw_color`),
    };
  });
}

/** LDraw part ID as the assembly stores it: lower case, forward slashes, no ".dat". */
export function normaliseLDrawId(name: string): string {
  return name
    .trim()
    .replaceAll("\\", "/")
    .toLowerCase()
    .replace(/\.dat$/, "");
}
