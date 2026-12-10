// The baker on real parts from the local LDraw library (data/).
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { dataRoot, describeWithLocalData } from "../../../tests/helpers/local-data.ts";
import { createConverter, FEATURE_CODE, type FileReader, type PartMesh } from "../../parts/src/index.ts";
import { expandParts, parseColourTable, viewDirections, visibleTriangles } from "../src/index.ts";
import { at, part } from "./helpers.ts";

function dirReader(root: string): FileReader {
  return (path) => {
    const full = join(root, path);
    return existsSync(full) ? readFileSync(full, "utf8") : undefined;
  };
}

describeWithLocalData(
  "baking real bricks",
  ["ldraw/ldraw/parts/3003.dat", "ldraw/ldraw/LDConfig.ldr", "shadow/p/stud.dat"],
  () => {
    const ldraw = join(dataRoot, "ldraw/ldraw");
    const converter = createConverter(
      (path) => dirReader(ldraw)(path === "ldconfig.ldr" ? "LDConfig.ldr" : path),
      dirReader(join(dataRoot, "shadow")),
    );
    const table = parseColourTable(readFileSync(join(ldraw, "LDConfig.ldr"), "utf8"));
    const brick = converter.convert("3003")?.mesh as PartMesh;

    it("hides the studs under a stacked brick and the tubes of bricks on the ground", () => {
      // 3003 is 24 LDU tall with its top at y = 0; the lower brick stands on the ground at y = 24.
      const parts = [part("p0", "3003", at(0, 0, 0)), part("p1", "3003", at(0, -24, 0))];
      const { soup } = expandParts(parts, () => brick.lods[0], table);
      const { visible } = visibleTriangles(soup, new Uint8Array(soup.count), {
        pixel: 0.75,
        directions: viewDirections(-20),
        epsilon: 0.25,
        ground: { y: 24, eyeHeight: 40 },
      });
      const features = brick.lods[0].triangleFeatures;
      const seen = (partIndex: number, feature: number): number => {
        let n = 0;
        for (let t = 0; t < soup.count; t++) {
          const local = t - partIndex * features.length;
          if (soup.part[t] === partIndex && visible[t] === 1 && features[local] === feature) n++;
        }
        return n;
      };
      const studs = features.filter((f) => f === FEATURE_CODE.stud).length;
      expect(studs).toBeGreaterThan(0);
      expect(seen(0, FEATURE_CODE.stud)).toBe(0);
      expect(seen(1, FEATURE_CODE.stud)).toBeGreaterThan(studs / 2);
      expect(seen(0, FEATURE_CODE["stud-under"])).toBe(0);
      expect(seen(1, FEATURE_CODE["stud-under"])).toBe(0);
    });
  },
);
