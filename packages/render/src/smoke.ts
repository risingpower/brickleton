import {
  Color,
  Euler,
  IcosahedronGeometry,
  InstancedMesh,
  Matrix4,
  MeshStandardMaterial,
  Quaternion,
  Vector3,
} from "three";

// Smoke over a building (the play sim's incident): soft grey puffs rising from its roof, growing and
// thinning as they go, drifting a little with the breeze. Lighter once the fire engine is there.

export interface SmokeSpot {
  /** The roof's middle, world studs. */
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** About the building's half width, studs: bigger buildings, bigger puffs. */
  readonly size: number;
  /** The fire engine is there: the smoke thins and whitens. */
  readonly calming: boolean;
}

export interface Smoke {
  readonly object: InstancedMesh;
  /** Where the smoke is now (undefined: none), and the time in seconds. */
  set(spot: SmokeSpot | undefined, time: number): void;
}

const PUFFS = 24;
const RISE = 28;

export function createSmoke(): Smoke {
  const material = new MeshStandardMaterial({
    color: 0xffffff,
    roughness: 1,
    metalness: 0,
    transparent: true,
    opacity: 0.8,
    depthWrite: false,
  });
  // Round, smooth puffs that overlap into a billowing cloud; each lit from within a little so it reads as soft,
  // and tinted per puff (instance colours), dark at the roof and paler as it rises.
  material.emissive.setRGB(0.04, 0.04, 0.045);
  const mesh = new InstancedMesh(new IcosahedronGeometry(1, 2), material, PUFFS);
  mesh.visible = false;
  mesh.frustumCulled = false;
  const m = new Matrix4();
  const q = new Quaternion();
  const p = new Vector3();
  const s = new Vector3();
  const dark = new Color(0x34363a);
  const light = new Color(0xd8dadc);
  const pale = new Color(0xeef0f2);
  const tint = new Color();
  const e = new Euler();
  return {
    object: mesh,
    set(spot, time) {
      mesh.visible = spot !== undefined;
      if (spot === undefined) return;
      material.opacity = spot.calming ? 0.45 : 0.75;
      const scale = Math.max(2, Math.min(6, spot.size * 0.35));
      for (let i = 0; i < PUFFS; i++) {
        // Each puff on its own phase of a four-second climb.
        const phase = (time * 0.25 + i / PUFFS) % 1;
        const wobble = i * 2.399;
        p.set(
          spot.x + Math.sin(wobble) * scale * 0.5 + phase * phase * RISE * 0.35,
          spot.y + phase * RISE,
          spot.z + Math.cos(wobble) * scale * 0.5 + Math.sin(time * 0.7 + i) * phase * 2,
        );
        // Grows as it rises, and shrinks away at the top.
        const r = scale * (0.5 + phase * 1.3) * Math.min(1, (1 - phase) * 4);
        // A little squashed and turned, each its own way, so the puffs don't line up like balls.
        s.set(Math.max(0.01, r * 1.15), Math.max(0.01, r * 0.85), Math.max(0.01, r));
        q.setFromEuler(e.set(0, wobble, Math.sin(wobble) * 0.4));
        m.compose(p, q, s);
        mesh.setMatrixAt(i, m);
        tint.copy(spot.calming ? light : dark).lerp(pale, spot.calming ? phase * 0.6 : phase * 0.55);
        mesh.setColorAt(i, tint);
      }
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    },
  };
}
