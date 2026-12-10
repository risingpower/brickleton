import type { BufferAttribute, Mesh, Object3D } from "three";
import { describe, expect, it } from "vitest";
import { WATER_DROP } from "../src/city-ground.ts";
import { createOcean, OCEAN_EXTENT, oceanFrameGeometry } from "../src/ocean.ts";
import { atmosphereAt, FOG_FAR, FOG_NEAR } from "../src/viewport.ts";

describe("ocean", () => {
  it("builds a 4-quad hollow frame at -WATER_DROP outside the city bounds with 8 triangles", () => {
    const corner = { x: -384, z: -256 };
    const width = 768;
    const depth = 512;
    const extent = 2000;
    const geo = oceanFrameGeometry(corner, width, depth, extent);
    const pos = geo.getAttribute("position") as BufferAttribute;
    const norm = geo.getAttribute("normal") as BufferAttribute;
    const idx = geo.getIndex();

    expect(pos.count).toBe(16);
    expect(idx?.count).toBe(24); // 8 triangles

    let minX = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let minZ = Number.POSITIVE_INFINITY;
    let maxZ = Number.NEGATIVE_INFINITY;

    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      expect(y).toBeCloseTo(-WATER_DROP);
      expect(norm.getX(i)).toBe(0);
      expect(norm.getY(i)).toBe(1);
      expect(norm.getZ(i)).toBe(0);
      // No vertex lies strictly inside the city bounds (zero overlap with city water tiles).
      const strictlyInside = x > corner.x && x < corner.x + width && z > corner.z && z < corner.z + depth;
      expect(strictlyInside).toBe(false);
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minZ = Math.min(minZ, z);
      maxZ = Math.max(maxZ, z);
    }

    expect(minX).toBe(corner.x - extent);
    expect(maxX).toBe(corner.x + width + extent);
    expect(minZ).toBe(corner.z - extent);
    expect(maxZ).toBe(corner.z + depth + extent);
    geo.dispose();
  });

  it("registers with viewport.withoutShading and updates bounds with a single mesh", () => {
    const unshaded: Object3D[] = [];
    const ocean = createOcean({
      viewport: {
        withoutShading(object) {
          unshaded.push(object);
        },
      },
    });
    expect(unshaded).toEqual([ocean.root]);
    expect(ocean.root.children).toHaveLength(1);
    const mesh = ocean.root.children[0] as Mesh;
    expect(mesh.receiveShadow).toBe(false);
    expect(mesh.castShadow).toBe(false);

    ocean.setBounds({ x: -100, z: -80 }, 200, 160);
    const pos = mesh.geometry.getAttribute("position") as BufferAttribute;
    expect(pos.count).toBe(16);
    expect(pos.getX(0)).toBe(-100 - OCEAN_EXTENT);

    ocean.setNight(0.5);
    ocean.setNight(1);
    ocean.dispose();
  });
});

describe("atmosphereAt", () => {
  it("matches fog colour to the sky horizon across day, golden-hour sunset, and night", () => {
    expect(FOG_NEAR).toBeGreaterThan(0);
    expect(FOG_FAR).toBeGreaterThan(FOG_NEAR);
    expect(FOG_FAR).toBeLessThan(2000);

    for (const n of [-0.5, 0, 0.25, 0.5, 0.75, 1, 1.5]) {
      const atmo = atmosphereAt(n);
      expect(atmo.fogColor).toBe(atmo.skyHorizon);
      expect(atmo.sunIntensity).toBeGreaterThan(0);
      expect(atmo.hemisphereIntensity).toBeGreaterThan(0);
    }

    const day = atmosphereAt(0);
    const sunset = atmosphereAt(0.5);
    const night = atmosphereAt(1);

    // Preserves existing day and night palettes at the endpoints.
    expect(day.skyTop).toBe("#9cc3dd");
    expect(day.skyHorizon).toBe("#e3eef3");
    expect(night.skyTop).toBe("#0b1530");
    expect(night.skyHorizon).toBe("#33405f");

    // Sunset (~0.5) is warmer than both day and night (higher red channel than blue on the horizon).
    const sunsetR = Number.parseInt(sunset.skyHorizon.slice(1, 3), 16);
    const sunsetB = Number.parseInt(sunset.skyHorizon.slice(5, 7), 16);
    expect(sunsetR).toBeGreaterThan(sunsetB);
    expect(sunset.sunIntensity).toBeGreaterThan(night.sunIntensity);
    expect(sunset.sunIntensity).toBeLessThan(day.sunIntensity);
  });
});
