import type { Point } from "@brickleton/core/read";
import { BufferAttribute, BufferGeometry, Group, Mesh, type Object3D } from "three";
import { createWaterMaterial, WATER_DROP } from "./city-ground.ts";
import type { Viewport } from "./viewport.ts";

// Infinite surrounding ocean: a single 4-quad hollow frame at -WATER_DROP outside the city bounds,
// extending past the camera far plane so coastal water tiles blend seamlessly into open sea and
// dissolve into the horizon fog with 1 draw call (8 triangles) and zero z-fighting with city tiles.

/** How far the ocean extends beyond every edge of the city, studs (well past camera.far = 2000). */
export const OCEAN_EXTENT = 2400;

export interface OceanOptions {
  /** How far the ocean extends beyond the city bounds, studs. Defaults to OCEAN_EXTENT. */
  readonly extent?: number;
  /** If provided, registers the ocean mesh with viewport.withoutShading() so GTAO ignores it. */
  readonly viewport?: Pick<Viewport, "withoutShading">;
}

export interface Ocean {
  readonly root: Object3D;
  /** Updates the hollow ocean frame to surround a city at `corner` of size `width` × `depth` studs. */
  setBounds(corner: Point, width: number, depth: number): void;
  /** Day (0) -> golden-hour sunset (0.5) -> evening/night (1) specular/reflection adjustment. */
  setNight(night: number): void;
  dispose(): void;
}

/**
 * Builds a single BufferGeometry of 4 non-overlapping quads (8 triangles) framing the rectangle
 * `[corner.x, corner.x + width] × [corner.z, corner.z + depth]` out to `extent` studs on all sides
 * at height `y` (default `-WATER_DROP`), facing +y.
 */
export function oceanFrameGeometry(
  corner: Point,
  width: number,
  depth: number,
  extent = OCEAN_EXTENT,
  y = -WATER_DROP,
): BufferGeometry {
  const x0 = corner.x;
  const x1 = corner.x + width;
  const z0 = corner.z;
  const z1 = corner.z + depth;
  const ox0 = x0 - extent;
  const ox1 = x1 + extent;
  const oz0 = z0 - extent;
  const oz1 = z1 + extent;

  const rects: readonly (readonly [number, number, number, number])[] = [
    // North strip
    [ox0, oz0, ox1, z0],
    // South strip
    [ox0, z1, ox1, oz1],
    // West strip
    [ox0, z0, x0, z1],
    // East strip
    [x1, z0, ox1, z1],
  ];

  const positions = new Float32Array(rects.length * 4 * 3);
  const normals = new Float32Array(rects.length * 4 * 3);
  const uvs = new Float32Array(rects.length * 4 * 2);
  const indices: number[] = [];

  rects.forEach(([ax, az, bx, bz], r) => {
    const vBase = r * 4;
    const pOff = vBase * 3;
    const uOff = vBase * 2;
    const verts: readonly (readonly [number, number])[] = [
      [ax, az],
      [ax, bz],
      [bx, bz],
      [bx, az],
    ];
    verts.forEach(([vx, vz], k) => {
      positions[pOff + k * 3] = vx;
      positions[pOff + k * 3 + 1] = y;
      positions[pOff + k * 3 + 2] = vz;
      normals[pOff + k * 3] = 0;
      normals[pOff + k * 3 + 1] = 1;
      normals[pOff + k * 3 + 2] = 0;
      uvs[uOff + k * 2] = vx;
      uvs[uOff + k * 2 + 1] = vz;
    });
    indices.push(vBase, vBase + 1, vBase + 2, vBase, vBase + 2, vBase + 3);
  });

  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new BufferAttribute(normals, 3));
  geometry.setAttribute("uv", new BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeBoundingSphere();
  return geometry;
}

export function createOcean(options: OceanOptions = {}): Ocean {
  const extent = options.extent ?? OCEAN_EXTENT;
  const root = new Group();
  root.name = "ocean";

  const material = createWaterMaterial();
  const mesh = new Mesh(oceanFrameGeometry({ x: 0, z: 0 }, 0, 0, extent), material);
  mesh.name = "ocean-plane";
  mesh.receiveShadow = false;
  mesh.castShadow = false;
  root.add(mesh);

  options.viewport?.withoutShading(root);

  return {
    root,
    setBounds(corner, width, depth) {
      mesh.geometry.dispose();
      mesh.geometry = oceanFrameGeometry(corner, width, depth, extent);
    },
    setNight(night) {
      const n = Math.min(1, Math.max(0, night));
      // Subtle golden-hour reflection lift near 0.5, calmer at night; albedo stays matched to city water.
      const sunset = 1 - Math.abs(n * 2 - 1);
      material.envMapIntensity = 0.25 + 0.08 * sunset - 0.07 * n;
    },
    dispose() {
      mesh.geometry.dispose();
      material.dispose();
    },
  };
}
