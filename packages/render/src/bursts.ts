import {
  type BufferGeometry,
  Group,
  Matrix4,
  Mesh,
  MeshPhysicalMaterial,
  Quaternion,
  Vector3,
  type WebGLProgramParametersWithUniforms,
} from "three";
import { subMesh } from "./actors.ts";
import { bakedGeometry, glowAtNight, LDU_PER_STUD, linearColours } from "./baked.ts";
import type { TownModel } from "./town.ts";
import type { Viewport } from "./viewport.ts";

/**
 * Something knocked over, in pieces: which model, where it stands whole (its lot's middle, studs,
 * and its turn about the vertical as three.js turns it), and the knock (seconds since, seconds till
 * whole again, the way it was sent and how hard).
 */
export interface BurstPose {
  readonly id: string;
  readonly model: number;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yaw: number;
  readonly since: number;
  readonly left: number;
  readonly heading: number;
  readonly speed: number;
}

export interface Bursts {
  /** Shows these, and only these, this frame; `rebuild` is how long the pieces take to fly back, seconds. */
  set(poses: readonly BurstPose[], rebuild: number): void;
  readonly root: Group;
}

/** Most pieces a model breaks into: parts next to each other in the build go together beyond that. */
const MAX_PIECES = 48;
const GRAVITY = 45;

interface Piece {
  readonly mesh: Mesh;
  /** Its middle in the model's frame (studs, world axes): it turns about this. */
  readonly middle: Vector3;
  readonly radius: number;
  readonly at: Vector3;
  readonly turn: Quaternion;
  readonly velocity: Vector3;
  readonly spin: Vector3;
  /** Where it lay when the rebuild began. */
  readonly restAt: Vector3;
  readonly restTurn: Quaternion;
}

interface Shown {
  readonly group: Group;
  readonly pieces: Piece[];
  /** Seconds of the knock simulated so far. */
  run: number;
  rebuilding: boolean;
}

