import { Mesh } from "three";
import { type BakedMeshData, bakedGeometry, brickMaterials, LDU_PER_STUD } from "./baked.ts";
import type { Viewport } from "./viewport.ts";

/**
 * One model alone, framed by a fixed three-quarter camera that depends only on its bounds, so
 * every version of the model is seen exactly the same way. One part is highlighted by index.
 */
export function showModel(
  viewport: Viewport,
  data: BakedMeshData,
  bounds: { readonly min: readonly number[]; readonly max: readonly number[] },
  highlightPart: number,
): void {
  const [x0 = 0, y0 = 0, z0 = 0] = bounds.min;
  const [x1 = 0, y1 = 0, z1 = 0] = bounds.max;
  const materials = brickMaterials();
  materials.highlight(highlightPart);
  const mesh = new Mesh(bakedGeometry(data), materials.materials);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  // Centre the footprint on the origin and stand the model on y = 0.
  mesh.position.set(-(x0 + x1) / 2 / LDU_PER_STUD, y1 / LDU_PER_STUD, (z0 + z1) / 2 / LDU_PER_STUD);
  viewport.add(mesh);

  const radius = Math.hypot(x1 - x0, y1 - y0, z1 - z0) / 2 / LDU_PER_STUD;
  const height = (y1 - y0) / LDU_PER_STUD;
  const fov = (viewport.camera.fov * Math.PI) / 180;
  const distance = (radius / Math.sin(fov / 2)) * 1.05;
  const azimuth = (35 * Math.PI) / 180;
  const elevation = (28 * Math.PI) / 180;
  viewport.setView({
    name: "model",
    position: [
      distance * Math.cos(elevation) * Math.sin(azimuth),
      height / 2 + distance * Math.sin(elevation),
      distance * Math.cos(elevation) * Math.cos(azimuth),
    ],
    target: [0, height / 2, 0],
  });
  const shadow = viewport.sun.shadow.camera;
  const reach = radius * 2.5;
  Object.assign(shadow, { left: -reach, right: reach, top: reach, bottom: -reach, near: 1, far: reach * 6 });
  viewport.sun.position.normalize().multiplyScalar(reach * 3);
  shadow.updateProjectionMatrix();
}
