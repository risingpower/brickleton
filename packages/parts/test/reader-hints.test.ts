// Live hints from booklet-reader's checker, judged with real parts from the local part cache: the reader's
// places come back from its frame to the model on the mat, best rank first, and only where the part fits here.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { dataRoot, describeWithLocalData } from "../../../tests/helpers/local-data.ts";
import { composePose, type FitPart, Fitter, matrixOfPose, type Pose, readerHints } from "../../core/src/index.ts";
import { decodePartMesh } from "../src/index.ts";

const PARTS = ["3001", "3003"];
const I = [1, 0, 0, 0, 1, 0, 0, 0, 1] as const;
const QUARTER = [0, 0, 1, 0, 1, 0, -1, 0, 0] as const;
const at = (x: number, y: number, z: number, r: readonly number[] = I): Pose => ({
  r: r as unknown as Pose["r"],
  t: [x, y, z],
});

describeWithLocalData(
  "live hints from the booklet reader",
  PARTS.map((id) => join("cache/parts", `${id}.bkpm`)),
  () => {
    const meshes = new Map(
      PARTS.map((id) => [
        id,
        decodePartMesh(new Uint8Array(readFileSync(join(dataRoot, "cache/parts", `${id}.bkpm`))).buffer),
      ]),
    );
    const fitter = new Fitter((id) => {
      const m = meshes.get(id);
      return m === undefined ? undefined : { connectors: m.connectors, triangles: m.fit ?? [] };
    });
    // The model on the mat: a 2x4 brick turned a quarter and moved off the origin, a 2x2 already on its near end.
    const frame = at(120, 0, -60, QUARTER);
    const model: FitPart[] = [
      { ldraw: "3001", colour: 4, pose: frame },
      { ldraw: "3003", colour: 1, pose: composePose(frame, at(-20, -24, 0)) },
    ];
    // The reader's places, in its frame (the first part unturned at the origin).
    const places = [
      { m: matrixOfPose(at(-20, -24, 0)), loose: false }, // where the 2x2 already is
      { m: matrixOfPose(at(20, -24, 0)), loose: false }, // on the far end: fits
      { m: matrixOfPose(at(0, 0, 0)), loose: false }, // through the brick
      { m: matrixOfPose(at(0, 24, 0)), loose: false }, // under it, joined to its tubes
      { m: matrixOfPose(at(60, 0, 0)), loose: true }, // set beside it, joined by nothing
    ];
    const ask = (ranks: [number, number][]) =>
      readerHints(fitter, { model, ldraw: "3003", colour: 1, step: "s2", frame, places, ranks: new Map(ranks) });

    it("brings the reader's places back to the mat, best rank first, numbered afresh", () => {
      const hints = ask([
        [3, 2],
        [1, 1],
      ]);
      expect(hints.map((h) => h.rank)).toEqual([1, 2]);
      expect(hints[0]?.pose).toEqual(composePose(frame, at(20, -24, 0)));
      expect(hints[1]?.pose).toEqual(composePose(frame, at(0, 24, 0)));
      expect(hints.every((h) => h.step === "s2" && h.loose === undefined)).toBe(true);
    });

    it("leaves out a place the model already fills and one the part would go through", () => {
      const hints = ask([
        [0, 1],
        [2, 2],
        [1, 3],
      ]);
      expect(hints.map((h) => h.pose)).toEqual([composePose(frame, at(20, -24, 0))]);
    });

    it("offers a place set beside the model only when the reader has it so, and says it's loose", () => {
      expect(ask([[4, 1]])).toEqual([{ pose: composePose(frame, at(60, 0, 0)), step: "s2", rank: 1, loose: true }]);
      const notLoose = places.map((p) => ({ ...p, loose: false }));
      expect(
        readerHints(fitter, {
          model,
          ldraw: "3003",
          colour: 1,
          step: "s2",
          frame,
          places: notLoose,
          ranks: new Map([[4, 1]]),
        }),
      ).toEqual([]);
    });

    it("gives at most the limit", () => {
      expect(
        readerHints(fitter, {
          model,
          ldraw: "3003",
          colour: 1,
          step: "s2",
          frame,
          places,
          ranks: new Map([
            [1, 1],
            [3, 2],
            [4, 3],
          ]),
          limit: 2,
        }),
      ).toHaveLength(2);
    });
  },
);
