// Live hints from booklet-reader's checker: the question asked of it is the one its own page asks, in its
// frame, and its answer is read back. A small original model of three steps, one of them a mini build.
import { describe, expect, it } from "vitest";
import {
  type CheckerStep,
  composePose,
  matrixOfPose,
  type Pose,
  parseCheckerSteps,
  parseReaderPlaces,
  parseReaderRanks,
  poseOfMatrix,
  readerRequest,
  type SteppedPart,
} from "../src/index.ts";

const I = [1, 0, 0, 0, 1, 0, 0, 0, 1] as const;
const QUARTER = [0, 0, 1, 0, 1, 0, -1, 0, 0] as const;
const I16 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

// As GET /api/session has it: step 2 is a mini build of two sub-steps, put on at its attach step.
const SESSION = {
  set: "0000",
  model: "b1m1",
  steps: [
    { id: "b1p1s1", kind: "main", chain: null, items: [{ part: "3001", colour: 4, qty: 1 }] },
    { id: "b1p2s1.2", kind: "sub", chain: "b1p2s2#0", items: [] },
    { id: "b1p2s2.2", kind: "sub", chain: "b1p2s2#0", items: [] },
    { id: "b1p2s2", kind: "attach", chain: null, items: [{ part: "sub-assembly", qty: 1, chain: "b1p2s2#0" }] },
    { id: "b1p3s3", kind: "main", chain: null, items: [{ part: "3003", colour: 1, qty: 1 }] },
  ],
};

const steps = (): CheckerStep[] => {
  const s = parseCheckerSteps(SESSION);
  if (s === undefined) throw new Error("not read");
  return s;
};
const at = (x: number, y: number, z: number, r: readonly number[] = I): Pose => ({
  r: r as unknown as Pose["r"],
  t: [x, y, z],
});
const part = (ldraw: string, colour: number, step: string, pose: Pose): SteppedPart => ({ ldraw, colour, step, pose });

describe("live hints from the booklet reader", () => {
  it("reads the checker's steps, an attach step taking the chain of the mini build it puts on", () => {
    expect(steps()).toEqual([
      { id: "b1p1s1", kind: "main", chain: null },
      { id: "b1p2s1.2", kind: "sub", chain: "b1p2s2#0" },
      { id: "b1p2s2.2", kind: "sub", chain: "b1p2s2#0" },
      { id: "b1p2s2", kind: "attach", chain: "b1p2s2#0" },
      { id: "b1p3s3", kind: "main", chain: null },
    ]);
    expect(parseCheckerSteps({ steps: [{ id: "x", kind: "odd" }] })).toBeUndefined();
    expect(parseCheckerSteps({ nope: [] })).toBeUndefined();
  });

  it("writes a pose as the checker's row-major 4 x 4 and reads it back", () => {
    const p = at(10, -24, 30, QUARTER);
    expect(matrixOfPose(p)).toEqual([0, 0, 1, 10, 0, 1, 0, -24, -1, 0, 0, 30, 0, 0, 0, 1]);
    expect(poseOfMatrix(matrixOfPose(p))).toEqual(p);
    expect(poseOfMatrix([1, 2, 3])).toBeUndefined();
  });

  it("asks in the checker's frame: the first part unturned at the origin, the rest where they stand from it", () => {
    // The model on the mat: its first part turned a quarter and moved, a brick on it.
    const first = at(100, 0, -40, QUARTER);
    const model = [part("3001", 4, "b1p1s1", first), part("3001", 4, "b1p1s1", composePose(first, at(0, -24, 0)))];
    const asked = readerRequest(steps(), model, { ldraw: "3003", colour: 1 }, "b1p3s3");
    expect(asked?.frame).toEqual(first);
    expect(asked?.request).toEqual({
      step: "b1p3s3",
      history: [
        [
          "b1p1s1",
          [
            ["3001", 4, I16],
            ["3001", 4, [1, 0, 0, 0, 0, 1, 0, -24, 0, 0, 1, 0, 0, 0, 0, 1]],
          ],
        ],
        ["b1p2s2", []],
        ["b1p3s3", []],
      ],
      unit: [["3003", 1, I16]],
    });
  });

  it("counts a mini build's parts, built in place, on the step that puts it on, and asks about that step", () => {
    const model = [
      part("3001", 4, "b1p1s1", at(0, 0, 0)),
      part("3020", 15, "b1p2s1.2", at(0, -24, 0)),
      part("3020", 15, "b1p2s2.2", at(0, -32, 0)),
    ];
    const asked = readerRequest(steps(), model, { ldraw: "3023", colour: 15 }, "b1p2s2.2");
    expect(asked?.request.step).toBe("b1p2s2");
    expect(asked?.request.history.map(([id, parts]) => [id, parts.length])).toEqual([
      ["b1p1s1", 1],
      ["b1p2s2", 2],
    ]);
  });

  it("asks nothing of an empty model or a step the checker doesn't have", () => {
    expect(readerRequest(steps(), [], { ldraw: "3001", colour: 4 }, "b1p1s1")).toBeUndefined();
    const model = [part("3001", 4, "b1p1s1", at(0, 0, 0))];
    expect(readerRequest(steps(), model, { ldraw: "3001", colour: 4 }, "b9p9s9")).toBeUndefined();
  });

  it("reads the checker's places and their ranks", () => {
    const places = parseReaderPlaces({
      cands: [
        { m: I16, joins: 2, hint: null, loose: false },
        { m: I16, joins: 0, hint: null, loose: true },
      ],
      first: false,
    });
    expect(places).toEqual([
      { m: I16, loose: false },
      { m: I16, loose: true },
    ]);
    expect(parseReaderRanks({ hints: { "1": 1, "0": 2 }, seconds: 0.1 })).toEqual(
      new Map([
        [1, 1],
        [0, 2],
      ]),
    );
    expect(parseReaderPlaces({ cands: [{ joins: 1 }] })).toBeUndefined();
    expect(parseReaderRanks({ hints: { x: 1 } })).toBeUndefined();
  });
});
