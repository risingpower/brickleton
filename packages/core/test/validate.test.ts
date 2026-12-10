import { describe, expect, it } from "vitest";
import { type Assembly, importLDrawText, parseAssembly } from "../src/index.ts";

const base: Assembly = {
  format: "brickleton.assembly",
  version: 0,
  id: "a",
  name: "A",
  parts: [
    { id: "p0", ldraw: "3001", colour: 4, transform: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1] },
    { id: "p1", ldraw: "3001", colour: 4, transform: [0, -24, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1], step: "2" },
  ],
  connections: [{ a: "p0", b: "p1", kind: "stud" }],
  tags: ["twin"],
  state: { parts: { p1: { damaged: 0.5 } } },
  nextPartId: 2,
};

function errorsOf(value: unknown): string[] {
  const result = parseAssembly(JSON.parse(JSON.stringify(value)));
  return result.ok ? [] : result.errors;
}

describe("parseAssembly", () => {
  it("accepts a valid assembly", () => {
    expect(errorsOf(base)).toEqual([]);
  });

  it.each<[string, unknown, RegExp]>([
    ["a wrong version", { ...base, version: 1 }, /version/],
    ["a duplicate part ID", { ...base, parts: [base.parts[0], base.parts[0]] }, /duplicate/],
    ["a part ID at or above nextPartId", { ...base, nextPartId: 1 }, /nextPartId/],
    [
      "a non-stable part ID",
      { ...base, parts: [{ ...base.parts[0], id: "brick" }], connections: [], state: { parts: {} } },
      /stable/,
    ],
    ["an LDraw ID with .dat", { ...base, parts: [{ ...base.parts[0], ldraw: "3001.dat" }, base.parts[1]] }, /ldraw/],
    ["an upper-case LDraw ID", { ...base, parts: [{ ...base.parts[0], ldraw: "3001A" }, base.parts[1]] }, /ldraw/],
    ["a short transform", { ...base, parts: [{ ...base.parts[0], transform: [0, 0, 0] }, base.parts[1]] }, /transform/],
    [
      "a connection to a missing part",
      { ...base, connections: [{ a: "p0", b: "p9", kind: "stud" }] },
      /must name a part/,
    ],
    ["a self-connection", { ...base, connections: [{ a: "p0", b: "p0", kind: "stud" }] }, /itself/],
    ["an unknown connection kind", { ...base, connections: [{ a: "p0", b: "p1", kind: "glue" }] }, /kind/],
    ["state for a missing part", { ...base, state: { parts: { p7: { missing: true } } } }, /names no part/],
    ["damage over 1", { ...base, state: { parts: { p1: { damaged: 2 } } } }, /between 0 and 1/],
    ["duplicate tags", { ...base, tags: ["twin", "twin"] }, /duplicates/],
    ["an unknown property", { ...base, colourScheme: "red" }, /unknown property/],
    [
      "a source without a document",
      { ...base, parts: [{ ...base.parts[0], source: { path: [0] } }, base.parts[1]] },
      /ldraw document/,
    ],
  ])("rejects %s", (_name, value, pattern) => {
    expect(errorsOf(value).join("\n")).toMatch(pattern);
  });

  it("rejects a source path that leads nowhere, or is shared", () => {
    const imported = importLDrawText("1 4 0 0 0 1 0 0 0 1 0 0 0 1 3001.dat\n1 4 0 0 0 1 0 0 0 1 0 0 0 1 3001.dat\n", {
      id: "x",
    });
    const [first, second] = imported.parts;
    if (!first || !second) throw new Error("expected two parts");
    expect(errorsOf({ ...imported, parts: [{ ...first, source: { path: [5] } }, second] }).join()).toMatch(
      /does not lead/,
    );
    expect(errorsOf({ ...imported, parts: [first, { ...second, source: first.source }] }).join()).toMatch(/shared/);
  });
});
