// A set's parts list from the local Rebrickable data (data/rebrickable/, see pnpm catalogue), and the part cache
// those parts need: shared by pnpm standin (a stand-in from the parts) and pnpm set-parts (the parts themselves, for
// the Build screen's tray). Reads and writes only under data/.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { type InventoryItem, newestInventory, setInventoryFromCsv } from "@brickleton/adapters";
import {
  type Bounds,
  SET_PARTS_FORMAT,
  SET_PARTS_VERSION,
  type SetPart,
  type SetParts,
  trayGroupOf,
} from "@brickleton/core";

export const repoRoot = resolve(import.meta.dirname, "../../..");
export const data = join(repoRoot, "data");
const rebrickable = join(data, "rebrickable");
const cacheDir = join(data, "cache/parts");

export interface CacheIndex {
  readonly parts: Readonly<Record<string, { readonly title: string; readonly bounds: Bounds }>>;
}

export const readCache = (): CacheIndex =>
  existsSync(join(cacheDir, "index.json"))
    ? (JSON.parse(readFileSync(join(cacheDir, "index.json"), "utf8")) as CacheIndex)
    : { parts: {} };

/** Only the rows of one inventory from inventory_parts.csv (it is large), with the header. */
function inventoryRows(inventory: string): string {
  const text = readFileSync(join(rebrickable, "inventory_parts.csv"), "utf8");
  const header = text.slice(0, text.indexOf("\n") + 1);
  const prefix = `${inventory},`;
  return (
    header +
    text
      .split("\n")
      .filter((line) => line.startsWith(prefix))
      .join("\n")
  );
}

/** "60009" or "60009-1" as Rebrickable numbers it ("60009-1"), or undefined if it isn't a set number. */
export function setNumberOf(arg: string | undefined): string | undefined {
  if (arg === undefined || !/^[0-9A-Za-z]+(-[0-9]+)?$/.test(arg)) return undefined;
  return /-\d+$/.test(arg) ? arg : `${arg}-1`;
}

/**
 * A set's parts (spares left out) from its newest Rebrickable inventory: those the LDraw library has, and a count of
 * the pieces it can't offer (no LDraw colour, or a part the library lacks). Undefined if Rebrickable has no list.
 */
export function setInventory(set: string): { items: InventoryItem[]; missing: number } | undefined {
  const read = (name: string) => readFileSync(join(rebrickable, name), "utf8");
  const inventories = read("inventories.csv");
  const inventory = newestInventory(inventories, set);
  if (inventory === undefined) return undefined;
  const { items, skipped } = setInventoryFromCsv(
    {
      inventories,
      inventoryParts: inventoryRows(inventory),
      parts: read("parts.csv"),
      categories: read("part_categories.csv"),
      partMappings: read("part_mappings.csv"),
      colorMappings: read("color_mappings.csv"),
    },
    set,
  );
  const inLibrary = (part: string) => existsSync(join(data, "ldraw/ldraw/parts", `${part}.dat`));
  const usable = items.filter((i) => inLibrary(i.part));
  const notInLibrary = items.filter((i) => !inLibrary(i.part)).reduce((n, i) => n + i.quantity, 0);
  return { items: usable, missing: skipped + notInLibrary };
}

/**
 * Converts what the part cache lacks of `wanted` (pnpm parts) and returns the cache index after. The converter
 * rewrites the whole index, so it gets every part already there as well (it is deterministic, so those come out the
 * same). `list` names the request file it writes under data/cache/.
 */
export function intoCache(wanted: readonly string[], list: string): CacheIndex {
  const cache = readCache();
  const lacking = [...new Set(wanted)].filter((p) => !Object.hasOwn(cache.parts, p));
  if (lacking.length === 0) return cache;
  console.log(`converting ${lacking.length} part(s) into the cache…`);
  const file = join(data, "cache", list);
  mkdirSync(join(data, "cache"), { recursive: true });
  writeFileSync(file, `${JSON.stringify({ parts: [...new Set([...Object.keys(cache.parts), ...wanted])].sort() })}\n`);
  const run = spawnSync(process.execPath, [join(repoRoot, "packages/parts/src/cli.ts"), file], {
    cwd: repoRoot,
    encoding: "utf8",
  });
  const failures = /FAILURES \((\d+)\)/.exec(run.stdout)?.[1];
  if (failures !== undefined && failures !== "0") console.log(`  ${failures} part(s) could not be converted; left out`);
  return readCache();
}

/**
 * The Build screen's file of a set's parts (core's SetParts), from its inventory and the part cache: each part the
 * cache has, in its tray group (stickers left out), ordered by name; pieces it can't offer counted as missing.
 */
export function setPartsOf(
  set: string,
  inventory: { readonly items: readonly InventoryItem[]; readonly missing: number },
  cache: CacheIndex,
): SetParts {
  let missing = inventory.missing;
  const parts: SetPart[] = [];
  for (const i of inventory.items) {
    const group = trayGroupOf(i.category);
    if (group === undefined) continue;
    if (!Object.hasOwn(cache.parts, i.part)) {
      missing += i.quantity;
      continue;
    }
    parts.push({ ldraw: i.part, colour: i.colour, qty: i.quantity, name: i.name || i.part, group });
  }
  parts.sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }) || a.colour - b.colour);
  return { format: SET_PARTS_FORMAT, version: SET_PARTS_VERSION, set, parts, missing };
}

/** Writes a set's parts file to data/sets/<set>.parts.json, and says where. */
export function writeSetParts(parts: SetParts): string {
  const dir = join(data, "sets");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${parts.set}.parts.json`);
  writeFileSync(file, `${JSON.stringify(parts, null, 2)}\n`);
  return file;
}
