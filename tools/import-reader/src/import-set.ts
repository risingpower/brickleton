// `import-reader set <set>`: every model of a set, from booklet-reader's files to assemblies
// and an import report. Reads only files under <reader>/data/, read-only; writes only under `out`.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { ASSEMBLY_FORMAT, ASSEMBLY_VERSION, type Assembly, parseAssembly, TWIN_TAG } from "@brickleton/core";
import { type Fold, foldSession, partsOnModel } from "./fold.ts";
import { normaliseLDrawId, parseCallouts, parseInventory, parseLayout, parseSession, type Session } from "./formats.ts";
import { type Model, modelsOf } from "./models.ts";
import { countParts, type Expected, expectedParts, type Reconciliation, reconcile } from "./reconcile.ts";
import { blocksOf, buildRig, type ReaderRig, rigPathOf } from "./rig.ts";
import {
  type ChoiceOptions,
  chooseSession,
  modelOfSession,
  parseSessionName,
  type SessionCandidate,
} from "./sessions.ts";

/** Reads files under <root>/data (and its hand-checked reference builds, tests/reference) only, read-only, and remembers which. */
export class SourceReader {
  readonly root: string;
  readonly #allowed: readonly string[];
  readonly #read = new Set<string>();

  constructor(root: string) {
    this.root = resolve(root);
    this.#allowed = [join(this.root, "data"), join(this.root, "tests", "reference")];
  }

