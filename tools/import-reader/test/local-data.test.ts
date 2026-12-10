// The real import of set 60009 from ../booklet-reader, into a temp directory, and proof that
// it changed nothing it read. Skips with a message when booklet-reader's files are not here.
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
// By path, not "@brickleton/core": tsc 7 -b otherwise sees core twice in different letter case (TS1149).
import { parseAssembly } from "../../../packages/core/src/index.ts";
import { type ImportResult, importSet } from "../src/import-set.ts";

const readerRoot = resolve(import.meta.dirname, "../../../../booklet-reader");
const run = "data/runs/60009";
const needed = [`${run}/layout.json`, `${run}/callouts.json`, `${run}/inventory.json`, `${run}/proto`];
const missing = needed.filter((path) => !existsSync(join(readerRoot, path)));

/** A file touched this recently is being written by the checker right now, not by us. */
const LIVE_MS = 10 * 60 * 1000;

function snapshot(): Map<string, { size: number; mtimeMs: number }> {
  const files = [
    `${run}/layout.json`,
    `${run}/callouts.json`,
    `${run}/inventory.json`,
    ...readdirSync(join(readerRoot, run, "proto")).map((f) => `${run}/proto/${f}`),
    // The reader's play rigs, when it has written them (python -m reader.rig).
    ...(existsSync(join(readerRoot, run, "rig"))
      ? readdirSync(join(readerRoot, run, "rig")).map((f) => `${run}/rig/${f}`)
      : []),
  ];
  return new Map(
    files.map((f) => {
      const st = statSync(join(readerRoot, f));
      return [f, { size: st.size, mtimeMs: st.mtimeMs }];
    }),
  );
}

const body = (): void => {
  let out = "";
  let started = 0;
  let before = new Map<string, { size: number; mtimeMs: number }>();
  let after = before;
  let result: ImportResult | undefined;
  beforeAll(() => {
    out = mkdtempSync(join(tmpdir(), "import-reader-real-"));
    started = Date.now();
    before = snapshot();
    result = importSet("60009", { readerRoot, out, importer: "@brickleton/import-reader test" });
    after = snapshot();
  });
  afterAll(() => {
    if (out !== "") rmSync(out, { recursive: true, force: true });
  });
  const done = (): ImportResult => {
    if (result === undefined) throw new Error("import did not run");
    return result;
  };

  // All five models were finished in the checker; b1m1 has no parts in the layout.
  it("imports the five built models as valid, complete assemblies", () => {
    for (const key of ["b1m2", "b1m3", "b1m4", "b2m1", "b3m1"]) {
      expect(done().report.models.find((m) => m.key === key)?.status, key).toBe("complete");
      const text = readFileSync(join(out, "assemblies", "60009", `${key}.assembly.json`), "utf8");
      const parsed = parseAssembly(JSON.parse(text));
      expect(parsed.ok ? [] : parsed.errors).toEqual([]);
    }
  });

  it("brings each model's play rig across by part ID, when the reader has written one", () => {
    if (!existsSync(join(readerRoot, run, "rig"))) return;
    const rigOf = (key: string) =>
      JSON.parse(readFileSync(join(out, "assemblies", "60009", `${key}.rig.json`), "utf8")) as {
        canFly: boolean;
        movers: { kind: string; parts: string[] }[];
      };
    const car = rigOf("b1m3");
    expect(car.movers.filter((m) => m.kind === "wheel")).toHaveLength(4);
    expect(rigOf("b2m1").canFly).toBe(true);
    // Every part a rig names is a part of the assembly.
    for (const key of ["b1m2", "b1m3", "b1m4", "b2m1", "b3m1"]) {
      const ids = new Set(
        (
          JSON.parse(readFileSync(join(out, "assemblies", "60009", `${key}.assembly.json`), "utf8")) as {
            parts: { id: string }[];
          }
        ).parts.map((p) => p.id),
      );
      for (const m of rigOf(key).movers) for (const id of m.parts) expect(ids.has(id), `${key} ${id}`).toBe(true);
    }
  });

  it("reports b1m1 as not built and writes no assembly for it", () => {
    expect(done().report.models.find((m) => m.key === "b1m1")?.status).toBe("not-built");
    expect(existsSync(join(out, "assemblies", "60009", "b1m1.assembly.json"))).toBe(false);
  });

  it("changes nothing it read under ../booklet-reader", () => {
    expect(done().filesRead.length).toBeGreaterThan(3);
    const live: string[] = [];
    for (const file of done().filesRead) {
      const was = before.get(file);
      expect(was, `${file} was read but not snapshotted`).toBeDefined();
      if (was === undefined) continue;
      if (started - was.mtimeMs < LIVE_MS) {
        live.push(file);
        continue;
      }
      expect(after.get(file), file).toEqual(was);
    }
    if (live.length > 0) console.warn(`[import-reader] live checker files not compared: ${live.join(", ")}`);
    expect(live.length).toBeLessThan(done().filesRead.length);
  });

  it("writes only into its output directory", () => {
    expect(done().written.every((path) => path.startsWith(out))).toBe(true);
  });
};

if (missing.length === 0) describe("import-reader on the real 60009 files", body);
else {
  const message = `needs ../booklet-reader files not present: ${missing.join(", ")}`;
  console.warn(`[skipped] import-reader on the real 60009 files: ${message}`);
  describe.skip(`import-reader on the real 60009 files [skipped: ${message}]`, body);
}
