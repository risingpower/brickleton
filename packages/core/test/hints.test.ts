import { describe, expect, it } from "vitest";
import {
  anchorOf,
  anchorsOf,
  type FitPart,
  type HintPart,
  hintOnRay,
  type M3,
  parseBookletHints,
  type Ray,
  rankHints,
  type Transform,
  type V3,
} from "../src/index.ts";
import { fitter, I } from "./fit-shapes.ts";

// A known build: a 1x2 brick, two 1x1 bricks on its studs (step 2), and a plate on the left one (step 3).
const at = (x: number, y: number, z = 0): Transform => [x, y, z, ...I] as unknown as Transform;
const known: HintPart[] = [
  { ldraw: "brick2", colour: 4, step: "s1", transform: at(0, 0) },
  { ldraw: "brick", colour: 4, step: "s2", transform: at(-10, -24) },
  { ldraw: "brick", colour: 4, step: "s2", transform: at(10, -24) },
  { ldraw: "plate", colour: 4, step: "s3", transform: at(-10, -32) },
];
const order = new Map([
  ["s1", 0],
  ["s2", 1],
  ["s3", 2],
]);

// The same build on the mat: moved, and turned a quarter about the up axis.
const QUARTER: M3 = [0, 0, 1, 0, 1, 0, -1, 0, 0];
const onMat = (x: number, y: number, z = 0): FitPart["pose"] => ({
  r: QUARTER,
  t: [100 + z, y, 40 - x],
});
const mat = (ldraw: string, x: number, y: number): FitPart => ({ ldraw, colour: 4, pose: onMat(x, y) });

const near = (a: readonly number[], b: readonly number[]): boolean =>
  a.every((v, i) => Math.abs(v - (b[i] ?? 0)) < 1e-9);

describe("hints from a known build", () => {
  it("shows where the part in hand goes on a model put down anywhere, in build order", () => {
    const model = [mat("brick2", 0, 0)];
    const hints = rankHints(fitter(), { parts: known, model, ldraw: "brick", colour: 4, order, step: "s2" });
    expect(hints.map((h) => h.rank)).toEqual([1, 2]);
    expect(near(hints[0]?.pose.t ?? [], onMat(-10, -24).t)).toBe(true);
    expect(near(hints[1]?.pose.t ?? [], onMat(10, -24).t)).toBe(true);
    expect(near(hints[0]?.pose.r ?? [], QUARTER)).toBe(true);
  });

  it("leaves out places already filled, and places where the part wouldn't join yet", () => {
    const fitted = fitter();
    const base = [mat("brick2", 0, 0)];
    // The plate goes on the left brick, which isn't there yet.
    expect(rankHints(fitted, { parts: known, model: base, ldraw: "plate", colour: 4, order, step: "s3" })).toEqual([]);
    const withLeft = [...base, mat("brick", -10, -24)];
    const bricks = rankHints(fitted, { parts: known, model: withLeft, ldraw: "brick", colour: 4, order, step: "s2" });
    expect(bricks).toHaveLength(1);
    expect(near(bricks[0]?.pose.t ?? [], onMat(10, -24).t)).toBe(true);
    const plate = rankHints(fitted, { parts: known, model: withLeft, ldraw: "plate", colour: 4, order, step: "s3" });
    expect(near(plate[0]?.pose.t ?? [], onMat(-10, -32).t)).toBe(true);
  });

  it("puts the step being built first, then the nearest steps", () => {
    const parts: HintPart[] = [
      ...known,
      { ldraw: "plate", colour: 4, step: "s1", transform: at(10, -8) },
      { ldraw: "plate", colour: 4, step: "s2", transform: at(-10, -8) },
    ];
    const model = [mat("brick2", 0, 0)];
    const hints = rankHints(fitter(), { parts, model, ldraw: "plate", colour: 4, order, step: "s2" });
    expect(hints.map((h) => h.step)).toEqual(["s2", "s1"]);
  });

  it("gives a part's own colour only, and nothing until the model has a part the known build has", () => {
    const model = [mat("brick2", 0, 0)];
    expect(rankHints(fitter(), { parts: known, model, ldraw: "brick", colour: 1, order, step: "s2" })).toEqual([]);
    expect(anchorOf(known, [])).toBeUndefined();
    expect(anchorOf(known, [{ ldraw: "plate", colour: 1, pose: onMat(0, 0) }])).toBeUndefined();
  });

  it("lines up by the parts the model already shares with the known build", () => {
    // The 1x2 brick looks the same turned half round, so only the brick on it tells which way the build faces.
    const HALF: M3 = [-1, 0, 0, 0, 1, 0, 0, 0, -1];
    const model: FitPart[] = [
      { ldraw: "brick2", colour: 4, pose: { r: HALF, t: [0, 0, 0] } },
      { ldraw: "plate", colour: 4, pose: { r: I, t: [10, -8, 0] } },
    ];
    const parts: HintPart[] = [
      { ldraw: "brick2", colour: 4, step: "s1", transform: at(0, 0) },
      { ldraw: "plate", colour: 4, step: "s1", transform: at(-10, -8) },
      { ldraw: "brick", colour: 4, step: "s2", transform: at(-10, -32) },
    ];
    const anchor = anchorOf(parts, model);
    expect(near(anchor?.r ?? [], HALF)).toBe(true);
    const hints = rankHints(fitter(), { parts, model, ldraw: "brick", colour: 4, order, step: "s2" });
    expect(near(hints[0]?.pose.t ?? [], [10, -32, 0])).toBe(true);
  });

  it("reads a hints file and says what is wrong with a bad one", () => {
    const file = {
      format: "brickleton-hints",
      version: 1,
      set: "1-1",
      models: [{ key: "b1m1", source: "reference", parts: known }],
    };
    expect(parseBookletHints(file).ok).toBe(true);
    const bad = parseBookletHints({
      ...file,
      models: [{ key: "b1m1", source: "guess", parts: [{ ldraw: "", colour: -1, step: 3, transform: [1] }] }],
    });
    expect(bad.ok ? [] : bad.errors).toEqual([
      '$.models[0].source: not "reference" or "session"',
      "$.models[0].parts[0].ldraw: not a part id",
      "$.models[0].parts[0].colour: not a colour code",
      "$.models[0].parts[0].step: not a string",
      "$.models[0].parts[0].transform: not 12 numbers",
    ]);
  });
});