  #inside(rel: string): string {
    const path = resolve(this.root, rel);
    if (!this.#allowed.some((dir) => path.startsWith(dir + sep))) {
      throw new Error(`refusing to read outside ${this.#allowed.join(" and ")}: ${rel}`);
    }
    return path;
  }

  read(rel: string): Buffer {
    const path = this.#inside(rel);
    const bytes = readFileSync(path, { flag: "r" });
    this.#read.add(relative(this.root, path).split(sep).join("/"));
    return bytes;
  }

  has(rel: string): boolean {
    return existsSync(this.#inside(rel));
  }

  json(rel: string): unknown {
    return JSON.parse(this.read(rel).toString("utf8"));
  }

  list(rel: string): string[] {
    return readdirSync(this.#inside(rel)).sort();
  }

  /** Files read so far, relative to the root, sorted. */
  get filesRead(): string[] {
    return [...this.#read].sort();
  }
}

export type ModelStatus = "complete" | "partial" | "not-built";

export interface ModelReport {
  readonly key: string;
  readonly status: ModelStatus;
  readonly mainSteps: number;
  readonly lastMainStep: { readonly stepId: string; readonly number: number; readonly index: number } | null;
  readonly session: {
    readonly file: string;
    readonly startedAt: string;
    readonly demo: boolean;
    readonly sha256: string;
  } | null;
  readonly sessionsConsidered: readonly { readonly file: string; readonly verdict: string }[];
  readonly placements: Fold["counts"] | null;
  readonly partsPlaced: number;
  readonly partsExpected: number;
  readonly missing: number;
  readonly extra: number;
  readonly unidentified: Expected["unidentified"];
  readonly swapsApplied: Expected["swapsApplied"];
  readonly unresolvedSwaps: Expected["unresolvedSwaps"];
  readonly asideParts: Fold["asideParts"];
  readonly unattachedParts: number;
  readonly differences: Reconciliation["differences"];
  readonly assembly: string | null;
}

export interface ImportReport {
  readonly set: string;
  readonly importer: string;
  readonly source: string;
  readonly selection: { readonly pick: "newest" | "furthest"; readonly includeDemo: boolean };
  readonly definitions: Readonly<Record<string, string>>;
  readonly ignoredSessions: readonly { readonly file: string; readonly reason: string }[];
  readonly models: readonly ModelReport[];
}

export interface ImportOptions extends ChoiceOptions {
  /** booklet-reader checkout (holds data/runs/<set>/). */
  readonly readerRoot: string;
  /** Brickleton data directory to write into. */
  readonly out: string;
  /** e.g. "@brickleton/import-reader 0.1.0" */
  readonly importer: string;
}

export interface ImportResult {
  readonly report: ImportReport;
  readonly summary: string;
  readonly written: readonly string[];
  readonly filesRead: readonly string[];
}

const DEFINITIONS = {
  "parts expected":
    "Every callout item of the model's main and sub-steps (layout.json) resolved through its assigned inventory element (callouts.json) to an LDraw part and colour (inventory.json), times its quantity; the session's swaps replace an item's part with each chosen element.",
  "parts placed":
    "Parts on the model: every part of every non-aside placement on a main step or an attach screen. Sub-step placements are in sub-assembly space and reach the model through their attach placement.",
  complete:
    "The placed (part, colour) multiset covers the expected one (each expected count matched or exceeded) and no expected item is unidentified. Extras are listed but allowed.",
  partial: "A session exists but the build is not complete.",
  "not-built": "No usable session for the model; no assembly is written.",
} as const;

/** Set number as Rebrickable writes it: "60009" -> "60009-1". */
export function setNumber(set: string): string {
  return /-\d+$/.test(set) ? set : `${set}-1`;
}

export function stringify(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function sha256(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

interface ReadSession {
  readonly candidate: SessionCandidate;
  readonly session: Session;
  readonly bytes: Buffer;
  readonly rel: string;
}

export function buildAssembly(
  set: string,
  model: Model,
  fold: Fold,
  source: { readonly rel: string; readonly sha256: string; readonly startedAt: string; readonly demo: boolean },
  importer: string,
): Assembly {
  const c = fold.counts;
  const note = [
    `Checker session started ${source.startedAt}${source.demo ? " (demo mode: the hand-verified reference build)" : ""}.`,
    `${c.total} placements: ${c.onModel} on the model, ${c.subAssembly} on sub-steps (their parts come with the attach placement),`,
    `${c.aside} aside (noted as placed with no pose; dropped), ${c.unattached} in sub-assemblies never attached (not imported).`,
    `${fold.parts.length} parts.`,
    "Connections are not yet computed; they will come later from connector data.",
  ].join(" ");
  return {
    format: ASSEMBLY_FORMAT,
    version: ASSEMBLY_VERSION,
    id: `${setNumber(set)}-${model.key}`,
    name: `${setNumber(set)} ${model.key}`,
    parts: fold.parts,
    connections: [],
    tags: [TWIN_TAG, `set:${setNumber(set)}`, `model:${model.key}`, "source:booklet-reader"],
    state: { parts: {} },
    nextPartId: fold.parts.length,
    provenance: { importer, source: source.rel, sha256: source.sha256, note },
  };
}

export function importSet(set: string, options: ImportOptions): ImportResult {
  if (!/^[0-9]+(-[0-9]+)?$/.test(set)) throw new Error(`not a set number: ${set}`);
  const reader = new SourceReader(options.readerRoot);
  const run = `data/runs/${set.replace(/-1$/, "")}`;
  const layout = parseLayout(reader.json(`${run}/layout.json`), `${run}/layout.json`);
  const callouts = parseCallouts(reader.json(`${run}/callouts.json`), `${run}/callouts.json`);
  const inventory = parseInventory(reader.json(`${run}/inventory.json`), `${run}/inventory.json`);
  const models = modelsOf(layout);
  const keys = new Set(models.map((m) => m.key));

  const ignoredSessions: { file: string; reason: string }[] = [];
  const sessions: ReadSession[] = [];
  for (const file of reader.list(`${run}/proto`)) {
    const name = parseSessionName(file);
    if (name === undefined) {
      if (file.endsWith(".json")) ignoredSessions.push({ file, reason: "not a checker session file name" });
      continue;
    }
    if (name.auto) {
      // Machine builds are not hand builds; they are not read at all (they may be written as we run).
      ignoredSessions.push({ file, reason: "automatic build (auto- prefix), not read" });
      continue;
    }
    if (name.model !== undefined && !keys.has(name.model)) {
      ignoredSessions.push({ file, reason: `not a booklet model ("${name.model}"), not read` });
      continue;
    }
    const rel = `${run}/proto/${file}`;
    const bytes = reader.read(rel);
    const session = parseSession(JSON.parse(bytes.toString("utf8")), rel);
    const model = modelOfSession(
      session.model,
      name,
      session.placements.map((p) => p.step),
      models,
    );
    if (model === undefined || !keys.has(model)) {
      ignoredSessions.push({ file, reason: "belongs to no single model of the set" });
      continue;
    }
    const owner = models.find((m) => m.key === model);
    const progress = owner === undefined ? 0 : partsOnModel(session, owner);
    sessions.push({
      candidate: { name, model, demo: session.demo, auto: session.auto, progress },
      session,
      bytes,
      rel,
    });
  }

  const assembliesDir = join(options.out, "assemblies", set);
  const importDir = join(options.out, "import", set);
  const written: string[] = [];
  const write = (path: string, text: string): void => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
    written.push(path);
  };

  const placedIds = new Set<string>();
  const reports: ModelReport[] = [];
  for (const model of models) {
    const choice = chooseSession(
      model.key,
      sessions.map((s) => s.candidate),
      options,
    );
    const chosen = sessions.find((s) => s.candidate === choice.chosen);
    const swaps = chosen?.session.swaps ?? {};
    const expected = expectedParts(model, callouts, inventory, swaps);
    const assemblyPath = join(assembliesDir, `${model.key}.assembly.json`);

    if (chosen === undefined) {
      rmSync(assemblyPath, { force: true }); // a model that is not built has no assembly, not a stale one
      reports.push({
        key: model.key,
        status: "not-built",
        mainSteps: model.mainSteps.length,
        lastMainStep: null,
        session: null,
        sessionsConsidered: choice.considered,
        placements: null,
        partsPlaced: 0,
        partsExpected: expected.total,
        missing: expected.total,
        extra: 0,
        unidentified: expected.unidentified,
        swapsApplied: [],
        unresolvedSwaps: [],
        asideParts: [],
        unattachedParts: 0,
        differences: reconcile(expected, []).differences,
        assembly: null,
      });
      continue;
    }

    const fold = foldSession(chosen.session, model);
    const source = {
      rel: chosen.rel,
      sha256: sha256(chosen.bytes),
      startedAt: chosen.candidate.name.startedAt,
      demo: chosen.session.demo,
    };
    const assembly = buildAssembly(set, model, fold, source, options.importer);
    const parsed = parseAssembly(JSON.parse(JSON.stringify(assembly)));
    if (!parsed.ok) {
      throw new Error(`${model.key}: assembly is invalid:\n  ${parsed.errors.join("\n  ")}`);
    }
    write(assemblyPath, stringify(assembly));
    for (const part of fold.parts) placedIds.add(part.ldraw);
    // What moves on it (the reader's play rig for this session), when the reader has written one.
    const rigPath = join(assembliesDir, `${model.key}.rig.json`);
    const rigRel = rigPathOf(chosen.rel);
    if (reader.has(rigRel)) {
      const blocks = blocksOf(
        chosen.session.placements,
        (p) => model.roles.get(p.step)?.kind === "main",
        (p, index) => {
          const role = model.roles.get(p.step);
          return (role === undefined ? 0 : model.mainSteps.indexOf(role.step)) * 1e6 + index;
        },
      );
      const rig = buildRig(reader.json(rigRel) as ReaderRig, fold.parts, blocks, rigRel);
      if (typeof rig === "string") {
        console.log(`${model.key}: rig not used: ${rig}`);
        rmSync(rigPath, { force: true });
      } else write(rigPath, stringify(rig));
    } else rmSync(rigPath, { force: true });

    const result = reconcile(expected, countParts(fold.parts));
    reports.push({
      key: model.key,
      status: result.complete ? "complete" : "partial",
      mainSteps: model.mainSteps.length,
      lastMainStep: fold.lastMainStep ?? null,
      session: { file: source.rel, startedAt: source.startedAt, demo: source.demo, sha256: source.sha256 },
      sessionsConsidered: choice.considered,
      placements: fold.counts,
      partsPlaced: fold.parts.length,
      partsExpected: expected.total,
      missing: result.missing,
      extra: result.extra,
      unidentified: expected.unidentified,
      swapsApplied: expected.swapsApplied,
      unresolvedSwaps: expected.unresolvedSwaps,
      asideParts: fold.asideParts,
      unattachedParts: fold.unattachedParts.length,
      differences: result.differences,
      assembly: relative(options.out, assemblyPath).split(sep).join("/"),
    });
  }

  for (const line of inventory) if (line.ldrawPart !== null) placedIds.add(normaliseLDrawId(line.ldrawPart));
  write(join(importDir, "parts.json"), stringify({ parts: [...placedIds].sort() }));

  const report: ImportReport = {
    set,
    importer: options.importer,
    source: `../booklet-reader/${run}`,
    selection: { pick: options.pick ?? "furthest", includeDemo: options.includeDemo === true },
    definitions: DEFINITIONS,
    ignoredSessions,
    models: reports,
  };
  write(join(importDir, "report.json"), stringify(report));
  return { report, summary: summarise(report), written, filesRead: reader.filesRead };
}

export function summarise(report: ImportReport): string {
  const { pick, includeDemo } = report.selection;
  const lines = [
    `Set ${report.set} from ${report.source} (pick ${pick}${includeDemo ? ", demo sessions included" : ""})`,
  ];
  for (const m of report.models) {
    const head = `${m.key.padEnd(5)} ${m.status.padEnd(9)}`;
    if (m.session === null) {
      lines.push(`${head} no session; ${m.partsExpected} parts expected`);
      continue;
    }
    const reached = m.lastMainStep === null ? "no main step" : `main step ${m.lastMainStep.index} of ${m.mainSteps}`;
    lines.push(
      `${head} ${m.partsPlaced}/${m.partsExpected} parts placed (missing ${m.missing}, extra ${m.extra}), ${reached}; ` +
        `${m.session.file.split("/").at(-1)}${m.session.demo ? " [demo]" : ""}`,
    );
    const few = m.differences.slice(0, 8).map((d) => `${d.ldraw}/${d.colour} ${d.placed}/${d.expected}`);
    if (few.length > 0)
      lines.push(`      differences (placed/expected): ${few.join(", ")}${m.differences.length > 8 ? ", ..." : ""}`);
    if (m.unidentified.length > 0)
      lines.push(`      unidentified callouts: ${m.unidentified.map((u) => u.itemId).join(", ")}`);
  }
  for (const s of report.ignoredSessions) lines.push(`ignored ${s.file}: ${s.reason}`);
  return lines.join("\n");
}
