// pnpm standin <set>: makes a generated stand-in for a set from its Rebrickable parts list
// (data/rebrickable/, see pnpm catalogue), converts any parts it uses that the part cache lacks
// (pnpm parts), writes data/assemblies/standin/<set>.assembly.json and bakes the stand-ins
// (pnpm bake standin). Also writes the set's parts for the Build screen's tray (data/sets/<set>.parts.json, as pnpm
// set-parts does). Reads and writes only under data/. Prints one JSON line last:
// { set, kind, parts, fillers, skipped }.

import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type FillerPart, generateStandIn, type StandInPart } from "@brickleton/core";
import { data, intoCache, repoRoot, setInventory, setNumberOf, setPartsOf, writeSetParts } from "./inventory.ts";

/** Plain parts a stand-in may add where the set runs short: bricks 1 x n and plates. */
const FILLER_BRICKS = ["3005", "3004", "3622", "3010", "3009", "3008"];
const FILLER_PLATES = [
  "3024",
  "3023",
  "3623",
  "3710",
  "3666",
  "3460",
  "3022",
  "3021",
  "3020",
  "3795",
  "3034",
  "3031",
  "3035",
];

function main(arg: string | undefined): number {
  const set = setNumberOf(arg);
  if (set === undefined) {
    console.error("usage: standin <set number>");
    return 2;
  }
  const inventory = setInventory(set);
  if (inventory === undefined) {
    console.error(`Rebrickable has no parts list for ${set}`);
    return 1;
  }
  const usable = inventory.items;
  const cache = intoCache([...usable.map((i) => i.part), ...FILLER_BRICKS, ...FILLER_PLATES], "standin-parts.json");
  writeSetParts(setPartsOf(set, inventory, cache));

  const parts: StandInPart[] = usable.flatMap((i) => {
    const entry = cache.parts[i.part];
    return entry === undefined ? [] : [{ ...i, bounds: entry.bounds }];
  });
  const filler = (ids: readonly string[]): FillerPart[] =>
    ids.flatMap((part) => {
      const entry = cache.parts[part];
      return entry === undefined ? [] : [{ part, name: entry.title, bounds: entry.bounds }];
    });
  const catalogue = JSON.parse(readFileSync(join(data, "catalogue/sets.json"), "utf8")) as Record<
    string,
    { name: string }
  >;
  const standIn = generateStandIn({
    setNumber: set,
    name: catalogue[set]?.name ?? set,
    parts,
    fillers: { bricks: filler(FILLER_BRICKS), plates: filler(FILLER_PLATES) },
  });
  const outDir = join(data, "assemblies/standin");
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, `standin-${set}.assembly.json`), `${JSON.stringify(standIn.assembly, null, 2)}\n`);
  // Its moving parts (wheels, rotors), in the reader's rig format, which the bake picks up.
  const rigFile = join(outDir, `standin-${set}.rig.json`);
  if (standIn.rig !== undefined) writeFileSync(rigFile, `${JSON.stringify(standIn.rig, null, 2)}\n`);
  else rmSync(rigFile, { force: true });
  console.log(
    `${set}: a ${standIn.kind}, ${standIn.assembly.parts.length - standIn.fillers} of the set's parts and ${standIn.fillers} filler parts`,
  );

  const bake = spawnSync(process.execPath, [join(repoRoot, "tools/bake/src/cli.ts"), "standin", `standin-${set}`], {
    cwd: repoRoot,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  });
  if (bake.status !== 0) {
    console.error("baking the stand-ins failed");
    return 1;
  }
  console.log(
    JSON.stringify({
      set,
      kind: standIn.kind,
      parts: standIn.assembly.parts.length,
      fillers: standIn.fillers,
      skipped: inventory.missing,
    }),
  );
  return 0;
}

process.exitCode = main(process.argv[2]);
