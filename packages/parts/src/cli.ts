// Node CLI: converts a list of LDraw parts into the mesh cache.
//
//   node packages/parts/src/cli.ts <parts.json> [--out data/cache/parts] [--ldraw data/ldraw/ldraw] [--shadow data/shadow]
//
// <parts.json> is { "parts": ["3001", ...] }. Writes <out>/<id>.bkpm per part and <out>/index.json.
// Exits non-zero if any part is missing from the library or has a missing subfile.
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { encodePartMesh, FORMAT_VERSION } from "./codec.ts";
import { CONVERTER_VERSION, type ConvertResult, createConverter } from "./convert.ts";
import { classifyPrimitive } from "./features.ts";
import { fitTriangles } from "./fit.ts";
import { type FileReader, LOD_NAMES } from "./types.ts";

interface Args {
  list: string;
  out: string;
  ldraw: string;
  shadow: string;
}

function parseArgs(argv: string[]): Args {
  const rest: string[] = [];
  const flags = new Map<string, string>();
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? "";
    if (arg.startsWith("--")) {
      const value = argv[i + 1];
      if (value === undefined) throw new Error(`${arg} needs a value`);
      flags.set(arg.slice(2), value);
      i++;
    } else rest.push(arg);
  }
  const list = rest[0];
  if (list === undefined) throw new Error("usage: parts <parts.json> [--out dir] [--ldraw dir] [--shadow dir]");
  return {
    list,
    out: flags.get("out") ?? "data/cache/parts",
    ldraw: flags.get("ldraw") ?? "data/ldraw/ldraw",
    shadow: flags.get("shadow") ?? "data/shadow",
  };
}

