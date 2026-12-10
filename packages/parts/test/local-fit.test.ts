// Core's placement search against the booklet reader's answers for the same cases, on real parts from the
// local LDraw and shadow libraries (data/). tests/fixtures/fit/reader-candidates.json holds the reader's answers:
// tools/import-reader/fit-reference.py made it from reader/place.py.
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { expect, it } from "vitest";
import { dataRoot, describeWithLocalData } from "../../../tests/helpers/local-data.ts";
import {
  type Candidate,
  composePose,
  type FitPart,
  Fitter,
  type M3,
  type Pose,
  type V3,
} from "../../core/src/index.ts";
import { createConverter, type FileReader, fitTriangles } from "../src/index.ts";

interface ReferenceCase {
  name: string;
  kind: "candidates" | "adjacent" | "first";
  model: [string, number, number[]][];
  unit: [string, number, number[]][];
  candidates: [number[], number, number[]][];
}

const reference = JSON.parse(
  readFileSync(resolve(import.meta.dirname, "../../../tests/fixtures/fit/reader-candidates.json"), "utf8"),
) as { cases: ReferenceCase[] };

function dirReader(root: string): FileReader {
  return (path) => {
    const full = join(root, path);
    return existsSync(full) ? readFileSync(full, "utf8") : undefined;
  };
}

/** A 4x4 row-major matrix as a pose. */
const poseOf = (m: number[]): Pose => ({
  r: [m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10]].map((v) => v ?? 0) as unknown as M3,
  t: [m[3] ?? 0, m[7] ?? 0, m[11] ?? 0],
});
const partsOf = (list: ReferenceCase["model"]): FitPart[] =>
  list.map(([ldraw, colour, m]) => ({ ldraw, colour, pose: poseOf(m) }));

/** A placement as text, to 3 decimals, so the reader's rows and ours compare exactly. */
const row = (pose: Pose, joins: number, away: V3 | readonly number[]): string =>
  [...pose.r, ...pose.t, joins, ...away].map((v) => (Math.round((v ?? 0) * 1000) / 1000 + 0).toFixed(3)).join(" ");
const ours = (c: Candidate): string => row(c.pose, c.joins, c.away);
const theirs = ([m, n, away]: [number[], number, number[]]): string => row(poseOf(m), n, away);

describeWithLocalData(
  "placement matches the booklet reader",
  ["ldraw/ldraw/parts/3001.dat", "ldraw/ldraw/LDConfig.ldr", "shadow/p/stud.dat"],
  () => {
    const ldraw = join(dataRoot, "ldraw/ldraw");
    const converter = createConverter(
      (path) => dirReader(ldraw)(path === "ldconfig.ldr" ? "LDConfig.ldr" : path),
      dirReader(join(dataRoot, "shadow")),
    );
    const fitter = new Fitter((id) => {
      const mesh = converter.convert(id)?.mesh;
      const root = converter.library.load(`parts/${id}.dat`);
      if (!mesh || !root) return undefined;
      return { connectors: mesh.connectors, triangles: fitTriangles(converter.library, root) };
    });

    // Where the reader answers differently on purpose, and why. Everything else must match row for row.
    // (The rim 6014b once did: its connectors are in the reader's own shadow supplement, which `import-reader library`
    // now brings over too.)
    const diverges: Record<string, { why: string; ours: string[] }> = {};

    for (const c of reference.cases) {
      it(c.name, () => {
        const model = partsOf(c.model);
        const unit = partsOf(c.unit);
        const got =
          c.kind === "first"
            ? fitter.firstPoses(unit).map((pose) => row(pose, 0, [0, 0, 0]))
            : (c.kind === "adjacent" ? fitter.adjacent(model, unit) : fitter.candidates(model, unit)).map(ours);
        expect(got).toEqual(diverges[c.name]?.ours ?? c.candidates.map(theirs));
      });
    }

    // The Build screen asks fits() of one part where it is; it must agree with the whole search.
    it("judges each single part's placement as the whole search does", () => {
      for (const c of reference.cases.filter(
        (r) => r.kind === "candidates" && r.unit.length === 1 && r.model.length <= 3,
      )) {
        const model = partsOf(c.model);
        const [unit] = partsOf(c.unit);
        if (unit === undefined) continue;
        // The first and last placements of the small cases: all of them would take a minute.
        const all = fitter.candidates(model, [unit]);
        for (const found of [all[0], all.at(-1)].flatMap((f) => (f === undefined ? [] : [f]))) {
          const placed = { ...unit, pose: composePose(found.pose, unit.pose) };
          expect(fitter.fits(model, placed), c.name).toBe(found.joins > 0);
        }
      }
    });
  },
);
