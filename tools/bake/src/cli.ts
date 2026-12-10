// pnpm bake <set> | pnpm bake free | pnpm bake scenery | pnpm bake standin [key]: bakes every assembly in data/assemblies/<set>/
// (or free/, standin/) from the part cache; with a key, only that one, the rest of the manifest kept.
// Writes data/bake/<set>/<key>.bkbm (near, mid, far), <key>.full.bkbm (full bricks), report.json
// and manifest.json (what the browser loads, with a first guess at what each build is, from its
// parts' LDraw descriptions). Reads and writes only under data/.

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import {
  type BakeReport,
  bakeAssembly,
  DEFAULT_PROFILE,
  encodeBakedModel,
  type PartMeshLookup,
  parseColourTable,
  shapeOf,
} from "@brickleton/bake";
import { BUILD_TYPES, type BuildType, guessBuildType, parseAssembly, STANDIN_TAG } from "@brickleton/core";
import { decodePartMesh, type PartMesh } from "@brickleton/parts";

const repoRoot = resolve(import.meta.dirname, "../../..");
const data = join(repoRoot, "data");

function main(set: string | undefined, only: string | undefined): void {
  if (set === undefined || !/^([0-9]+(-[0-9]+)?|free|standin|scenery|people)$/.test(set)) {
    console.error("usage: bake <set> | bake free | bake standin | bake scenery | bake people");
    process.exitCode = 2;
    return;
  }
  const cacheDir = join(data, "cache/parts");
  const index = JSON.parse(readFileSync(join(cacheDir, "index.json"), "utf8")) as {
    parts: Record<string, { file: string }>;
  };
  const meshes = new Map<string, PartMesh | undefined>();
  const lookup: PartMeshLookup = (ldraw) => {
    if (!meshes.has(ldraw)) {
      const entry = index.parts[ldraw];
      if (entry === undefined) meshes.set(ldraw, undefined);
      else {
        const bytes = readFileSync(join(cacheDir, entry.file));
        meshes.set(ldraw, decodePartMesh(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)));
      }
    }
    return meshes.get(ldraw);
  };
  const ldconfig = readFileSync(join(data, "ldraw/ldraw/LDConfig.ldr"), "utf8");
  const table = parseColourTable(ldconfig);

  const inDir = join(data, "assemblies", set);
  const outDir = join(data, "bake", set);
  mkdirSync(outDir, { recursive: true });
  type Entry = { key: string; id: string; baked: string; full: string; type: BuildType; shape: string; rig?: string };
  // Baking one key keeps everything else the manifest and report already hold.
  const kept = <T>(file: string, pick: (json: unknown) => T[], keyOf: (t: T) => string): T[] => {
    if (only === undefined || !existsSync(join(outDir, file))) return [];
    return pick(JSON.parse(readFileSync(join(outDir, file), "utf8"))).filter((t) => keyOf(t) !== only);
  };
  const models: Entry[] = kept(
    "manifest.json",
    (j) => (j as { models: Entry[] }).models,
    (m) => m.key,
  );
  const reports: BakeReport[] = kept(
    "report.json",
    (j) => (j as { reports: BakeReport[] }).reports,
    (r) => r.id,
  );
  // A part's description is the first line of its file in the LDraw library ("0 Brick  2 x  4").
  const descriptions = new Map<string, string>();
  const describe = (ldraw: string): string => {
    let d = descriptions.get(ldraw);
    if (d === undefined) {
      const file = join(data, "ldraw/ldraw/parts", `${ldraw}.dat`);
      d = existsSync(file) ? (/^0\s+(.*)$/m.exec(readFileSync(file, "utf8"))?.[1]?.trim() ?? "") : "";
      descriptions.set(ldraw, d);
    }
    return d;
  };
  for (const file of readdirSync(inDir)
    .filter((name) => name.endsWith(".assembly.json") && (only === undefined || name === `${only}.assembly.json`))
    .sort()) {
    const key = file.slice(0, -".assembly.json".length);
    const parsed = parseAssembly(JSON.parse(readFileSync(join(inDir, file), "utf8")));
    if (!parsed.ok) throw new Error(`${file}: ${parsed.errors.join("; ")}`);
    const result = bakeAssembly(parsed.assembly, lookup, table, DEFAULT_PROFILE, () => performance.now());
    writeFileSync(join(outDir, `${key}.bkbm`), encodeBakedModel(result.baked));
    writeFileSync(join(outDir, `${key}.full.bkbm`), encodeBakedModel(result.full));
    reports.push(result.report);
    const fullMesh = result.full.versions.full;
    if (fullMesh === undefined) throw new Error(`${key}: the bake made no full-brick mesh`);
    // A stand-in's floor is a patchwork of plates, not one base, so it stands on all of its studs.
    const standin = parsed.assembly.tags.includes(STANDIN_TAG);
    const shape = standin
      ? shapeOf(fullMesh, result.full.bounds).replace(/[.~^]/g, "#")
      : shapeOf(fullMesh, result.full.bounds);
    // A generated stand-in says what it was laid out as; anything else is guessed from its parts.
    const tagged = parsed.assembly.tags.find((t) => t.startsWith("type:"))?.slice(5);
    const type =
      tagged !== undefined && (BUILD_TYPES as readonly string[]).includes(tagged)
        ? (tagged as BuildType)
        : guessBuildType(
            parsed.assembly.parts.map((p) => describe(p.ldraw)),
            shape,
          );
    // What moves on it (the importer's rig, by part ID), as indices into the baked part table.
    const rigFile = join(inDir, `${key}.rig.json`);
    let rig: string | undefined;
    if (existsSync(rigFile)) {
      const source = JSON.parse(readFileSync(rigFile, "utf8")) as {
        forward: number[];
        canFly: boolean;
        movers: { kind: string; parts: string[]; pivot: number[]; axis: number[]; radius: number }[];
        ropes?: { part: string; pin: 0 | 1 | null }[];
      };
      const index = new Map(result.baked.partIds.map((id, i) => [id, i]));
      const movers = source.movers
        .map((m) => ({ ...m, parts: m.parts.flatMap((id) => index.get(id) ?? []) }))
        .filter((m) => m.parts.length > 0);
      const ropes = (source.ropes ?? []).flatMap((r) => {
        const part = index.get(r.part);
        return part === undefined ? [] : [{ part, pin: r.pin }];
      });
      rig = `${key}.rig.json`;
      writeFileSync(
        join(outDir, rig),
        `${JSON.stringify({ forward: source.forward, canFly: source.canFly, movers, ropes })}\n`,
      );
    }
    models.push({
      key,
      id: parsed.assembly.id,
      baked: `${key}.bkbm`,
      full: `${key}.full.bkbm`,
      type,
      shape,
      ...(rig === undefined ? {} : { rig }),
    });
    const r = result.report;
    const pct = (n: number) => `${((100 * n) / r.fullTriangles).toFixed(1)}%`;
    console.log(
      `${key}: ${r.parts} parts, full ${r.fullTriangles} tris; near ${r.versions.near.triangles} (${pct(r.versions.near.triangles)}), ` +
        `mid ${r.versions.mid.triangles} (${pct(r.versions.mid.triangles)}), far ${r.versions.far.triangles} (${pct(r.versions.far.triangles)}); ` +
        `${r.hiddenParts.length} hidden parts; ${(r.ms / 1000).toFixed(1)} s; looks like: ${type}`,
    );
    if (r.missingMeshes.length > 0) console.log(`  no mesh: ${r.missingMeshes.join(", ")}`);
    if (r.unknownColours.length > 0) console.log(`  unknown colours: ${r.unknownColours.join(", ")}`);
  }
  writeFileSync(join(outDir, "report.json"), `${JSON.stringify({ profile: DEFAULT_PROFILE, reports }, null, 2)}\n`);
  models.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  writeFileSync(join(outDir, "manifest.json"), `${JSON.stringify({ set, models }, null, 2)}\n`);
  // Colour names and swatches for the game's screens (code -> name, #rrggbb), from LDConfig.
  const colours: Record<string, { name: string; hex: string }> = {};
  for (const line of ldconfig.split(/\r?\n/)) {
    const m = /^0 !COLOUR\s+(\S+)\s+CODE\s+(\d+)\s+VALUE\s+(#[0-9A-Fa-f]{6})/.exec(line.trim());
    if (m) colours[m[2] ?? ""] = { name: (m[1] ?? "").replaceAll("_", " "), hex: (m[3] ?? "").toLowerCase() };
  }
  writeFileSync(join(data, "bake", "colours.json"), `${JSON.stringify(colours)}\n`);
}

main(process.argv[2], process.argv[3]);
