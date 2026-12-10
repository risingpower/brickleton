import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decodeBakedModel } from "@brickleton/bake";
import { type Part, parseAssembly } from "@brickleton/core";
import { afterEach, describe, expect, it } from "vitest";
import { dataRoot, describeWithLocalData } from "../../../tests/helpers/local-data.ts";
import {
  BRICKLETON_LANDMARKS,
  buildAllBrickletonLandmarks,
  COLOUR,
  generateBrickletonLandmarks,
  LDU_PER_PLATE,
  LDU_PER_STUD,
} from "../src/index.ts";

const EXPECTED_IDS = [
  "brickleton-hotel-flamingo",
  "brickleton-hotel-ocean",
  "brickleton-hotel-sunburst",
  "brickleton-hotel-palms",
  "brickleton-mansion-star",
  "brickleton-marina-club",
  "brickleton-lighthouse",
] as const;

const TRANSLUCENT_COLOURS = new Set<number>([
  COLOUR.TRANS_DARK_PINK,
  COLOUR.TRANS_NEON_ORANGE,
  COLOUR.TRANS_LIGHT_BLUE,
  COLOUR.TRANS_PINK,
  COLOUR.TRANS_YELLOW,
  COLOUR.TRANS_ORANGE,
]);

/** Local bounding box (LDU) for every LDraw part ID used by brickleton-builds. */
const PART_BOUNDS: Readonly<Record<string, { min: [number, number, number]; max: [number, number, number] }>> = {
  // Plates
  "91405": { min: [-160, 0, -160], max: [160, 8, 160] },
  "92438": { min: [-160, 0, -80], max: [160, 8, 80] },
  "3027": { min: [-160, 0, -60], max: [160, 8, 60] },
  "3028": { min: [-120, 0, -60], max: [120, 8, 60] },
  "3033": { min: [-100, 0, -60], max: [100, 8, 60] },
  "3036": { min: [-80, 0, -60], max: [80, 8, 60] },
  "3958": { min: [-60, 0, -60], max: [60, 8, 60] },
  "3029": { min: [-120, 0, -40], max: [120, 8, 40] },
  "3030": { min: [-100, 0, -40], max: [100, 8, 40] },
  "3035": { min: [-80, 0, -40], max: [80, 8, 40] },
  "3032": { min: [-60, 0, -40], max: [60, 8, 40] },
  "3031": { min: [-40, 0, -40], max: [40, 8, 40] },
  "3832": { min: [-100, 0, -20], max: [100, 8, 20] },
  "3034": { min: [-80, 0, -20], max: [80, 8, 20] },
  "3795": { min: [-60, 0, -20], max: [60, 8, 20] },
  "3020": { min: [-40, 0, -20], max: [40, 8, 20] },
  "3021": { min: [-30, 0, -20], max: [30, 8, 20] },
  "3022": { min: [-20, 0, -20], max: [20, 8, 20] },
  "4477": { min: [-100, 0, -10], max: [100, 8, 10] },
  "3460": { min: [-80, 0, -10], max: [80, 8, 10] },
  "3666": { min: [-60, 0, -10], max: [60, 8, 10] },
  "3710": { min: [-40, 0, -10], max: [40, 8, 10] },
  "3623": { min: [-30, 0, -10], max: [30, 8, 10] },
  "3023b": { min: [-20, 0, -10], max: [20, 8, 10] },
  "3024": { min: [-10, 0, -10], max: [10, 8, 10] },
  "4032a": { min: [-20, 0, -20], max: [20, 8, 20] },
  "6141": { min: [-10, 0, -10], max: [10, 8, 10] },
  // Tiles
  "87079": { min: [-40, 0, -20], max: [40, 8, 20] },
  "3068b": { min: [-20, 0, -20], max: [20, 8, 20] },
  "4162": { min: [-80, 0, -10], max: [80, 8, 10] },
  "6636": { min: [-60, 0, -10], max: [60, 8, 10] },
  "2431": { min: [-40, 0, -10], max: [40, 8, 10] },
  "3069b": { min: [-20, 0, -10], max: [20, 8, 10] },
  "3070b": { min: [-10, 0, -10], max: [10, 8, 10] },
  "2412b": { min: [-20, 0, -10], max: [20, 8, 10] },
  // Bricks
  "3007": { min: [-80, 0, -20], max: [80, 24, 20] },
  "2456": { min: [-60, 0, -20], max: [60, 24, 20] },
  "3001": { min: [-40, 0, -20], max: [40, 24, 20] },
  "3002": { min: [-30, 0, -20], max: [30, 24, 20] },
  "3003": { min: [-20, 0, -20], max: [20, 24, 20] },
  "3008": { min: [-80, 0, -10], max: [80, 24, 10] },
  "3009": { min: [-60, 0, -10], max: [60, 24, 10] },
  "3010": { min: [-40, 0, -10], max: [40, 24, 10] },
  "3622": { min: [-30, 0, -10], max: [30, 24, 10] },
  "3004": { min: [-20, 0, -10], max: [20, 24, 10] },
  "3065": { min: [-20, 0, -10], max: [20, 24, 10] },
  "3005": { min: [-10, 0, -10], max: [10, 24, 10] },
  "3062b": { min: [-10, 0, -10], max: [10, 24, 10] },
  "3941": { min: [-20, 0, -20], max: [20, 24, 20] },
  // Slopes, dish, cone
  "3037": { min: [-40, 0, -30], max: [40, 24, 10] },
  "3038": { min: [-30, 0, -30], max: [30, 24, 10] },
  "3039": { min: [-20, 0, -30], max: [20, 24, 10] },
  "3040b": { min: [-10, 0, -30], max: [10, 24, 10] },
  "3960": { min: [-40, 0, -40], max: [40, 16, 40] },
  "3942c": { min: [-20, 0, -20], max: [20, 48, 20] },
};

