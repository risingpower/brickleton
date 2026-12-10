// pnpm people <set>: the set's minifigures, from Rebrickable's parts lists (data/rebrickable/), as
// assemblies of plain LDraw minifigure parts in their standard positions, each with a rig so its
// legs and arms swing as it walks. Printed torsos and legs are drawn plain (LDraw has few of the
// prints); heads have their printed face where the booklet reader found it in the library, else the
// standard grin. Writes data/assemblies/people/<fig>.assembly.json and
// .rig.json, converts parts the cache lacks, and bakes them (pnpm bake people). Writes only under
// data/. Prints one JSON line last: { set, figures: [{ fig, name, parts }] }.

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { csvRecords, setInventoryFromCsv } from "@brickleton/adapters";
import {
  ASSEMBLY_FORMAT,
  ASSEMBLY_VERSION,
  type Assembly,
  type Part,
  partIdFor,
  type Transform,
} from "@brickleton/core";

const repoRoot = resolve(import.meta.dirname, "../../..");
const data = join(repoRoot, "data");
const rebrickable = join(data, "rebrickable");

const I: Transform = [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1];
const at = (x: number, y: number, z: number, m: readonly number[] = [1, 0, 0, 0, 1, 0, 0, 0, 1]): Transform =>
  [x, y, z, ...m] as unknown as Transform;
/** A row-major 4x4 (as the booklet reader writes them) to a transform. */
const fromRows = (m: readonly number[]): Transform =>
  [m[3], m[7], m[11], m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10]].map((v) => v ?? 0) as unknown as Transform;
/** Arms out a little and hands forward, as a minifigure stands (LDraw's standard pose). */
const LEFT_ARM = fromRows([0.985, 0.174, 0, 15.552, -0.174, 0.985, 0, 9, 0, 0, 1, 0]);
const RIGHT_ARM = fromRows([0.985, -0.174, 0, -15.552, 0.174, 0.985, 0, 9, 0, 0, 1, 0]);
const LEFT_HAND = fromRows([
  0.985,
  0.122,
  -0.122,
  23.69,
  -0.174,
  0.7,
  -0.7,
  26.77,
  0,
  Math.SQRT1_2,
  Math.SQRT1_2,
  -9.9,
]);
const RIGHT_HAND = fromRows([
  0.985,
  -0.122,
  0.122,
  -23.69,
  0.174,
  0.7,
  -0.7,
  26.77,
  0,
  Math.SQRT1_2,
  Math.SQRT1_2,
  -9.9,
]);

const YELLOW = 14;

interface Figure {
  readonly fig: string;
  readonly face: string;
  /** Printed parts the reader found (torso, hips, legs), by our slot, with their colours. */
  readonly prints: Readonly<Record<string, { ldraw: string; colour: number }>>;
  readonly name: string;
  readonly torso: number;
  readonly legs: number;
  readonly headwear: readonly { readonly part: string; readonly colour: number }[];
}

