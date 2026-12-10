import { type ConnectorSpec, type FitPart, type FitShape, Fitter, type M3, withGround } from "../src/index.ts";

// Made-up parts in the shape of LDraw ones (-Y up): a 1x1 "brick" 24 LDU tall with a stud on top and an anti-stud
// underneath, and a 1x1 "plate" 8 LDU tall. The real-part comparison with the booklet reader is in
// packages/parts/test/local-fit.test.ts.
export const I: M3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];

/** Triangles of a box from (x0,y0,z0) to (x1,y1,z1). */
function box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): number[] {
  const c = [
    [x0, y0, z0],
    [x1, y0, z0],
    [x1, y1, z0],
    [x0, y1, z0],
    [x0, y0, z1],
    [x1, y0, z1],
    [x1, y1, z1],
    [x0, y1, z1],
  ];
  const quads = [
    [0, 1, 2, 3],
    [4, 5, 6, 7],
    [0, 1, 5, 4],
    [3, 2, 6, 7],
    [0, 3, 7, 4],
    [1, 2, 6, 5],
  ];
  return quads.flatMap(([a = 0, b = 0, cc = 0, d = 0]) => [a, b, cc, a, cc, d].flatMap((i) => c[i] ?? []));
}

const stud: ConnectorSpec = { kind: "cyl", gender: "M", caps: "one", secs: "R 6 4", pos: [0, 0, 0], ori: I };
export const shapes: Record<string, FitShape> = {
  brick: {
    connectors: [stud, { kind: "cyl", gender: "F", caps: "one", secs: "R 6 20", pos: [0, 24, 0], ori: I }],
    triangles: [...box(-10, 0, -10, 10, 24, 10), ...box(-6, -4, -6, 6, 0, 6)],
  },
  // A 1x2 brick along x: two studs on top, two anti-studs underneath.
  brick2: {
    connectors: [-10, 10].flatMap((x): ConnectorSpec[] => [
      { ...stud, pos: [x, 0, 0] },
      { kind: "cyl", gender: "F", caps: "one", secs: "R 6 20", pos: [x, 24, 0], ori: I },
    ]),
    triangles: [...box(-20, 0, -10, 20, 24, 10), ...box(-16, -4, -6, -4, 0, 6), ...box(4, -4, -6, 16, 0, 6)],
  },
  // A 2x2 base with studs on top and nothing underneath that goes on a stud (as a vehicle base has wheel holders).
  base: {
    connectors: [-10, 10].flatMap((x): ConnectorSpec[] => [-10, 10].map((z) => ({ ...stud, pos: [x, 0, z] }))),
    triangles: box(-20, 0, -20, 20, 8, 20),
  },
  // The same with one anti-stud in the middle of its underside, as some bases have: a plate joins it there.
  base1: {
    connectors: [
      ...[-10, 10].flatMap((x): ConnectorSpec[] => [-10, 10].map((z) => ({ ...stud, pos: [x, 0, z] }))),
      { kind: "cyl", gender: "F", caps: "one", secs: "R 6 4", pos: [0, 8, 0], ori: I },
    ],
    triangles: box(-20, 0, -20, 20, 8, 20),
  },
  plate: {
    connectors: [stud, { kind: "cyl", gender: "F", caps: "one", secs: "R 6 4", pos: [0, 8, 0], ori: I }],
    triangles: [...box(-10, 0, -10, 10, 8, 10), ...box(-6, -4, -6, 6, 0, 6)],
  },
};
/** A fitter that also knows the Build screen's mat, as a build's does. */
export const fitter = (): Fitter => new Fitter(withGround((id) => shapes[id]));
export const part = (ldraw: string, y = 0): FitPart => ({ ldraw, colour: 4, pose: { r: I, t: [0, y, 0] } });
