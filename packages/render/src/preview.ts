import {
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  Group,
  LineDashedMaterial,
  LineLoop,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
} from "three";

export interface FootprintPreview {
  /** Shows a footprint from (x, z) to (x + width, z + depth) in world studs: green if it fits, red if not, teal when selected. */
  show(x: number, z: number, width: number, depth: number, state: "fits" | "blocked" | "selected"): void;
  hide(): void;
  readonly root: Group;
}

// Green when it fits, red when blocked; blueprint-style dashed outline.
const FITS = new Color("#2fbf71");
const BLOCKED = new Color("#ff3b30");
const SELECTED = new Color("#0f7b6c");

export function createFootprintPreview(): FootprintPreview {
  const root = new Group();
  root.name = "footprint";
  const fill = new Mesh(
    new PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
    new MeshBasicMaterial({ color: FITS, transparent: true, opacity: 0.45, depthWrite: false }),
  );
  const outline = new LineLoop(
    new BufferGeometry().setAttribute(
      "position",
      new Float32BufferAttribute([-0.5, 0, -0.5, 0.5, 0, -0.5, 0.5, 0, 0.5, -0.5, 0, 0.5], 3),
    ),
    new LineDashedMaterial({ color: FITS, dashSize: 0.02, gapSize: 0.015 }),
  );
  outline.computeLineDistances();
  root.add(fill, outline);
  root.visible = false;
  root.renderOrder = 10;
  return {
    root,
    show(x, z, width, depth, state) {
      root.visible = true;
      root.position.set(x + width / 2, 0.06, z + depth / 2);
      root.scale.set(width, 1, depth);
      const colour = state === "fits" ? FITS : state === "blocked" ? BLOCKED : SELECTED;
      (fill.material as MeshBasicMaterial).color.copy(colour);
      (fill.material as MeshBasicMaterial).opacity = state === "selected" ? 0.3 : 0.45;
      (outline.material as LineDashedMaterial).color.copy(colour);
    },
    hide() {
      root.visible = false;
    },
  };
}
