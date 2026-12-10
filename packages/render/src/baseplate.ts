import {
  BoxGeometry,
  CylinderGeometry,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  type Object3D,
} from "three";

// World units are studs: 1 unit = 20 LDU = 8 mm.
const PLATE_HEIGHT = 0.4;
const STUD_RADIUS = 0.3;
const STUD_HEIGHT = 0.2;

/** A flat baseplate of `size` by `size` studs, top surface at y = 0, centred on the origin. */
export function createBaseplate(size: number, color = 0x237841): Object3D {
  const material = new MeshStandardMaterial({ color, roughness: 0.35 });

  const plate = new Mesh(new BoxGeometry(size, PLATE_HEIGHT, size), material);
  plate.position.y = -PLATE_HEIGHT / 2;
  plate.receiveShadow = true;

  const studs = new InstancedMesh(
    new CylinderGeometry(STUD_RADIUS, STUD_RADIUS, STUD_HEIGHT, 16),
    material,
    size * size,
  );
  const matrix = new Matrix4();
  const offset = (size - 1) / 2;
  for (let x = 0; x < size; x++) {
    for (let z = 0; z < size; z++) {
      studs.setMatrixAt(x * size + z, matrix.makeTranslation(x - offset, STUD_HEIGHT / 2, z - offset));
    }
  }
  studs.castShadow = true;
  studs.receiveShadow = true;
  plate.add(studs);
  studs.position.y = PLATE_HEIGHT / 2;
  return plate;
}