function computeAssemblyBounds(parts: readonly Part[]): {
  min: [number, number, number];
  max: [number, number, number];
} {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;

  for (const part of parts) {
    const local = PART_BOUNDS[part.ldraw];
    expect(local, `unknown LDraw part "${part.ldraw}" in test bounds table`).toBeDefined();
    if (local === undefined) continue;
    const [tx, ty, tz, a, b, c, d, e, f, g, h, i] = part.transform;
    for (const lx of [local.min[0], local.max[0]]) {
      for (const ly of [local.min[1], local.max[1]]) {
        for (const lz of [local.min[2], local.max[2]]) {
          const wx = a * lx + b * ly + c * lz + tx;
          const wy = d * lx + e * ly + f * lz + ty;
          const wz = g * lx + h * ly + i * lz + tz;
          if (wx < minX) minX = wx;
          if (wy < minY) minY = wy;
          if (wz < minZ) minZ = wz;
          if (wx > maxX) maxX = wx;
          if (wy > maxY) maxY = wy;
          if (wz > maxZ) maxZ = wz;
        }
      }
    }
  }
  return { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] };
}

const tempDirs: string[] = [];
function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  }
});

describe("brickleton-builds landmark generators", () => {
  it("exports all 7 iconic Miami Beach / Star Island landmarks", () => {
    expect(BRICKLETON_LANDMARKS.map((s) => s.id)).toEqual([...EXPECTED_IDS]);
  });

  it("generates valid, grounded, centred, lean assemblies for all 7 landmarks", () => {
    const assemblies = generateBrickletonLandmarks();
    expect(assemblies).toHaveLength(7);

    for (let idx = 0; idx < assemblies.length; idx++) {
      const assembly = assemblies[idx];
      const spec = BRICKLETON_LANDMARKS[idx];
      expect(assembly).toBeDefined();
      expect(spec).toBeDefined();
      if (assembly === undefined || spec === undefined) continue;

      const parsed = parseAssembly(assembly);
      expect(parsed.ok, `${assembly.id}: ${parsed.ok ? "" : parsed.errors.join("; ")}`).toBe(true);

      expect(assembly.id).toBe(spec.id);
      expect(assembly.tags).toContain("building");
      expect(assembly.tags).toContain("brickleton-island");
      expect(assembly.parts.length).toBeGreaterThan(20);
      expect(assembly.parts.length).toBeLessThan(600);
      expect(assembly.nextPartId).toBe(assembly.parts.length);

      // Unique part IDs
      const ids = new Set(assembly.parts.map((p) => p.id));
      expect(ids.size).toBe(assembly.parts.length);

      // Glowing translucent windows/accents for evening mode
      const glowingParts = assembly.parts.filter((p) => TRANSLUCENT_COLOURS.has(p.colour));
      expect(glowingParts.length, `${assembly.id} should include glowing translucent parts`).toBeGreaterThan(0);

      // Exact grounding (maxY === 0 in LDraw -Y up) and centred footprint on integer studs
      const bounds = computeAssemblyBounds(assembly.parts);
      expect(bounds.max[1], `${assembly.id} must be grounded at y = 0`).toBe(0);
      expect(bounds.min[1], `${assembly.id} must have vertical height`).toBeLessThan(-10 * LDU_PER_PLATE);

      const widthStuds = (bounds.max[0] - bounds.min[0]) / LDU_PER_STUD;
      const depthStuds = (bounds.max[2] - bounds.min[2]) / LDU_PER_STUD;
      expect(widthStuds, `${assembly.id} widthStuds`).toBe(spec.widthStuds);
      expect(depthStuds, `${assembly.id} depthStuds`).toBe(spec.depthStuds);
      expect(widthStuds).toBeGreaterThanOrEqual(16);
      expect(widthStuds).toBeLessThanOrEqual(24);
      expect(depthStuds).toBeGreaterThanOrEqual(16);
      expect(depthStuds).toBeLessThanOrEqual(24);

      // Centred symmetrically around (0, 0)
      expect((bounds.min[0] + bounds.max[0]) / 2, `${assembly.id} centred on X`).toBe(0);
      expect((bounds.min[2] + bounds.max[2]) / 2, `${assembly.id} centred on Z`).toBe(0);
    }
  });

  it("produces deterministic, byte-identical output across repeated runs", () => {
    const first = JSON.stringify(generateBrickletonLandmarks());
    const second = JSON.stringify(generateBrickletonLandmarks());
    expect(second).toBe(first);
  });

  it("writes all 7 validated assemblies to data/assemblies/brickleton-island/<id>.json", () => {
    const dataDir = makeTempDir("brickleton-island-asm-");
    const result = buildAllBrickletonLandmarks({ dataDir, skipBake: true, log: () => {} });

    expect(result.assemblies).toHaveLength(7);
    for (const id of EXPECTED_IDS) {
      const file = join(dataDir, "assemblies/brickleton-island", `${id}.json`);
      expect(existsSync(file)).toBe(true);
      const parsed = parseAssembly(JSON.parse(readFileSync(file, "utf8")));
      expect(parsed.ok).toBe(true);
    }
  });
});

