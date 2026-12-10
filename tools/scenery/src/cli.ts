// pnpm scenery: the town's scenery (classic trees, flowers, street lamp + Miami palm trees, beach
// umbrellas, lifeguard stands, Art Deco lamps), as small original builds made of LDraw parts,
// written to data/assemblies/scenery/ and baked (pnpm bake scenery) like any build.
// Converts the parts they use into the part cache first if it lacks them. Writes only under data/.

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { assemblyOf, SCENERY } from "./catalog.ts";

const repoRoot = resolve(import.meta.dirname, "../../..");
const data = join(repoRoot, "data");

function main(): number {
  const cacheDir = join(data, "cache/parts");
  const indexFile = join(cacheDir, "index.json");
  const cached = existsSync(indexFile)
    ? (JSON.parse(readFileSync(indexFile, "utf8")) as { parts: Record<string, unknown> }).parts
    : {};
  const wanted = [...new Set(Object.values(SCENERY).flatMap((s) => s.pieces.map((p) => p[0])))];
  const lacking = wanted.filter((p) => !Object.hasOwn(cached, p));
  if (lacking.length > 0) {
    // The converter rewrites the whole index, so it gets every part already there as well.
    const list = join(data, "cache", "scenery-parts.json");
    mkdirSync(join(data, "cache"), { recursive: true });
    writeFileSync(list, `${JSON.stringify({ parts: [...new Set([...Object.keys(cached), ...wanted])].sort() })}\n`);
    const run = spawnSync(process.execPath, [join(repoRoot, "packages/parts/src/cli.ts"), list], {
      cwd: repoRoot,
      stdio: ["ignore", "ignore", "inherit"],
    });
    if (run.status !== 0) {
      console.error("converting the scenery's parts failed");
      return 1;
    }
  }
  const outDir = join(data, "assemblies/scenery");
  mkdirSync(outDir, { recursive: true });
  for (const [key, { name, pieces }] of Object.entries(SCENERY)) {
    writeFileSync(
      join(outDir, `scenery-${key}.assembly.json`),
      `${JSON.stringify(assemblyOf(key, name, pieces), null, 2)}\n`,
    );
  }
  const bake = spawnSync(process.execPath, [join(repoRoot, "tools/bake/src/cli.ts"), "scenery"], {
    cwd: repoRoot,
    stdio: ["ignore", "inherit", "inherit"],
  });
  return bake.status ?? 1;
}

process.exitCode = main();
