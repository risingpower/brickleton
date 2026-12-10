// import-reader CLI.
//   pnpm import-reader library             LDraw + shadow libraries into data/
//   pnpm import-reader set 60009 [--include-demo] [--pick furthest|newest]
//   pnpm import-reader free 60009          the checker's free builds, as custom assemblies
//   pnpm import-reader figures 60009       the reader's minifigure parts map, for pnpm people
//   pnpm import-reader steps 60009         the booklet's steps (and pages) and hints for the Build screen
// Options: --reader <dir> (default ../booklet-reader), --out <dir> (default data/).

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { importFree } from "./free.ts";
import { importHints } from "./hints.ts";
import { importSet, SourceReader } from "./import-set.ts";
import { importLibrary } from "./library.ts";
import { importSteps, type PartInfo } from "./steps.ts";

const repoRoot = resolve(import.meta.dirname, "../../..");

function importerName(): string {
  const pkg: unknown = JSON.parse(readFileSync(resolve(import.meta.dirname, "../package.json"), "utf8"));
  const { name, version } = (typeof pkg === "object" && pkg !== null ? pkg : {}) as {
    name?: unknown;
    version?: unknown;
  };
  return `${typeof name === "string" ? name : "import-reader"} ${typeof version === "string" ? version : "0.0.0"}`;
}

/** Titles and sizes from the part cache's index (data/cache/parts/index.json), or nothing when there is none. */
function partInfoFrom(out: string): (ldraw: string) => PartInfo | undefined {
  const file = join(out, "cache", "parts", "index.json");
  if (!existsSync(file)) return () => undefined;
  const index = JSON.parse(readFileSync(file, "utf8")) as {
    parts?: Record<string, { title?: unknown; bounds?: { min?: unknown; max?: unknown } }>;
  };
  const parts = index.parts ?? {};
  return (ldraw) => {
    const entry = Object.hasOwn(parts, ldraw) ? parts[ldraw] : undefined;
    if (entry === undefined) return undefined;
    const { min, max } = entry.bounds ?? {};
    const box =
      Array.isArray(min) && Array.isArray(max) && min.length === 3 && max.length === 3
        ? (max as number[]).map((v, i) => v - ((min as number[])[i] ?? 0))
        : [0, 0, 0];
    return { title: typeof entry.title === "string" ? entry.title : "", size: box.reduce((a, b) => a * b, 1) };
  };
}

function main(argv: readonly string[]): void {
  const { values, positionals } = parseArgs({
    args: [...argv],
    allowPositionals: true,
    options: {
      reader: { type: "string", default: resolve(repoRoot, "../booklet-reader") },
      out: { type: "string", default: resolve(repoRoot, "data") },
      "include-demo": { type: "boolean", default: false },
      pick: { type: "string", default: "furthest" },
    },
  });
  const [command, set] = positionals;
  const readerRoot = resolve(values.reader);
  const out = resolve(values.out);
  if (command === "library") {
    importLibrary({ readerRoot, out });
    return;
  }
  if (command === "free" && set !== undefined) {
    const result = importFree(set, { readerRoot, out, importer: importerName() });
    console.log(result.summary);
    console.log(`wrote ${result.written.length} files under ${out}`);
    return;
  }
  if (command === "steps" && set !== undefined) {
    const result = importSteps(set, { readerRoot, out, partInfo: partInfoFrom(out) });
    const hints = importHints(set, { readerRoot, out, steps: result.steps });
    console.log(result.summary);
    console.log(hints.summary);
    console.log(`wrote ${result.written.length + hints.written.length} files under ${out}`);
    return;
  }
  if (command === "figures" && set !== undefined) {
    // The reader's map of each minifigure's parts to LDraw (printed where the library has the
    // print), copied as it is for pnpm people to read.
    const reader = new SourceReader(readerRoot);
    const rel = `data/runs/${set.replace(/-1$/, "")}/figures.json`;
    if (!reader.has(rel)) {
      console.error(`booklet-reader has no ${rel} (python -m reader.figures --set ${set})`);
      process.exitCode = 1;
      return;
    }
    const target = join(out, "import", set.replace(/-1$/, ""), "figures.json");
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, reader.read(rel));
    console.log(`wrote ${target}`);
    return;
  }
  const pick = values.pick;
  if (command === "set" && set !== undefined && (pick === "newest" || pick === "furthest")) {
    const result = importSet(set, {
      readerRoot,
      out,
      importer: importerName(),
      includeDemo: values["include-demo"],
      pick,
    });
    console.log(result.summary);
    console.log(`wrote ${result.written.length} files under ${out}`);
    return;
  }
  console.error(
    "usage: import-reader library | import-reader free <set> | import-reader figures <set> | import-reader steps <set> | import-reader set <set> [--include-demo] [--pick furthest|newest] [--reader <dir>] [--out <dir>]",
  );
  process.exitCode = 2;
}

main(process.argv.slice(2));
