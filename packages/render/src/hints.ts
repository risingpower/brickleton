import { Color, Group, InstancedMesh, Matrix4, MeshBasicMaterial, PlaneGeometry, Quaternion, Vector3 } from "three";

// Where a build being placed would fit: soft outlines on the ground, so the player can see the
// spots before hunting for them.

export interface SpotHints {
  /** Outlines these lots (world studs: corner x, z, width along x, depth along z); none hides them. */
  show(lots: readonly { x: number; z: number; width: number; depth: number }[]): void;
  readonly root: Group;
}

const HINT = new Color("#2fbf71");
/** Outline width, studs. */
const EDGE = 0.5;

export function createSpotHints(): SpotHints {
  const root = new Group();
  root.name = "spot-hints";
  const plane = new PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const material = new MeshBasicMaterial({ color: HINT, transparent: true, opacity: 0.7, depthWrite: false });
  let mesh: InstancedMesh | undefined;
  return {
    root,
    show(lots) {
      if (mesh !== undefined) {
        root.remove(mesh);
        mesh.dispose();
        mesh = undefined;
      }
      if (lots.length === 0) return;
      mesh = new InstancedMesh(plane, material, lots.length * 4);
      mesh.renderOrder = 9;
      const m = new Matrix4();
      const q = new Quaternion();
      lots.forEach((l, i) => {
        const y = 0.05;
        const edges: [number, number, number, number][] = [
          [l.x + l.width / 2, l.z + EDGE / 2, l.width, EDGE],
          [l.x + l.width / 2, l.z + l.depth - EDGE / 2, l.width, EDGE],
          [l.x + EDGE / 2, l.z + l.depth / 2, EDGE, l.depth],
          [l.x + l.width - EDGE / 2, l.z + l.depth / 2, EDGE, l.depth],
        ];
        edges.forEach(([x, z, w, d], k) => {
          mesh?.setMatrixAt(i * 4 + k, m.compose(new Vector3(x, y, z), q, new Vector3(w, 1, d)));
        });
      });
      root.add(mesh);
    },
  };
}
