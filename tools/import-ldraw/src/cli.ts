// pnpm import-ldraw <file.ldr|file.mpd> --id <id> --name <name> --tag <building|vehicle|boat|aircraft>
//   [--author <name>] [--license <spdx>] [--source <url>] [--out <dataDir>] [--no-bake]

import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { importLDrawMoc, isMocTag, MOC_TAGS } from "./index.ts";

const repoRoot = resolve(import.meta.dirname, "../../..");

const USAGE =
  "usage: import-ldraw <file.ldr|file.mpd> --id <id> --name <name> --tag <building|vehicle|boat|aircraft> " +
  "[--author <name>] [--license <spdx>] [--source <url>] [--out <dataDir>] [--no-bake]";

function parseCliArgs(argv: readonly string[]) {
  return parseArgs({
    args: [...argv],
    allowPositionals: true,
    options: {
      id: { type: "string" },
      name: { type: "string" },
      tag: { type: "string" },
      author: { type: "string" },
      license: { type: "string" },
      source: { type: "string" },
      out: { type: "string" },
      "no-bake": { type: "boolean", default: false },
    },
  });
}

function main(argv: readonly string[]): number {
  let parsed: ReturnType<typeof parseCliArgs>;
  try {
    parsed = parseCliArgs(argv);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    console.error(USAGE);
    return 2;
  }

  const inputFile = parsed.positionals[0];
  const id = parsed.values.id?.trim();
  const name = parsed.values.name?.trim();
  const tag = parsed.values.tag?.trim();
  const author = parsed.values.author?.trim();
  const license = parsed.values.license?.trim();
  const source = parsed.values.source?.trim();
  const out = parsed.values.out ? resolve(parsed.values.out) : resolve(repoRoot, "data");
  const skipBake = parsed.values["no-bake"] === true;

  if (!inputFile || !id || !name || !tag) {
    console.error(USAGE);
    return 2;
  }
  if (!/^[a-z0-9][a-z0-9_-]*$/i.test(id)) {
    console.error(`invalid --id "${id}": use letters, digits, hyphens, or underscores`);
    return 2;
  }
  if (!isMocTag(tag)) {
    console.error(`invalid --tag "${tag}": expected one of ${MOC_TAGS.join(", ")}`);
    return 2;
  }
  const inputPath = resolve(inputFile);
  if (!existsSync(inputPath)) {
    console.error(`file not found: ${inputPath}`);
    return 1;
  }

  const result = importLDrawMoc({
    inputPath,
    id,
    name,
    tag,
    ...(author ? { author } : {}),
    ...(license ? { license } : {}),
    ...(source ? { source } : {}),
    dataDir: out,
    skipBake,
  });

  console.log(
    `imported "${result.assembly.name}" (${result.assembly.id}) [${tag}]: ` +
      `${result.assembly.parts.length} part(s), footprint ${result.footprintStuds.width}x${result.footprintStuds.depth} studs`,
  );
  console.log(`  assembly: ${result.assemblyPath}`);
  if (result.rigPath) console.log(`  rig: ${result.rigPath}`);
  if (result.bakedDir) console.log(`  baked: ${result.bakedDir}`);
  console.log(`  attribution: ${result.attributionPath}`);
  if (result.missingParts.length > 0) {
    console.log(`  missing/unofficial parts (${result.missingParts.length}): ${result.missingParts.join(", ")}`);
  }
  return 0;
}

process.exitCode = main(process.argv.slice(2));
