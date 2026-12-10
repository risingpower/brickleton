import { describe, expect, it } from "vitest";
import { type BuildRig, carryRig, type Transform } from "../src/index.ts";

const I = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const HALF = [-1, 0, 0, 0, 1, 0, 0, 0, -1]; // half a turn about the vertical
const part = (id: string, ldraw: string, colour: number, t: number[], r = I) => ({
  id,
  ldraw,
  colour,
  transform: [...t, ...r] as unknown as Transform,
});

// A known build: a chassis plate with two wheels on its ends, and the reader's rig for it.
const known = [
  part("p0", "3795", 72, [0, 0, 0]),
  part("p1", "6014b", 15, [50, 13, 0]),
  part("p2", "6014b", 15, [-50, 13, 0]),
];
const rig: BuildRig = {
  format: "brickleton rig 1",
  source: "reader",
  forward: [-1, 0, 0],
  canFly: false,
  movers: [
    { kind: "wheel", parts: ["p1"], hub: "p1", pivot: [50, 13, 0], axis: [0, 0, 1], radius: 15 },
    { kind: "wheel", parts: ["p2"], hub: "p2", pivot: [-50, 13, 0], axis: [0, 0, 1], radius: 15 },
  ],
  ropes: [],
};

describe("carryRig", () => {
  it("puts the known build's rig on a model of it built elsewhere on the mat, by the model's own part IDs", () => {
    // Built 40 LDU along and 8 up, the wheels put on the other way round.
    const built = [
      part("pa", "3795", 72, [40, -8, 20]),
      part("pb", "6014b", 15, [-10, 5, 20]),
      part("pc", "6014b", 15, [90, 5, 20]),
    ];
    const carried = carryRig(rig, known, built, "60009/b1m3");
    expect(carried?.movers.map((m) => [m.hub, m.parts, m.pivot])).toEqual([
      ["pc", ["pc"], [90, 5, 20]],
      ["pb", ["pb"], [-10, 5, 20]],
    ]);
    expect(carried?.forward).toEqual([-1, 0, 0]);
  });

  it("turns the axes and the way forward with the model, when it was started the other way round", () => {
    const built = [
      part("pa", "3795", 72, [0, 0, 0], HALF),
      part("pb", "6014b", 15, [-50, 13, 0], HALF),
      part("pc", "6014b", 15, [50, 13, 0], HALF),
    ];
    const carried = carryRig(rig, known, built, "60009/b1m3");
    expect(carried?.forward).toEqual([1, 0, 0]);
    expect(carried?.movers[0]).toMatchObject({ hub: "pb", pivot: [-50, 13, 0], axis: [0, 0, -1] });
  });

  it("leaves out a moving part the model doesn't have, and gives none when it has no moving part", () => {
    const oneWheel = [part("pa", "3795", 72, [0, 0, 0]), part("pb", "6014b", 15, [50, 13, 0])];
    expect(carryRig(rig, known, oneWheel, "x")?.movers.map((m) => m.hub)).toEqual(["pb"]);
    expect(carryRig(rig, known, [part("pa", "3795", 72, [0, 0, 0])], "x")).toBeUndefined();
    expect(carryRig(rig, known, [], "x")).toBeUndefined();
  });
});
