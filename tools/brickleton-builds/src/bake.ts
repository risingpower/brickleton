import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import {
  type BakeReport,
  bakeAssembly,
  type ColourTable,
  DEFAULT_PROFILE,
  encodeBakedModel,
  type PartMeshLookup,
  parseColourTable,
  shapeOf,
} from "@brickleton/bake";
import { type Assembly, parseAssembly } from "@brickleton/core";
import {
  CONVERTER_VERSION,
  createConverter,
  decodePartMesh,
  encodePartMesh,
  type FileReader,
  FORMAT_VERSION,
  fitTriangles,
  LOD_NAMES,
  type PartMesh,
} from "@brickleton/parts";
import { generateBrickletonLandmarks } from "./landmarks.ts";

interface PartCacheEntry {
  readonly file: string;
  readonly title: string;
  readonly ldrawOrg: string | null;
  readonly licence: string | null;
  readonly triangles: Readonly<Record<string, number>>;
  readonly vertices: Readonly<Record<string, number>>;
  readonly bounds: { readonly min: readonly [number, number, number]; readonly max: readonly [number, number, number] };
  readonly connectors: number;
  readonly missing: readonly string[];
}

interface PartCacheIndex {
  readonly converterVersion: string;
  readonly format: number;
  readonly library?: { readonly ldconfig: string | null; readonly newestPartUpdate: string | null };
  readonly inputsHash?: string;
  readonly parts: Record<string, PartCacheEntry>;
}

export interface BrickletonManifestEntry {
  readonly key: string;
  readonly id: string;
  readonly baked: string;
  readonly full: string;
  readonly type: "building";
  readonly shape: string;
}

export interface BuildBrickletonLandmarksOptions {
  readonly dataDir: string;
  readonly skipBake?: boolean;
  readonly log?: (line: string) => void;
}

export interface BuildBrickletonLandmarksResult {
  readonly assemblies: readonly Assembly[];
  readonly assemblyDir: string;
  readonly bakedDir?: string;
  readonly compiledParts: readonly string[];
  readonly missingParts: readonly string[];
  readonly reports: readonly BakeReport[];
}

const FALLBACK_LDCONFIG = [
  "0 !COLOUR Black CODE 0 VALUE #1B2A34 EDGE #808080",
  "0 !COLOUR Blue CODE 1 VALUE #1E5AA8 EDGE #333333",
  "0 !COLOUR Green CODE 2 VALUE #00852B EDGE #333333",
  "0 !COLOUR Red CODE 4 VALUE #B40000 EDGE #333333",
  "0 !COLOUR White CODE 15 VALUE #F4F4F4 EDGE #333333",
  "0 !COLOUR Tan CODE 19 VALUE #D7BA8C EDGE #333333",
  "0 !COLOUR Light_Bluish_Grey CODE 71 VALUE #969696 EDGE #333333",
  "0 !COLOUR Dark_Bluish_Grey CODE 72 VALUE #646464 EDGE #333333",
].join("\n");

function round4(n: number): number {
  return Math.round(n * 1e4) / 1e4;
}

function readPartCacheIndex(cacheDir: string): PartCacheIndex {
  const file = join(cacheDir, "index.json");
  if (!existsSync(file)) {
    return {
      converterVersion: CONVERTER_VERSION,
      format: FORMAT_VERSION,
      library: { ldconfig: null, newestPartUpdate: null },
      parts: {},
    };
  }
  const parsed = JSON.parse(readFileSync(file, "utf8")) as Partial<PartCacheIndex>;
  return {
    converterVersion: parsed.converterVersion ?? CONVERTER_VERSION,
    format: parsed.format ?? FORMAT_VERSION,
    ...(parsed.library !== undefined ? { library: parsed.library } : {}),
    ...(parsed.inputsHash !== undefined ? { inputsHash: parsed.inputsHash } : {}),
    parts: parsed.parts ?? {},
  };
}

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
    return full === undefined ? undefined : readFileSync(full, "utf8");
  };
}

