import {
  BoxGeometry,
  CanvasTexture,
  Color,
  InstancedMesh,
  LinearMipmapLinearFilter,
  Matrix4,
  MeshPhysicalMaterial,
  type Object3D,
  RepeatWrapping,
  type Texture,
  Vector2,
} from "three";

// The town ground in the look test's language: lots are green baseplates on a pavement kerb,
// separated by dark grey road tiles with white lane marks. Studs come from a normal map, so the
// ground is a handful of boxes however large the town is.

/** Heights in studs (a plate is 0.4). */
export const ROAD_TOP = 0;
export const KERB_TOP = 0.4;
export const LOT_TOP = 0.56;

/** Normal map of one stud per `cell` pixels: a raised disc of radius 0.3 stud with a soft edge. */
export function studNormalMap(studsAcross: number, cell: number): Texture {
  const size = studsAcross * cell;
  const height = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = ((x % cell) + 0.5) / cell - 0.5;
      const dy = ((y % cell) + 0.5) / cell - 0.5;
      const r = Math.hypot(dx, dy);
      // Flat top, a short rounded shoulder, then the plate.
      const edge = Math.min(1, Math.max(0, (0.3 - r) / 0.04));
      height[y * size + x] = edge * edge * (3 - 2 * edge);
    }
  }
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d");
  if (context === null) throw new Error("no 2D canvas");
  const image = context.createImageData(size, size);
  const at = (x: number, y: number): number => height[((y + size) % size) * size + ((x + size) % size)] ?? 0;
  const strength = 2.2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const nx = (at(x - 1, y) - at(x + 1, y)) * strength;
      const ny = (at(x, y - 1) - at(x, y + 1)) * strength;
      const length = Math.hypot(nx, ny, 1);
      const o = (y * size + x) * 4;
      image.data[o] = Math.round(((nx / length) * 0.5 + 0.5) * 255);
      image.data[o + 1] = Math.round(((ny / length) * 0.5 + 0.5) * 255);
      image.data[o + 2] = Math.round(((1 / length) * 0.5 + 0.5) * 255);
      image.data[o + 3] = 255;
    }
  }
  context.putImageData(image, 0, 0);
  const texture = new CanvasTexture(canvas);
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.anisotropy = 16;
  return texture;
}

/** A box whose top face's UVs run one unit per stud, so a stud texture lines up with the grid. */
export function studBox(width: number, height: number, depth: number): BoxGeometry {
  const box = new BoxGeometry(width, height, depth);
  const uv = box.getAttribute("uv");
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * width, uv.getY(i) * depth);
  return box;
}

export interface GroundLot {
  readonly x: number;
  readonly z: number;
}

/**
 * Ground for lots `lot` studs apart, each with a `road`-stud road around it. Returns the objects
 * to add; everything is instanced (four draw calls plus shadows).
 */
export function createGround(lots: readonly GroundLot[], lot: number, road: number): Object3D[] {
  const studs = studNormalMap(8, 64);
  const plastic = (colour: string, normal: boolean): MeshPhysicalMaterial => {
    const material = new MeshPhysicalMaterial({
      color: new Color(colour),
      roughness: 0.32,
      metalness: 0,
      clearcoat: 0.25,
      clearcoatRoughness: 0.3,
    });
    if (normal) {
      const map = studs.clone();
      map.repeat.set(1 / 8, 1 / 8);
      material.normalMap = map;
      material.normalScale = new Vector2(1, 1);
    }
    return material;
  };

  const xs = lots.map((l) => l.x);
  const zs = lots.map((l) => l.z);
  const minX = Math.min(...xs) - lot / 2;
  const maxX = Math.max(...xs) + lot / 2;
  const minZ = Math.min(...zs) - lot / 2;
  const maxZ = Math.max(...zs) + lot / 2;

  const m = new Matrix4();
  const instanced = (geometry: BoxGeometry, material: MeshPhysicalMaterial, places: [number, number, number][]) => {
    const mesh = new InstancedMesh(geometry, material, places.length);
    places.forEach(([x, y, z], i) => {
      mesh.setMatrixAt(i, m.makeTranslation(x, y, z));
    });
    mesh.receiveShadow = true;
    return mesh;
  };

  // Road surface: one slab under everything, with a margin of road around the town.
  const roadSlab = studBox(maxX - minX + road, 0.4, maxZ - minZ + road);
  const roads = instanced(roadSlab, plastic("#5b5f63", false), [
    [(minX + maxX) / 2, ROAD_TOP - 0.2, (minZ + maxZ) / 2],
  ]);

  // Kerbs (pavement) and baseplates on each lot.
  const inner = lot - road;
  const kerb = instanced(
    studBox(inner, KERB_TOP - ROAD_TOP, inner),
    plastic("#a3a8ad", true),
    lots.map((l) => [l.x, (KERB_TOP + ROAD_TOP) / 2, l.z]),
  );
  const plate = instanced(
    studBox(inner - 2, LOT_TOP - KERB_TOP, inner - 2),
    plastic("#3f8f3b", true),
    lots.map((l) => [l.x, (LOT_TOP + KERB_TOP) / 2, l.z]),
  );

  // Lane marks: 1x3 white tiles down the middle of every road, along both axes.
  const marks: [number, number, number][] = [];
  const columns = [...new Set(xs)].sort((a, b) => a - b);
  const rows = [...new Set(zs)].sort((a, b) => a - b);
  const roadXs = [columns[0] === undefined ? 0 : columns[0] - lot / 2, ...columns.map((x) => x + lot / 2)];
  const roadZs = [rows[0] === undefined ? 0 : rows[0] - lot / 2, ...rows.map((z) => z + lot / 2)];
  for (const x of roadXs) for (let z = minZ; z < maxZ; z += 6) marks.push([x, 0.08, z + 3]);
  const along = marks.length;
  for (const z of roadZs) for (let x = minX; x < maxX; x += 6) marks.push([x + 3, 0.08, z]);
  const mark = new BoxGeometry(0.6, 0.16, 3);
  const markMaterial = plastic("#f2f3f2", false);
  const markMesh = new InstancedMesh(mark, markMaterial, marks.length);
  marks.forEach(([x, y, z], i) => {
    m.makeTranslation(x, y, z);
    if (i >= along) m.multiply(new Matrix4().makeRotationY(Math.PI / 2));
    markMesh.setMatrixAt(i, m);
  });
  markMesh.receiveShadow = true;
  return [roads, kerb, plate, markMesh];
}
