// A piece in hand (a booklet's sub-build, built apart and picked up whole): it stays the way it's held and goes on the
// face pointed at, as one part does.
import { describe, expect, it } from "vitest";
import {
  type Aim,
  type FitPart,
  groupAt,
  groupHeldAt,
  type HeldGroup,
  placeGroup,
  turned,
  UPRIGHT,
  type V3,
} from "../src/index.ts";
import { I, fitter as makeFitter } from "./fit-shapes.ts";

describe("a piece in hand", () => {
  const fitter = makeFitter();
  // A 1x2 brick with a plate on its left stud, in the piece's own frame.
  const piece: FitPart[] = [
    { ldraw: "brick2", colour: 4, pose: { r: I, t: [0, 0, 0] } },
    { ldraw: "plate", colour: 1, pose: { r: I, t: [-10, -8, 0] } },
  ];
  // The model: a 1x2 brick, its top at y = 0, centred on x = 100.
  const model: FitPart[] = [{ ldraw: "brick2", colour: 2, pose: { r: I, t: [100, 0, 0] } }];
  const places = fitter
    .candidates(model, piece)
    .filter((c) => c.joins > 0)
    .map((c) => c.pose);
  const onTop = (x: number): Aim => ({ point: [x, 0, 0], normal: [0, -1, 0] });

  it("goes on the top pointed at, held the way it's held, its middle over the pointer", () => {
    const pose = placeGroup(fitter, { parts: piece, r: UPRIGHT }, places, onTop(100));
    expect(pose).toEqual({ r: UPRIGHT, t: [100, -24, 0] });
    // Pointed further along, it overhangs that way, one stud on.
    expect(placeGroup(fitter, { parts: piece, r: UPRIGHT }, places, onTop(118))?.t).toEqual([120, -24, 0]);
  });

  it("turned with R, goes on turned, and never another way round to make it fit", () => {
    const held: HeldGroup = { parts: piece, r: turned(UPRIGHT) };
    const pose = placeGroup(fitter, held, places, onTop(100));
    expect(pose?.r).toEqual(turned(UPRIGHT));
    const placed = groupAt(piece, pose ?? { r: I, t: [0, 0, 0] });
    expect(fitter.fits(model, placed[0] as FitPart)).toBe(true);
    // Not on the model's side, away from its top and bottom: nothing there takes it.
    expect(placeGroup(fitter, held, places, { point: [120, 6, 0], normal: [1, 0, 0] })).toBeUndefined();
    // Pointed at the model's top edge from the side, it goes on the top, where it touches that point.
    const edge = placeGroup(fitter, held, places, { point: [120, 0, 0], normal: [1, 0, 0] });
    expect(edge?.r).toEqual(turned(UPRIGHT));
    expect(Math.max(...groupAt(piece, edge ?? { r: I, t: [0, 0, 0] }).map((p) => fitter.lowest(p)))).toBeCloseTo(0, 3);
  });

  it("shows where it would be when it can't go: its middle over the pointer, its underside on the face", () => {
    const there = groupHeldAt(fitter, { parts: piece, r: UPRIGHT }, onTop(300));
    const placed = groupAt(piece, there);
    expect(Math.max(...placed.map((p) => fitter.lowest(p)))).toBeCloseTo(0, 3);
    expect(there.r).toEqual(UPRIGHT);
  });
});

describe("a piece in hand, pointed at by line of sight", () => {
  const fitter = makeFitter();
  const piece: FitPart[] = [
    { ldraw: "brick2", colour: 4, pose: { r: I, t: [0, 0, 0] } },
    { ldraw: "plate", colour: 1, pose: { r: I, t: [-10, -8, 0] } },
  ];
  // A tower of two 1x1 bricks on the mat: the piece can overhang its top, high over the mat.
  const model: FitPart[] = [
    { ldraw: "brick", colour: 2, pose: { r: I, t: [10, -24, 10] } },
    { ldraw: "brick", colour: 2, pose: { r: I, t: [10, -48, 10] } },
  ];
  const places = fitter
    .candidates(model, piece)
    .filter((c) => c.joins > 0)
    .map((c) => c.pose);

  it("goes where the pointer is over it as the person sees it, though what's behind is the mat far below", () => {
    // Looking down and along x at where the piece would overhang the tower's top on its +x side: the mat is hit
    // well past it, nowhere near the piece.
    const target: V3 = [30, -76, 10];
    const origin: V3 = [target[0] - 200, target[1] - 200, target[2]];
    const ray = { origin, dir: [1, 1, 0] as V3 };
    const onMat: Aim = { point: [target[0] + 76, 0, 10], normal: [0, -1, 0] };
    const held = { parts: piece, r: UPRIGHT };
    expect(placeGroup(fitter, held, places, onMat)).toBeUndefined();
    const pose = placeGroup(fitter, held, places, onMat, ray);
    const placed = groupAt(piece, pose ?? { r: I, t: [0, 0, 0] });
    expect(pose?.r).toEqual(UPRIGHT);
    // On the tower's top, overhanging to +x.
    expect(fitter.lowest(placed[0] as FitPart)).toBeCloseTo(-48, 3);
    expect(placed[0]?.pose.t[0]).toBeGreaterThan(10);
  });
});
