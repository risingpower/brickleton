import { type ImportLDrawMocResult, importLDrawMoc } from "@brickleton/import-ldraw";
import { BRICKLETON_VEHICLES, type BrickletonVehicleSpec, blueprintPath } from "./roster.ts";

export { BLUEPRINTS_DIR, BRICKLETON_VEHICLES, type BrickletonVehicleSpec, blueprintPath } from "./roster.ts";

export interface ImportBrickletonVehiclesOptions {
  /** Brickleton data directory (e.g. `<repoRoot>/data`). */
  readonly dataDir: string;
  /** Optional subset of vehicle IDs to import (imports all 10 when omitted). */
  readonly only?: readonly string[];
  /** Skip baking `.bkbm` meshes when true (default: false). */
  readonly skipBake?: boolean;
  /** Optional fixed ISO timestamp for deterministic attribution. */
  readonly importedAt?: string;
  readonly log?: (line: string) => void;
}

export interface ImportedBrickletonVehicle {
  readonly spec: BrickletonVehicleSpec;
  readonly result: ImportLDrawMocResult;
}

/**
 * Imports and bakes the Miami Beach / Brickleton City vehicle roster through `@brickleton/import-ldraw`
 * into `<dataDir>/assemblies/moc/` and `<dataDir>/bake/moc/`.
 */
export function importAllBrickletonVehicles(options: ImportBrickletonVehiclesOptions): ImportedBrickletonVehicle[] {
  const filter = options.only !== undefined && options.only.length > 0 ? new Set(options.only) : undefined;
  const selected = filter === undefined ? BRICKLETON_VEHICLES : BRICKLETON_VEHICLES.filter((v) => filter.has(v.id));

  if (filter !== undefined) {
    const known = new Set(BRICKLETON_VEHICLES.map((v) => v.id));
    const unknown = [...filter].filter((id) => !known.has(id));
    if (unknown.length > 0) {
      throw new Error(`Unknown Brickleton vehicle id(s): ${unknown.join(", ")}`);
    }
  }

  return selected.map((spec) => {
    const result = importLDrawMoc({
      inputPath: blueprintPath(spec),
      id: spec.id,
      name: spec.name,
      tag: spec.tag,
      author: spec.author,
      license: spec.license,
      source: `tools/brickleton-vehicles/blueprints/${spec.file}`,
      dataDir: options.dataDir,
      ...(options.skipBake !== undefined ? { skipBake: options.skipBake } : {}),
      ...(options.importedAt !== undefined ? { importedAt: options.importedAt } : {}),
      ...(options.log !== undefined ? { log: options.log } : {}),
    });
    return { spec, result };
  });
}