/** A small seeded random number source per burst, so a knock always breaks the same way. */
function dice(id: string): () => number {
  let a = 2166136261;
  for (let i = 0; i < id.length; i++) a = Math.imul(a ^ id.charCodeAt(i), 16777619);
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Things knocked over by a driven car: the model comes apart into its parts, which fly off the way
 * it was hit, bounce and settle, and then fly back together where it stands (the play sim says when).
 */
export function createBursts(viewport: Viewport, models: readonly TownModel[]): Bursts {
  const root = new Group();
  root.name = "bursts";
  viewport.add(root);
  const opaque = new MeshPhysicalMaterial({
    vertexColors: true,
    roughness: 0.3,
    metalness: 0,
    clearcoat: 0.35,
    clearcoatRoughness: 0.22,
  });
  opaque.onBeforeCompile = (shader: WebGLProgramParametersWithUniforms) => linearColours(shader);
  const transparent = new MeshPhysicalMaterial({
    vertexColors: true,
    roughness: 0.05,
    metalness: 0,
    transparent: true,
    depthWrite: false,
  });
  transparent.onBeforeCompile = (shader: WebGLProgramParametersWithUniforms) => {
    linearColours(shader);
    glowAtNight(shader);
  };
  /** Each model's pieces: geometry centred on its own middle, and that middle (studs, world axes, model frame). */
  const cut = new Map<number, { geometry: BufferGeometry; middle: Vector3; radius: number }[]>();
  const piecesOf = (index: number) => {
    const known = cut.get(index);
    if (known !== undefined) return known;
    const model = models[index];
    if (model === undefined) return [];
    const mesh = model.versions.near;
    const parts = [...new Set(mesh.parts)].sort((p, q) => p - q);
    const per = Math.ceil(parts.length / MAX_PIECES);
    const groups: number[][] = [];
    for (let i = 0; i < parts.length; i += per) groups.push(parts.slice(i, i + per));
    // The model on its lot as the town draws it: its middle over the spot, its bottom on the ground.
    const [x0 = 0, , z0 = 0] = model.bounds.min;
    const [x1 = 0, y1 = 0, z1 = 0] = model.bounds.max;
    const offset = new Vector3(-(x0 + x1) / 2 / LDU_PER_STUD, y1 / LDU_PER_STUD, (z0 + z1) / 2 / LDU_PER_STUD);
    const out = groups.flatMap((g) => {
      const keep = new Set(g);
      const geometry = bakedGeometry(subMesh(mesh, (p) => keep.has(p)));
      const box = geometry.boundingBox;
      if (box === null || box.isEmpty()) return [];
      const middle = box.getCenter(new Vector3());
      geometry.translate(-middle.x, -middle.y, -middle.z);
      geometry.computeBoundingSphere();
      return [{ geometry, middle: middle.add(offset), radius: geometry.boundingSphere?.radius ?? 0.5 }];
    });
    cut.set(index, out);
    return out;
  };

  const shown = new Map<string, Shown>();
  const place = new Matrix4();
  const yawTurn = new Quaternion();
  const UP = new Vector3(0, 1, 0);
  const home = (pose: BurstPose, middle: Vector3, out: Vector3) =>
    out
      .copy(middle)
      .applyQuaternion(yawTurn.setFromAxisAngle(UP, pose.yaw))
      .add(new Vector3(pose.x, pose.y, pose.z));

  const make = (pose: BurstPose): Shown => {
    const group = new Group();
    const roll = dice(pose.id);
    const blow = new Vector3(Math.sin(pose.heading), 0, Math.cos(pose.heading));
    const turn = new Quaternion().setFromAxisAngle(UP, pose.yaw);
    const centre = new Vector3(pose.x, pose.y, pose.z);
    const pieces = piecesOf(pose.model).map(({ geometry, middle, radius }) => {
      const mesh = new Mesh(geometry, [opaque, transparent]);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
      const at = home(pose, middle, new Vector3());
      // Off the way it was hit, outwards from its middle, and up; harder the faster the car.
      const out = at.clone().sub(centre).setY(0);
      if (out.lengthSq() > 1e-6) out.normalize();
      const hard = 0.6 + Math.min(1.6, pose.speed / 8);
      const velocity = blow
        .clone()
        .multiplyScalar((2 + pose.speed * 0.5) * (0.6 + roll() * 0.6))
        .addScaledVector(out, (1 + roll() * 3) * hard)
        .add(new Vector3(0, (5 + roll() * 7) * hard, 0));
      const spin = new Vector3(roll() - 0.5, roll() - 0.5, roll() - 0.5).multiplyScalar(14 * hard);
      return {
        mesh,
        middle,
        radius,
        at,
        turn: turn.clone(),
        velocity,
        spin,
        restAt: at.clone(),
        restTurn: turn.clone(),
      };
    });
    root.add(group);
    return { group, pieces, run: 0, rebuilding: false };
  };

  const step = new Quaternion();
  const axis = new Vector3();
  const fly = (s: Shown, dt: number) => {
    for (const p of s.pieces) {
      p.velocity.y -= GRAVITY * dt;
      p.at.addScaledVector(p.velocity, dt);
      // The ground: a bounce, and friction while it slides; it settles flat-ish.
      const floor = Math.min(p.radius * 0.5, 0.6);
      if (p.at.y < floor) {
        p.at.y = floor;
        if (p.velocity.y < 0) p.velocity.y *= -0.3;
        if (Math.abs(p.velocity.y) < 1) p.velocity.y = 0;
        p.velocity.x *= 1 - Math.min(1, 6 * dt);
        p.velocity.z *= 1 - Math.min(1, 6 * dt);
        p.spin.multiplyScalar(1 - Math.min(1, 5 * dt));
      }
      const w = p.spin.length();
      if (w > 1e-4) {
        step.setFromAxisAngle(axis.copy(p.spin).divideScalar(w), w * dt);
        p.turn.premultiply(step);
      }
    }
  };

  const set = (poses: readonly BurstPose[], rebuild: number): void => {
    const live = new Set<string>();
    for (const pose of poses) {
      live.add(pose.id);
      let s = shown.get(pose.id);
      if (s === undefined) {
        s = make(pose);
        shown.set(pose.id, s);
      }
      // Pieces fly till the rebuild, in small steps (a frame can be long).
      const until = Math.max(0, Math.min(pose.since, pose.since + pose.left - rebuild));
      while (s.run < until) {
        const dt = Math.min(1 / 60, until - s.run);
        fly(s, dt);
        s.run += dt;
      }
      const t = rebuild <= 0 ? 1 : 1 - Math.max(0, Math.min(1, pose.left / rebuild));
      if (pose.left < rebuild && !s.rebuilding) {
        s.rebuilding = true;
        for (const p of s.pieces) {
          p.restAt.copy(p.at);
          p.restTurn.copy(p.turn);
        }
      }
      const whole = new Quaternion().setFromAxisAngle(UP, pose.yaw);
      const target = new Vector3();
      for (const p of s.pieces) {
        if (s.rebuilding) {
          // Back together: each piece up in a little hop and home, the last ones snapping in.
          const e = t * t * (3 - 2 * t);
          home(pose, p.middle, target);
          p.at.lerpVectors(p.restAt, target, e).y += Math.sin(Math.PI * e) * 1.5;
          p.turn.slerpQuaternions(p.restTurn, whole, e);
        }
        place.compose(p.at, p.turn, new Vector3(1, 1, 1));
        p.mesh.matrixAutoUpdate = false;
        p.mesh.matrix.copy(place);
        p.mesh.matrixWorldNeedsUpdate = true;
      }
    }
    for (const [id, s] of shown) {
      if (live.has(id)) continue;
      root.remove(s.group);
      shown.delete(id);
    }
  };

  return { set, root };
}
