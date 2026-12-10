import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { decodeBakedModel } from "@brickleton/bake";
import { importLDrawText, parseAssembly } from "@brickleton/core";
import { afterEach, describe, expect, it } from "vitest";
import { dataRoot, describeWithLocalData } from "../../../tests/helpers/local-data.ts";
import {
  type AttributionFile,
  importLDrawMoc,
  inferPlayMetadata,
  normaliseAssembly,
  type PartBounds,
  type PartMetadata,
  readAttributionFile,
  upsertAttribution,
} from "../src/index.ts";

const fixturesDir = resolve(import.meta.dirname, "fixtures");
const miniKioskPath = join(fixturesDir, "mini-kiosk.ldr");
const miniBuggyPath = join(fixturesDir, "mini-buggy.mpd");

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

/** Writes a minimal valid box LDraw .dat part (unit-test synthetic geometry). */
function boxDat(
  title: string,
  minX: number,
  minY: number,
  minZ: number,
  maxX: number,
  maxY: number,
  maxZ: number,
): string {
  return [
    `0 ${title}`,
    "0 !LDRAW_ORG Part UPDATE 2024-01",
    "0 !LICENSE Redistributable under CCAL version 2.0 : see CAreadme.txt",
    "0 BFC CERTIFY CCW",
    // Top (minY)
    `4 16 ${minX} ${minY} ${minZ} ${maxX} ${minY} ${minZ} ${maxX} ${minY} ${maxZ} ${minX} ${minY} ${maxZ}`,
    // Bottom (maxY)
    `4 16 ${minX} ${maxY} ${maxZ} ${maxX} ${maxY} ${maxZ} ${maxX} ${maxY} ${minZ} ${minX} ${maxY} ${minZ}`,
    // Front (maxZ)
    `4 16 ${minX} ${minY} ${maxZ} ${maxX} ${minY} ${maxZ} ${maxX} ${maxY} ${maxZ} ${minX} ${maxY} ${maxZ}`,
    // Back (minZ)
    `4 16 ${maxX} ${minY} ${minZ} ${minX} ${minY} ${minZ} ${minX} ${maxY} ${minZ} ${maxX} ${maxY} ${minZ}`,
    // Left (minX)
    `4 16 ${minX} ${minY} ${minZ} ${minX} ${minY} ${maxZ} ${minX} ${maxY} ${maxZ} ${minX} ${maxY} ${minZ}`,
    // Right (maxX)
    `4 16 ${maxX} ${minY} ${maxZ} ${maxX} ${minY} ${minZ} ${maxX} ${maxY} ${minZ} ${maxX} ${maxY} ${maxZ}`,
  ].join("\n");
}

function writeSyntheticLibrary(dataDir: string): void {
  const ldrawDir = join(dataDir, "ldraw/ldraw");
  const partsDir = join(ldrawDir, "parts");
  mkdirSync(partsDir, { recursive: true });
  writeFileSync(
    join(ldrawDir, "LDConfig.ldr"),
    [
      "0 !LDRAW_ORG Configuration UPDATE 2024-01",
      "0 !COLOUR Black CODE 0 VALUE #1B2A34 EDGE #808080",
      "0 !COLOUR Blue CODE 1 VALUE #1E5AA8 EDGE #333333",
      "0 !COLOUR Red CODE 4 VALUE #B40000 EDGE #333333",
      "0 !COLOUR White CODE 15 VALUE #F4F4F4 EDGE #333333",
    ].join("\n"),
  );
  // Plate 2 x 4: 80 x 8 x 40 LDU
  writeFileSync(join(partsDir, "3020.dat"), boxDat("Plate  2 x  4", -40, 0, -20, 40, 8, 20));
  // Brick 1 x 2: 40 x 24 x 20 LDU
  writeFileSync(join(partsDir, "3004.dat"), boxDat("Brick  1 x  2", -20, 0, -10, 20, 24, 10));
  // Synthetic wheel: 20 x 20 x 12 LDU
  writeFileSync(join(partsDir, "wheel.dat"), boxDat("Wheel 18 x 12", -10, -10, -6, 10, 10, 6));
}

