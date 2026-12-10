import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { importLDrawText, parseAssembly } from "@brickleton/core";
import { inferPlayMetadata, normaliseAssembly, type PartMetadata } from "@brickleton/import-ldraw";
import { afterEach, describe, expect, it } from "vitest";
import { dataRoot, describeWithLocalData } from "../../../tests/helpers/local-data.ts";
import { BRICKLETON_VEHICLES, blueprintPath, importAllBrickletonVehicles } from "../src/index.ts";

/** Measured LDraw titles & local bounding boxes for the official parts used in our 10 blueprints. */
const PART_META: Readonly<Record<string, PartMetadata>> = {
  // Wheels & tyres
  "4624": { title: "Wheel Rim  6.4 x  8", bounds: { min: [-10, -10, -8], max: [10, 10, 8] } },
  "3641": { title: "Tyre  6/ 50 x  8 Offset Tread", bounds: { min: [-18, -18, -8], max: [18, 18, 8] } },
  "11208": {
    title: "Wheel Rim 10 x 14 with Fake Bolts and  6 Spokes",
    bounds: { min: [-18.2, -18.2, -12.5], max: [18.2, 18.2, 12.5] },
  },
  "11209": { title: "Tyre 10/ 32 x 14", bounds: { min: [-26.3, -26.3, -12.5], max: [26.3, 26.3, 12.5] } },
  // Steering & seats
  "3829c01": {
    title: "Car Steering Stand and Wheel (Complete)",
    bounds: { min: [-20, -38.7, -10.2], max: [20, 8, 10] },
  },
  "4079": { title: "Minifig Seat  2 x  2", bounds: { min: [-20, -40, -20], max: [20, 8, 25] } },
  // Windscreens
  "2437": { title: "Windscreen  3 x  4 x  1.333", bounds: { min: [-40, -4, -30], max: [40, 32, 30] } },
  "3823": { title: "Windscreen  2 x  4 x  2", bounds: { min: [-40, -4, -30], max: [40, 48, 10] } },
  "4176": { title: "Windscreen  2 x  6 x  2", bounds: { min: [-60, -4, -30], max: [60, 48, 10] } },
  "62360": { title: "Windscreen  3 x  6 x  1 Curved", bounds: { min: [-60, 0, -49.8], max: [60, 24, 10] } },
  // Boat hulls
  "2551": {
    title: "Boat  5 x 14 x  2 with Front Side Bar Holders",
    bounds: { min: [-50, -44, -160], max: [50, 16, 116] },
  },
  "2621": { title: "Boat Bow Plate 10 x  9", bounds: { min: [-100, -4, -90], max: [100, 8, 90] } },
  "2622": { title: "Boat Base  8 x 10", bounds: { min: [-100, -4, -80], max: [100, 24, 80] } },
  // Aircraft rotors, propellers & fins
  "2479": { title: "Propeller  4 Blade  5 Diameter", bounds: { min: [-50, -4, -50], max: [50, 24, 50] } },
  "6041": {
    title: "Propeller  3 Blade  3.5 Diameter with Axlehole",
    bounds: { min: [-32.2, -34, -12], max: [32.2, 23.4, 12] },
  },
  "3462": { title: "Plate  2 x  3 with Rotor Holder", bounds: { min: [-30, -20, -20], max: [30, 8, 20] } },
  "44661": { title: "Tail  2 x  3 x  2 Fin", bounds: { min: [-20, -40, -10], max: [20, 8, 48] } },
  // Plates, bricks, tiles, slopes & details
  "3001": { title: "Brick  2 x  4", bounds: { min: [-40, -4, -20], max: [40, 24, 20] } },
  "3004": { title: "Brick  1 x  2", bounds: { min: [-20, -4, -10], max: [20, 24, 10] } },
  "3005": { title: "Brick  1 x  1", bounds: { min: [-10, -4, -10], max: [10, 24, 10] } },
  "3008": { title: "Brick  1 x  8", bounds: { min: [-80, -4, -10], max: [80, 24, 10] } },
  "3009": { title: "Brick  1 x  6", bounds: { min: [-60, -4, -10], max: [60, 24, 10] } },
  "3010": { title: "Brick  1 x  4", bounds: { min: [-40, -4, -10], max: [40, 24, 10] } },
  "2456": { title: "Brick  2 x  6", bounds: { min: [-60, -4, -20], max: [60, 24, 20] } },
  "3020": { title: "Plate  2 x  4", bounds: { min: [-40, -4, -20], max: [40, 8, 20] } },
  "3022": { title: "Plate  2 x  2", bounds: { min: [-20, -4, -20], max: [20, 8, 20] } },
  "3023b": { title: "Plate  1 x  2", bounds: { min: [-20, -4, -10], max: [20, 8, 10] } },
  "3024": { title: "Plate  1 x  1", bounds: { min: [-10, -4, -10], max: [10, 8, 10] } },
  "3031": { title: "Plate  4 x  4", bounds: { min: [-40, -4, -40], max: [40, 8, 40] } },
  "3032": { title: "Plate  4 x  6", bounds: { min: [-60, -4, -40], max: [60, 8, 40] } },
  "3035": { title: "Plate  4 x  8", bounds: { min: [-80, -4, -40], max: [80, 8, 40] } },
  "3036": { title: "Plate  6 x  8", bounds: { min: [-80, -4, -60], max: [80, 8, 60] } },
  "3460": { title: "Plate  1 x  8", bounds: { min: [-80, -4, -10], max: [80, 8, 10] } },
  "3623": { title: "Plate  1 x  3", bounds: { min: [-30, -4, -10], max: [30, 8, 10] } },
  "3666": { title: "Plate  1 x  6", bounds: { min: [-60, -4, -10], max: [60, 8, 10] } },
  "3710": { title: "Plate  1 x  4", bounds: { min: [-40, -4, -10], max: [40, 8, 10] } },
  "3795": { title: "Plate  2 x  6", bounds: { min: [-60, -4, -20], max: [60, 8, 20] } },
  "3832": { title: "Plate  2 x 10", bounds: { min: [-100, -4, -20], max: [100, 8, 20] } },
  "2412b": { title: "Tile  1 x  2 Grille with Groove", bounds: { min: [-20, 0, -10], max: [20, 8, 10] } },
  "2431": { title: "Tile  1 x  4 with Groove", bounds: { min: [-40, 0, -10], max: [40, 8, 10] } },
  "3069b": { title: "Tile  1 x  2 with Groove", bounds: { min: [-20, 0, -10], max: [20, 8, 10] } },
  "3070b": { title: "Tile  1 x  1 with Groove", bounds: { min: [-10, 0, -10], max: [10, 8, 10] } },
  "6636": { title: "Tile  1 x  6", bounds: { min: [-60, 0, -10], max: [60, 8, 10] } },
  "87079": { title: "Tile  2 x  4", bounds: { min: [-40, 0, -20], max: [40, 8, 20] } },
  "6141": { title: "Plate  1 x  1 Round", bounds: { min: [-10, -4, -10], max: [10, 8, 10] } },
  "3062b": { title: "Brick  1 x  1 Round with Hollow Stud", bounds: { min: [-10, -4, -10], max: [10, 24, 10] } },
  "4589": { title: "Cone  1 x  1", bounds: { min: [-10, -4, -10], max: [10, 24, 10] } },
  "3037": { title: "Slope Brick 45  2 x  4", bounds: { min: [-40, -4, -30], max: [40, 24, 10] } },
  "3039": { title: "Slope Brick 45  2 x  2", bounds: { min: [-20, -4, -30], max: [20, 24, 10] } },
  "3298": { title: "Slope Brick 33  3 x  2", bounds: { min: [-20, -4, -50], max: [20, 24, 10] } },
  "30374": { title: "Bar  4L Lightsaber Blade", bounds: { min: [-4, 0, -4], max: [4, 80, 4] } },
};

