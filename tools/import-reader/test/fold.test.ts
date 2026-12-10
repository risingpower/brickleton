import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
// By path, not "@brickleton/core": tsc 7 -b otherwise sees core twice in different letter case (TS1149).
import { parseAssembly } from "../../../packages/core/src/index.ts";
import { foldSession } from "../src/fold.ts";
import { normaliseLDrawId, parseCallouts, parseInventory, parseLayout, parseSession } from "../src/formats.ts";
import { importSet } from "../src/import-set.ts";
import { modelsOf } from "../src/models.ts";
import { countParts, expectedParts, reconcile } from "../src/reconcile.ts";
import { chooseSession, parseSessionName, type SessionCandidate } from "../src/sessions.ts";
import { at, callouts, finishedB1m1, I16, inventory, layout, placement, writeReader } from "./synthetic.ts";

const models = modelsOf(parseLayout(layout, "layout"));
const modelByKey = (key: string) => {
  const model = models.find((m) => m.key === key);
  if (model === undefined) throw new Error(`no model ${key}`);
  return model;
};
const b1m1 = modelByKey("b1m1");

const temps: string[] = [];
function temp(): string {
  const dir = mkdtempSync(join(tmpdir(), "import-reader-test-"));
  temps.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("models", () => {
  it("splits where main numbering restarts, per booklet", () => {
    expect(models.map((m) => m.key)).toEqual(["b1m1", "b1m2", "b2m1"]);
    expect(b1m1.mainSteps.map((s) => s.stepId)).toEqual(["b1p2s1", "b1p3s2", "b1p5s3"]);
  });

  it("maps sub-steps to the attach screen of their group", () => {
    expect(b1m1.roles.get("b1p3s1.5")).toMatchObject({ kind: "sub", attachId: "b1p3s2" });
    expect(b1m1.roles.get("b1p3s2.5")).toMatchObject({ kind: "sub", attachId: "b1p3s2" });
    expect(b1m1.roles.get("b1p4s1.5")).toMatchObject({ kind: "sub", attachId: "b1p3s2#1" });
    expect(b1m1.roles.get("b1p3s2#1")).toMatchObject({ kind: "main" });
  });
});

describe("foldSession", () => {
  const session = parseSession(finishedB1m1(), "session");

  it("keeps model-space placements in build order with stable IDs from p0", () => {
    const fold = foldSession(session, b1m1);
    expect(fold.parts.map((p) => p.id)).toEqual(["p0", "p1", "p2", "p3", "p4", "p5"]);
    expect(fold.parts.map((p) => p.step)).toEqual(["b1p2s1", "b1p2s1", "b1p3s2", "b1p3s2", "b1p3s2#1", "b1p5s3"]);
    expect(fold.counts).toEqual({ total: 8, onModel: 6, subAssembly: 2, aside: 0, unattached: 0 });
  });

  it("converts the row-major 4x4 to an LDraw transform, rotation included", () => {
    const fold = foldSession(session, b1m1);
    expect(fold.parts[2]?.transform).toEqual([10, -24, 50, 0, 0, 1, 0, 1, 0, -1, 0, 0]);
    expect(fold.parts[0]?.transform).toEqual([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]);
  });

  it("expands a sub-assembly placement to all its parts and does not add the sub-steps again", () => {
    const raw = finishedB1m1();
    raw.placements.splice(
      3,
      2,
      placement("b1p3s1.5", "b1p3s1.5c0i0", [["3069b", 0, I16]]),
      placement("b1p3s2.5", "b1p3s1.5c0i0", [["3001", 4, at(0, -24, 0)]]),
      placement(
        "b1p3s2",
        "sub:b1p3s2#0",
        [
          ["3069b", 0, at(0, -8, 0)],
          ["3001", 4, at(0, -32, 0)],
        ],
        { part: "sub-assembly", colour: null },
      ),
    );
    const fold = foldSession(parseSession(raw, "s"), b1m1);
    expect(fold.parts.filter((p) => p.step === "b1p3s2").map((p) => p.ldraw)).toEqual(["3023", "3069b", "3001"]);
    expect(fold.counts.subAssembly).toBe(3);
  });

  it("drops aside placements (noted as placed, no pose)", () => {
    const raw = finishedB1m1();
    raw.placements.push(placement("b1p5s3", "b1p5s3c0i0", [], { aside: true, part: "3040b", colour: 71 }));
    const fold = foldSession(parseSession(raw, "s"), b1m1);
    expect(fold.parts).toHaveLength(6);
    expect(fold.counts.aside).toBe(1);
    expect(fold.asideParts).toEqual([{ ldraw: "3040b", colour: 71 }]);
  });

  it("reports sub-assemblies that were never attached and leaves them out", () => {
    const raw = finishedB1m1();
    raw.placements.splice(6, 1); // the second group's attach
    const fold = foldSession(parseSession(raw, "s"), b1m1);
    expect(fold.parts.map((p) => p.step)).not.toContain("b1p3s2#1");
    expect(fold.counts.unattached).toBe(1);
    expect(fold.unattachedParts).toEqual([{ ldraw: "3069b", colour: 0 }]);
  });

  it("fails loudly on a step that is not the model's", () => {
    const raw = finishedB1m1();
    raw.placements.push(placement("b2p2s1", "x", [["3001", 4, I16]]));
    expect(() => foldSession(parseSession(raw, "s"), b1m1)).toThrow(/not a step of b1m1/);
  });

  it("normalises LDraw IDs", () => {
    expect(normaliseLDrawId("S\\Wheel01.DAT")).toBe("s/wheel01");
    expect(normaliseLDrawId("3001.dat")).toBe("3001");
  });
});

describe("session choice", () => {
  const cand = (file: string, extra: Partial<SessionCandidate> = {}): SessionCandidate => {
    const name = parseSessionName(file);
    if (name === undefined) throw new Error(file);
    return { name, model: name.model ?? "b1m1", demo: false, auto: name.auto, progress: 0, ...extra };
  };

  it("parses the checker's file names", () => {
    expect(parseSessionName("b1m1-session-2026-01-02T10-00-00-123Z.json")).toEqual({
      file: "b1m1-session-2026-01-02T10-00-00-123Z.json",
      model: "b1m1",
      auto: false,
      startedAt: "2026-01-02T10:00:00.123Z",
    });
    expect(parseSessionName("session-2026-01-02T10-00-00-123Z.json")?.model).toBeUndefined();
    expect(parseSessionName("auto-b1m1-session-2026-01-02T10-00-00.json")?.auto).toBe(true);
    expect(parseSessionName("notes.json")).toBeUndefined();
  });

  it("picks the newest session by the time in its name", () => {
    const choice = chooseSession("b1m1", [
      cand("b1m1-session-2026-01-02T09-00-00-000Z.json"),
      cand("b1m1-session-2026-01-03T08-00-00-000Z.json"),
      cand("b1m1-session-2026-01-02T23-00-00-000Z.json"),
      cand("b1m2-session-2026-01-04T08-00-00-000Z.json"),
    ]);
    expect(choice.chosen?.name.file).toBe("b1m1-session-2026-01-03T08-00-00-000Z.json");
    expect(choice.considered).toHaveLength(3);
  });

  it("uses a demo session only when nothing else exists, unless asked", () => {
    const real = cand("b1m1-session-2026-01-02T09-00-00-000Z.json");
    const demo = cand("b1m1-session-2026-01-03T09-00-00-000Z.json", { demo: true });
    expect(chooseSession("b1m1", [real, demo]).chosen).toBe(real);
    expect(chooseSession("b1m1", [demo]).chosen).toBe(demo);
    expect(chooseSession("b1m1", [demo]).considered[0]?.verdict).toMatch(/demo session: no other/);
    expect(chooseSession("b1m1", [real, demo], { includeDemo: true }).chosen).toBe(demo);
  });

  it("never uses an automatic build", () => {
    const auto = cand("auto-b1m1-session-2026-01-05T09-00-00.json");
    expect(chooseSession("b1m1", [auto]).chosen).toBeUndefined();
  });

  it("picks the session furthest along by default, so a rebuild in progress never hides a finished build", () => {
    const finished = cand("b1m1-session-2026-01-02T09-00-00-000Z.json", { progress: 6 });
    const fresh = cand("b1m1-session-2026-01-03T09-00-00-000Z.json", { progress: 1 });
    expect(chooseSession("b1m1", [finished, fresh]).chosen).toBe(finished);
    expect(chooseSession("b1m1", [finished, fresh], { pick: "furthest" }).chosen).toBe(finished);
    expect(chooseSession("b1m1", [finished, fresh], { pick: "newest" }).chosen).toBe(fresh);
  });
});

describe("reconcile", () => {
  const callout = parseCallouts(callouts, "callouts");
  const lines = parseInventory(inventory, "inventory");

  it("is complete when the placed parts cover the expected ones, swaps applied", () => {
    const session = parseSession(finishedB1m1(), "s");
    const expected = expectedParts(b1m1, callout, lines, session.swaps);
    expect(expected.total).toBe(6);
    expect(expected.unidentified).toEqual([]);
    const result = reconcile(expected, countParts(foldSession(session, b1m1).parts));
    expect(result).toEqual({ complete: true, missing: 0, extra: 0, differences: [] });
  });

  it("counts an unidentified callout against completeness", () => {
    const expected = expectedParts(b1m1, callout, lines, {});
    expect(expected.unidentified).toEqual([{ itemId: "b1p5s3c0i0", qty: 1 }]);
    const session = parseSession(finishedB1m1(), "s");
    const result = reconcile(expected, countParts(foldSession(session, b1m1).parts));
    expect(result.complete).toBe(false);
    expect(result.extra).toBe(1);
  });

  it("lists missing and extra parts by part and colour", () => {
    const raw = finishedB1m1();
    raw.placements.splice(1, 1);
    raw.placements.push(placement("b1p5s3", "x", [["3023", 15, at(0, -40, 0)]]));
    const session = parseSession(raw, "s");
    const expected = expectedParts(b1m1, callout, lines, session.swaps);
    const result = reconcile(expected, countParts(foldSession(session, b1m1).parts));
    expect(result.complete).toBe(false);
    expect(result.differences).toEqual([
      { ldraw: "3001", colour: 4, expected: 2, placed: 1 },
      { ldraw: "3023", colour: 15, expected: 1, placed: 2 },
    ]);
  });
});

describe("importSet on synthetic files", () => {
  const sessions = {
    "b1m1-session-2026-01-01T09-00-00-000Z.json": {
      ...finishedB1m1("b1m1-session-2026-01-01T09-00-00-000Z"),
      placements: [],
    },
    "b1m1-session-2026-01-02T10-00-00-000Z.json": finishedB1m1(),
    "b1m2-session-2026-01-02T11-00-00-000Z.json": {
      session: "b1m2-session-2026-01-02T11-00-00-000Z",
      set: "60000",
      model: "b1m2",
      demo: true,
      placements: [placement("b1p6s1", "b1p6s1c0i0", [["3040b", 71, I16]])],
      swaps: {},
    },
    "auto-b2m1-session-2026-01-03T10-00-00.json": { not: "read" },
  };
  const run = (reader: string, out: string) =>
    importSet("60000", { readerRoot: reader, out, importer: "@brickleton/import-reader test" });

  it("writes valid assemblies, parts.json and a report; a model with no session gets no assembly", () => {
    const reader = temp();
    const out = temp();
    writeReader(reader, sessions);
    const { report } = run(reader, out);

    expect(readdirSync(join(out, "assemblies", "60000")).sort()).toEqual(["b1m1.assembly.json", "b1m2.assembly.json"]);
    const assembly = JSON.parse(readFileSync(join(out, "assemblies", "60000", "b1m1.assembly.json"), "utf8"));
    const parsed = parseAssembly(assembly);
    expect(parsed.ok).toBe(true);
    expect(assembly.tags).toEqual(["twin", "set:60000-1", "model:b1m1", "source:booklet-reader"]);
    expect(assembly.nextPartId).toBe(6);
    expect(assembly.connections).toEqual([]);
    expect(assembly.provenance.source).toBe("data/runs/60000/proto/b1m1-session-2026-01-02T10-00-00-000Z.json");
    expect(assembly.provenance.sha256).toMatch(/^[0-9a-f]{64}$/);

    const status = Object.fromEntries(report.models.map((m) => [m.key, m.status]));
    expect(status).toEqual({ b1m1: "complete", b1m2: "partial", b2m1: "not-built" });
    expect(report.models.find((m) => m.key === "b1m2")?.session?.demo).toBe(true);
    expect(report.ignoredSessions.map((s) => s.file)).toEqual(["auto-b2m1-session-2026-01-03T10-00-00.json"]);

    const parts = JSON.parse(readFileSync(join(out, "import", "60000", "parts.json"), "utf8"));
    expect(parts).toEqual({ parts: ["3001", "3023", "3040b", "3069b", "s/wheel01"] });
    const written = JSON.parse(readFileSync(join(out, "import", "60000", "report.json"), "utf8"));
    expect(written.models).toHaveLength(3);
  });

  it("removes a stale assembly for a model that is not built", () => {
    const reader = temp();
    const out = temp();
    writeReader(reader, sessions);
    run(reader, out);
    rmSync(join(reader, "data", "runs", "60000", "proto"), { recursive: true });
    writeReader(reader, {
      "b1m2-session-2026-01-02T11-00-00-000Z.json": sessions["b1m2-session-2026-01-02T11-00-00-000Z.json"],
    });
    run(reader, out);
    expect(readdirSync(join(out, "assemblies", "60000"))).toEqual(["b1m2.assembly.json"]);
  });

  it("is deterministic: the same input gives the same bytes", () => {
    const reader = temp();
    writeReader(reader, sessions);
    const a = temp();
    const b = temp();
    run(reader, a);
    run(reader, b);
    const files = (dir: string) =>
      [
        "assemblies/60000/b1m1.assembly.json",
        "assemblies/60000/b1m2.assembly.json",
        "import/60000/parts.json",
        "import/60000/report.json",
      ].map((f) => readFileSync(join(dir, f)));
    const left = files(a);
    const right = files(b);
    left.forEach((bytes, i) => {
      expect(bytes.equals(right[i] ?? Buffer.alloc(0))).toBe(true);
    });
  });

  it("reads only under the reader's data/ directory", () => {
    const reader = temp();
    writeReader(reader, sessions);
    const { filesRead } = run(reader, temp());
    expect(filesRead.every((f) => f.startsWith("data/runs/60000/"))).toBe(true);
    expect(filesRead).not.toContain("data/runs/60000/proto/auto-b2m1-session-2026-01-03T10-00-00.json");
  });
});