describe("hintOnRay", () => {
  const box = (x: number, z: number): [V3, V3] => [
    [x - 10, -24, z - 10],
    [x + 10, 0, z + 10],
  ];
  // Looking along +z from in front: two glows one behind the other, and one off to the side.
  const ray = (x: number): Ray => ({ origin: [x, -12, -500], dir: [0, 0, 1] });

  it("takes the glow the pointer reaches first, not the best-ranked one behind it", () => {
    // The best guess (first) is behind; the one in front is what the person points at.
    expect(hintOnRay([box(0, 100), box(0, 0)], ray(0))).toBe(1);
    expect(hintOnRay([box(0, 0), box(0, 100)], ray(0))).toBe(0);
  });

  it("takes the one the pointer is on when they stand side by side", () => {
    expect(hintOnRay([box(-60, 0), box(60, 0)], ray(60))).toBe(1);
    expect(hintOnRay([box(-60, 0), box(60, 0)], ray(-55))).toBe(0);
  });

  it("misses when the pointer is on none", () => {
    expect(hintOnRay([box(-60, 0), box(60, 0)], ray(0))).toBeUndefined();
    expect(hintOnRay([box(0, -600)], ray(0))).toBeUndefined();
  });
});

describe("a hint for a part set in place", () => {
  it("is offered loose where the known build has a part touching the model but joined to nothing yet", () => {
    const f = fitter();
    const brick = (x: number, y: number, step: string): HintPart => ({
      ldraw: "brick",
      colour: 4,
      step,
      transform: [x, y, 0, ...I] as unknown as Transform,
    });
    // The known build: a brick, and one held beside it in the air (joined by a later part).
    const knownBuild = [brick(0, 0, "s1"), brick(20, -24, "s2")];
    const model: FitPart[] = [{ ldraw: "brick", colour: 4, pose: { r: I, t: [0, 0, 0] } }];
    const order = new Map([
      ["s1", 0],
      ["s2", 1],
    ]);
    const hints = rankHints(f, { parts: knownBuild, model, ldraw: "brick", colour: 4, order, step: "s2" });
    expect(hints).toEqual([{ pose: { r: I, t: [20, -24, 0] }, step: "s2", rank: 1, loose: true }]);
  });
});

describe("a piece the known build has twice", () => {
  it("lines up with each copy, the best first", () => {
    const I3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
    const parts: HintPart[] = [
      { ldraw: "a", colour: 1, step: "s", transform: [0, 0, 0, ...I3] as unknown as HintPart["transform"] },
      { ldraw: "b", colour: 1, step: "s", transform: [20, -8, 0, ...I3] as unknown as HintPart["transform"] },
      { ldraw: "a", colour: 1, step: "s", transform: [100, 0, 0, ...I3] as unknown as HintPart["transform"] },
      { ldraw: "b", colour: 1, step: "s", transform: [120, -8, 0, ...I3] as unknown as HintPart["transform"] },
    ];
    const model: FitPart[] = [
      { ldraw: "a", colour: 1, pose: { r: I3 as unknown as FitPart["pose"]["r"], t: [500, 0, 0] } },
      { ldraw: "b", colour: 1, pose: { r: I3 as unknown as FitPart["pose"]["r"], t: [520, -8, 0] } },
    ];
    const all = anchorsOf(parts, model);
    // Each copy, each of 4 turns of its first part: only the unturned one of each lines up both parts.
    expect(all.map((a) => a.t[0])).toEqual([500, 400]);
    expect(anchorOf(parts, model)).toEqual(all[0]);
  });
});