const lookupMeta = (ldraw: string): PartMetadata | undefined => PART_META[ldraw];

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

describe("Brickleton City vehicle roster", () => {
  it("defines 10 unique vehicles: 5 cars, 3 boats, 2 aircraft", () => {
    expect(BRICKLETON_VEHICLES).toHaveLength(10);
    expect(new Set(BRICKLETON_VEHICLES.map((v) => v.id)).size).toBe(10);
    expect(BRICKLETON_VEHICLES.filter((v) => v.tag === "vehicle")).toHaveLength(5);
    expect(BRICKLETON_VEHICLES.filter((v) => v.tag === "boat")).toHaveLength(3);
    expect(BRICKLETON_VEHICLES.filter((v) => v.tag === "aircraft")).toHaveLength(2);

    // Brickleton's fire-response system recognizes fire engines via /\bfire\b/i on build.name.
    const fireEngine = BRICKLETON_VEHICLES.find((v) => v.id === "brickleton-fire");
    expect(fireEngine).toBeDefined();
    expect(fireEngine?.tag).toBe("vehicle");
    expect(/\bfire\b/i.test(fireEngine?.name ?? "")).toBe(true);
  });

  for (const spec of BRICKLETON_VEHICLES) {
    describe(`${spec.id} (${spec.tag})`, () => {
      it("parses cleanly via importLDrawText, validates, grounds at y=0, and faces -X forward", () => {
        const filePath = blueprintPath(spec);
        expect(existsSync(filePath)).toBe(true);

        const text = readFileSync(filePath, "utf8");
        const raw = importLDrawText(
          text,
          { id: spec.id, name: spec.name, tags: ["moc", "custom", `type:${spec.tag}`] },
          spec.file,
        );
        expect(raw.parts.length).toBeGreaterThan(10);

        // Every referenced part must be in our verified official LDraw part list.
        for (const part of raw.parts) {
          expect(PART_META[part.ldraw], `unlisted part ${part.ldraw} in ${spec.id}`).toBeDefined();
        }

        const norm = normaliseAssembly(raw, (id) => lookupMeta(id)?.bounds);
        expect(norm.bounds.max[1]).toBe(0);
        expect(norm.bounds.min[1]).toBeLessThan(0);
        expect((norm.bounds.min[0] + norm.bounds.max[0]) / 2).toBeCloseTo(0, 3);
        expect((norm.bounds.min[2] + norm.bounds.max[2]) / 2).toBeCloseTo(0, 3);

        const validated = parseAssembly(norm.assembly);
        expect(validated.ok).toBe(true);

        const rig = inferPlayMetadata(norm.assembly, spec.tag, lookupMeta);
        expect(rig).toBeDefined();
        // Forward orientation must match Brickleton's -X forward convention (never sideways or backwards).
        expect(rig?.forward).toEqual([-1, 0, 0]);

        if (spec.tag === "vehicle") {
          expect(rig?.canFly).toBe(false);
          expect(rig?.movers).toHaveLength(spec.expectedWheels ?? 4);
          for (const mover of rig?.movers ?? []) {
            expect(mover.kind).toBe("wheel");
            expect(mover.axis).toEqual([0, 0, 1]);
            expect(mover.parts.length).toBe(2); // Rim + tyre grouped into one rolling wheel
            expect(mover.radius).toBeGreaterThan(10);
          }

          // Steering wheel 3829c01 must be present and rotated to face -X for driver-seat camera V.
          const steering = norm.assembly.parts.find((p) => p.ldraw === "3829c01");
          expect(steering).toBeDefined();
          expect(steering?.transform.slice(3)).toEqual([0, 0, 1, 0, 1, 0, -1, 0, 0]);
        }

        if (spec.tag === "boat") {
          expect(rig?.canFly).toBe(false);
          expect(rig?.hullBounds).toBeDefined();
          expect(rig?.hullBounds?.widthStuds).toBeGreaterThanOrEqual(4);
          expect(rig?.hullBounds?.lengthStuds).toBeGreaterThanOrEqual(10);
          expect(rig?.hullBounds?.draftLdu).toBeGreaterThan(0);
        }

        if (spec.tag === "aircraft") {
          expect(rig?.canFly).toBe(true);
          const rotors = (rig?.movers ?? []).filter((m) => m.kind === "propeller");
          expect(rotors).toHaveLength(spec.expectedRotors ?? 1);
          if (spec.id === "brickleton-chopper") {
            // Helicopter main rotor spins horizontally around -Y.
            expect(rotors[0]?.axis).toEqual([0, -1, 0]);
          } else if (spec.id === "brickleton-seaplane") {
            // Seaplane nose propeller spins around forward -X axis.
            expect(rotors[0]?.axis).toEqual([-1, 0, 0]);
          }
        }
      });
    });
  }

  it("rejects unknown vehicle ids in importAllBrickletonVehicles", () => {
    const dir = makeTempDir("brickleton-island-unknown-");
    expect(() => importAllBrickletonVehicles({ dataDir: dir, only: ["nonexistent-car"], skipBake: true })).toThrow(
      /Unknown Brickleton vehicle id/,
    );
  });
});

