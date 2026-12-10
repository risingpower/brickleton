import { describe, expect, it } from "vitest";
import type { Assembly, Part } from "../../core/src/read.ts";
import type { PartMesh } from "../../parts/src/index.ts";
import {
  bakeAssembly,
  DEFAULT_PROFILE,
  decodeBakedModel,
  encodeBakedModel,
  expandParts,
  simplifyPart,
  viewDirections,
  visibleTriangles,
} from "../src/index.ts";
import { area, at, boxLod, gridLod, part, partMesh, soupOf, TABLE } from "./helpers.ts";

const meshes: Record<string, PartMesh> = {
  big: partMesh("big", boxLod([-40, -40, -40], [40, 0, 40])),
  small: partMesh("small", boxLod([-5, -5, -5], [5, 5, 5])),
  grid: partMesh("grid", gridLod(8, 40)),
};
const lookup = (ldraw: string): PartMesh | undefined => meshes[ldraw];

function assembly(parts: Part[], missing: string[] = []): Assembly {
  return {
    format: "brickleton.assembly",
    version: 0,
    id: "test",
    name: "test",
    parts,
    connections: [],
    tags: [],
    state: { parts: Object.fromEntries(missing.map((id) => [id, { missing: true as const }])) },
    nextPartId: parts.length,
  };
}

function visibleOf(parts: Part[], colourOf: (p: Part) => number = (p) => p.colour, ground?: number) {
  const coloured = parts.map((p) => ({ ...p, colour: colourOf(p) }));
  const { soup } = expandParts(coloured, (id) => lookup(id)?.lods[0], TABLE);
  const transparent = Uint8Array.from(soup.colour, (c) => (c === 47 ? 1 : 0));
  const { visible } = visibleTriangles(soup, transparent, {
    pixel: 1,
    directions: viewDirections(-20),
    epsilon: 0.25,
    ...(ground === undefined ? {} : { ground: { y: ground, eyeHeight: 40 } }),
  });
  const byPart = new Map<number, number>();
  visible.forEach((v, t) => {
    if (v === 1) byPart.set(soup.part[t] ?? -1, (byPart.get(soup.part[t] ?? -1) ?? 0) + 1);
  });
  return byPart;
}

describe("visibility", () => {
  it("uses the 162 directions of a twice-subdivided icosahedron, cut at the lowest elevation", () => {
    expect(viewDirections(-90)).toHaveLength(162);
    const cut = viewDirections(-20);
    expect(cut.length).toBeLessThan(162);
    expect(cut.every((d) => -d[1] >= Math.sin((-20 * Math.PI) / 180) - 1e-9)).toBe(true);
  });

  it("removes a part sealed inside another and keeps every face of the outside", () => {
    const seen = visibleOf([part("p0", "big", at(0, 0, 0)), part("p1", "small", at(0, -20, 0))]);
    expect(seen.get(0)).toBe(12);
    expect(seen.get(1)).toBeUndefined();
  });

  it("sees through a transparent part", () => {
    const seen = visibleOf([part("p0", "big", at(0, 0, 0), 47), part("p1", "small", at(0, -20, 0))]);
    expect(seen.get(1)).toBeGreaterThan(0);
  });

  it("does not see an underside below street eye height, but does see a high overhang", () => {
    // A box resting on the ground (y = 0 is its bottom) and one floating 100 LDU up.
    const low = visibleOf([part("p0", "small", at(0, -5, 0))], undefined, 0);
    expect(low.get(0)).toBe(10); // all but the two bottom triangles
    const high = visibleOf([part("p0", "small", at(0, -5, 0)), part("p1", "small", at(0, -105, 0))], undefined, 0);
    expect(high.get(1)).toBe(12);
  });
});

describe("simplifyPart", () => {
  it("merges a flat grid into two triangles without moving its outline", () => {
    const grid = gridLod(8, 40);
    const out = simplifyPart({ positions: soupOf(grid), colours: new Int32Array(128) }, 0.01);
    expect(out.colours).toHaveLength(2);
    expect(area(out.positions, out.indices)).toBeCloseTo(1600, 6);
  });

  it("keeps each colour's region where it was", () => {
    const grid = gridLod(8, 40, 0, (i) => (i < 3 ? 1 : 4));
    const colours = grid.triangleColours;
    const out = simplifyPart({ positions: soupOf(grid), colours }, 0.01);
    expect(out.colours.length).toBeLessThan(colours.length);
    expect(area(out.positions, out.indices, (t) => out.colours[t] === 1)).toBeCloseTo(15 * 40, 6);
    expect(area(out.positions, out.indices, (t) => out.colours[t] === 4)).toBeCloseTo(25 * 40, 6);
  });

  it("keeps a box a box at a large tolerance", () => {
    const box = boxLod([0, 0, 0], [20, 24, 40]);
    const out = simplifyPart({ positions: soupOf(box), colours: new Int32Array(12) }, 6);
    expect(area(out.positions, out.indices)).toBeCloseTo(2 * (20 * 24 + 20 * 40 + 24 * 40), 6);
  });
});

describe("bakeAssembly", () => {
  const parts = [
    part("p0", "big", at(0, 0, 0)),
    part("p1", "small", at(0, -20, 0)),
    part("p2", "grid", at(-20, -40.01, -20), 1), // on top of p0
    part("p3", "small", at(100, -5, 0)),
  ];

  it("keeps a part ID on every triangle: all three vertices from one part, every part in the table", () => {
    const { baked, full, report } = bakeAssembly(assembly(parts), lookup, TABLE);
    expect(baked.partIds).toEqual(["p0", "p1", "p2", "p3"]);
    for (const mesh of [...Object.values(baked.versions), ...Object.values(full.versions)]) {
      for (let t = 0; t < mesh.indices.length / 3; t++) {
        const [a = 0, b = 0, c = 0] = mesh.indices.subarray(t * 3, t * 3 + 3);
        expect(mesh.parts[a]).toBe(mesh.parts[b]);
        expect(mesh.parts[a]).toBe(mesh.parts[c]);
        expect(mesh.parts[a]).toBeLessThan(baked.partIds.length);
      }
    }
    expect(report.hiddenParts).toEqual([{ id: "p1", ldraw: "small" }]);
  });

  it("bakes fewer triangles than the full bricks, and leaves out missing parts", () => {
    const { report } = bakeAssembly(assembly(parts), lookup, TABLE);
    expect(report.fullTriangles).toBe(12 + 12 + 128 + 12);
    expect(report.versions.near.triangles).toBeLessThan(report.fullTriangles);
    const without = bakeAssembly(assembly(parts, ["p3"]), lookup, TABLE).report;
    expect(without.fullTriangles).toBe(report.fullTriangles - 12);
  });

  it("is deterministic and survives the file format", () => {
    const a = bakeAssembly(assembly(parts), lookup, TABLE, DEFAULT_PROFILE);
    const b = bakeAssembly(assembly(parts), lookup, TABLE, DEFAULT_PROFILE);
    const bytes = encodeBakedModel(a.baked);
    expect(encodeBakedModel(b.baked)).toEqual(bytes);
    const decoded = decodeBakedModel(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    expect(decoded.partIds).toEqual(a.baked.partIds);
    expect(decoded.parts).toEqual([
      { ldraw: "big", colour: 4 },
      { ldraw: "small", colour: 4 },
      { ldraw: "grid", colour: 1 },
      { ldraw: "small", colour: 4 },
    ]);
    expect(decoded.versions.near?.indices).toEqual(a.baked.versions.near?.indices);
    expect(decoded.versions.far?.colours).toEqual(a.baked.versions.far?.colours);
  });
});
