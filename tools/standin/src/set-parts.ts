// pnpm set-parts <set>: a set's own parts for the Build screen's tray, from its Rebrickable parts list
// (data/rebrickable/, see pnpm catalogue). Converts any the part cache lacks (pnpm parts) and writes
// data/sets/<set>.parts.json. Reads and writes only under data/. Prints one JSON line last: { set, parts, pieces,
// missing }.
import { intoCache, setInventory, setNumberOf, setPartsOf, writeSetParts } from "./inventory.ts";

function main(arg: string | undefined): number {
  const set = setNumberOf(arg);
  if (set === undefined) {
    console.error("usage: set-parts <set number>");
    return 2;
  }
  const inventory = setInventory(set);
  if (inventory === undefined) {
    console.error(`Rebrickable has no parts list for ${set}`);
    return 1;
  }
  const cache = intoCache(
    inventory.items.map((i) => i.part),
    "set-parts.json",
  );
  const parts = setPartsOf(set, inventory, cache);
  const file = writeSetParts(parts);
  const pieces = parts.parts.reduce((n, p) => n + p.qty, 0);
  console.log(`${set}: ${parts.parts.length} kinds of part, ${pieces} pieces -> ${file}`);
  if (parts.missing > 0) console.log(`  ${parts.missing} piece(s) the game can't offer (no LDraw part or colour)`);
  console.log(JSON.stringify({ set, parts: parts.parts.length, pieces, missing: parts.missing }));
  return 0;
}

process.exitCode = main(process.argv[2]);
