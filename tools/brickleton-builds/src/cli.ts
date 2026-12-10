import { join, resolve } from "node:path";
import { buildAllBrickletonLandmarks } from "./bake.ts";

const repoRoot = resolve(import.meta.dirname, "../../..");

function parseDataDir(argv: readonly string[]): string {
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--data-dir") {
      const next = argv[i + 1];
      if (next === undefined) throw new Error("--data-dir requires a path");
      return resolve(next);
    }
  }
  return join(repoRoot, "data");
}

function main(): number {
  const skipBake = process.argv.includes("--skip-bake");
  const dataDir = parseDataDir(process.argv.slice(2));
  const result = buildAllBrickletonLandmarks({ dataDir, skipBake });
  if (result.missingParts.length > 0) {
    console.error(`[brickleton-builds] missing LDraw parts: ${result.missingParts.join(", ")}`);
    return 1;
  }
  return 0;
}

process.exitCode = main();