function ensureLDrawLibrary(dataDir: string, log: (line: string) => void): string | undefined {
  const ldrawBase = join(dataDir, "ldraw");
  const unpacked = join(ldrawBase, "ldraw");
  if (existsSync(join(unpacked, "parts")) || existsSync(join(unpacked, "LDConfig.ldr"))) {
    return unpacked;
  }
  const zipPath = join(ldrawBase, "complete.zip");
  if (!existsSync(zipPath)) return undefined;

  log(`[brickleton-builds] unpacking ${zipPath} to ${unpacked}...`);
  const staging = join(ldrawBase, ".unzip-brickleton-tmp");
  rmSync(staging, { recursive: true, force: true });
  mkdirSync(staging, { recursive: true });
  try {
    execFileSync("unzip", ["-q", zipPath, "-d", staging], { stdio: "inherit" });
    const candidate = existsSync(join(staging, "ldraw")) ? join(staging, "ldraw") : staging;
    if (!existsSync(join(candidate, "parts")) && !existsSync(join(candidate, "LDConfig.ldr"))) {
      throw new Error("complete.zip did not unpack an LDraw library (missing parts/ and LDConfig.ldr)");
    }
    rmSync(unpacked, { recursive: true, force: true });
    renameSync(candidate, unpacked);
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
  return unpacked;
}

function ensurePartsCached(
  partIds: readonly string[],
  dataDir: string,
  log: (line: string) => void,
): { cacheIndex: PartCacheIndex; compiledParts: string[]; missingParts: string[] } {
  const cacheDir = join(dataDir, "cache/parts");
  const existing = readPartCacheIndex(cacheDir);
  const uniqueIds = [...new Set(partIds.map((id) => id.toLowerCase().replace(/\.dat$/, "")))].sort();
  const lacking = uniqueIds.filter((id) => {
    const entry = Object.hasOwn(existing.parts, id) ? existing.parts[id] : undefined;
    return entry === undefined || !existsSync(join(cacheDir, entry.file));
  });

  if (lacking.length === 0) {
    return { cacheIndex: existing, compiledParts: [], missingParts: [] };
  }

  const ldrawRoot = ensureLDrawLibrary(dataDir, log);
  if (ldrawRoot === undefined) {
    log(
      `[brickleton-builds] warning: LDraw library not found at ${join(dataDir, "ldraw/ldraw")} or ${join(dataDir, "ldraw/complete.zip")}; ` +
        `cannot compile ${lacking.length} part(s): ${lacking.join(", ")}`,
    );
    return { cacheIndex: existing, compiledParts: [], missingParts: lacking };
  }

  const shadowRoot = resolve(join(dataDir, "shadow"));
  const converter = createConverter(
    treeReader(ldrawRoot),
    existsSync(shadowRoot) ? treeReader(shadowRoot) : () => undefined,
  );
  const ldconfig = converter.library.load("ldconfig.ldr");
  mkdirSync(cacheDir, { recursive: true });

  const entries: Record<string, PartCacheEntry> = { ...existing.parts };
  const compiledParts: string[] = [];
  const missingParts: string[] = [];
  let newestUpdate = existing.library?.newestPartUpdate ?? "";

  log(`[brickleton-builds] compiling ${lacking.length} missing part(s) into ${cacheDir}...`);
  for (const id of lacking) {
    const result = converter.convert(id);
    if (result === undefined) {
      log(`[brickleton-builds] warning: part "${id}" not found in LDraw library; skipping`);
      missingParts.push(id);
      continue;
    }
    const root = converter.library.load(`parts/${id}.dat`);
    const fit = root === undefined ? undefined : fitTriangles(converter.library, root);
    const bytes = encodePartMesh(fit === undefined ? result.mesh : { ...result.mesh, fit });
    const file = `${id}.bkpm`;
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
  return { cacheIndex: nextIndex, compiledParts, missingParts };
}

function createPartMeshLookup(cacheDir: string, index: PartCacheIndex): PartMeshLookup {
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

function loadColourTable(dataDir: string): { table: ColourTable; ldconfigText: string | undefined } {
  const ldconfigPath = join(dataDir, "ldraw/ldraw/LDConfig.ldr");
  if (existsSync(ldconfigPath)) {
    const text = readFileSync(ldconfigPath, "utf8");
    return { table: parseColourTable(text), ldconfigText: text };
  }
  return { table: parseColourTable(FALLBACK_LDCONFIG), ldconfigText: undefined };
}

/**
 * Generates all 7 Brickleton Island landmarks, writes `data/assemblies/brickleton-island/<id>.json`,
 * compiles any missing parts via `@brickleton/parts`, and bakes meshes into `data/bake/brickleton-island/`.
 */
export function buildAllBrickletonLandmarks(options: BuildBrickletonLandmarksOptions): BuildBrickletonLandmarksResult {
  const log = options.log ?? ((line: string) => console.log(line));
  const assemblies = generateBrickletonLandmarks();

  const assemblyDir = join(options.dataDir, "assemblies/brickleton-island");
  mkdirSync(assemblyDir, { recursive: true });
  for (const assembly of assemblies) {
    const checked = parseAssembly(assembly);
    if (!checked.ok) {
      throw new Error(`Invalid generated assembly ${assembly.id}: ${checked.errors.join("; ")}`);
    }
    writeFileSync(join(assemblyDir, `${assembly.id}.json`), `${JSON.stringify(assembly, null, 2)}\n`);
  }
  log(`[brickleton-builds] wrote ${assemblies.length} assemblies to ${assemblyDir}`);

  const allPartIds = assemblies.flatMap((a) => a.parts.map((p) => p.ldraw));
  const cacheResult = ensurePartsCached(allPartIds, options.dataDir, log);

  if (options.skipBake) {
    return {
      assemblies,
      assemblyDir,
      compiledParts: cacheResult.compiledParts,
      missingParts: cacheResult.missingParts,
      reports: [],
    };
  }

  const cacheDir = join(options.dataDir, "cache/parts");
  const lookup = createPartMeshLookup(cacheDir, cacheResult.cacheIndex);
  const { table, ldconfigText } = loadColourTable(options.dataDir);

  const bakedDir = join(options.dataDir, "bake/brickleton-island");
  mkdirSync(bakedDir, { recursive: true });

  const models: BrickletonManifestEntry[] = [];
  const reports: BakeReport[] = [];

  for (const assembly of assemblies) {
    const key = assembly.id;
    const result = bakeAssembly(assembly, lookup, table, DEFAULT_PROFILE, () => performance.now());
    writeFileSync(join(bakedDir, `${key}.bkbm`), encodeBakedModel(result.baked));
    writeFileSync(join(bakedDir, `${key}.full.bkbm`), encodeBakedModel(result.full));

    const fullMesh = result.full.versions.full;
    if (fullMesh === undefined) {
      throw new Error(`${key}: bake produced no full-brick mesh`);
    }
    const shape = shapeOf(fullMesh, result.full.bounds);
    models.push({
      key,
      id: assembly.id,
      baked: `${key}.bkbm`,
      full: `${key}.full.bkbm`,
      type: "building",
      shape,
    });
    reports.push(result.report);

    const r = result.report;
    const pct = (n: number) => (r.fullTriangles > 0 ? `${((100 * n) / r.fullTriangles).toFixed(1)}%` : "0.0%");
    log(
      `[brickleton-builds] baked ${key}: ${r.parts} parts, full ${r.fullTriangles} tris; ` +
        `near ${r.versions.near.triangles} (${pct(r.versions.near.triangles)}), ` +
        `mid ${r.versions.mid.triangles} (${pct(r.versions.mid.triangles)}), ` +
        `far ${r.versions.far.triangles} (${pct(r.versions.far.triangles)}); ` +
        `${(r.ms / 1000).toFixed(2)} s`,
    );
    if (r.missingMeshes.length > 0) log(`[brickleton-builds] warning - no mesh: ${r.missingMeshes.join(", ")}`);
    if (r.unknownColours.length > 0)
      log(`[brickleton-builds] warning - unknown colours: ${r.unknownColours.join(", ")}`);
  }

  models.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  writeFileSync(join(bakedDir, "manifest.json"), `${JSON.stringify({ set: "brickleton-island", models }, null, 2)}\n`);
  writeFileSync(join(bakedDir, "report.json"), `${JSON.stringify({ profile: DEFAULT_PROFILE, reports }, null, 2)}\n`);

  if (ldconfigText !== undefined) {
    const colours: Record<string, { name: string; hex: string }> = {};
    for (const line of ldconfigText.split(/\r?\n/)) {
      const m = /^0 !COLOUR\s+(\S+)\s+CODE\s+(\d+)\s+VALUE\s+(#[0-9A-Fa-f]{6})/.exec(line.trim());
      if (m) colours[m[2] ?? ""] = { name: (m[1] ?? "").replaceAll("_", " "), hex: (m[3] ?? "").toLowerCase() };
    }
    writeFileSync(join(options.dataDir, "bake/colours.json"), `${JSON.stringify(colours)}\n`);
  }

  return {
    assemblies,
    assemblyDir,
    bakedDir,
    compiledParts: cacheResult.compiledParts,
    missingParts: cacheResult.missingParts,
    reports,
  };
}
