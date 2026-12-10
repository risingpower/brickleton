// pnpm catalogue <dir>: reads Rebrickable's CSVs (from rebrickable.com/downloads, unzipped into
// <dir>) and writes data/catalogue/sets.json (set number -> name and theme) and, when the element
// files are there, data/catalogue/elements.json (LEGO element ID -> LDraw and BrickLink part and
// colour). Rebrickable's data is free to use with credit to Rebrickable, which the game shows.
// Local data only; nothing is downloaded here.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { catalogueFromCsv, elementsFromCsv } from "@brickleton/adapters";

const dir = process.argv[2];
if (dir === undefined) {
  console.error("usage: catalogue <folder holding Rebrickable's sets.csv and themes.csv, and optionally elements.csv>");
  process.exitCode = 2;
} else {
  const read = (name: string): string => readFileSync(join(dir, name), "utf8");
  const out = resolve(import.meta.dirname, "../../../data/catalogue");
  mkdirSync(out, { recursive: true });
  const catalogue = catalogueFromCsv(read("sets.csv"), read("themes.csv"));
  writeFileSync(join(out, "sets.json"), `${JSON.stringify(catalogue)}\n`);
  console.log(`${Object.keys(catalogue).length} sets -> ${join(out, "sets.json")}`);
  const elementFiles = ["elements.csv", "parts.csv", "part_mappings.csv", "color_mappings.csv"];
  if (elementFiles.every((f) => existsSync(join(dir, f)))) {
    const elements = elementsFromCsv({
      elements: read("elements.csv"),
      parts: read("parts.csv"),
      partMappings: read("part_mappings.csv"),
      colorMappings: read("color_mappings.csv"),
    });
    writeFileSync(join(out, "elements.json"), `${JSON.stringify(elements)}\n`);
    console.log(`${Object.keys(elements.elements).length} elements -> ${join(out, "elements.json")}`);
  } else {
    console.log(`no element files (${elementFiles.join(", ")}): element IDs will not fill in parts`);
  }
}
