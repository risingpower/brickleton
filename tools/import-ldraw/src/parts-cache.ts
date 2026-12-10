import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import type { PartMeshLookup } from "@brickleton/bake";
import {
  CONVERTER_VERSION,
  type ConvertResult,
  createConverter,
  decodePartMesh,
  encodePartMesh,
  type FileReader,
  FORMAT_VERSION,
  fitTriangles,
  LOD_NAMES,
  type PartMesh,
} from "@brickleton/parts";
import type { PartCacheEntry, PartCacheIndex } from "./types.ts";

export interface EnsurePartsOptions {
  readonly dataDir: string;
  readonly log?: (line: string) => void;
}

export interface EnsurePartsResult {
  readonly cacheIndex: PartCacheIndex;
  readonly compiledParts: readonly string[];
  readonly missingParts: readonly string[];
  readonly warnings: readonly string[];
}

function round4(n: number): number {
  return Math.round(n * 1e4) / 1e4;
}

function emptyIndex(): PartCacheIndex {
  return {
    converterVersion: CONVERTER_VERSION,
    format: FORMAT_VERSION,
    library: { ldconfig: null, newestPartUpdate: null },
    parts: {},
  };
}

/** Reads `data/cache/parts/index.json` if present, otherwise returns an empty index. */
export function readPartCacheIndex(cacheDir: string): PartCacheIndex {
  const file = join(cacheDir, "index.json");
  if (!existsSync(file)) return emptyIndex();
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as Partial<PartCacheIndex>;
    return {
      converterVersion: parsed.converterVersion ?? CONVERTER_VERSION,
      format: parsed.format ?? FORMAT_VERSION,
      ...(parsed.library !== undefined ? { library: parsed.library } : {}),
      ...(parsed.inputsHash !== undefined ? { inputsHash: parsed.inputsHash } : {}),
      parts: parsed.parts ?? {},
    };
  } catch {
    return emptyIndex();
  }
}

/** Creates a lazy, memoised PartMeshLookup backed by `data/cache/parts/`. */
export function createPartMeshLookup(cacheDir: string, index: PartCacheIndex): PartMeshLookup {
  const meshes = new Map<string, PartMesh | undefined>();
  return (ldraw) => {
    if (!meshes.has(ldraw)) {
      const entry = Object.hasOwn(index.parts, ldraw) ? index.parts[ldraw] : undefined;
      if (entry === undefined) {
        meshes.set(ldraw, undefined);
      } else {
        const filePath = join(cacheDir, entry.file);
        if (!existsSync(filePath)) {
          meshes.set(ldraw, undefined);
        } else {
          const bytes = readFileSync(filePath);
          meshes.set(ldraw, decodePartMesh(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)));
        }
      }
    }
    return meshes.get(ldraw);
  };
}

/** Lower-cased relative path -> absolute path for case-insensitive LDraw file lookup. */
function indexTree(root: string): Map<string, string> {
  const index = new Map<string, string>();
  if (!existsSync(root)) return index;
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir).sort()) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else index.set(relative(root, full).split("\\").join("/").toLowerCase(), full);
    }
  };
  walk(root);
  return index;
}

function treeReader(root: string): FileReader {
  const index = indexTree(root);
  return (path) => {
    const full = index.get(path.toLowerCase());
    if (full === undefined) return undefined;
    return readFileSync(full, "utf8");
  };
}

/**
 * Ensures `data/ldraw/ldraw/` is available. If it does not exist yet but `data/ldraw/complete.zip` does,
 * unpacks the zip into `data/ldraw/ldraw/` atomically. Returns the unpacked ldraw root or undefined.
 */
