import { describe, expect, it } from "vitest";
import { type ConnectorSpec, computeConnections, type Part, type Transform } from "../src/index.ts";

// Made-up connector sets in the shape of the LDCad shadow library: a 1x1 "brick" 24 LDU tall with a
// stud on top (y = 0, -Y up) and an anti-stud underneath (y = 24); a technic "beam" with a pin hole
// along Z; and an axle along Y.
const I = [1, 0, 0, 0, 1, 0, 0, 0, 1] as const;
const ALONG_Z = [1, 0, 0, 0, 0, -1, 0, 1, 0] as const;
const connectors: Record<string, readonly ConnectorSpec[]> = {
  brick: [
    { kind: "cyl", gender: "M", id: "stud", secs: "R 6 4", pos: [0, 0, 0], ori: I },
    // As in the shadow library, the anti-stud runs the brick's full height and has no ID.
    { kind: "cyl", gender: "F", secs: "R 6 20", pos: [0, 24, 0], ori: I },
  ],
  beam: [
    {
      kind: "cyl",
      gender: "F",
      id: "connhole",
      secs: "R 8 2 R 6 16 R 8 2",
      center: true,
      pos: [0, 10, 0],
      ori: ALONG_Z,
    },
  ],
  axle: [
    {
      kind: "cyl",
      gender: "M",
      id: "axle",
      secs: "A 6 1",
      center: true,
      pos: [0, 0, 0],
      ori: [1, 0, 0, 0, 60, 0, 0, 0, 1],
    },
  ],
};
const lookup = (ldraw: string): readonly ConnectorSpec[] | undefined => connectors[ldraw];

const at = (x: number, y: number, z: number, m: readonly number[] = I): Transform =>
  [x, y, z, ...m] as unknown as Transform;
const part = (id: string, ldraw: string, transform: Transform): Part => ({ id, ldraw, colour: 4, transform });

describe("computeConnections", () => {
  it("joins a brick stacked on another by its stud", () => {
    const parts = [part("p0", "brick", at(0, 0, 0)), part("p1", "brick", at(0, -24, 0))];
    expect(computeConnections(parts, lookup)).toEqual([{ a: "p0", b: "p1", kind: "stud" }]);
  });

  it("still joins when the top brick is turned about the stud", () => {
    const quarter = [0, 0, 1, 0, 1, 0, -1, 0, 0];
    const parts = [part("p0", "brick", at(0, 0, 0)), part("p1", "brick", at(0, -24, 0, quarter))];
    expect(computeConnections(parts, lookup)).toHaveLength(1);
  });

  it("does not join bricks that are off by part of a stud, or not touching", () => {
    expect(computeConnections([part("p0", "brick", at(0, 0, 0)), part("p1", "brick", at(10, -24, 0))], lookup)).toEqual(
      [],
    );
    expect(computeConnections([part("p0", "brick", at(0, 0, 0)), part("p1", "brick", at(0, -40, 0))], lookup)).toEqual(
      [],
    );
    expect(computeConnections([part("p0", "brick", at(0, 0, 0)), part("p1", "brick", at(20, 0, 0))], lookup)).toEqual(
      [],
    );
  });

  it("joins an axle through a pin hole as an axle connection", () => {
    // The beam's hole runs along Z through (0, 10, 0); the axle is turned to run along Z there too.
    const parts = [part("p0", "beam", at(0, 0, 0)), part("p1", "axle", at(0, 10, 25, ALONG_Z))];
    expect(computeConnections(parts, lookup)).toEqual([{ a: "p0", b: "p1", kind: "axle" }]);
  });

  it("does not join an axle that stops short of the hole", () => {
    const parts = [part("p0", "beam", at(0, 0, 0)), part("p1", "axle", at(0, 10, 60, ALONG_Z))];
    expect(computeConnections(parts, lookup)).toEqual([]);
  });

  it("gives one connection per pair, ordered by part, whatever the part order", () => {
    const tower = [0, 1, 2, 3].map((n) => part(`p${n}`, "brick", at(0, -24 * n, 0)));
    const expected = [
      { a: "p0", b: "p1", kind: "stud" },
      { a: "p1", b: "p2", kind: "stud" },
      { a: "p2", b: "p3", kind: "stud" },
    ];
    expect(computeConnections(tower, lookup)).toEqual(expected);
    const shuffled = [tower[2], tower[0], tower[3], tower[1]].filter((p): p is Part => p !== undefined);
    const again = computeConnections(shuffled, lookup).map(({ a, b }) => [a, b].sort().join("-"));
    expect(again.sort()).toEqual(["p0-p1", "p1-p2", "p2-p3"]);
  });

  it("ignores parts with no connectors", () => {
    expect(computeConnections([part("p0", "tile", at(0, 0, 0)), part("p1", "brick", at(0, -24, 0))], lookup)).toEqual(
      [],
    );
  });
});
