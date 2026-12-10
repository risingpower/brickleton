// A set's own parts for the Build screen's tray: what is in the box, from its Rebrickable parts list, as
// `pnpm set-parts <set>` writes it (data/sets/<set>.parts.json). Building from them counts each placed part against
// the box, so the tray shows how many of each are left. Grouped as the loose bin is, with a set's minifigure bits in
// their own group.

export const SET_PARTS_FORMAT = "brickleton-set-parts";
export const SET_PARTS_VERSION = 1;

/** The tray groups a set's parts go in, in the order the tray shows them. */
export const SET_TRAY_GROUPS = [
  "Bricks",
  "Plates",
  "Tiles",
  "Slopes",
  "Round",
  "Windows & doors",
  "Wheels & vehicles",
  "Technic",
  "Minifig bits",
  "Other",
] as const;
export type SetTrayGroup = (typeof SET_TRAY_GROUPS)[number];

export interface SetPart {
  /** LDraw part ID, lower case. */
  readonly ldraw: string;
  /** LDraw colour code. */
  readonly colour: number;
  readonly qty: number;
  /** Rebrickable's name, e.g. "Brick 1 x 4". */
  readonly name: string;
  readonly group: SetTrayGroup;
}

export interface SetParts {
  readonly format: typeof SET_PARTS_FORMAT;
  readonly version: typeof SET_PARTS_VERSION;
  /** "60009-1" */
  readonly set: string;
  readonly parts: readonly SetPart[];
  /** Pieces in the box the game can't offer (no LDraw colour or part to draw), counted. */
  readonly missing: number;
}

/**
 * The tray group for a Rebrickable part category, or undefined for what isn't built with (stickers). The categories
 * are Rebrickable's names (part_categories.csv).
 */
export function trayGroupOf(category: string): SetTrayGroup | undefined {
  const c = category.toLowerCase();
  if (c === "stickers") return undefined;
  if (c.startsWith("minifig") || c.startsWith("minidoll")) return "Minifig bits";
  if (c.startsWith("technic") || c === "pneumatics" || c === "gear parts") return "Technic";
  if (c.startsWith("bricks sloped") || c.startsWith("bricks curved") || c.startsWith("bricks wedged")) return "Slopes";
  if (c.startsWith("bricks round") || c.startsWith("plates round") || c.startsWith("tiles round")) return "Round";
  if (c.startsWith("bricks")) return "Bricks";
  if (c.startsWith("plates") || c === "baseplates") return "Plates";
  if (c.startsWith("tiles")) return "Tiles";
  if (c === "windows and doors" || c.startsWith("windscreens") || c === "panels") return "Windows & doors";
  if (c === "wheels and tyres" || c.startsWith("transportation")) return "Wheels & vehicles";
  return "Other";
}

type Obj = Readonly<Record<string, unknown>>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const field = (o: Obj, key: string): unknown => (Object.hasOwn(o, key) ? o[key] : undefined);
const isCount = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;
const PART = /^[\w.-]+$/;
const SET = /^[0-9A-Za-z]+-[0-9]+$/;

/** Reads a set's parts file, or says what is wrong with it. */
export function parseSetParts(
  json: unknown,
): { readonly ok: true; readonly parts: SetParts } | { readonly ok: false; readonly errors: readonly string[] } {
  const errors: string[] = [];
  if (!isObj(json)) return { ok: false, errors: ["not an object"] };
  if (field(json, "format") !== SET_PARTS_FORMAT) errors.push(`format is not "${SET_PARTS_FORMAT}"`);
  if (field(json, "version") !== SET_PARTS_VERSION) errors.push(`version is not ${SET_PARTS_VERSION}`);
  const set = field(json, "set");
  if (typeof set !== "string" || !SET.test(set)) errors.push("set is not a set number");
  const missing = field(json, "missing");
  if (!isCount(missing)) errors.push("missing is not a count");
  const list = field(json, "parts");
  const parts: SetPart[] = [];
  if (!Array.isArray(list)) errors.push("parts is not a list");
  else {
    list.forEach((p: unknown, i) => {
      const ldraw = isObj(p) ? field(p, "ldraw") : undefined;
      const colour = isObj(p) ? field(p, "colour") : undefined;
      const qty = isObj(p) ? field(p, "qty") : undefined;
      const name = isObj(p) ? field(p, "name") : undefined;
      const group = isObj(p) ? field(p, "group") : undefined;
      if (
        typeof ldraw !== "string" ||
        !PART.test(ldraw) ||
        !isCount(colour) ||
        !isCount(qty) ||
        qty === 0 ||
        typeof name !== "string" ||
        !SET_TRAY_GROUPS.includes(group as SetTrayGroup)
      ) {
        errors.push(`parts[${i}] is not a part, colour, quantity, name and tray group`);
        return;
      }
      parts.push({ ldraw, colour, qty, name, group: group as SetTrayGroup });
    });
  }
  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    parts: {
      format: SET_PARTS_FORMAT,
      version: SET_PARTS_VERSION,
      set: set as string,
      parts,
      missing: missing as number,
    },
  };
}

export interface SetPartLeft extends SetPart {
  /** How many of it are still in the box: its quantity less those on the model (never below 0). */
  readonly left: number;
}

export interface SetTrayGroupParts {
  readonly group: SetTrayGroup;
  readonly parts: readonly SetPartLeft[];
}

/** A part's ID without its mould-variant letter ("3023b" and "3023" are the same part to a builder). */
const mould = (ldraw: string): string => ldraw.toLowerCase().replace(/(\d)[a-z]$/, "$1");

/**
 * The tray of a set's parts with a model built from them: each part with how many are left, in tray groups (empty
 * groups left out; within a group the file's order). The model's parts are counted against the box by part and
 * colour: the same part ID first, then the same part in another mould variant (a booklet's "3023b" takes from the
 * box's "3023"). A model part the box doesn't have takes nothing.
 */
export function setPartsLeft(
  set: SetParts,
  model: readonly { readonly ldraw: string; readonly colour: number }[],
): readonly SetTrayGroupParts[] {
  const left = set.parts.map((p) => p.qty);
  const take = (match: (p: SetPart, ldraw: string) => boolean, part: { ldraw: string; colour: number }): boolean => {
    const i = set.parts.findIndex((p, k) => (left[k] ?? 0) > 0 && p.colour === part.colour && match(p, part.ldraw));
    if (i < 0) return false;
    left[i] = (left[i] ?? 0) - 1;
    return true;
  };
  const unmatched = model.filter((p) => !take((s, ldraw) => s.ldraw === ldraw.toLowerCase(), p));
  for (const p of unmatched) take((s, ldraw) => mould(s.ldraw) === mould(ldraw), p);
  const counted = set.parts.map((p, i) => ({ ...p, left: left[i] ?? 0 }));
  return SET_TRAY_GROUPS.flatMap((group) => {
    const parts = counted.filter((p) => p.group === group);
    return parts.length === 0 ? [] : [{ group, parts }];
  });
}