describeWithLocalData("brickleton-builds compile & bake with local LDraw library", ["ldraw/complete.zip"], () => {
  it("compiles all referenced parts from complete.zip and bakes all 7 landmarks with zero missing parts", () => {
    const tempData = makeTempDir("brickleton-island-bake-");
    mkdirSync(join(tempData, "ldraw"), { recursive: true });
    copyFileSync(join(dataRoot, "ldraw/complete.zip"), join(tempData, "ldraw/complete.zip"));

    const res = buildAllBrickletonLandmarks({ dataDir: tempData, log: () => {} });

    expect(res.missingParts).toEqual([]);
    expect(res.reports).toHaveLength(7);
    for (const report of res.reports) {
      expect(report.missingMeshes).toEqual([]);
      expect(report.unknownColours).toEqual([]);
      expect(report.versions.near.triangles).toBeGreaterThan(0);
    }

    const manifestPath = join(tempData, "bake/brickleton-island/manifest.json");
    expect(existsSync(manifestPath)).toBe(true);
    expect(existsSync(join(tempData, "bake/colours.json"))).toBe(true);

    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
      set: string;
      models: { key: string; baked: string; full: string; type: string }[];
    };
    expect(manifest.set).toBe("brickleton-island");
    expect(manifest.models).toHaveLength(7);

    for (const entry of manifest.models) {
      expect(entry.type).toBe("building");
      const bakedBuf = readFileSync(join(tempData, "bake/brickleton-island", entry.baked));
      const decoded = decodeBakedModel(
        bakedBuf.buffer.slice(bakedBuf.byteOffset, bakedBuf.byteOffset + bakedBuf.byteLength),
      );
      expect(decoded.id).toBe(entry.key);
      expect(decoded.bounds.max[1]).toBe(0);
    }
  }, 120_000);
});