describe("normaliseAssembly", () => {
  it("grounds lowest point at y = 0 (LDraw -Y up) and centres horizontal footprint", () => {
    const text = readFileSync(miniKioskPath, "utf8");
    const raw = importLDrawText(text, { id: "mini-kiosk", name: "Mini Kiosk", tags: ["moc", "type:building"] });
    const boundsMap: Record<string, PartBounds> = {
      "3020": { min: [-40, 0, -20], max: [40, 8, 20] },
      "3004": { min: [-20, 0, -10], max: [20, 24, 10] },
    };

    const result = normaliseAssembly(raw, (id) => boundsMap[id]);

    expect(result.bounds.max[1]).toBe(0);
    expect(result.bounds.min[1]).toBeLessThan(0);
    expect((result.bounds.min[0] + result.bounds.max[0]) / 2).toBe(0);
    expect((result.bounds.min[2] + result.bounds.max[2]) / 2).toBe(0);
    expect(result.footprintStuds).toEqual({ width: 4, depth: 2 });

    const validated = parseAssembly(result.assembly);
    expect(validated.ok).toBe(true);
  });

  it("handles fallback normalisation when no part mesh bounds are provided", () => {
    const text = readFileSync(miniKioskPath, "utf8");
    const raw = importLDrawText(text, { id: "mini-kiosk", name: "Mini Kiosk" });
    const result = normaliseAssembly(raw);

    expect(result.bounds.max[1]).toBe(0);
    expect((result.bounds.min[0] + result.bounds.max[0]) / 2).toBe(0);
    expect((result.bounds.min[2] + result.bounds.max[2]) / 2).toBe(0);
  });
});

describe("inferPlayMetadata", () => {
  it("returns undefined for buildings", () => {
    const raw = importLDrawText(readFileSync(miniKioskPath, "utf8"), { id: "kiosk", name: "Kiosk" });
    expect(inferPlayMetadata(raw, "building", () => undefined)).toBeUndefined();
  });

  it("infers rolling wheel movers for vehicles and groups co-located tyre + wheel parts", () => {
    const ldr = [
      "0 Mini Car",
      "1 4 0 -12 0 1 0 0 0 1 0 0 0 1 3020.dat",
      "1 0 -30 -10 -20 1 0 0 0 1 0 0 0 1 wheel.dat",
      "1 0 -30 -10 -20 1 0 0 0 1 0 0 0 1 tyre.dat",
      "1 0 30 -10 -20 1 0 0 0 1 0 0 0 1 wheel.dat",
      "1 0 -30 -10 20 1 0 0 0 1 0 0 0 1 wheel.dat",
      "1 0 30 -10 20 1 0 0 0 1 0 0 0 1 wheel.dat",
    ].join("\n");
    const assembly = normaliseAssembly(importLDrawText(ldr, { id: "car", name: "Car" })).assembly;
    const meta: Record<string, PartMetadata> = {
      "3020": { title: "Plate  2 x  4", bounds: { min: [-40, 0, -20], max: [40, 8, 20] } },
      wheel: { title: "Wheel 18 x 12", bounds: { min: [-10, -10, -6], max: [10, 10, 6] } },
      tyre: { title: "Tyre 18 x 12", bounds: { min: [-12, -12, -6], max: [12, 12, 6] } },
    };

    const rig = inferPlayMetadata(assembly, "vehicle", (id) => meta[id]);
    expect(rig).toBeDefined();
    expect(rig?.canFly).toBe(false);
    expect(rig?.forward).toEqual([-1, 0, 0]);
    expect(rig?.movers).toHaveLength(4);
    expect(rig?.movers.every((m) => m.kind === "wheel")).toBe(true);
    // The front-left wheel + tyre pair should be grouped into a single mover with 2 parts.
    expect(rig?.movers.some((m) => m.parts.length === 2 && m.radius === 12)).toBe(true);
  });

  it("infers rotor movers and canFly for aircraft", () => {
    const ldr = [
      "0 Mini Heli",
      "1 1 0 -16 0 1 0 0 0 1 0 0 0 1 3020.dat",
      "1 0 0 -40 0 1 0 0 0 1 0 0 0 1 rotor.dat",
    ].join("\n");
    const assembly = normaliseAssembly(importLDrawText(ldr, { id: "heli", name: "Heli" })).assembly;
    const meta: Record<string, PartMetadata> = {
      "3020": { title: "Plate  2 x  4", bounds: { min: [-40, 0, -20], max: [40, 8, 20] } },
      rotor: { title: "Helicopter Rotor Blade", bounds: { min: [-60, -2, -60], max: [60, 2, 60] } },
    };

    const rig = inferPlayMetadata(assembly, "aircraft", (id) => meta[id]);
    expect(rig).toBeDefined();
    expect(rig?.canFly).toBe(true);
    expect(rig?.movers).toHaveLength(1);
    expect(rig?.movers[0]?.kind).toBe("propeller");
    expect(rig?.movers[0]?.axis).toEqual([0, -1, 0]);
  });

  it("infers hullBounds for boats", () => {
    const ldr = ["0 Mini Boat", "1 15 0 -16 0 1 0 0 0 1 0 0 0 1 hull.dat"].join("\n");
    const assembly = normaliseAssembly(importLDrawText(ldr, { id: "boat", name: "Boat" })).assembly;
    const meta: Record<string, PartMetadata> = {
      hull: { title: "Boat Hull 8 x 16", bounds: { min: [-80, -24, -40], max: [80, 0, 40] } },
    };

    const rig = inferPlayMetadata(assembly, "boat", (id) => meta[id]);
    expect(rig).toBeDefined();
    expect(rig?.canFly).toBe(false);
    expect(rig?.hullBounds).toEqual({
      min: [-80, -24, -40],
      max: [80, 0, 40],
      widthStuds: 4,
      lengthStuds: 8,
      draftLdu: 24,
    });
  });
});

