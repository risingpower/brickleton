import { describe, expect, it } from "vitest";
import { NumpyRandom, seedZeroRandom } from "../src/build/pcg64.ts";
import { IDENTITY_POSE } from "../src/index.ts";
import { fitter, part } from "./fit-shapes.ts";

describe("placement", () => {
  it("numpy's generator, bit for bit", () => {
    // np.random.default_rng(0).random(3) and .random(100000)[-1]
    const r = new NumpyRandom(0);
    expect([r.random(), r.random(), r.random()]).toEqual([0.6369616873214543, 0.2697867137638703, 0.04097352393619469]);
    let last = 0;
    const s = new NumpyRandom(0);
    for (let i = 0; i < 100000; i++) last = s.random();
    expect(last).toBe(0.5062626145025364);
  });

  it("keeps seed 0's stream once, the same as drawing it afresh, however it grows", () => {
    const fresh = new NumpyRandom(0);
    const want = Array.from({ length: 5000 }, () => fresh.random());
    expect([...seedZeroRandom(3)]).toEqual(want.slice(0, 3));
    expect([...seedZeroRandom(5000)]).toEqual(want);
    expect([...seedZeroRandom(10)]).toEqual(want.slice(0, 10));
  });

  it("puts a plate on a brick's stud and under it, each once, whatever its turn", () => {
    const got = fitter().candidates([part("brick")], [part("plate")]);
    const heights = got.map((c) => Math.round(c.pose.t[1]));
    // On top (the plate's anti-stud on the stud) and underneath (the plate's stud in the brick's anti-stud). A square
    // part turned about the stud fills the same space, so each place counts once.
    expect(heights.sort((a, b) => a - b)).toEqual([-8, 24]);
    for (const c of got) {
      expect(c.joins).toBe(1);
      expect(Math.abs(c.pose.t[0]) + Math.abs(c.pose.t[2])).toBeLessThan(1e-9);
    }
    expect(got.find((c) => c.pose.t[1] < 0)?.away).toEqual([-0, -1, -0]);
  });

  it("refuses a place that's already taken", () => {
    const model = [part("brick"), part("plate", -8)];
    const heights = fitter()
      .candidates(model, [part("plate")])
      .map((c) => Math.round(c.pose.t[1]));
    expect(heights.sort((a, b) => a - b)).toEqual([-16, 24]);
  });

  it("joins every connector the placement lines up, not only the one it snapped by", () => {
    // A unit of two plates stacked: its bottom anti-stud and top stud. On top of a brick only the bottom joins.
    const unit = [part("plate"), part("plate", -8)];
    const got = fitter().candidates([part("brick")], unit);
    expect(got.map((c) => c.joins)).toEqual([1, 1]);
  });

  it("offers a first part in each square orientation that looks different", () => {
    const poses = fitter().firstPoses([part("brick")]);
    // A 1x1 brick with a stud on top: upright, upside down, and on its side (4 ways the stud can point).
    expect(poses).toHaveLength(6);
    expect(poses[0]).toEqual(IDENTITY_POSE);
  });

  it("finds nothing for a part it has no shape for", () => {
    expect(fitter().candidates([part("brick")], [part("unknown")])).toEqual([]);
  });
});
