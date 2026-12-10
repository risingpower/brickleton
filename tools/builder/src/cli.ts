// pnpm builder-parts: puts the loose bin's parts (core's LOOSE_BIN, for the Build screen) into the part cache, with
// every part already there (the converter rewrites the whole index, and is deterministic). Reads and writes only
// under data/.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { LOOSE_BIN } from "@brickleton/core";

const repoRoot = resolve(import.meta.dirname, "../../..");
const data = join(repoRoot, "data");
const index = join(data, "cache/parts/index.json");

const have: string[] = existsSync(index)
  ? Object.keys((JSON.parse(readFileSync(index, "utf8")) as { parts: Record<string, unknown> }).parts)
  : [];
const wanted = LOOSE_BIN.flatMap((g) => g.parts.map((p) => p.ldraw));
const list = join(data, "cache", "builder-parts.json");
writeFileSync(list, `${JSON.stringify({ parts: [...new Set([...have, ...wanted])].sort() })}\n`);
const run = spawnSync(process.execPath, [join(repoRoot, "packages/parts/src/cli.ts"), list], {
  cwd: repoRoot,
  stdio: "inherit",
});
process.exitCode = run.status ?? 1;
