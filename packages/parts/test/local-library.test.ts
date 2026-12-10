// Converts a few real parts from the local LDraw and LDCad shadow libraries (data/, never committed).
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { dataRoot, describeWithLocalData } from "../../../tests/helpers/local-data.ts";
import { createConverter, FEATURE_CODE, type FileReader } from "../src/index.ts";

/** Reads by lower-case relative path; the official library and shadow library use lower-case file names. */
function dirReader(root: string): FileReader {
  return (path) => {
    const full = join(root, path);
    return existsSync(full) ? readFileSync(full, "utf8") : undefined;
  };
}

describeWithLocalData(
  "real LDraw parts",
  ["ldraw/ldraw/parts/3001.dat", "ldraw/ldraw/LDConfig.ldr", "shadow/p/stud.dat"],
  () => {
    const ldraw = join(dataRoot, "ldraw/ldraw");
    const converter = createConverter(
      (path) => dirReader(ldraw)(path === "ldconfig.ldr" ? "LDConfig.ldr" : path),
      dirReader(join(dataRoot, "shadow")),
    );

    it("converts 3001 (brick 2 x 4) with 8 male studs on top and full BFC", () => {
      const result = converter.convert("3001");
      expect(result?.missing).toEqual([]);
      const mesh = result?.mesh;
      if (mesh === undefined) throw new Error("3001 did not convert");
      const [lod0, lod1, lod2] = mesh.lods.map((lod) => lod.triangleColours.length);
      expect(lod0).toBeGreaterThan(500);
      expect(lod0).toBeLessThan(5000);
      expect(lod1).toBeLessThan(lod0 ?? 0);
      expect(lod2).toBeLessThan(lod1 ?? 0);
      expect(mesh.bounds).toEqual({ min: [-40, -4, -20], max: [40, 24, 20] });
      // Certified part: nothing double-sided.
      expect(mesh.lods[0].triangleFlags.every((f) => f === 0)).toBe(true);
      expect(mesh.lods[0].triangleFeatures).toContain(FEATURE_CODE.stud);
      expect(mesh.lods[0].triangleFeatures).toContain(FEATURE_CODE["stud-under"]);
      expect(mesh.lods[2].triangleFeatures.every((f) => f === FEATURE_CODE.body)).toBe(true);

      const studs = mesh.connectors.filter((c) => c.kind === "cyl" && c.gender === "M");
      expect(studs).toHaveLength(8);
      expect(studs.every((c) => c.pos[1] === 0)).toBe(true);
      const xs = [...new Set(studs.map((c) => c.pos[0]))].sort((a, b) => a - b);
      const zs = [...new Set(studs.map((c) => c.pos[2]))].sort((a, b) => a - b);
      expect(xs).toEqual([-30, -10, 10, 30]);
      expect(zs).toEqual([-10, 10]);
    });

    it("converts 3069b (tile 1 x 2): no studs, two underside connectors", () => {
      const mesh = converter.convert("3069b")?.mesh;
      if (mesh === undefined) throw new Error("3069b did not convert");
      expect(mesh.lods[0].triangleFeatures).not.toContain(FEATURE_CODE.stud);
      expect(mesh.connectors.filter((c) => c.gender === "M")).toHaveLength(0);
      expect(mesh.connectors.filter((c) => c.gender === "F").length).toBeGreaterThan(0);
    });

    it("converts 3700 (Technic brick 1 x 2 with hole) with a pin-hole connector", () => {
      const result = converter.convert("3700");
      expect(result?.missing).toEqual([]);
      const mesh = result?.mesh;
      if (mesh === undefined) throw new Error("3700 did not convert");
      expect(mesh.lods[0].triangleColours.length).toBeGreaterThan(200);
      expect(mesh.connectors.some((c) => c.id === "connhole" && c.gender === "F")).toBe(true);
    });
  },
);
