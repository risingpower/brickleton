import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { importLDrawText } from "@brickleton/core";
import { upsertAttribution } from "./attribution.ts";
import { bakeMoc } from "./bake-moc.ts";
import { normaliseAssembly } from "./normalise.ts";
import { createPartMeshLookup, ensurePartsCached } from "./parts-cache.ts";
import { inferPlayMetadata } from "./play-metadata.ts";
import type { AttributionEntry, ImportLDrawMocOptions, ImportLDrawMocResult, PartMetadata } from "./types.ts";

export { readAttributionFile, upsertAttribution } from "./attribution.ts";
export { type BakeMocOptions, type BakeMocResult, bakeMoc } from "./bake-moc.ts";
export { assemblyBounds, LDU_PER_STUD, normaliseAssembly, partWorldBounds, transformPoint } from "./normalise.ts";
export {
  createPartMeshLookup,
  type EnsurePartsOptions,
  type EnsurePartsResult,
  ensureLDrawLibrary,
  ensurePartsCached,
  readPartCacheIndex,
} from "./parts-cache.ts";
export { inferPlayMetadata } from "./play-metadata.ts";
export * from "./types.ts";

const IMPORTER_ID = "@brickleton/import-ldraw 0.0.0";

function stripBom(text: string): string {
  return text.startsWith("\uFEFF") ? text.slice(1) : text;
}

/** Reads a part's LDraw title from `data/ldraw/ldraw/parts/<id>.dat` if available on disk. */
function readLDrawTitle(dataDir: string, ldraw: string): string {
  const file = join(dataDir, "ldraw/ldraw/parts", `${ldraw}.dat`);
  if (!existsSync(file)) return "";
  const firstLine = /^0\s+(.*)$/m.exec(readFileSync(file, "utf8"))?.[1]?.trim();
  return firstLine ?? "";
}

/**
 * Imports an LDraw `.ldr` or `.mpd` file into Brickleton:
 * 1. Parses via `@brickleton/core`'s `importLDrawText`
 * 2. Compiles any missing referenced parts into `data/cache/parts/` using `@brickleton/parts`
 * 3. Normalises grounding (lowest point at y = 0) and centres footprint on integer studs
 * 4. Infers play metadata (wheels, rotors/props, hull bounds)
 * 5. Writes `data/assemblies/moc/<id>.json` (and optional `<id>.rig.json`)
 * 6. Appends/updates `data/assemblies/moc/ATTRIBUTION.json`
 * 7. Bakes via `@brickleton/bake` to `data/bake/moc/<id>.*` (unless `skipBake` is true)
 */
export function importLDrawMoc(options: ImportLDrawMocOptions): ImportLDrawMocResult {
  const log = options.log ?? ((line: string) => console.log(line));
  const rawBytes = readFileSync(options.inputPath);
  const sha256 = createHash("sha256").update(rawBytes).digest("hex");
  const text = stripBom(rawBytes.toString("utf8"));

  const noteParts = [
    options.author ? `Author: ${options.author}` : undefined,
    options.license ? `License: ${options.license}` : undefined,
  ].filter((part): part is string => part !== undefined);

  const parsed = importLDrawText(
    text,
    {
      id: options.id,
      name: options.name,
      tags: ["moc", "custom", `type:${options.tag}`],
      provenance: {
        importer: IMPORTER_ID,
        source: options.source ?? basename(options.inputPath),
        sha256,
        ...(noteParts.length > 0 ? { note: noteParts.join("; ") } : {}),
      },
    },
    basename(options.inputPath),
  );

  // Compile any missing LDraw parts into data/cache/parts/ before normalising so exact mesh bounds are used.
  const referencedParts = parsed.parts.map((p) => p.ldraw);
  const cacheResult = ensurePartsCached(referencedParts, { dataDir: options.dataDir, log });

  const titleCache = new Map<string, string>();
  const metaLookup = (ldraw: string): PartMetadata | undefined => {
    const entry = Object.hasOwn(cacheResult.cacheIndex.parts, ldraw) ? cacheResult.cacheIndex.parts[ldraw] : undefined;
    if (entry !== undefined) {
      return { title: entry.title, bounds: entry.bounds };
    }
    let title = titleCache.get(ldraw);
    if (title === undefined) {
      title = readLDrawTitle(options.dataDir, ldraw);
      titleCache.set(ldraw, title);
    }
    return title !== "" ? { title } : undefined;
  };

  const normalised = normaliseAssembly(parsed, (ldraw) => metaLookup(ldraw)?.bounds);
  const rig = inferPlayMetadata(normalised.assembly, options.tag, metaLookup);

  const mocDir = join(options.dataDir, "assemblies/moc");
  mkdirSync(mocDir, { recursive: true });
  const assemblyPath = join(mocDir, `${options.id}.json`);
  writeFileSync(assemblyPath, `${JSON.stringify(normalised.assembly, null, 2)}\n`);

  const rigPath = join(mocDir, `${options.id}.rig.json`);
  if (rig !== undefined) {
    writeFileSync(rigPath, `${JSON.stringify(rig, null, 2)}\n`);
  } else {
    rmSync(rigPath, { force: true });
  }

  const attributionPath = join(mocDir, "ATTRIBUTION.json");
  const attributionEntry: AttributionEntry = {
    id: options.id,
    name: options.name,
    tag: options.tag,
    ...(options.author !== undefined ? { author: options.author } : {}),
    ...(options.license !== undefined ? { license: options.license } : {}),
    ...(options.source !== undefined ? { source: options.source } : {}),
    importedAt: options.importedAt ?? new Date().toISOString(),
    sha256,
  };
  upsertAttribution(attributionPath, attributionEntry);

  let bakedDir: string | undefined;
  if (!options.skipBake) {
    const cacheDir = join(options.dataDir, "cache/parts");
    const lookup = createPartMeshLookup(cacheDir, cacheResult.cacheIndex);
    const baked = bakeMoc({
      assembly: normalised.assembly,
      tag: options.tag,
      ...(rig !== undefined ? { rig } : {}),
      lookup,
      dataDir: options.dataDir,
      log,
    });
    bakedDir = baked.outDir;
  }

  return {
    assembly: normalised.assembly,
    assemblyPath,
    ...(rig !== undefined ? { rig, rigPath } : {}),
    attributionPath,
    ...(bakedDir !== undefined ? { bakedDir } : {}),
    compiledParts: cacheResult.compiledParts,
    missingParts: cacheResult.missingParts,
    warnings: cacheResult.warnings,
    offset: normalised.offset,
    bounds: normalised.bounds,
    footprintStuds: normalised.footprintStuds,
  };
}
