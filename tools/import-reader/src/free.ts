// `import-reader free <set>`: the checker's free builds (free-session-*.json, step "free") as custom
// assemblies. A free build is the user's own design, not a twin of an official set, so it is tagged
// "custom", never "twin". Reads only under <reader>/data/; writes only under `out`.

import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  ASSEMBLY_FORMAT,
  ASSEMBLY_VERSION,
  type Assembly,
  fromRowMajor4x4,
  type Part,
  parseAssembly,
  partIdFor,
} from "@brickleton/core";
import { normaliseLDrawId, parseSession } from "./formats.ts";
import { SourceReader, stringify } from "./import-set.ts";
import { blocksOf, buildRig, type ReaderRig, rigPathOf } from "./rig.ts";

const FREE_SESSION = /^free-session-(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})(?:-(\d{3}))?Z?\.json$/;

export interface FreeImport {
  readonly written: readonly string[];
  readonly summary: string;
}

export function importFree(set: string, options: { readerRoot: string; out: string; importer: string }): FreeImport {
  const reader = new SourceReader(options.readerRoot);
  const run = `data/runs/${set.replace(/-1$/, "")}`;
  const written: string[] = [];
  const lines: string[] = [];
  const allParts = new Set<string>();
  const write = (path: string, text: string): void => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
    written.push(path);
  };
  for (const file of reader.list(`${run}/proto`)) {
    const m = FREE_SESSION.exec(file);
    if (m === null) continue;
    const rel = `${run}/proto/${file}`;
    const bytes = reader.read(rel);
    const session = parseSession(JSON.parse(bytes.toString("utf8")), rel);
    const parts: Part[] = [];
    for (const placement of session.placements) {
      if (placement.aside) continue;
      for (const [ldraw, colour, matrix] of placement.parts) {
        parts.push({
          id: partIdFor(parts.length),
          ldraw: normaliseLDrawId(ldraw),
          colour,
          transform: fromRowMajor4x4(matrix),
        });
        allParts.add(normaliseLDrawId(ldraw));
      }
    }
    if (parts.length === 0) {
      lines.push(`${file}: no parts placed, skipped`);
      continue;
    }
    const startedAt = `${m[1]}T${m[2]}:${m[3]}:${m[4]}`;
    const id = `free-${m[1]}-${m[2]}${m[3]}${m[4]}`;
    const assembly: Assembly = {
      format: ASSEMBLY_FORMAT,
      version: ASSEMBLY_VERSION,
      id,
      name: `Free build ${m[1]} ${m[2]}:${m[3]}`,
      parts,
      connections: [],
      tags: ["custom", "source:booklet-reader-free", `parts-from:${set}`],
      state: { parts: {} },
      nextPartId: parts.length,
      provenance: {
        importer: options.importer,
        source: rel,
        sha256: createHash("sha256").update(bytes).digest("hex"),
        note: `Free build from the checker, started ${startedAt}. ${parts.length} parts.`,
      },
    };
    const parsed = parseAssembly(JSON.parse(JSON.stringify(assembly)));
    if (!parsed.ok) throw new Error(`${file}: assembly is invalid: ${parsed.errors.join("; ")}`);
    write(join(options.out, "assemblies", "free", `${id}.assembly.json`), stringify(assembly));
    const rigRel = rigPathOf(rel);
    if (reader.has(rigRel)) {
      const blocks = blocksOf(
        session.placements,
        () => true,
        (_, index) => index,
      );
      const rig = buildRig(reader.json(rigRel) as ReaderRig, parts, blocks, rigRel);
      if (typeof rig === "string") lines.push(`${file}: rig not used: ${rig}`);
      else write(join(options.out, "assemblies", "free", `${id}.rig.json`), stringify(rig));
    }
    lines.push(`${file}: ${parts.length} parts -> ${id}`);
  }
  write(join(options.out, "import", "free", "parts.json"), stringify({ parts: [...allParts].sort() }));
  return { written, summary: lines.length === 0 ? "no free builds found" : lines.join("\n") };
}
