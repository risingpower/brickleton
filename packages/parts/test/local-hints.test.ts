// Hints on the Build screen on the booklet reader's hand-checked reference builds of 60009's car (b1m3)
// and helicopter (b2m1), on real parts. `pnpm import-reader steps 60009` writes data/import/60009/hints.json from
// them. Each reference part is replayed in build order, the model so far being the reference's earlier parts: the
// part is hinted where the reference has it, and the first hint is on its own step (identical parts on one step can
// go in either order).
//
// Where Brickleton can't, and why (locked, so a change shows):
// - b2m1 step 3, 52501: the reference sets it beside the model, joined only by parts that come later. Hinted as
//   `loose` (set in place against the model, through nothing), as the reader allows; it doesn't join yet.
// - b2m1 step 21 (twice), 32123a: the half bush sits in the jet engine's slot (98302), and placement's collision
//   test counts the slot as solid, so it has nowhere to go.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { dataRoot, describeWithLocalData } from "../../../tests/helpers/local-data.ts";
import {
  type FitPart,
  Fitter,
  parseBookletHints,
  parseBookletSteps,
  poseOfTransform,
  rankHints,
} from "../../core/src/index.ts";
import { createConverter, type FileReader, fitTriangles } from "../src/index.ts";

function dirReader(root: string): FileReader {
  return (path) => {
    const full = join(root, path);
    return existsSync(full) ? readFileSync(full, "utf8") : undefined;
  };
}

const HINTS = "import/60009/hints.json";
const STEPS = "import/60009/steps.json";

describeWithLocalData(
  "hints on the reader's reference builds",
  [HINTS, STEPS, "ldraw/ldraw/parts/3001.dat", "ldraw/ldraw/LDConfig.ldr", "shadow/p/stud.dat"],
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
    const read = (rel: string): unknown => JSON.parse(readFileSync(join(dataRoot, rel), "utf8"));
    const hints = parseBookletHints(read(HINTS));
    const steps = parseBookletSteps(read(STEPS));

    const expectedMisses: Record<string, string[]> = {
      b1m3: [],
      b2m1: ["b2p24s21 32123a", "b2p24s21 32123a"],
    };
    const expectedLoose: Record<string, string[]> = { b1m3: [], b2m1: ["b2p4s3 52501"] };
    for (const key of ["b1m3", "b2m1"]) {
      it(`${key}: each part is hinted where the reference has it, first on its own step`, () => {
        if (!hints.ok || !steps.ok) throw new Error("hints or steps file unreadable");
        const known = hints.hints.models.find((m) => m.key === key);
        const model = steps.steps.models.find((m) => m.key === key);
        if (known === undefined || model === undefined) throw new Error(`no ${key}`);
        expect(known.source).toBe("reference");
        const order = new Map(model.steps.map((s, i) => [s.id, i]));
        // Only the reference's own parts: the checker's build carries on past where it stops.
        const refParts = known.parts.slice(0, key === "b2m1" ? 63 : known.parts.length);
        const built: FitPart[] = [];
        const misses: string[] = [];
        const loose: string[] = [];
        let first = 0;
        let fit = 0;
        for (const [i, p] of refParts.entries()) {
          const part: FitPart = { ldraw: p.ldraw, colour: p.colour, pose: poseOfTransform(p.transform) };
          if (i > 0) {
            // Hinted where the reference has it: it fits there now (or is set in place there), and the known build
            // has it there.
            const all = rankHints(fitter, {
              parts: known.parts,
              model: built,
              ldraw: p.ldraw,
              colour: p.colour,
              order,
              step: p.step,
              limit: 100,
            });
            const here = all.find((h) => fitter.poseKey([{ ...part, pose: h.pose }]) === fitter.poseKey([part]));
            if (here !== undefined) fit++;
            else misses.push(`${p.step} ${p.ldraw}`);
            if (here?.loose) loose.push(`${p.step} ${p.ldraw}`);
            // A hint is loose exactly where the part doesn't join there.
            if (here !== undefined) expect(here.loose === true).toBe(!fitter.fits(built, part));
            const [best] = rankHints(fitter, {
              parts: known.parts,
              model: built,
              ldraw: p.ldraw,
              colour: p.colour,
              order,
              step: p.step,
              limit: 1,
            });
            if (best?.step === p.step) first++;
          }
          built.push(part);
        }
        expect(misses).toEqual(expectedMisses[key]);
        expect(loose).toEqual(expectedLoose[key]);
        expect(fit).toBe(refParts.length - 1 - misses.length);
        // Every part hinted where the reference has it also has its first hint on its own step.
        expect(first).toBe(fit);
      }, 120_000);
    }
  },
);