export function ensureLDrawLibrary(dataDir: string, log: (line: string) => void): string | undefined {
  const ldrawBase = join(dataDir, "ldraw");
  const unpacked = join(ldrawBase, "ldraw");
  if (existsSync(join(unpacked, "parts")) || existsSync(join(unpacked, "LDConfig.ldr"))) {
    return unpacked;
  }
  const zipPath = join(ldrawBase, "complete.zip");
  if (!existsSync(zipPath)) {
    return undefined;
  }
  log(`[import-ldraw] unpacking ${zipPath} to ${unpacked}...`);
  const staging = join(ldrawBase, ".unzip-import-tmp");
  rmSync(staging, { recursive: true, force: true });
  mkdirSync(staging, { recursive: true });
  try {
    execFileSync("unzip", ["-q", zipPath, "-d", staging], { stdio: "inherit" });
    const candidate = existsSync(join(staging, "ldraw")) ? join(staging, "ldraw") : staging;
    if (!existsSync(join(candidate, "parts")) && !existsSync(join(candidate, "LDConfig.ldr"))) {
      throw new Error(`complete.zip did not unpack an LDraw library (missing parts/ and LDConfig.ldr)`);
    }
    rmSync(unpacked, { recursive: true, force: true });
    renameSync(candidate, unpacked);
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
  return unpacked;
}

/**
 * Scans `partIds`, checks `data/cache/parts/`, and compiles any missing parts from the local LDraw
 * library (`data/ldraw/ldraw/` or `data/ldraw/complete.zip`) using `@brickleton/parts`.
 * Unofficial or missing parts are logged clearly rather than crashing.
 */
export function ensurePartsCached(partIds: readonly string[], options: EnsurePartsOptions): EnsurePartsResult {
  const log = options.log ?? ((line: string) => console.log(line));
  const cacheDir = join(options.dataDir, "cache/parts");
  const existing = readPartCacheIndex(cacheDir);
  const uniqueIds = [...new Set(partIds.map((id) => id.toLowerCase().replace(/\.dat$/, "")))].sort();

  const lacking = uniqueIds.filter((id) => {
    const entry = Object.hasOwn(existing.parts, id) ? existing.parts[id] : undefined;
    return entry === undefined || !existsSync(join(cacheDir, entry.file));
  });

  if (lacking.length === 0) {
    return { cacheIndex: existing, compiledParts: [], missingParts: [], warnings: [] };
  }

  const ldrawRoot = ensureLDrawLibrary(options.dataDir, log);
  if (ldrawRoot === undefined) {
    const warning = `LDraw library not found at ${join(options.dataDir, "ldraw/ldraw")} or ${join(options.dataDir, "ldraw/complete.zip")}; ${lacking.length} part(s) could not be compiled: ${lacking.join(", ")}`;
    log(`[import-ldraw] warning: ${warning}`);
    return {
      cacheIndex: existing,
      compiledParts: [],
      missingParts: lacking,
      warnings: [warning],
    };
  }

  const shadowRoot = resolve(join(options.dataDir, "shadow"));
  const converter = createConverter(
    treeReader(ldrawRoot),
    existsSync(shadowRoot) ? treeReader(shadowRoot) : () => undefined,
  );
  const ldconfig = converter.library.load("ldconfig.ldr");
  mkdirSync(cacheDir, { recursive: true });

  const entries: Record<string, PartCacheEntry> = { ...existing.parts };
  const compiledParts: string[] = [];
  const missingParts: string[] = [];
  const warnings: string[] = [];
  let newestUpdate = existing.library?.newestPartUpdate ?? "";

  log(`[import-ldraw] compiling ${lacking.length} missing part(s) into ${cacheDir}...`);
  for (const id of lacking) {
    let result: ConvertResult | undefined;
    try {
      result = converter.convert(id);
    } catch (error) {
      const msg = `part "${id}" failed to convert: ${error instanceof Error ? error.message : String(error)}`;
      log(`[import-ldraw] warning: ${msg}`);
      warnings.push(msg);
      missingParts.push(id);
      continue;
    }
    if (result === undefined) {
      const msg = `part "${id}" not found in LDraw library (unofficial or missing); skipping`;
      log(`[import-ldraw] warning: ${msg}`);
      warnings.push(msg);
      missingParts.push(id);
      continue;
    }
    if (result.missing.length > 0) {
      const msg = `part "${id}" has missing subfiles: ${result.missing.join(", ")}`;
      log(`[import-ldraw] warning: ${msg}`);
      warnings.push(msg);
    }
    for (const err of result.parseErrors) {
      const msg = `part "${id}" parse warning: ${err}`;
      log(`[import-ldraw] warning: ${msg}`);
      warnings.push(msg);
    }
    const root = converter.library.load(`parts/${id}.dat`);
    const fit = root === undefined ? undefined : fitTriangles(converter.library, root);
    const bytes = encodePartMesh(fit === undefined ? result.mesh : { ...result.mesh, fit });
    const file = `${id}.bkpm`;
    // Subdirectory parts like "s/3001s01" need their parent directory created.
    const outPath = join(cacheDir, file);
    mkdirSync(resolve(outPath, ".."), { recursive: true });
    writeFileSync(outPath, bytes);

    for (const path of result.filesUsed) {
      const parsed = converter.library.load(path)?.parsed;
      const update = parsed?.ldrawOrg?.match(/UPDATE (\d{4}-\d{2})/)?.[1];
      if (update !== undefined && update > newestUpdate) newestUpdate = update;
    }

    const triangles: Record<string, number> = {};
    const vertices: Record<string, number> = {};
    result.mesh.lods.forEach((lod, k) => {
      const name = LOD_NAMES[k] ?? `lod${k}`;
      triangles[name] = lod.triangleColours.length;
      vertices[name] = lod.positions.length / 3;
    });

    entries[id] = {
      file,
      title: result.title,
      ldrawOrg: result.ldrawOrg ?? null,
      licence: result.licence ?? null,
      triangles,
      vertices,
      bounds: {
        min: [round4(result.mesh.bounds.min[0]), round4(result.mesh.bounds.min[1]), round4(result.mesh.bounds.min[2])],
        max: [round4(result.mesh.bounds.max[0]), round4(result.mesh.bounds.max[1]), round4(result.mesh.bounds.max[2])],
      },
      connectors: result.mesh.connectors.length,
      missing: result.missing,
    };
    compiledParts.push(id);
  }

  const nextIndex: PartCacheIndex = {
    converterVersion: CONVERTER_VERSION,
    format: FORMAT_VERSION,
    library: {
      ldconfig: ldconfig?.parsed.ldrawOrg ?? existing.library?.ldconfig ?? null,
      newestPartUpdate: newestUpdate || null,
    },
    ...(existing.inputsHash !== undefined ? { inputsHash: existing.inputsHash } : {}),
    parts: Object.fromEntries(Object.entries(entries).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))),
  };
  if (compiledParts.length > 0 || !existsSync(join(cacheDir, "index.json"))) {
    writeFileSync(join(cacheDir, "index.json"), `${JSON.stringify(nextIndex, null, 2)}\n`);
  }

  return { cacheIndex: nextIndex, compiledParts, missingParts, warnings };
}