function main(arg: string | undefined): number {
  if (arg === undefined || !/^[0-9A-Za-z]+(-[0-9]+)?$/.test(arg)) {
    console.error("usage: people <set number>");
    return 2;
  }
  const set = /-\d+$/.test(arg) ? arg : `${arg}-1`;
  const read = (name: string) => readFileSync(join(rebrickable, name), "utf8");
  const inventories = read("inventories.csv");
  const setInventory = csvRecords(inventories, ["id", "version", "set_num"])
    .filter((r) => r["set_num"] === set)
    .sort((a, b) => Number(b["version"]) - Number(a["version"]))[0]?.["id"];
  if (setInventory === undefined) {
    console.error(`Rebrickable has no parts list for ${set}`);
    return 1;
  }
  const figs = csvRecords(read("inventory_minifigs.csv"), ["inventory_id", "fig_num", "quantity"]).filter(
    (r) => r["inventory_id"] === setInventory,
  );
  const names = new Map(csvRecords(read("minifigs.csv"), ["fig_num", "name"]).map((r) => [r["fig_num"], r["name"]]));
  const inventoryParts = read("inventory_parts.csv");
  const csv = {
    inventories,
    inventoryParts,
    parts: read("parts.csv"),
    categories: read("part_categories.csv"),
    partMappings: read("part_mappings.csv"),
    colorMappings: read("color_mappings.csv"),
  };
  const inLibrary = (part: string) => existsSync(join(data, "ldraw/ldraw/parts", `${part}.dat`));
  // Printed faces, where the booklet reader found the print in the library (pnpm import-reader
  // figures <set>). Printed torsos and legs there are single parts with arms or legs fixed, which
  // couldn't swing, so only heads are taken.
  const mapFile = join(data, "import", set.replace(/-1$/, ""), "figures.json");
  const printed = existsSync(mapFile)
    ? (
        JSON.parse(readFileSync(mapFile, "utf8")) as {
          figures: Record<
            string,
            {
              ldraw: string | null;
              role: string;
              printed?: boolean | null;
              split?: { ldraw: string; colour: number; m: number[] }[] | null;
            }[]
          >;
        }
      ).figures
    : {};
  /** A figure's printed torso, hips and legs as separate parts (from the reader's split of a composite). */
  const printsOf = (fig: string): Record<string, { ldraw: string; colour: number }> => {
    const out: Record<string, { ldraw: string; colour: number }> = {};
    for (const entry of printed[fig] ?? []) {
      for (const piece of entry.split ?? []) {
        if (!inLibrary(piece.ldraw)) continue;
        const base = piece.ldraw.replace(/[a-z].*$/, "");
        const slots: Record<string, string> = { "973": "torso", "3815": "hips", "3816": "legRight", "3817": "legLeft" };
        const slot = slots[base];
        if (slot !== undefined) out[slot] = { ldraw: piece.ldraw, colour: piece.colour };
      }
    }
    return out;
  };
  const faceOf = (fig: string): string => {
    const head = printed[fig]?.find((p) => p.role === "head" && p.printed === true && p.ldraw !== null);
    return head?.ldraw !== undefined && head.ldraw !== null && inLibrary(head.ldraw) ? head.ldraw : "3626bp01";
  };
  const figures: Figure[] = [];
  for (const row of figs) {
    const fig = row["fig_num"] ?? "";
    const { items } = setInventoryFromCsv(csv, fig);
    const upper = items.find((i) => i.category === "Minifig Upper Body");
    const lower = items.find((i) => i.category === "Minifig Lower Body");
    const headwear = items
      .filter((i) => i.category === "Minifig Headwear" || i.category === "Minifig Headwear Accessories")
      .filter((i) => inLibrary(i.part))
      .map((i) => ({ part: i.part, colour: i.colour }));
    figures.push({
      fig,
      face: faceOf(fig),
      prints: printsOf(fig),
      name: names.get(fig) ?? fig,
      torso: upper?.colour ?? 4,
      legs: lower?.colour ?? 1,
      headwear,
    });
  }

  // Standard minifigure positions (LDU, -y up; the figure faces -z).
  const assemblyOf = (f: Figure): Assembly => {
    const pieces: [string, number, Transform][] = [
      [f.prints["torso"]?.ldraw ?? "973", f.prints["torso"]?.colour ?? f.torso, I],
      ["3819", f.torso, LEFT_ARM],
      ["3818", f.torso, RIGHT_ARM],
      ["3820", YELLOW, LEFT_HAND],
      ["3820", YELLOW, RIGHT_HAND],
      [f.prints["hips"]?.ldraw ?? "3815", f.prints["hips"]?.colour ?? f.legs, at(0, 32, 0)],
      [f.prints["legRight"]?.ldraw ?? "3816", f.prints["legRight"]?.colour ?? f.legs, at(0, 44, 0)],
      [f.prints["legLeft"]?.ldraw ?? "3817", f.prints["legLeft"]?.colour ?? f.legs, at(0, 44, 0)],
      [f.face, YELLOW, at(0, -24, 0)],
      ...f.headwear.map((h): [string, number, Transform] => [h.part, h.colour, at(0, -24, 0)]),
    ];
    const parts: Part[] = pieces.map(([ldraw, colour, transform], i) => ({
      id: partIdFor(i),
      ldraw,
      colour,
      transform,
    }));
    return {
      format: ASSEMBLY_FORMAT,
      version: ASSEMBLY_VERSION,
      id: `person-${f.fig}`,
      name: f.name,
      parts,
      connections: [],
      tags: ["person", "custom", "type:prop", `fig:${f.fig}`, `set:${set}`],
      state: { parts: {} },
      nextPartId: parts.length,
      provenance: {
        importer: "@brickleton/people-cli",
        source: `rebrickable minifig ${f.fig} in ${set}`,
        note: "Plain minifigure parts in the standard pose, coloured from the figure's parts list.",
      },
    };
  };
  // Legs swing about the hips, arms about the shoulders, opposite to the leg on their side.
  const rigOf = () => ({
    format: "brickleton rig 1",
    source: "tools/people",
    forward: [0, 0, -1],
    canFly: false,
    movers: [
      {
        kind: "limb",
        parts: [partIdFor(6)],
        hub: partIdFor(6),
        pivot: [0, 44, 0],
        axis: [1, 0, 0],
        radius: 28,
        phase: 0,
      },
      {
        kind: "limb",
        parts: [partIdFor(7)],
        hub: partIdFor(7),
        pivot: [0, 44, 0],
        axis: [1, 0, 0],
        radius: 28,
        phase: Math.PI,
      },
      {
        kind: "limb",
        parts: [partIdFor(1), partIdFor(3)],
        hub: partIdFor(1),
        pivot: [15.552, 9, 0],
        axis: [1, 0, 0],
        radius: 20,
        phase: Math.PI,
      },
      {
        kind: "limb",
        parts: [partIdFor(2), partIdFor(4)],
        hub: partIdFor(2),
        pivot: [-15.552, 9, 0],
        axis: [1, 0, 0],
        radius: 20,
        phase: 0,
      },
    ],
    ropes: [],
  });

  // Convert what the part cache lacks (the converter rewrites the whole index, so give it all).
  const indexFile = join(data, "cache/parts/index.json");
  const cached = existsSync(indexFile)
    ? (JSON.parse(readFileSync(indexFile, "utf8")) as { parts: Record<string, unknown> }).parts
    : {};
  const wanted = [
    ...new Set([
      "973",
      "3819",
      "3818",
      "3820",
      "3815",
      "3816",
      "3817",
      ...figures.map((f) => f.face),
      ...figures.flatMap((f) => Object.values(f.prints).map((p) => p.ldraw)),
      ...figures.flatMap((f) => f.headwear.map((h) => h.part)),
    ]),
  ];
  const lacking = wanted.filter((p) => !Object.hasOwn(cached, p));
  if (lacking.length > 0) {
    const list = join(data, "cache", "people-parts.json");
    writeFileSync(list, `${JSON.stringify({ parts: [...new Set([...Object.keys(cached), ...wanted])].sort() })}\n`);
    const run = spawnSync(process.execPath, [join(repoRoot, "packages/parts/src/cli.ts"), list], {
      cwd: repoRoot,
      stdio: ["ignore", "ignore", "inherit"],
    });
    if (run.status !== 0) {
      console.error("converting the figures' parts failed");
      return 1;
    }
  }
  const outDir = join(data, "assemblies/people");
  mkdirSync(outDir, { recursive: true });
  for (const f of figures) {
    writeFileSync(join(outDir, `person-${f.fig}.assembly.json`), `${JSON.stringify(assemblyOf(f), null, 2)}\n`);
    writeFileSync(join(outDir, `person-${f.fig}.rig.json`), `${JSON.stringify(rigOf(), null, 2)}\n`);
  }
  const bake = spawnSync(process.execPath, [join(repoRoot, "tools/bake/src/cli.ts"), "people"], {
    cwd: repoRoot,
    stdio: ["ignore", "inherit", "inherit"],
  });
  if (bake.status !== 0) return 1;
  // Which figures come with which set, for the game (merged with sets made before).
  const indexFile2 = join(data, "bake/people/sets.json");
  const known = existsSync(indexFile2)
    ? (JSON.parse(readFileSync(indexFile2, "utf8")) as Record<string, string[]>)
    : {};
  known[set] = figures.map((f) => `person-${f.fig}`);
  writeFileSync(indexFile2, `${JSON.stringify(known, null, 2)}\n`);
  // What each figure is called in a headline: the start of Rebrickable's name ("Policeman").
  const namesFile = join(data, "bake/people/names.json");
  const names2 = existsSync(namesFile) ? (JSON.parse(readFileSync(namesFile, "utf8")) as Record<string, string>) : {};
  for (const f of figures) names2[`person-${f.fig}`] = f.name.split(",")[0]?.trim() ?? "Someone";
  writeFileSync(namesFile, `${JSON.stringify(names2, null, 2)}\n`);
  console.log(
    JSON.stringify({
      set,
      figures: figures.map((f) => ({ fig: f.fig, name: f.name, parts: 9 + f.headwear.length })),
    }),
  );
  return 0;
}

process.exitCode = main(process.argv[2]);
