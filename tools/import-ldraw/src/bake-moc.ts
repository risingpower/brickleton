import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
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
import type { Assembly } from "@brickleton/core";
import type { BakeMocManifestEntry, MocRig, MocTag } from "./types.ts";

/** Minimal fallback LDConfig snippet used only if data/ldraw/ldraw/LDConfig.ldr is unavailable. */
const FALLBACK_LDCONFIG = [
  "0 !COLOUR Black CODE 0 VALUE #1B2A34 EDGE #808080",
  "0 !COLOUR Blue CODE 1 VALUE #1E5AA8 EDGE #333333",
  "0 !COLOUR Green CODE 2 VALUE #00852B EDGE #333333",
  "0 !COLOUR Red CODE 4 VALUE #B40000 EDGE #333333",
  "0 !COLOUR Yellow CODE 14 VALUE #FAC80A EDGE #333333",
  "0 !COLOUR White CODE 15 VALUE #F4F4F4 EDGE #333333",
  "0 !COLOUR Light_Bluish_Gray CODE 71 VALUE #969696 EDGE #333333",
  "0 !COLOUR Dark_Bluish_Gray CODE 72 VALUE #646464 EDGE #333333",
].join("\n");

export interface BakeMocOptions {
  readonly assembly: Assembly;
  readonly tag: MocTag;
  readonly rig?: MocRig;
  readonly lookup: PartMeshLookup;
  readonly dataDir: string;
  readonly log?: (line: string) => void;
}

export interface BakeMocResult {
  readonly outDir: string;
  readonly report: BakeReport;
  readonly entry: BakeMocManifestEntry;
}

function loadColourTable(dataDir: string): { table: ColourTable; ldconfigText: string | undefined } {
  const ldconfigPath = join(dataDir, "ldraw/ldraw/LDConfig.ldr");
  if (existsSync(ldconfigPath)) {
    const text = readFileSync(ldconfigPath, "utf8");
    return { table: parseColourTable(text), ldconfigText: text };
  }
  return { table: parseColourTable(FALLBACK_LDCONFIG), ldconfigText: undefined };
}

function readExisting<T>(file: string, pick: (json: unknown) => T[], keyOf: (t: T) => string, dropKey: string): T[] {
  if (!existsSync(file)) return [];
  try {
    return pick(JSON.parse(readFileSync(file, "utf8"))).filter((item) => keyOf(item) !== dropKey);
  } catch {
    return [];
  }
}

/**
 * Bakes a single MOC assembly into `data/bake/moc/<id>.*` (near/mid/far `.bkbm`, `.full.bkbm`,
 * optional `.rig.json`, and updated `manifest.json` + `report.json`), preserving other MOCs.
 */
export function bakeMoc(options: BakeMocOptions): BakeMocResult {
  const log = options.log ?? ((line: string) => console.log(line));
  const { assembly, tag, rig, lookup, dataDir } = options;
  const key = assembly.id;
  const outDir = join(dataDir, "bake/moc");
  mkdirSync(outDir, { recursive: true });

  const { table, ldconfigText } = loadColourTable(dataDir);
  const result = bakeAssembly(assembly, lookup, table, DEFAULT_PROFILE, () => performance.now());

  writeFileSync(join(outDir, `${key}.bkbm`), encodeBakedModel(result.baked));
  writeFileSync(join(outDir, `${key}.full.bkbm`), encodeBakedModel(result.full));

  const fullMesh = result.full.versions.full;
  if (fullMesh === undefined) {
    throw new Error(`${key}: bake produced no full-brick mesh`);
  }
  const shape = shapeOf(fullMesh, result.full.bounds);

  let rigFilename: string | undefined;
  if (rig !== undefined) {
    const partIndex = new Map(result.baked.partIds.map((id, i) => [id, i]));
    const movers = rig.movers
      .map((m) => ({
        kind: m.kind,
        parts: m.parts.flatMap((id) => {
          const idx = partIndex.get(id);
          return idx === undefined ? [] : [idx];
        }),
        pivot: m.pivot,
        axis: m.axis,
        radius: m.radius,
      }))
      .filter((m) => m.parts.length > 0);
    const ropes = rig.ropes.flatMap((r) => {
      const part = partIndex.get(r.part);
      return part === undefined ? [] : [{ part, pin: r.pin }];
    });
    rigFilename = `${key}.rig.json`;
    writeFileSync(
      join(outDir, rigFilename),
      `${JSON.stringify({
        forward: rig.forward,
        canFly: rig.canFly,
        movers,
        ropes,
        ...(rig.hullBounds === undefined ? {} : { hullBounds: rig.hullBounds }),
      })}\n`,
    );
  }

  const entry: BakeMocManifestEntry = {
    key,
    id: assembly.id,
    baked: `${key}.bkbm`,
    full: `${key}.full.bkbm`,
    type: tag,
    shape,
    ...(rigFilename === undefined ? {} : { rig: rigFilename }),
  };

  const models = readExisting<BakeMocManifestEntry>(
    join(outDir, "manifest.json"),
    (j) => (j as { models: BakeMocManifestEntry[] }).models,
    (m) => m.key,
    key,
  );
  models.push(entry);
  models.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  writeFileSync(join(outDir, "manifest.json"), `${JSON.stringify({ set: "moc", models }, null, 2)}\n`);

  const reports = readExisting<BakeReport>(
    join(outDir, "report.json"),
    (j) => (j as { reports: BakeReport[] }).reports,
    (r) => r.id,
    assembly.id,
  );
  reports.push(result.report);
  writeFileSync(join(outDir, "report.json"), `${JSON.stringify({ profile: DEFAULT_PROFILE, reports }, null, 2)}\n`);

  if (ldconfigText !== undefined) {
    const colours: Record<string, { name: string; hex: string }> = {};
    for (const line of ldconfigText.split(/\r?\n/)) {
      const m = /^0 !COLOUR\s+(\S+)\s+CODE\s+(\d+)\s+VALUE\s+(#[0-9A-Fa-f]{6})/.exec(line.trim());
      if (m) colours[m[2] ?? ""] = { name: (m[1] ?? "").replaceAll("_", " "), hex: (m[3] ?? "").toLowerCase() };
    }
    writeFileSync(join(dataDir, "bake/colours.json"), `${JSON.stringify(colours)}\n`);
  }

  const r = result.report;
  const pct = (n: number) => (r.fullTriangles > 0 ? `${((100 * n) / r.fullTriangles).toFixed(1)}%` : "0.0%");
  log(
    `[import-ldraw] baked ${key}: ${r.parts} parts, full ${r.fullTriangles} tris; ` +
      `near ${r.versions.near.triangles} (${pct(r.versions.near.triangles)}), ` +
      `mid ${r.versions.mid.triangles} (${pct(r.versions.mid.triangles)}), ` +
      `far ${r.versions.far.triangles} (${pct(r.versions.far.triangles)}); ` +
      `${(r.ms / 1000).toFixed(2)} s`,
  );
  if (r.missingMeshes.length > 0) log(`[import-ldraw] bake warning - no mesh: ${r.missingMeshes.join(", ")}`);
  if (r.unknownColours.length > 0) log(`[import-ldraw] bake warning - unknown colours: ${r.unknownColours.join(", ")}`);

  return { outDir, report: r, entry };
}
