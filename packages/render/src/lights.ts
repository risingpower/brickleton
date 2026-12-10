import {
  AdditiveBlending,
  CanvasTexture,
  CircleGeometry,
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  type Object3D,
} from "three";
import { NIGHT } from "./baked.ts";

// Pools of lamplight on the ground in the evening: a soft warm disc under each street lamp,
// added to the ground's colour, as bright as it is night.

export interface LightPools {
  readonly root: Object3D;
  /** The lamps' places, world studs. */
  set(points: readonly { readonly x: number; readonly z: number }[]): void;
  /** Call each frame: the pools follow how much it is night. */
  update(): void;
}

function glowTexture(): CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 128;
  const context = canvas.getContext("2d");
  if (context !== null) {
    const g = context.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, "rgba(255,214,150,1)");
    g.addColorStop(0.45, "rgba(255,190,120,0.45)");
    g.addColorStop(1, "rgba(255,170,100,0)");
    context.fillStyle = g;
    context.fillRect(0, 0, 128, 128);
  }
  return new CanvasTexture(canvas);
}

export function createLightPools(capacity = 512): LightPools {
  const material = new MeshBasicMaterial({
    map: glowTexture(),
    transparent: true,
    blending: AdditiveBlending,
    depthWrite: false,
    opacity: 0,
  });
  const mesh = new InstancedMesh(new CircleGeometry(10, 24).rotateX(-Math.PI / 2), material, capacity);
  mesh.count = 0;
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;
  const m = new Matrix4();
  return {
    root: mesh,
    set(points) {
      const n = Math.min(points.length, capacity);
      for (let i = 0; i < n; i++) {
        const p = points[i];
        if (p !== undefined) mesh.setMatrixAt(i, m.makeTranslation(p.x, 0.12, p.z));
      }
      mesh.count = n;
      mesh.instanceMatrix.needsUpdate = true;
    },
    update() {
      material.opacity = NIGHT.value * 0.55;
      mesh.visible = NIGHT.value > 0.01;
    },
  };
}