/** Lower-cased relative path -> absolute path, for every file under `root`. Sorted walk, case-insensitive lookup. */
function indexTree(root: string): Map<string, string> {
  const index = new Map<string, string>();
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

/** A reader over a tree that records the hash of every file it serves, for the input hash. */
function treeReader(root: string, label: string, hashes: Map<string, string>): FileReader {
  const index = indexTree(root);
  return (path) => {
    const full = index.get(path.toLowerCase());
    if (full === undefined) return undefined;
    const bytes = readFileSync(full);
    hashes.set(`${label}/${path}`, createHash("sha256").update(bytes).digest("hex"));
    return bytes.toString("utf8");
  };
}

function round(n: number): number {
  return Math.round(n * 1e4) / 1e4;
}

function main(): number {
  const args = parseArgs(process.argv.slice(2));
  const started = performance.now();
  const listJson: unknown = JSON.parse(readFileSync(args.list, "utf8"));
  const parts =
    typeof listJson === "object" && listJson !== null && "parts" in listJson && Array.isArray(listJson.parts)
      ? [
          ...new Set(
            listJson.parts.map((p: unknown) =>
              String(p)
                .toLowerCase()
                .replace(/\.dat$/, ""),
            ),
          ),
        ].sort()
      : undefined;
  if (parts === undefined) throw new Error(`${args.list}: expected { "parts": [...] }`);

  const hashes = new Map<string, string>();
  const converter = createConverter(
    treeReader(resolve(args.ldraw), "ldraw", hashes),
    treeReader(resolve(args.shadow), "shadow", hashes),
  );
  const ldconfig = converter.library.load("ldconfig.ldr");
  mkdirSync(args.out, { recursive: true });

  const entries: Record<string, unknown> = {};
  const failures: string[] = [];
  const warnings = new Set<string>();
  const licences = new Map<string, number>();
  const featurePrimitives = new Map<string, Set<string>>();
  const totals = [0, 0, 0];
  let slowest = { id: "", ms: 0 };
  let bytesWritten = 0;
  let newestUpdate = "";
  const zeroConnectors: string[] = [];

  for (const id of parts) {
    const t0 = performance.now();
    let result: ConvertResult | undefined;
    try {
      result = converter.convert(id);
    } catch (error) {
      failures.push(`${id}: ${error instanceof Error ? error.message : String(error)}`);
      continue;
    }
    if (result === undefined) {
      failures.push(`${id}: not in the library`);
      continue;
    }
    const root = converter.library.load(`parts/${id}.dat`);
    const fit = root === undefined ? undefined : fitTriangles(converter.library, root);
    const bytes = encodePartMesh(fit === undefined ? result.mesh : { ...result.mesh, fit });
    const file = `${id}.bkpm`;
    writeFileSync(join(args.out, file), bytes);
    const ms = performance.now() - t0;
    if (ms > slowest.ms) slowest = { id, ms };
    bytesWritten += bytes.byteLength;
    if (result.missing.length > 0) failures.push(`${id}: missing subfiles ${result.missing.join(", ")}`);
    for (const e of result.parseErrors) failures.push(`${id}: parse error ${e}`);
    for (const w of result.warnings) warnings.add(w);
    if (result.mesh.connectors.length === 0) zeroConnectors.push(id);
    for (const path of result.filesUsed) {
      const parsed = converter.library.load(path)?.parsed;
      const licence = parsed?.licence ?? "(no !LICENSE line)";
      licences.set(licence, (licences.get(licence) ?? 0) + 1);
      const update = parsed?.ldrawOrg?.match(/UPDATE (\d{4}-\d{2})/)?.[1];
      if (update !== undefined && update > newestUpdate) newestUpdate = update;
    }
    const triangles: Record<string, number> = {};
    result.mesh.lods.forEach((lod, k) => {
      const name = LOD_NAMES[k] ?? `lod${k}`;
      triangles[name] = lod.triangleColours.length;
      totals[k] = (totals[k] ?? 0) + lod.triangleColours.length;
    });
    for (const path of result.filesUsed) {
      const resolved = converter.library.load(path);
      if (resolved === undefined || !resolved.primitive) continue;
      const tag = classifyPrimitive(resolved.base);
      if (tag !== undefined) {
        const set = featurePrimitives.get(tag) ?? new Set<string>();
        set.add(resolved.path);
        featurePrimitives.set(tag, set);
      }
    }
    entries[id] = {
      file,
      title: result.title,
      ldrawOrg: result.ldrawOrg ?? null,
      licence: result.licence ?? null,
      triangles,
      vertices: Object.fromEntries(result.mesh.lods.map((lod, k) => [LOD_NAMES[k], lod.positions.length / 3])),
      bounds: { min: result.mesh.bounds.min.map(round), max: result.mesh.bounds.max.map(round) },
      connectors: result.mesh.connectors.length,
      missing: result.missing,
    };
  }

  const inputsHash = createHash("sha256");
  inputsHash.update(`converter ${CONVERTER_VERSION} format ${FORMAT_VERSION}\n`);
  inputsHash.update(`parts ${parts.join(",")}\n`);
  for (const key of [...hashes.keys()].sort()) inputsHash.update(`${key} ${hashes.get(key) ?? ""}\n`);

  const index = {
    converterVersion: CONVERTER_VERSION,
    format: FORMAT_VERSION,
    library: { ldconfig: ldconfig?.parsed.ldrawOrg ?? null, newestPartUpdate: newestUpdate || null },
    inputsHash: inputsHash.digest("hex"),
    parts: entries,
  };
  const indexText = `${JSON.stringify(index, null, 2)}\n`;
  writeFileSync(join(args.out, "index.json"), indexText);
  bytesWritten += Buffer.byteLength(indexText);

  const seconds = (performance.now() - started) / 1000;
  const lines = [
    `parts: ${Object.keys(entries).length} of ${parts.length} converted`,
    `triangles: ${LOD_NAMES.map((name, k) => `${name} ${totals[k] ?? 0}`).join(", ")}`,
    `slowest: ${slowest.id} ${slowest.ms.toFixed(0)} ms`,
    `total time: ${seconds.toFixed(2)} s`,
    `cache size: ${(bytesWritten / 1024 / 1024).toFixed(2)} MiB in ${args.out}`,
    `zero connectors (${zeroConnectors.length}): ${zeroConnectors.join(" ") || "none"}`,
    `licences in files used: ${[...licences].map(([l, n]) => `${l} (${n})`).join("; ")}`,
    ...[...featurePrimitives]
      .filter(([, set]) => set.size > 0)
      .map(([tag, set]) => `${tag} primitives used: ${[...set].sort().join(" ")}`),
    `shadow warnings (${warnings.size}):${[...warnings].map((w) => `\n  ${w}`).join("")}`,
    `FAILURES (${failures.length}):${failures.map((f) => `\n  ${f}`).join("")}`,
  ];
  console.log(lines.join("\n"));
  return failures.length === 0 ? 0 : 1;
}

process.exitCode = main();
