// pnpm brickleton-vehicles [--only <id1,id2>] [--out <dataDir>] [--no-bake]

import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { BRICKLETON_VEHICLES, importAllBrickletonVehicles } from "./index.ts";

const repoRoot = resolve(import.meta.dirname, "../../..");

const USAGE = "usage: brickleton-vehicles [--only <id1,id2>] [--out <dataDir>] [--no-bake]";

function main(argv: readonly string[]): number {
  let values: { only?: string; out?: string; "no-bake": boolean };
  try {
    ({ values } = parseArgs({
      args: [...argv],
      allowPositionals: false,
      options: {
        only: { type: "string" },
        out: { type: "string" },
        "no-bake": { type: "boolean", default: false },
      },
    }));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    console.error(USAGE);
    return 2;
  }

  const only = values.only
    ?.split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  const dataDir = values.out ? resolve(values.out) : resolve(repoRoot, "data");
  const skipBake = values["no-bake"] === true;

  let imported: ReturnType<typeof importAllBrickletonVehicles>;
  try {
    imported = importAllBrickletonVehicles({ dataDir, ...(only ? { only } : {}), skipBake });
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    console.error(`available ids: ${BRICKLETON_VEHICLES.map((v) => v.id).join(", ")}`);
    return 2;
  }

  console.log(`\n[brickleton-vehicles] imported ${imported.length} vehicle(s) into ${dataDir}:`);
  for (const { spec, result } of imported) {
    const movers = result.rig?.movers.length ?? 0;
    const missing = result.missingParts.length > 0 ? ` (missing: ${result.missingParts.join(", ")})` : "";
    console.log(
      `  - ${spec.id.padEnd(18)} [${spec.tag.padEnd(8)}] ${String(result.assembly.parts.length).padStart(3)} parts, ` +
        `${result.footprintStuds.width}x${result.footprintStuds.depth} studs, ${movers} mover(s)${missing}`,
    );
  }
  return 0;
}

process.exitCode = main(process.argv.slice(2));
