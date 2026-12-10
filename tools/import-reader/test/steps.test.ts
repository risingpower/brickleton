import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
// By path, not "@brickleton/core": tsc 7 -b otherwise sees core twice in different letter case (TS1149).
import { parseBookletSteps } from "../../../packages/core/src/index.ts";
import { importSteps } from "../src/steps.ts";
import { writeReader } from "./synthetic.ts";

const temps: string[] = [];
function temp(): string {
  const dir = mkdtempSync(join(tmpdir(), "import-reader-steps-"));
  temps.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("import-reader steps", () => {
  it("writes each model's steps with the parts each asks for, and copies their pages", () => {
    const reader = temp();
    const out = temp();
    writeReader(reader, {});
    const run = join(reader, "data", "runs", "60000");
    mkdirSync(join(run, "pages"), { recursive: true });
    writeFileSync(join(run, "pages", "bk1_p002.png"), "page two");
    writeFileSync(
      join(run, "pages.json"),
      JSON.stringify({
        pages: [{ booklet: 1, page: 2, width: 100, height: 50, png: "runs/60000/pages/bk1_p002.png" }],
      }),
    );
    const { steps } = importSteps("60000", { readerRoot: reader, out });

    const read = parseBookletSteps(JSON.parse(readFileSync(join(out, "import", "60000", "steps.json"), "utf8")));
    expect(read.ok).toBe(true);
    expect(steps.set).toBe("60000-1");
    expect(steps.models.map((m) => m.key)).toEqual(["b1m1", "b1m2", "b2m1"]);
    const b1m1 = steps.models[0];
    // Main and sub-steps in build order; the sub-steps marked.
    expect(b1m1?.steps.map((s) => [s.id, s.sub])).toEqual([
      ["b1p2s1", false],
      ["b1p3s2", false],
      ["b1p3s1.5", true],
      ["b1p3s2.5", true],
      ["b1p4s1.5", true],
      ["b1p5s3", false],
    ]);
    expect(b1m1?.steps[0]).toMatchObject({
      parts: [{ ldraw: "3001", colour: 4, qty: 2 }],
      unknown: 0,
      page: "bk1_p002.png",
      at: [0.005, 0.01],
    });
    // An item the reader couldn't identify is counted, not guessed.
    expect(b1m1?.steps[5]).toMatchObject({ parts: [], unknown: 1, page: null, at: null });
    // LDraw ids as the assembly keeps them.
    expect(steps.models[2]?.steps[0]?.parts).toEqual([
      { ldraw: "3001", colour: 4, qty: 1 },
      { ldraw: "s/wheel01", colour: 0, qty: 1 },
    ]);
    expect(readFileSync(join(out, "import", "60000", "pages", "bk1_p002.png"), "utf8")).toBe("page two");
  });

  it("offers the set's unclaimed parts for a piece it couldn't identify, biggest first, without minifig parts", () => {
    const reader = temp();
    writeReader(reader, {});
    const info: Record<string, { title: string; size: number }> = {
      "3001": { title: "Brick  2 x  4", size: 10 },
      "3040b": { title: "Slope Brick 45  2 x  1", size: 30 },
      "3069b": { title: "Tile  1 x  2", size: 20 },
      "3023": { title: "Minifig Torso", size: 99 },
    };
    const { steps } = importSteps("60000", { readerRoot: reader, out: temp(), partInfo: (ldraw) => info[ldraw] });
    const b1m1 = steps.models[0];
    // Each part's set quantity (9, or 4 wheels) less what the identified items take; no size sorts last.
    expect(b1m1?.steps[5]?.maybe).toEqual([
      { ldraw: "3040b", colour: 71, qty: 6 },
      { ldraw: "3069b", colour: 0, qty: 7 },
      { ldraw: "3001", colour: 4, qty: 6 },
      { ldraw: "s/wheel01", colour: 0, qty: 3 },
    ]);
    // A step whose pieces were all read offers none.
    expect(b1m1?.steps[0]?.maybe).toEqual([]);
  });
});