describe("upsertAttribution", () => {
  it("appends, sorts, and updates entries idempotently", () => {
    const dir = makeTempDir("brickleton-attr-");
    const file = join(dir, "ATTRIBUTION.json");

    upsertAttribution(file, {
      id: "zeta-car",
      name: "Zeta Car",
      tag: "vehicle",
      author: "Alice",
      license: "CC-BY-4.0",
      source: "https://example.com/zeta.ldr",
      importedAt: "2026-12-10T00:00:00.000Z",
      sha256: "aaa",
    });
    upsertAttribution(file, {
      id: "alpha-boat",
      name: "Alpha Boat",
      tag: "boat",
      author: "Bob",
      license: "CC0-1.0",
      importedAt: "2026-12-10T00:00:00.000Z",
      sha256: "bbb",
    });
    // Update zeta-car in place
    upsertAttribution(file, {
      id: "zeta-car",
      name: "Zeta Car v2",
      tag: "vehicle",
      author: "Alice",
      license: "CC-BY-4.0",
      source: "https://example.com/zeta-v2.ldr",
      importedAt: "2026-12-10T01:00:00.000Z",
      sha256: "ccc",
    });

    const data: AttributionFile = readAttributionFile(file);
    expect(data.entries).toHaveLength(2);
    expect(data.entries[0]?.id).toBe("alpha-boat");
    expect(data.entries[1]?.id).toBe("zeta-car");
    expect(data.entries[1]?.name).toBe("Zeta Car v2");
    expect(data.entries[1]?.sha256).toBe("ccc");
  });
});

