import { describe, expect, it } from "vitest";
import { type Connector, gridOffsets } from "../src/index.ts";
import { convert, TRI_UP } from "./helpers.ts";

const CCW = "0 BFC CERTIFY CCW";
const ID = "1 0 0 0 1 0 0 0 1";
const STUD = { "p/stud.dat": ["0 Stud", CCW, `3 16 ${TRI_UP}`].join("\n") };
const STUD_SHADOW = { "p/stud.dat": "0 !LDCAD SNAP_CYL [ID=studC] [gender=M] [caps=one] [secs=R 6 4]" };

const positions = (cs: Connector[]) => cs.map((c) => c.pos.map((v) => Math.round(v * 1e6) / 1e6 + 0));

describe("connectors", () => {
  it("inherits a primitive's snap through a subfile, transformed into part space", () => {
    // Rotated 90 degrees about Z and moved: the stud's axis (local Y) ends up along -X.
    const mesh = convert(
      "a",
      { ...STUD, "parts/a.dat": ["0 Part", CCW, "1 16 5 6 7 0 -1 0 1 0 0 0 0 1 stud.dat"].join("\n") },
      STUD_SHADOW,
    );
    expect(mesh.connectors).toHaveLength(1);
    const [c] = mesh.connectors;
    expect(c).toMatchObject({ kind: "cyl", id: "studC", gender: "M", caps: "one", secs: "R 6 4", pos: [5, 6, 7] });
    expect(c?.ori).toEqual([0, -1, 0, 1, 0, 0, 0, 0, 1]);
  });

  it("expands a grid into one connector per cell, centred or not, in the snap's frame", () => {
    const mesh = convert(
      "a",
      { "parts/a.dat": ["0 Part", CCW, `3 16 ${TRI_UP}`].join("\n") },
      {
        "parts/a.dat": [
          "0 !LDCAD SNAP_CYL [gender=F] [caps=one] [secs=R 6 20] [pos=0 24 0] [grid=C 2 C 2 20 20]",
          "0 !LDCAD SNAP_CYL [gender=F] [caps=none] [secs=R 4 4] [pos=0 0 0] [ori=1 0 0 0 0 1 0 -1 0] [grid=1 3 0 10]",
        ].join("\n"),
      },
    );
    expect(positions(mesh.connectors)).toEqual([
      [-10, 24, -10],
      [10, 24, -10],
      [-10, 24, 10],
      [10, 24, 10],
      // local Z steps of 10 map to global +Y through ori
      [0, 0, 0],
      [0, 10, 0],
      [0, 20, 0],
    ]);
  });

  it("parses 2D and 3D grids", () => {
    expect(gridOffsets("C 3 1 20 0")).toEqual([
      [-20, 0, 0],
      [0, 0, 0],
      [20, 0, 0],
    ]);
    expect(gridOffsets("1 C 2 1 0 60 0")).toEqual([
      [0, -30, 0],
      [0, 30, 0],
    ]);
    expect(gridOffsets("C 2 nope 20 20")).toBeUndefined();
    expect(gridOffsets("2 2 20")).toBeUndefined();
  });

  it("honours SNAP_INCL with pos and grid, SNAP_CLEAR by id and in full, and ignores commented-out metas", () => {
    const library = {
      ...STUD,
      "p/hole.dat": ["0 Hole", CCW].join("\n"),
      "parts/s/sub.dat": ["0 Sub", CCW, `1 16 0 0 0 ${ID} stud.dat`].join("\n"),
      "parts/a.dat": ["0 Part", CCW, `1 16 0 0 0 ${ID} s\\sub.dat`].join("\n"),
      "parts/b.dat": ["0 Part", CCW, `1 16 0 0 0 ${ID} s\\sub.dat`].join("\n"),
    };
    const shadow = {
      ...STUD_SHADOW,
      "p/hole.dat": "0 !LDCAD SNAP_CYL [id=connhole] [gender=F] [caps=none] [secs=R 8 2] [center=true]",
      "parts/a.dat": [
        "0 !LDCAD SNAP_INCL [ref=hole.dat] [pos=0 10 0] [grid=C 2 1 40 0]",
        "0 //!LDCAD SNAP_CYL [gender=F] [caps=one] [secs=R 6 4] [pos=0 99 0]",
        "0 !LDCAD SNAP_CLEAR [id=STUDC]",
      ].join("\n"),
      "parts/b.dat": ["0 !LDCAD SNAP_CLEAR", "0 !LDCAD SNAP_GEN [gender=M] [bounding=sph 8] [pos=1 2 3]"].join("\n"),
    };
    const a = convert("a", library, shadow).connectors;
    expect(a.map((c) => c.id)).toEqual(["connhole", "connhole"]);
    expect(a.every((c) => c.center === true)).toBe(true);
    expect(positions(a)).toEqual([
      [-20, 10, 0],
      [20, 10, 0],
    ]);
    const b = convert("b", library, shadow).connectors;
    expect(b).toEqual([
      { kind: "gen", gender: "M", bounding: "sph 8", pos: [1, 2, 3], ori: [1, 0, 0, 0, 1, 0, 0, 0, 1] },
    ]);
  });

  it("keeps scale in ori only where the snap's [scale=] mode allows it", () => {
    const library = {
      "p/axle.dat": ["0 Axle", CCW].join("\n"),
      "p/peg.dat": ["0 Peg", CCW].join("\n"),
      "parts/a.dat": [
        "0 Part",
        CCW,
        "1 16 0 0 0 3 0 0 0 40 0 0 0 3 axle.dat",
        "1 16 0 0 0 3 0 0 0 40 0 0 0 3 peg.dat",
      ].join("\n"),
    };
    const shadow = {
      "p/axle.dat": "0 !LDCAD SNAP_CYL [id=axle] [gender=M] [caps=none] [secs=A 6 1] [scale=YOnly]",
      "p/peg.dat": "0 !LDCAD SNAP_CYL [id=peg] [gender=M] [caps=none] [secs=R 6 1]",
    };
    const [axle, peg] = convert("a", library, shadow).connectors;
    expect(axle?.ori).toEqual([1, 0, 0, 0, 40, 0, 0, 0, 1]);
    expect(peg?.ori).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1]);
  });

  it("drops exact duplicates from a SNAP_INCL of a subpart that is also referenced", () => {
    const library = {
      ...STUD,
      "parts/s/sub.dat": ["0 Sub", CCW, `1 16 0 0 0 ${ID} stud.dat`].join("\n"),
      "parts/a.dat": ["0 Part", CCW, `1 16 0 0 0 ${ID} s\\sub.dat`].join("\n"),
    };
    const shadow = { ...STUD_SHADOW, "parts/a.dat": "0 !LDCAD SNAP_INCL [ref=s\\sub.dat]" };
    expect(convert("a", library, shadow).connectors).toHaveLength(1);
  });

  it("gives clips gender F and figure snaps their genderOfs", () => {
    const mesh = convert(
      "a",
      { "parts/a.dat": ["0 Part", CCW].join("\n") },
      {
        "parts/a.dat": [
          "0 !LDCAD SNAP_CLP [radius=4] [length=8] [center=true]",
          "0 !LDCAD SNAP_FGR [genderOfs=M] [seq=4 8 4] [radius=4]",
        ].join("\n"),
      },
    );
    expect(mesh.connectors.map((c) => [c.kind, c.gender])).toEqual([
      ["clp", "F"],
      ["fgr", "M"],
    ]);
  });
});
