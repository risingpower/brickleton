import { describe, expect, it } from "vitest";
import {
  type Assembly,
  canExportForTrading,
  compose,
  exportLDraw,
  importLDrawText,
  invert,
  parseAssembly,
  parseLDraw,
  type Transform,
} from "../src/index.ts";

const MPD = `0 FILE car.ldr
0 Little car
0 Name: car.ldr
0 Author: Test
1 4 0 -24 0 1 0 0 0 1 0 0 0 1 3001.dat
0 STEP
1 16 0 -48 0 1 0 0 0 1 0 0 0 1 wheel.ldr
1 1 40 -48 0 -1 0 0 0 1 0 0 0 -1 wheel.ldr
2 24 0 0 0 10 0 0
0 NOFILE
0 FILE wheel.ldr
0 BFC CERTIFY CCW
1 16 0 0 0 1 0 0 0 1 0 0 0 1 3641.dat
1 0x2FF8800 0 0 -10 0 1 0 -1 0 0 0 0 1 s\\3641s01.dat
0 NOFILE
0 !DATA note.txt
0 !: aGVsbG8=
`;

describe("LDraw import", () => {
  const assembly = importLDrawText(MPD, { id: "car", tags: ["vehicle"] });

  it("flattens submodels into parts in assembly space, one per instance", () => {
    expect(assembly.parts.map((part) => part.ldraw)).toEqual(["3001", "3641", "s/3641s01", "3641", "s/3641s01"]);
    expect(assembly.parts.map((part) => part.id)).toEqual(["p0", "p1", "p2", "p3", "p4"]);
    expect(assembly.nextPartId).toBe(5);
  });

  it("resolves colour 16 from the instance that holds it", () => {
    expect(assembly.parts.map((part) => part.colour)).toEqual([4, 16, 0x2ff8800, 1, 0x2ff8800]);
  });

  it("composes transforms through submodels", () => {
    // Second wheel: turned 180 degrees about Y and moved to x = 40; its tyre insert sits at local z = -10.
    expect(assembly.parts[4]?.transform.slice(0, 3)).toEqual([40, -48, 10]);
  });

  it("labels parts with the main model's STEP", () => {
    expect(assembly.parts.map((part) => part.step)).toEqual(["1", "2", "2", "2", "2"]);
  });

  it("produces a valid assembly", () => {
    expect(parseAssembly(JSON.parse(JSON.stringify(assembly)))).toEqual({ ok: true, assembly });
  });

  it("rejects a submodel cycle", () => {
    const cyclic =
      "0 FILE a.ldr\n1 16 0 0 0 1 0 0 0 1 0 0 0 1 b.ldr\n0 FILE b.ldr\n1 16 0 0 0 1 0 0 0 1 0 0 0 1 a.ldr\n";
    expect(() => importLDrawText(cyclic, { id: "x" })).toThrow(/cycle/);
  });

  it("rejects malformed lines", () => {
    expect(() => parseLDraw("1 4 0 0 0 1 0 0 0 1 0 0 0 3001.dat")).toThrow(/malformed/);
    expect(() => parseLDraw("1 4 0 0 0 1 0 0 0 1 0 0 x 1 3001.dat")).toThrow(/bad number/);
    expect(() => parseLDraw("7 hello")).toThrow(/unknown line type/);
  });
});

describe("LDraw export", () => {
  it("writes an unchanged import back line for line", () => {
    const assembly = importLDrawText(MPD, { id: "car" });
    expect(parseLDraw(exportLDraw(assembly))).toEqual(parseLDraw(MPD));
  });

  it("writes in-game edits through to the right submodel instance, forking it", () => {
    const assembly = importLDrawText(MPD, { id: "car" });
    const moved: Transform = compose([0, 0, 5, 1, 0, 0, 0, 1, 0, 0, 0, 1], assembly.parts[4]?.transform ?? fail());
    const edited: Assembly = {
      ...assembly,
      parts: assembly.parts.map((part) => (part.id === "p4" ? { ...part, transform: moved, colour: 14 } : part)),
    };
    const text = exportLDraw(edited);
    expect(text).toContain("0 FILE wheel~2.ldr");
    const again = importLDrawText(text, { id: "car" });
    expect(again.parts).toHaveLength(5);
    expect(again.parts[4]?.colour).toBe(14);
    expectClose(again.parts[4]?.transform ?? fail(), moved);
    // The first wheel is untouched and still uses the original submodel.
    expect(again.parts[2]?.transform).toEqual(assembly.parts[2]?.transform);
  });

  it("drops removed parts and appends added ones to the main model", () => {
    const assembly = importLDrawText(MPD, { id: "car" });
    const edited: Assembly = {
      ...assembly,
      parts: [
        ...assembly.parts.filter((part) => part.id !== "p0"),
        { id: "p5", ldraw: "3003", colour: 2, transform: [0, -72, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1] },
      ],
      nextPartId: 6,
    };
    const again = importLDrawText(exportLDraw(edited), { id: "car" });
    expect(again.parts.map((part) => part.ldraw)).toEqual(["3641", "s/3641s01", "3641", "s/3641s01", "3003"]);
  });

  it("writes an assembly without an LDraw document as a flat model", () => {
    const assembly: Assembly = {
      format: "brickleton.assembly",
      version: 0,
      id: "tower",
      name: "Tower",
      parts: [
        { id: "p0", ldraw: "3001", colour: 4, transform: [0, -24, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1] },
        { id: "p1", ldraw: "s/3001s01", colour: 0x2123456, transform: [-0, 0.1, 1e-7, 0, 0, 1, 0, 1, 0, -1, 0, 0] },
      ],
      connections: [],
      tags: [],
      state: { parts: {} },
      nextPartId: 2,
    };
    const again = importLDrawText(exportLDraw(assembly), { id: "tower" });
    expect(again.parts.map(({ ldraw, colour, transform }) => ({ ldraw, colour, transform }))).toEqual(
      assembly.parts.map(({ ldraw, colour, transform }) => ({ ldraw, colour, transform })),
    );
    expect(Object.is(again.parts[1]?.transform[0], -0)).toBe(true);
  });
});

describe("transforms", () => {
  it("inverts", () => {
    const t: Transform = [10, -20, 30, 0, 0, 2, 0, 1, 0, -1, 0, 0];
    expectClose(compose(t, invert(t)), [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]);
  });
});

describe("trading", () => {
  it("never allows a twin of an official set", () => {
    expect(canExportForTrading({ tags: ["twin", "set:60009-1"] })).toBe(false);
    expect(canExportForTrading({ tags: ["vehicle"] })).toBe(true);
  });
});

function expectClose(actual: Transform, expected: Transform): void {
  actual.forEach((value, index) => {
    expect(value).toBeCloseTo(expected[index] ?? Number.NaN, 9);
  });
}

function fail(): never {
  throw new Error("missing value");
}