describe("importLDrawMoc end-to-end", () => {
  it("imports an .ldr fixture, compiles parts, bakes meshes, and writes attribution", () => {
    const dataDir = makeTempDir("brickleton-import-e2e-");
    writeSyntheticLibrary(dataDir);
    const logs: string[] = [];

    const res = importLDrawMoc({
      inputPath: miniKioskPath,
      id: "mini-kiosk",
      name: "Mini Kiosk",
      tag: "building",
      author: "Brickleton Tests",
      license: "CC-BY-4.0",
      source: "https://example.com/mini-kiosk.ldr",
      dataDir,
      importedAt: "2026-12-10T12:00:00.000Z",
      log: (line) => logs.push(line),
    });

    expect(res.compiledParts).toEqual(["3004", "3020"]);
    expect(res.missingParts).toEqual([]);
    expect(res.bounds.max[1]).toBe(0);
    expect(existsSync(res.assemblyPath)).toBe(true);
    expect(res.assemblyPath).toBe(join(dataDir, "assemblies/moc/mini-kiosk.json"));

    const savedAssembly = parseAssembly(JSON.parse(readFileSync(res.assemblyPath, "utf8")));
    expect(savedAssembly.ok).toBe(true);

    const bakedFile = join(dataDir, "bake/moc/mini-kiosk.bkbm");
    const fullFile = join(dataDir, "bake/moc/mini-kiosk.full.bkbm");
    expect(existsSync(bakedFile)).toBe(true);
    expect(existsSync(fullFile)).toBe(true);
    const bakedBuf = readFileSync(bakedFile);
    const decoded = decodeBakedModel(
      bakedBuf.buffer.slice(bakedBuf.byteOffset, bakedBuf.byteOffset + bakedBuf.byteLength),
    );
    expect(decoded.id).toBe("mini-kiosk");
    expect(decoded.partIds).toHaveLength(3);

    const manifest = JSON.parse(readFileSync(join(dataDir, "bake/moc/manifest.json"), "utf8")) as {
      set: string;
      models: { key: string; type: string }[];
    };
    expect(manifest.set).toBe("moc");
    expect(manifest.models).toHaveLength(1);
    expect(manifest.models[0]?.key).toBe("mini-kiosk");
    expect(manifest.models[0]?.type).toBe("building");

    const attr = readAttributionFile(res.attributionPath);
    expect(attr.entries).toHaveLength(1);
    expect(attr.entries[0]?.author).toBe("Brickleton Tests");
    expect(attr.entries[0]?.license).toBe("CC-BY-4.0");
  });

  it("imports an .mpd vehicle fixture with rig output and logs missing unofficial parts cleanly", () => {
    const dataDir = makeTempDir("brickleton-import-mpd-");
    writeSyntheticLibrary(dataDir);
    const dir = makeTempDir("brickleton-mpd-src-");
    // Add an unofficial missing part line to verify graceful logging instead of crashing.
    const mpdWithMissing = `${readFileSync(miniBuggyPath, "utf8").replace(
      "0 NOFILE\n0 FILE wheels.ldr",
      "1 15 60 -58 40 1 0 0 0 1 0 0 0 1 unofficial_spoiler_99999.dat\n0 NOFILE\n0 FILE wheels.ldr",
    )}`;
    const mpdPath = join(dir, "mini-buggy.mpd");
    writeFileSync(mpdPath, mpdWithMissing);
    const logs: string[] = [];

    const res = importLDrawMoc({
      inputPath: mpdPath,
      id: "mini-buggy",
      name: "Mini Buggy",
      tag: "vehicle",
      dataDir,
      log: (line) => logs.push(line),
    });

    expect(res.missingParts).toEqual(["unofficial_spoiler_99999"]);
    expect(res.warnings.some((w) => w.includes("unofficial_spoiler_99999"))).toBe(true);
    expect(res.rig).toBeDefined();
    expect(res.rig?.movers).toHaveLength(4);
    expect(existsSync(join(dataDir, "bake/moc/mini-buggy.rig.json"))).toBe(true);
    const bakedRig = JSON.parse(readFileSync(join(dataDir, "bake/moc/mini-buggy.rig.json"), "utf8")) as {
      canFly: boolean;
      movers: { kind: string; parts: number[] }[];
    };
    expect(bakedRig.canFly).toBe(false);
    expect(bakedRig.movers).toHaveLength(4);
    expect(bakedRig.movers.every((m) => m.kind === "wheel" && m.parts.length === 1)).toBe(true);
  });
});

describeWithLocalData("import-ldraw with local complete.zip", ["ldraw/complete.zip"], () => {
  it("compiles real LDraw parts from complete.zip and bakes the original fixture", () => {
    const tempData = makeTempDir("brickleton-real-ldraw-");
    mkdirSync(join(tempData, "ldraw"), { recursive: true });
    copyFileSync(join(dataRoot, "ldraw/complete.zip"), join(tempData, "ldraw/complete.zip"));

    const res = importLDrawMoc({
      inputPath: miniKioskPath,
      id: "real-kiosk",
      name: "Real Kiosk",
      tag: "building",
      dataDir: tempData,
      log: () => {},
    });

    expect(res.missingParts).toEqual([]);
    expect(res.compiledParts).toEqual(["3004", "3020"]);
    expect(existsSync(join(tempData, "bake/moc/real-kiosk.bkbm"))).toBe(true);
  }, 60_000);
});
