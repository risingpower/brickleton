import { describe, expect, it } from "vitest";
import { createConverter, FLAG_DOUBLE_SIDED, MAIN_COLOUR, MAIN_EDGE_COLOUR, type PartMesh } from "../src/index.ts";
import { convert, corners, LDCONFIG, memoryReader, TRI_UP, windingY } from "./helpers.ts";

const CCW = "0 BFC CERTIFY CCW";
const CW = "0 BFC CERTIFY CW";
const ID = "1 0 0 0 1 0 0 0 1";
const MIRROR_X = "-1 0 0 0 1 0 0 0 1";

function part(lines: string[]): string {
  return ["0 Test part", ...lines].join("\n");
}

function lod0(mesh: PartMesh) {
  return mesh.lods[0];
}

describe("BFC winding", () => {
  it("keeps the written order in a CCW file and reverses it in a CW file", () => {
    const ccw = lod0(convert("a", { "parts/a.dat": part([CCW, `3 16 ${TRI_UP}`]) }));
    const cw = lod0(convert("a", { "parts/a.dat": part([CW, `3 16 ${TRI_UP}`]) }));
    expect(windingY(ccw, 0)).toBe(1);
    expect(windingY(cw, 0)).toBe(-1);
    expect(ccw.triangleFlags[0]).toBe(0);
    expect(cw.triangleFlags[0]).toBe(0);
  });

  it("switches winding mid-file with 0 BFC CW", () => {
    const mesh = lod0(convert("a", { "parts/a.dat": part([CCW, `3 16 ${TRI_UP}`, "0 BFC CW", `3 16 ${TRI_UP}`]) }));
    expect([windingY(mesh, 0), windingY(mesh, 1)]).toEqual([1, -1]);
  });

  const sub = { "parts/s/sub.dat": part([CCW, `3 16 ${TRI_UP}`]) };

  it("flips a subfile placed with INVERTNEXT", () => {
    const mesh = lod0(
      convert("a", { ...sub, "parts/a.dat": part([CCW, "0 BFC INVERTNEXT", `1 16 0 0 0 ${ID} s\\sub.dat`]) }),
    );
    expect(windingY(mesh, 0)).toBe(-1);
  });

  it("INVERTNEXT applies to the next subfile only", () => {
    const mesh = lod0(
      convert("a", {
        ...sub,
        "parts/a.dat": part([CCW, "0 BFC INVERTNEXT", `1 16 0 0 0 ${ID} s\\sub.dat`, `1 16 0 0 0 ${ID} s\\sub.dat`]),
      }),
    );
    expect([windingY(mesh, 0), windingY(mesh, 1)]).toEqual([-1, 1]);
  });

  it("keeps a mirrored (negative determinant) subfile facing outwards", () => {
    // Mirroring in X flips the geometric winding; BFC must flip it back so the face still points +Y.
    const mesh = lod0(convert("a", { ...sub, "parts/a.dat": part([CCW, `1 16 0 0 0 ${MIRROR_X} s\\sub.dat`]) }));
    expect(windingY(mesh, 0)).toBe(1);
    const [a] = corners(mesh, 0);
    expect(a?.[0]).toBeCloseTo(0);
  });

  it("INVERTNEXT and a negative determinant cancel out", () => {
    const mesh = lod0(
      convert("a", { ...sub, "parts/a.dat": part([CCW, "0 BFC INVERTNEXT", `1 16 0 0 0 ${MIRROR_X} s\\sub.dat`]) }),
    );
    // Mirror keeps it facing +Y; INVERTNEXT then turns it to -Y.
    expect(windingY(mesh, 0)).toBe(-1);
  });

  it("flags triangles double-sided when the file is not certified", () => {
    const mesh = lod0(convert("a", { "parts/a.dat": part([`3 16 ${TRI_UP}`]) }));
    expect(mesh.triangleFlags[0]).toBe(FLAG_DOUBLE_SIDED);
    const nocert = lod0(convert("a", { "parts/a.dat": part(["0 BFC NOCERTIFY", `3 16 ${TRI_UP}`]) }));
    expect(nocert.triangleFlags[0]).toBe(FLAG_DOUBLE_SIDED);
  });

  it("flags a certified subfile double-sided under an uncertified parent", () => {
    const mesh = lod0(convert("a", { ...sub, "parts/a.dat": part([`1 16 0 0 0 ${ID} s\\sub.dat`]) }));
    expect(mesh.triangleFlags[0]).toBe(FLAG_DOUBLE_SIDED);
  });

  it("flags triangles double-sided under NOCLIP and culls again after CLIP", () => {
    const mesh = lod0(
      convert("a", {
        ...sub,
        "parts/a.dat": part([CCW, "0 BFC NOCLIP", `1 16 0 0 0 ${ID} s\\sub.dat`, "0 BFC CLIP", `3 16 ${TRI_UP}`]),
      }),
    );
    expect([...mesh.triangleFlags]).toEqual([FLAG_DOUBLE_SIDED, 0]);
  });
});