describeWithLocalData("Brickleton City vehicles end-to-end bake with complete.zip", ["ldraw/complete.zip"], () => {
  it("compiles all official LDraw parts and bakes all 10 vehicles with zero missing parts", () => {
    const tempData = makeTempDir("brickleton-island-bake-");
    mkdirSync(join(tempData, "ldraw"), { recursive: true });
    copyFileSync(join(dataRoot, "ldraw/complete.zip"), join(tempData, "ldraw/complete.zip"));

    const results = importAllBrickletonVehicles({
      dataDir: tempData,
      importedAt: "2026-12-10T12:00:00.000Z",
      log: () => {},
    });

    expect(results).toHaveLength(10);
    for (const { spec, result } of results) {
      expect(result.missingParts, `${spec.id} had missing parts`).toEqual([]);
      expect(result.bounds.max[1]).toBe(0);
      expect(result.rig?.forward).toEqual([-1, 0, 0]);
      expect(existsSync(join(tempData, "assemblies/moc", `${spec.id}.json`))).toBe(true);
      expect(existsSync(join(tempData, "bake/moc", `${spec.id}.bkbm`))).toBe(true);
      expect(existsSync(join(tempData, "bake/moc", `${spec.id}.rig.json`))).toBe(true);
    }
  }, 120_000);
});
