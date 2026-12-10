import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
// By path, not "@brickleton/core": tsc 7 -b otherwise sees core twice in different letter case (TS1149).
import { parseBookletHints } from "../../../packages/core/src/index.ts";
import { importHints } from "../src/hints.ts";
import { importSteps } from "../src/steps.ts";
import { at, finishedB1m1, I16, TURNED, writeReader } from "./synthetic.ts";

const temps: string[] = [];
function temp(): string {
  const dir = mkdtempSync(join(tmpdir(), "import-reader-hints-"));
  temps.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("import-reader hints", () => {
  it("takes a model's known build from the checker, each part on the step whose tray wants it", () => {
    const reader = temp();
    const out = temp();
    writeReader(reader, { "b1m1-session-2026-01-02T10-00-00-000Z.json": finishedB1m1() });
    const { steps: trays } = importSteps("60000", { readerRoot: reader, out });
    const { hints } = importHints("60000", { readerRoot: reader, out, steps: trays });

    expect(parseBookletHints(JSON.parse(readFileSync(join(out, "import", "60000", "hints.json"), "utf8"))).ok).toBe(
      true,
    );
    expect(hints.models.map((m) => [m.key, m.source])).toEqual([["b1m1", "session"]]);
    const parts = hints.models[0]?.parts ?? [];
    // Model-space parts only (the sub-steps' own copies are in the sub-assembly's space), in build order: the tiles
    // on the sub-steps they were built on, whose trays want them; the slope on step 3.
    expect(parts.map((p) => [p.ldraw, p.step])).toEqual([
      ["3001", "b1p2s1"],
      ["3001", "b1p2s1"],
      ["3023", "b1p3s2"],
      ["3069b", "b1p3s1.5"],
      ["3069b", "b1p4s1.5"],
      ["3040b", "b1p5s3"],
    ]);
    expect(parts[2]?.transform).toEqual([10, -24, 50, 0, 0, 1, 0, 1, 0, -1, 0, 0]);
  });

  it("prefers the reader's hand-checked reference, carried on from the checker's build where it stops", () => {
    const reader = temp();
    const out = temp();
    writeReader(reader, { "b1m1-session-2026-01-02T10-00-00-000Z.json": finishedB1m1() });
    // The reference is the same build moved 100 LDU along x, and stops after step 2's plate.
    mkdirSync(join(reader, "tests", "reference"), { recursive: true });
    const moved = (m: number[]): number[] => m.map((v, i) => (i === 3 ? v + 100 : v));
    writeFileSync(
      join(reader, "tests", "reference", "60000_b1m1.json"),
      JSON.stringify({
        placements: [
          ["b1p2s1", [["3001", 4, moved(I16)]]],
          ["b1p2s1", [["3001", 4, moved(at(40, 0, 0))]]],
          ["b1p3s2", [["3023", 15, moved(TURNED)]]],
        ],
      }),
    );
    const { steps: trays } = importSteps("60000", { readerRoot: reader, out });
    const { hints } = importHints("60000", { readerRoot: reader, out, steps: trays });
    const b1m1 = hints.models[0];
    expect(b1m1?.source).toBe("reference");
    expect(b1m1?.parts.map((p) => p.ldraw)).toEqual(["3001", "3001", "3023", "3069b", "3069b", "3040b"]);
    // The checker's later parts, lined up with the reference: moved the same 100 LDU.
    expect(b1m1?.parts[5]?.transform.slice(0, 3)).toEqual([100, -32, 0]);
  });
});