describe("geometry", () => {
  it("splits a quad into two triangles with the quad's winding", () => {
    const mesh = lod0(convert("a", { "parts/a.dat": part([CCW, "4 16 0 0 0 0 0 10 10 0 10 10 0 0"]) }));
    expect(mesh.triangleColours.length).toBe(2);
    expect([windingY(mesh, 0), windingY(mesh, 1)]).toEqual([1, 1]);
    expect(mesh.positions.length / 3).toBe(4);
  });

  it("transforms subfiles by their matrix, composed down the chain", () => {
    const mesh = lod0(
      convert("a", {
        "parts/s/leaf.dat": part([CCW, "3 16 1 0 0 0 0 1 0 0 0"]),
        "parts/s/mid.dat": part([CCW, "1 16 0 5 0 2 0 0 0 1 0 0 0 1 s\\leaf.dat"]),
        "parts/a.dat": part([CCW, "1 16 100 0 0 1 0 0 0 1 0 0 0 1 s\\mid.dat"]),
      }),
    );
    expect(corners(mesh, 0)[0]).toEqual([102, 5, 0]);
  });

  it("keeps type 2 and type 5 lines, transformed", () => {
    const mesh = lod0(
      convert("a", {
        "parts/s/l.dat": part(["2 24 0 0 0 1 0 0", "5 24 0 0 0 1 0 0 0 1 0 0 -1 0"]),
        "parts/a.dat": part([CCW, "1 16 0 0 7 1 0 0 0 1 0 0 0 1 s\\l.dat"]),
      }),
    );
    expect([...mesh.edges]).toEqual([0, 0, 7, 1, 0, 7]);
    expect([...mesh.conditionals]).toEqual([0, 0, 7, 1, 0, 7, 0, 1, 7, 0, -1, 7]);
  });

  it("reports missing subfiles instead of hiding them", () => {
    const converter = createConverter(
      memoryReader({ "parts/a.dat": part([CCW, `1 16 0 0 0 ${ID} s\\Nope.dat`, `3 16 ${TRI_UP}`]) }),
      memoryReader({}),
    );
    expect(converter.convert("a")?.missing).toEqual(["s\\nope.dat"]);
  });
});

describe("library search order", () => {
  const tri = part([CCW, `3 16 ${TRI_UP}`]);
  const big = part([CCW, "3 16 0 0 0 0 0 99 99 0 0"]);

  it("finds s\\ in parts/s/, 48\\ in p/48/ and plain names in parts/ before p/, case-insensitively", () => {
    const mesh = lod0(
      convert("a", {
        "parts/s/sub.dat": tri,
        "p/48/prim.dat": tri,
        "parts/both.dat": big,
        "p/both.dat": tri,
        "parts/a.dat": part([
          CCW,
          `1 16 0 0 0 ${ID} S\\SUB.DAT`,
          `1 16 0 0 0 ${ID} 48\\Prim.dat`,
          `1 16 0 0 0 ${ID} both.dat`,
        ]),
      }),
    );
    expect(mesh.triangleColours.length).toBe(3);
    expect(Math.max(...mesh.positions)).toBe(99);
  });
});

describe("colours", () => {
  const sub = part([
    CCW,
    `3 16 ${TRI_UP}`,
    "3 24 0 0 0 0 0 -10 10 0 0",
    "3 2 0 0 0 0 0 10 -10 0 0",
    "2 24 0 0 0 1 0 0",
  ]);

  it("resolves 16 to the part's main colour and 24 to its edge colour at the top level", () => {
    const mesh = lod0(
      convert("a", { "parts/s/sub.dat": sub, "parts/a.dat": part([CCW, `1 16 0 0 0 ${ID} s\\sub.dat`]) }),
    );
    expect([...mesh.triangleColours]).toEqual([MAIN_COLOUR, MAIN_EDGE_COLOUR, 2]);
    expect([...mesh.edgeColours]).toEqual([MAIN_EDGE_COLOUR]);
  });

  it("inherits a fixed colour through 16 and maps 24 to that colour's edge from LDConfig", () => {
    const mesh = lod0(
      convert("a", { "parts/s/sub.dat": sub, "parts/a.dat": part([CCW, `1 4 0 0 0 ${ID} s\\sub.dat`]) }),
    );
    expect(LDCONFIG).toContain("CODE 4 VALUE #B40000 EDGE #333333");
    expect([...mesh.triangleColours]).toEqual([4, 0x2333333, 2]);
    expect([...mesh.edgeColours]).toEqual([0x2333333]);
  });
});

describe("normals", () => {
  // Two quads meeting along x=0 at a 30 degree fold.
  const fold = (extra: string[]) =>
    part([CCW, "4 16 0 0 0 0 0 10 10 0 10 10 0 0", "4 16 0 0 10 0 0 0 -10 5.7735 0 -10 5.7735 10", ...extra]);

  it("smooths across a conditional line or an unmarked edge", () => {
    for (const extra of [[], ["5 24 0 0 0 0 0 10 10 0 0 -10 5.7735 0"]]) {
      const mesh = lod0(convert("a", { "parts/a.dat": fold(extra) }));
      expect(mesh.positions.length / 3).toBe(6);
    }
  });

  it("keeps a hard crease where a type 2 edge lies on the shared edge", () => {
    const mesh = lod0(convert("a", { "parts/a.dat": fold(["2 24 0 0 0 0 0 10"]) }));
    expect(mesh.positions.length / 3).toBe(8);
    for (let i = 0; i < mesh.normals.length; i += 3) {
      expect(Math.hypot(mesh.normals[i] ?? 0, mesh.normals[i + 1] ?? 0, mesh.normals[i + 2] ?? 0)).toBeCloseTo(1, 5);
    }
  });

  it("does not smooth a sharp unmarked corner", () => {
    const mesh = lod0(
      convert("a", {
        "parts/a.dat": part([CCW, "4 16 0 0 0 0 0 10 10 0 10 10 0 0", "4 16 0 0 10 0 0 0 0 10 0 0 10 10"]),
      }),
    );
    expect(mesh.positions.length / 3).toBe(8);
  });
});
