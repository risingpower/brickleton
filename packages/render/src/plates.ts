import type { PlateKind } from "@brickleton/core/read";
import {
  BoxGeometry,
  Color,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshPhysicalMaterial,
  type Object3D,
  PlaneGeometry,
  Vector2,
} from "three";
import { studBox, studNormalMap } from "./ground.ts";

// The game's ground: one baseplate per cell of core's town grid. Grass plates are studded green,
// road plates dark grey with lane marks joining whichever neighbours are roads too (so straights,
// corners and junctions draw themselves), water plates glossy blue. Studs are a normal map.

/** Studs along each side of a plate (core's PLATE). */
const SIZE = 32;
/** Baseplates are thin: about a third of a plate. */
const THICKNESS = 0.16;

export interface PlateGround {
  readonly root: Object3D;
  /** Redraws the ground for a grid `width` plates across, `kinds` row-major (z, then x). */
  set(width: number, depth: number, kinds: readonly PlateKind[]): void;
  /** The world position of the town's corner (stud 0, 0): the grid is centred on the origin. */
  origin(): { x: number; z: number };
  /** Day (0) to night (1): the table the town stands on darkens with the sky. */
  setNight(night: number): void;
}

function plastic(colour: string, roughness = 0.32): MeshPhysicalMaterial {
  return new MeshPhysicalMaterial({
    color: new Color(colour),
    roughness,
    metalness: 0,
    clearcoat: 0.25,
    clearcoatRoughness: 0.3,
  });
}

export function createPlateGround(): PlateGround {
  const root = new Group();
  root.name = "ground";
  const studs = studNormalMap(8, 64);
  const grassMaterial = plastic("#3f8f3b");
  const map = studs.clone();
  map.repeat.set(1 / 8, 1 / 8);
  grassMaterial.normalMap = map;
  grassMaterial.normalScale = new Vector2(1, 1);
  const roadMaterial = plastic("#5b5f63", 0.5);
  const waterMaterial = new MeshPhysicalMaterial({
    color: new Color("#1f5fb5"),
    roughness: 0.06,
    metalness: 0,
    clearcoat: 1,
    transparent: true,
    opacity: 0.93,
  });
  const markMaterial = plastic("#f2f3f2");
  const plate = studBox(SIZE, THICKNESS, SIZE);
  const mark = new BoxGeometry(0.6, 0.08, 3);
  // Beyond the town: a wide, quiet table top for it to sit on, so it never floats in the sky.
  const tableMaterial = new MeshPhysicalMaterial({ color: new Color("#d9dcd3"), roughness: 0.85, metalness: 0 });
  const table = new Mesh(new PlaneGeometry(1, 1).rotateX(-Math.PI / 2), tableMaterial);
  table.position.y = -THICKNESS - 0.3;
  table.receiveShadow = true;
  root.add(table);
  let meshes: InstancedMesh[] = [];
  let corner = { x: 0, z: 0 };

  return {
    root,
    origin: () => corner,
    setNight(night) {
      tableMaterial.color.set("#d9dcd3").lerp(new Color("#2a3142"), night);
    },
    set(width, depth, kinds) {
      for (const mesh of meshes) {
        root.remove(mesh);
        mesh.dispose();
      }
      corner = { x: (-width * SIZE) / 2, z: (-depth * SIZE) / 2 };
      table.scale.set(width * SIZE * 8, 1, depth * SIZE * 8);
      const kindAt = (px: number, pz: number): PlateKind | undefined =>
        px < 0 || pz < 0 || px >= width || pz >= depth ? undefined : kinds[pz * width + px];
      const centre = (px: number, pz: number): [number, number] => [
        corner.x + (px + 0.5) * SIZE,
        corner.z + (pz + 0.5) * SIZE,
      ];
      const m = new Matrix4();
      const byKind = (kind: PlateKind, material: MeshPhysicalMaterial, y: number): InstancedMesh => {
        const cells: [number, number][] = [];
        for (let pz = 0; pz < depth; pz++)
          for (let px = 0; px < width; px++) if (kindAt(px, pz) === kind) cells.push([px, pz]);
        const mesh = new InstancedMesh(plate, material, Math.max(1, cells.length));
        mesh.count = cells.length;
        cells.forEach(([px, pz], i) => {
          const [x, z] = centre(px, pz);
          mesh.setMatrixAt(i, m.makeTranslation(x, y, z));
        });
        mesh.receiveShadow = true;
        return mesh;
      };
      // Water sits a little lower than the plates around it.
      const grass = byKind("grass", grassMaterial, -THICKNESS / 2);
      const road = byKind("road", roadMaterial, -THICKNESS / 2);
      const water = byKind("water", waterMaterial, -THICKNESS / 2 - 0.12);

      // Lane marks: from each road plate's centre towards every neighbour that is also a road.
      const marks: Matrix4[] = [];
      for (let pz = 0; pz < depth; pz++) {
        for (let px = 0; px < width; px++) {
          if (kindAt(px, pz) !== "road") continue;
          const [cx, cz] = centre(px, pz);
          const ways: [number, number][] = [
            [1, 0],
            [-1, 0],
            [0, 1],
            [0, -1],
          ];
          for (const [dx, dz] of ways) {
            if (kindAt(px + dx, pz + dz) !== "road") continue;
            for (let d = 4; d < SIZE / 2; d += 6) {
              const t = new Matrix4().makeTranslation(cx + dx * (d + 1.5), 0.04, cz + dz * (d + 1.5));
              if (dx !== 0) t.multiply(new Matrix4().makeRotationY(Math.PI / 2));
              marks.push(t);
            }
          }
        }
      }
      const markMesh = new InstancedMesh(mark, markMaterial, Math.max(1, marks.length));
      markMesh.count = marks.length;
      marks.forEach((t, i) => {
        markMesh.setMatrixAt(i, t);
      });
      markMesh.receiveShadow = true;
      meshes = [grass, road, water, markMesh];
      for (const mesh of meshes) root.add(mesh);
    },
  };
}
