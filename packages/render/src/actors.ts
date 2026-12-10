import {
  BufferAttribute,
  type BufferGeometry,
  DataTexture,
  FloatType,
  Group,
  InstancedMesh,
  type Intersection,
  Matrix4,
  Mesh,
  MeshDepthMaterial,
  MeshPhysicalMaterial,
  Object3D,
  Quaternion,
  Raycaster,
  RGBADepthPacking,
  RGBAFormat,
  type Sphere,
  Vector2,
  Vector3,
  type WebGLProgramParametersWithUniforms,
} from "three";
import { type BakedMeshData, bakedGeometry, glowAtNight, LDU_PER_STUD, linearColours } from "./baked.ts";
import type { TownModel } from "./town.ts";
import type { Viewport } from "./viewport.ts";

/**
 * What moves on a model and which way is forward: the booklet reader's play rig (its play mode
 * works it out from the parts), carried through the importer and the bake. LDraw units and axes.
 */
export interface Rig {
  /** Forward, level with the floor. */
  readonly forward: readonly [number, number, number];
  /** Rotors or propellers on a vertical axis: it flies. */
  readonly canFly: boolean;
  readonly movers: readonly RigMover[];
  /** Strings, hoses and chains (part indices): they hang down from their attached end while airborne. */
  readonly ropes?: readonly { readonly part: number }[];
}

export type MoverKind = "wheel" | "propeller" | "spin" | "hinge" | "limb";

export interface RigMover {
  readonly kind: MoverKind;
  /** Part indices (into the model's part-ID table) that turn together. */
  readonly parts: readonly number[];
  readonly pivot: readonly [number, number, number];
  readonly axis: readonly [number, number, number];
  /** Furthest reach from the axis, LDU (wheels roll by it). */
  readonly radius: number;
  /** A limb's place in the stride (0 or π: legs and arms swing in turn). */
  readonly phase?: number;
}

/** A model's forward as a heading in its own frame, from +z towards +x (core's play convention). */
export function forwardHeading(rig: Rig | undefined): number | undefined {
  if (rig === undefined) return undefined;
  const [fx, , fz] = rig.forward;
  // LDraw to world turns z round (see bakedGeometry): world forward is (fx, -fz).
  return Math.atan2(fx, -fz);
}

/** Where one moving thing is this frame: the play sim's view of it, already smoothed. */
export interface ActorPose {
  readonly id: string;
  readonly model: number;
  /** World position of its lot's middle, studs, and its height above the ground. */
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Direction of travel (core's convention). */
  readonly heading: number;
  /** Nose down, radians. */
  readonly pitch: number;
  /** Distance travelled, studs. */
  readonly odometer: number;
  /** Rotor angle, radians. */
  readonly rotor: number;
  /** Speed, studs a second: a hanging rope trails back with it, and limbs swing with it. */
  readonly speed?: number;
  /** A wave, 0 to 1: the right arm goes up. */
  readonly wave?: number;
  /** Hinge angles by mover index, radians (taps open and close doors and flaps). */
  readonly hinges?: ReadonlyMap<number, number> | undefined;
}

export interface ActorPick {
  readonly id: string;
  /** The mover hit, if a moving part was hit. */
  readonly mover?: number;
  readonly partIndex: number;
}

export interface Actors {
  /** Draws these, and only these, this frame. */
  set(poses: readonly ActorPose[]): void;
  /**
   * The angles a hinge can open to (radians, signed), the likelier way first: each stops short of
   * the first part it would hit, and a way with almost no room is left out.
   */
  swings(model: number, mover: number): readonly number[];
  pick(ndcX: number, ndcY: number): ActorPick | undefined;
  readonly root: Object3D;
}

/** The triangles of a mesh whose part passes `keep`, with their vertices compacted. */
export function subMesh(mesh: BakedMeshData, keep: (part: number) => boolean): BakedMeshData {
  const remap = new Int32Array(mesh.positions.length / 3).fill(-1);
  const kept: number[] = [];
  const indices: number[] = [];
  let opaqueIndexCount = 0;
  for (let t = 0; t < mesh.indices.length; t += 3) {
    const a = mesh.indices[t] as number;
    if (!keep(mesh.parts[a] as number)) continue;
    for (let k = 0; k < 3; k++) {
      const v = mesh.indices[t + k] as number;
      if (remap[v] === -1) {
        remap[v] = kept.length;
        kept.push(v);
      }
      indices.push(remap[v] as number);
    }
    if (t < mesh.opaqueIndexCount) opaqueIndexCount += 3;
  }
  const positions = new Float32Array(kept.length * 3);
  const normals = new Float32Array(kept.length * 3);
  const colours = new Uint8Array(kept.length * 4);
  const parts = new Uint16Array(kept.length);
  kept.forEach((v, i) => {
    positions.set(mesh.positions.subarray(v * 3, v * 3 + 3), i * 3);
    normals.set(mesh.normals.subarray(v * 3, v * 3 + 3), i * 3);
    colours.set(mesh.colours.subarray(v * 4, v * 4 + 4), i * 4);
    parts[i] = mesh.parts[v] as number;
  });
  return { positions, normals, colours, parts, indices: new Uint32Array(indices), opaqueIndexCount };
}

/** LDraw point or direction to world axes (studs for points). */
const toWorld = (v: readonly number[], scale: number): Vector3 =>
  new Vector3((v[0] ?? 0) / scale, -(v[1] ?? 0) / scale, -(v[2] ?? 0) / scale);

interface Rigged {
  readonly model: TownModel;
  /** The whole model, with each vertex's moving-part slot (-1 for the body) as the `mover` attribute. */
  readonly geometry: BufferGeometry;
  /** How many slots: movers first, then ropes. */
  readonly slots: number;
  /** Model origin from its lot's middle (as the town draws it). */
  readonly offset: Vector3;
  /** Half its height, studs: it leans about its middle. */
  readonly middle: number;
  /** Its own forward and the axis it leans about, world axes. */
  readonly forward: Vector3;
  readonly lean: Vector3;
  readonly ropes: readonly Rope[];
  /** Its movers (the first MAX_MOVERS), each with its axis (unit, world axes) and pivot (model frame, studs). */
  readonly movers: readonly {
    readonly mover: RigMover;
    readonly axis: Vector3;
    readonly pivot: Vector3;
    /** For a wheel: which way its axle faces across the direction of travel. */
    readonly across: number;
  }[];
}

/** A rope as built: the end it hangs from and the way it points from there, model frame (studs). */
interface Rope {
  readonly slot: number;
  readonly pin: Vector3;
  readonly rest: Vector3;
}

/** Most moving parts one actor can have (a model with more moves only its first ones). */
export const MAX_MOVERS = 32;

/**
 * Materials that turn each vertex by its moving part's matrix on the GPU, so an actor is one mesh
 * however many of its parts move: the brick look, and a depth material for its shadow. Alone, an
 * actor's matrices are a uniform array; instanced (`moverTexture`), each instance's matrices are a
 * row of a float texture, four texels (columns) a slot.
 */
function moverMaterials(moverTexture?: DataTexture): {
  materials: [MeshPhysicalMaterial, MeshPhysicalMaterial];
  depth: MeshDepthMaterial;
  matrices: Matrix4[];
} {
  const matrices = moverTexture === undefined ? Array.from({ length: MAX_MOVERS }, () => new Matrix4()) : [];
  const uniforms =
    moverTexture === undefined ? { uMovers: { value: matrices } } : { uMoverTex: { value: moverTexture } };
  const declare =
    moverTexture === undefined
      ? `uniform mat4 uMovers[${MAX_MOVERS}];\nmat4 moverMatrix(int slot) { return uMovers[slot]; }`
      : "uniform highp sampler2D uMoverTex;\nmat4 moverMatrix(int slot) {\n" +
        "  int x = slot * 4;\n" +
        "  return mat4(texelFetch(uMoverTex, ivec2(x, gl_InstanceID), 0), texelFetch(uMoverTex, ivec2(x + 1, gl_InstanceID), 0),\n" +
        "    texelFetch(uMoverTex, ivec2(x + 2, gl_InstanceID), 0), texelFetch(uMoverTex, ivec2(x + 3, gl_InstanceID), 0));\n}";
  const inject = (shader: WebGLProgramParametersWithUniforms): void => {
    Object.assign(shader.uniforms, uniforms);
    linearColours(shader);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", `#include <common>\nattribute float mover;\n${declare}`)
      .replace(
        "#include <beginnormal_vertex>",
        "#include <beginnormal_vertex>\nif (mover > -0.5) objectNormal = mat3(moverMatrix(int(mover + 0.5))) * objectNormal;",
      )
      .replace(
        "#include <begin_vertex>",
        "#include <begin_vertex>\nif (mover > -0.5) transformed = (moverMatrix(int(mover + 0.5)) * vec4(transformed, 1.0)).xyz;",
      );
  };
  const key = moverTexture === undefined ? "actor-movers" : "actor-movers-instanced";
  const opaque = new MeshPhysicalMaterial({
    vertexColors: true,
    roughness: 0.3,
    metalness: 0,
    clearcoat: 0.35,
    clearcoatRoughness: 0.22,
  });
  const transparent = new MeshPhysicalMaterial({
    vertexColors: true,
    roughness: 0.05,
    metalness: 0,
    transparent: true,
    depthWrite: false,
  });
  const depth = new MeshDepthMaterial({ depthPacking: RGBADepthPacking });
  for (const m of [opaque, depth]) {
    m.onBeforeCompile = inject;
    m.customProgramCacheKey = () => key;
  }
  transparent.onBeforeCompile = (shader) => {
    inject(shader);
    glowAtNight(shader);
  };
  transparent.customProgramCacheKey = () => `${key}-glow`;
  return { materials: [opaque, transparent], depth, matrices };
}

/**
 * Where an actor's model stands, as one matrix: placed and turned to its heading (`outer`), leant
 * about its middle (`tilt`), and the model set on its lot (`offset`). The same product the scene graph
 * makes of an actor drawn alone (outer, then tilt, then the mesh), so an instance stands exactly there.
 */
export function actorMatrix(
  out: Matrix4,
  pose: {
    readonly x: number;
    readonly y: number;
    readonly z: number;
    readonly heading: number;
    readonly pitch: number;
  },
  yawOffset: number,
  lean: Vector3,
  middle: number,
  offset: Vector3,
): Matrix4 {
  const { outer, tilt, mesh } = placing;
  outer.position.set(pose.x, pose.y, pose.z);
  outer.rotation.set(0, pose.heading - yawOffset, 0);
  outer.updateMatrix();
  tilt.position.set(0, middle, 0);
  tilt.quaternion.setFromAxisAngle(lean, pose.pitch);
  tilt.updateMatrix();
  mesh.position.set(offset.x, offset.y - middle, offset.z);
  mesh.updateMatrix();
  return out.multiplyMatrices(outer.matrix, tilt.matrix).multiply(mesh.matrix);
}
const placing = { outer: new Object3D(), tilt: new Object3D(), mesh: new Object3D() };

/** Copies an instance's mover matrices into its row of a mover texture's data (column-major, four texels a slot). */
export function writeMoverRow(data: Float32Array, row: number, slots: number, matrices: readonly Matrix4[]): void {
  const width = slots * 16;
  for (let k = 0; k < slots; k++) {
    const m = matrices[k];
    if (m !== undefined) data.set(m.elements, row * width + k * 16);
  }
}

/**
 * A rope part's long axis and its two ends, from its vertices (studs, world axes): the end it
 * hangs from is the one nearer the build's middle, as a rope hangs off the side of a helicopter.
 */
export function ropeEnds(positions: Float32Array, middle: Vector3): { pin: Vector3; free: Vector3 } | undefined {
  const n = positions.length / 3;
  if (n < 2) return undefined;
  const mean = new Vector3();
  for (let i = 0; i < n; i++) mean.add(new Vector3(positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]));
  mean.divideScalar(n);
  // The direction of greatest spread, by power iteration on the covariance.
  const c = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (let i = 0; i < n; i++) {
    const d = [
      (positions[i * 3] ?? 0) - mean.x,
      (positions[i * 3 + 1] ?? 0) - mean.y,
      (positions[i * 3 + 2] ?? 0) - mean.z,
    ];
    for (let a = 0; a < 3; a++)
      for (let b = 0; b < 3; b++) c[a * 3 + b] = (c[a * 3 + b] ?? 0) + (d[a] ?? 0) * (d[b] ?? 0);
  }
  let v = new Vector3(1, 0.5, 0.25);
  for (let k = 0; k < 30; k++) {
    v = new Vector3(
      (c[0] ?? 0) * v.x + (c[1] ?? 0) * v.y + (c[2] ?? 0) * v.z,
      (c[3] ?? 0) * v.x + (c[4] ?? 0) * v.y + (c[5] ?? 0) * v.z,
      (c[6] ?? 0) * v.x + (c[7] ?? 0) * v.y + (c[8] ?? 0) * v.z,
    );
    if (v.lengthSq() === 0) return undefined;
    v.normalize();
  }
  let lo = Number.POSITIVE_INFINITY;
  let hi = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < n; i++) {
    const t =
      ((positions[i * 3] ?? 0) - mean.x) * v.x +
      ((positions[i * 3 + 1] ?? 0) - mean.y) * v.y +
      ((positions[i * 3 + 2] ?? 0) - mean.z) * v.z;
    lo = Math.min(lo, t);
    hi = Math.max(hi, t);
  }
  const a = mean.clone().addScaledVector(v, lo);
  const b = mean.clone().addScaledVector(v, hi);
  const flat = (p: Vector3) => Math.hypot(p.x - middle.x, p.z - middle.z);
  return flat(a) <= flat(b) ? { pin: a, free: b } : { pin: b, free: a };
}

/** How far a hinge is tried each way (about 75°), the step, and the least room worth a swing. */
const SWING_TRY = 1.3;
const SWING_STEP = 0.05;
const SWING_MIN = 0.25;

/**
 * The ways a hinge mover can swing in a mesh (LDraw units): from 0 towards ±SWING_TRY, stopping at
 * the last angle where none of its sampled points is inside another part's box (shrunk 2 LDU).
 * Parts whose box holds the pivot (what it hinges on) and parts already overlapping it are left
 * out. The way that lifts it, or swings it away from the middle, comes first.
 */
export function swingWays(mesh: BakedMeshData, mover: RigMover): number[] {
  const own = new Set(mover.parts);
  const n = mesh.positions.length / 3;
  const boxes = new Map<number, { min: number[]; max: number[] }>();
  const points: Vector3[] = [];
  const stride = Math.max(1, Math.floor(n / 4000));
  let ownCount = 0;
  for (let v = 0; v < n; v++) if (own.has(mesh.parts[v] as number)) ownCount++;
  const ownStride = Math.max(1, Math.floor(ownCount / 300));
  let k = 0;
  const centre = new Vector3();
  for (let v = 0; v < n; v++) {
    const part = mesh.parts[v] as number;
    const x = mesh.positions[v * 3] ?? 0;
    const y = mesh.positions[v * 3 + 1] ?? 0;
    const z = mesh.positions[v * 3 + 2] ?? 0;
    centre.add(new Vector3(x, y, z));
    if (own.has(part)) {
      if (k++ % ownStride === 0) points.push(new Vector3(x, y, z));
      continue;
    }
    if (v % stride !== 0 && boxes.has(part)) {
      const b = boxes.get(part);
      if (b !== undefined) {
        b.min = [Math.min(b.min[0] ?? x, x), Math.min(b.min[1] ?? y, y), Math.min(b.min[2] ?? z, z)];
        b.max = [Math.max(b.max[0] ?? x, x), Math.max(b.max[1] ?? y, y), Math.max(b.max[2] ?? z, z)];
      }
      continue;
    }
    const b = boxes.get(part) ?? { min: [x, y, z], max: [x, y, z] };
    b.min = [Math.min(b.min[0] ?? x, x), Math.min(b.min[1] ?? y, y), Math.min(b.min[2] ?? z, z)];
    b.max = [Math.max(b.max[0] ?? x, x), Math.max(b.max[1] ?? y, y), Math.max(b.max[2] ?? z, z)];
    boxes.set(part, b);
  }
  centre.divideScalar(Math.max(1, n));
  const pivot = new Vector3(...mover.pivot);
  const axis = new Vector3(...mover.axis).normalize();
  // Points near the hinge line barely move: leave them out (the reader's 12 LDU).
  const moving = points.filter((p) => {
    const d = p.clone().sub(pivot);
    return d.sub(axis.clone().multiplyScalar(d.dot(axis))).length() > 12;
  });
  const inside = (p: Vector3, b: { min: number[]; max: number[] }) =>
    p.x > (b.min[0] ?? 0) + 2 &&
    p.x < (b.max[0] ?? 0) - 2 &&
    p.y > (b.min[1] ?? 0) + 2 &&
    p.y < (b.max[1] ?? 0) - 2 &&
    p.z > (b.min[2] ?? 0) + 2 &&
    p.z < (b.max[2] ?? 0) - 2;
  const holdsPivot = (b: { min: number[]; max: number[] }) =>
    [0, 1, 2].every(
      (i) => pivot.getComponent(i) >= (b.min[i] ?? 0) - 1 && pivot.getComponent(i) <= (b.max[i] ?? 0) + 1,
    );
  const atRest = (b: { min: number[]; max: number[] }) => moving.some((p) => inside(p, b));
  const against = [...boxes.values()].filter((b) => !holdsPivot(b) && !atRest(b));
  const turned = (p: Vector3, angle: number) =>
    p.clone().sub(pivot).applyQuaternion(new Quaternion().setFromAxisAngle(axis, angle)).add(pivot);
  const room = (sign: number): number => {
    let ok = 0;
    for (let a = SWING_STEP; a <= SWING_TRY + 1e-9; a += SWING_STEP) {
      if (moving.some((p) => against.some((b) => inside(turned(p, sign * a), b)))) break;
      ok = a;
    }
    return ok;
  };
  // Which way lifts it (LDraw -y is up) or takes it away from the middle.
  const mid = moving.reduce((s, p) => s.add(p), new Vector3()).divideScalar(Math.max(1, moving.length));
  const score = (sign: number) => {
    const q = turned(mid, sign * 0.3);
    return -q.y + 0.5 * Math.hypot(q.x - centre.x, q.z - centre.z);
  };
  const order = score(1) >= score(-1) ? [1, -1] : [-1, 1];
  const ways = order.map((sign) => sign * room(sign)).filter((a) => Math.abs(a) >= SWING_MIN);
  if (ways.length > 0) return ways;
  // Both tight: the first way anyway, so a tap still does something.
  const first = order[0] ?? 1;
  return [first * Math.max(SWING_MIN, room(first))];
}

interface Shown {
  readonly outer: Group;
  readonly tilt: Group;
  readonly mesh: Mesh;
  readonly matrices: Matrix4[];
  /** How far ropes hang (0 as built, 1 straight down), eased. */
  hang: number;
  readonly yawOffset: number;
  model: number;
}

const UP = new Vector3(0, 1, 0);

/**
 * Grows a sphere holding a model at rest to hold it in any pose: a vertex v turned about a pivot p stays within
 * |p - c| + |v - p| <= R + 2|p - c| of the centre c.
 */
export function growForPoses(sphere: Sphere, pivots: readonly Vector3[]): Sphere {
  let far = 0;
  for (const p of pivots) far = Math.max(far, p.distanceTo(sphere.center));
  sphere.radius += 2 * far;
  return sphere;
}

/** Draws the town's moving things (vehicles out and about, doors being opened) as their own meshes. */
export function createActors(
  viewport: Viewport,
  models: readonly TownModel[],
  rigs: readonly (Rig | undefined)[],
): Actors {
  const root = new Group();
  root.name = "actors";
  viewport.add(root);
  const prepared = new Map<number, Rigged>();
  const shown = new Map<string, Shown>();

  const prepare = (index: number): Rigged | undefined => {
    const known = prepared.get(index);
    if (known !== undefined) return known;
    const model = models[index];
    if (model === undefined) return undefined;
    const rig = rigs[index];
    const movers = (rig?.movers ?? []).slice(0, MAX_MOVERS);
    const slotOf = new Map<number, number>();
    movers.forEach((m, k) => {
      for (const p of m.parts) if (!slotOf.has(p)) slotOf.set(p, k);
    });
    // Ropes held by a moving part turn with it; the others hang on their own.
    const ropeParts = (rig?.ropes ?? [])
      .map((r) => r.part)
      .filter((p) => !slotOf.has(p))
      .slice(0, MAX_MOVERS - movers.length);
    ropeParts.forEach((p, k) => {
      slotOf.set(p, movers.length + k);
    });
    const mesh = model.versions.near;
    const geometry = bakedGeometry(mesh);
    const slots = new Float32Array(mesh.parts.length);
    mesh.parts.forEach((part, v) => {
      slots[v] = slotOf.get(part) ?? -1;
    });
    geometry.setAttribute("mover", new BufferAttribute(slots, 1));
    const [x0 = 0, y0 = 0, z0 = 0] = model.bounds.min;
    const [x1 = 0, y1 = 0, z1 = 0] = model.bounds.max;
    const heading = forwardHeading(rig) ?? 0;
    const forward = new Vector3(Math.sin(heading), 0, Math.cos(heading));
    const centre = new Vector3((x0 + x1) / 2 / LDU_PER_STUD, 0, -(z0 + z1) / 2 / LDU_PER_STUD);
    const rigged: Rigged = {
      model,
      geometry,
      slots: movers.length + ropeParts.length,
      offset: new Vector3(-(x0 + x1) / 2 / LDU_PER_STUD, y1 / LDU_PER_STUD, (z0 + z1) / 2 / LDU_PER_STUD),
      middle: (y1 - y0) / 2 / LDU_PER_STUD,
      forward,
      lean: new Vector3().crossVectors(UP, forward).normalize(),
      movers: movers.map((mover) => {
        const axis = toWorld(mover.axis, 1).normalize();
        return {
          mover,
          axis,
          pivot: toWorld(mover.pivot, LDU_PER_STUD),
          across: new Vector3().crossVectors(UP, forward).dot(axis),
        };
      }),
      ropes: ropeParts.flatMap((part, k): Rope[] => {
        const position = bakedGeometry(subMesh(mesh, (p) => p === part)).getAttribute("position");
        const ends = ropeEnds(position.array as Float32Array, centre);
        if (ends === undefined) return [];
        return [{ slot: movers.length + k, pin: ends.pin, rest: ends.free.clone().sub(ends.pin).normalize() }];
      }),
    };
    // Moving parts move vertices on the GPU, so the mesh's own bounds don't hold them: grown to hold every pose, they
    // let an actor out of view be skipped, not drawn.
    geometry.computeBoundingSphere();
    if (geometry.boundingSphere !== null) {
      growForPoses(geometry.boundingSphere, [...rigged.movers.map((m) => m.pivot), ...rigged.ropes.map((r) => r.pin)]);
    }
    prepared.set(index, rigged);
    return rigged;
  };

  const make = (pose: ActorPose): Shown | undefined => {
    const r = prepare(pose.model);
    if (r === undefined) return undefined;
    const outer = new Group();
    const tilt = new Group();
    tilt.position.set(0, r.middle, 0);
    const { materials, depth, matrices } = moverMaterials();
    const mesh = new Mesh(r.geometry, materials);
    mesh.customDepthMaterial = depth;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData = { actor: pose.id };
    mesh.position.copy(r.offset).add(new Vector3(0, -r.middle, 0));
    tilt.add(mesh);
    outer.add(tilt);
    root.add(outer);
    return {
      outer,
      tilt,
      mesh,
      matrices,
      hang: 0,
      yawOffset: forwardHeading(rigs[pose.model]) ?? 0,
      model: pose.model,
    };
  };

  /** An actor's own materials go with it (its geometry is the model's, kept for the next one). */
  const disposeShown = (s: Shown): void => {
    const materials = Array.isArray(s.mesh.material) ? s.mesh.material : [s.mesh.material];
    for (const m of materials) m.dispose();
    s.mesh.customDepthMaterial?.dispose();
  };
  const turn = new Quaternion();
  const toPivot = new Matrix4();
  const back = new Matrix4();
  const spin = new Matrix4();
  /** A slot's matrix: turned by q about a point (model frame, studs). */
  const turnAbout = (out: Matrix4, point: Vector3, q: Quaternion): void => {
    toPivot.makeTranslation(point.x, point.y, point.z);
    back.makeTranslation(-point.x, -point.y, -point.z);
    spin.makeRotationFromQuaternion(q);
    out.copy(toPivot).multiply(spin).multiply(back);
  };
  /** Its movers' matrices for this pose (wheels roll, rotors spin, limbs stride, hinges as tapped), into `out`. */
  const turnMovers = (r: Rigged, pose: ActorPose, out: readonly Matrix4[]): void => {
    r.movers.forEach(({ mover, axis, pivot, across }, k) => {
      let angle = 0;
      if (mover.kind === "wheel") {
        // Rolling without slip, turning the way its axle faces across the direction of travel.
        angle = (across * pose.odometer * LDU_PER_STUD) / Math.max(mover.radius, 5);
      } else if (mover.kind === "propeller" || mover.kind === "spin") angle = pose.rotor;
      else if (mover.kind === "limb") {
        // A stride: legs and arms swing in turn, more the faster it walks; the right arm waves.
        const swing = Math.min(1, Math.abs(pose.speed ?? 0) / 1.2) * 0.6;
        angle = Math.sin(pose.odometer * 2.4 + (mover.phase ?? 0)) * swing;
        const rightArm = mover.pivot[0] < -5 && mover.pivot[1] < 20;
        if (rightArm && (pose.wave ?? 0) > 0) angle = angle * (1 - (pose.wave ?? 0)) - 2.7 * (pose.wave ?? 0);
      } else angle = pose.hinges?.get(k) ?? 0;
      const m = out[k];
      if (m !== undefined) turnAbout(m, pivot, turn.setFromAxisAngle(axis, angle));
    });
  };

  /**
   * Actors without ropes are drawn instanced, one mesh a model however many are out (a crowd of the same
   * minifigure is one draw): each instance's place in the instance matrix, its movers in its row of a texture.
   */
  interface Batch {
    readonly mesh: InstancedMesh;
    readonly texture: DataTexture;
    readonly data: Float32Array;
    readonly capacity: number;
    readonly slots: number;
    /** Which actor each instance is, this frame. */
    readonly ids: string[];
  }
  const batches = new Map<number, Batch>();
  const disposeBatch = (b: Batch): void => {
    root.remove(b.mesh);
    const materials = Array.isArray(b.mesh.material) ? b.mesh.material : [b.mesh.material];
    for (const m of materials) m.dispose();
    b.mesh.customDepthMaterial?.dispose();
    b.texture.dispose();
    b.mesh.dispose();
  };
  const batchFor = (index: number, r: Rigged, need: number): Batch => {
    const known = batches.get(index);
    if (known !== undefined && known.capacity >= need) return known;
    const capacity = Math.max(8, need, (known?.capacity ?? 0) * 2);
    if (known !== undefined) disposeBatch(known);
    const slots = Math.max(1, r.slots);
    const data = new Float32Array(capacity * slots * 16);
    const texture = new DataTexture(data, slots * 4, capacity, RGBAFormat, FloatType);
    texture.needsUpdate = true;
    const { materials, depth } = moverMaterials(texture);
    const mesh = new InstancedMesh(r.geometry, materials, capacity);
    mesh.customDepthMaterial = depth;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData = { batch: index };
    mesh.count = 0;
    root.add(mesh);
    const batch: Batch = { mesh, texture, data, capacity, slots, ids: [] };
    batches.set(index, batch);
    return batch;
  };
  const movers = Array.from({ length: MAX_MOVERS }, () => new Matrix4());
  const place = new Matrix4();
  const byModel = new Map<number, ActorPose[]>();

  const set = (poses: readonly ActorPose[]): void => {
    const live = new Set<string>();
    for (const list of byModel.values()) list.length = 0;
    for (const pose of poses) {
      const r = prepare(pose.model);
      if (r === undefined) continue;
      if (r.ropes.length === 0) {
        const list = byModel.get(pose.model);
        if (list === undefined) byModel.set(pose.model, [pose]);
        else list.push(pose);
        continue;
      }
      live.add(pose.id);
      let s = shown.get(pose.id);
      if (s !== undefined && s.model !== pose.model) {
        root.remove(s.outer);
        disposeShown(s);
        s = undefined;
      }
      if (s === undefined) {
        s = make(pose);
        if (s === undefined) continue;
        shown.set(pose.id, s);
      }
      s.outer.position.set(pose.x, pose.y, pose.z);
      // The model's own forward is at yawOffset in its frame; turning by (heading - yawOffset) points it along heading.
      s.outer.rotation.set(0, pose.heading - s.yawOffset, 0);
      s.tilt.quaternion.setFromAxisAngle(r.lean, pose.pitch);
      turnMovers(r, pose, s.matrices);
      // Off the ground a rope hangs: straight down, trailing back a little with speed.
      s.hang += ((pose.y > 1 ? 1 : 0) - s.hang) * 0.08;
      const down = new Vector3(0, -1, 0)
        .addScaledVector(r.forward, -Math.min(0.6, Math.abs(pose.speed ?? 0) * 0.05))
        .normalize()
        .applyQuaternion(s.tilt.quaternion.clone().invert());
      for (const rope of r.ropes) {
        const hanging = new Quaternion().setFromUnitVectors(rope.rest, down);
        const m = s.matrices[rope.slot];
        if (m !== undefined) turnAbout(m, rope.pin, new Quaternion().slerp(hanging, s.hang));
      }
    }
    for (const [id, s] of shown) {
      if (live.has(id)) continue;
      root.remove(s.outer);
      disposeShown(s);
      shown.delete(id);
    }
    for (const [index, list] of byModel) {
      const r = prepared.get(index);
      if (r === undefined) continue;
      if (list.length === 0) {
        const b = batches.get(index);
        if (b !== undefined) {
          b.mesh.count = 0;
          b.mesh.visible = false;
          b.ids.length = 0;
        }
        continue;
      }
      const b = batchFor(index, r, list.length);
      const yawOffset = forwardHeading(rigs[index]) ?? 0;
      list.forEach((pose, i) => {
        b.mesh.setMatrixAt(i, actorMatrix(place, pose, yawOffset, r.lean, r.middle, r.offset));
        turnMovers(r, pose, movers);
        writeMoverRow(b.data, i, b.slots, movers);
        b.ids[i] = pose.id;
      });
      b.ids.length = list.length;
      b.mesh.count = list.length;
      b.mesh.visible = true;
      b.mesh.instanceMatrix.needsUpdate = true;
      b.texture.needsUpdate = true;
      // Culled as a whole: its bounds are worked out again from where its instances are now.
      b.mesh.boundingSphere = null;
    }
  };

  const ray = new Raycaster();
  const pick = (ndcX: number, ndcY: number): ActorPick | undefined => {
    ray.setFromCamera(new Vector2(ndcX, ndcY), viewport.camera);
    // Picks see each actor as built (its moving parts at rest), which is close enough to tap.
    const hits: Intersection[] = ray.intersectObject(root, true);
    for (const hit of hits) {
      if (hit.face === undefined || hit.face === null || !hit.object.visible) continue;
      const data = hit.object.userData as { actor?: string; batch?: number };
      let id: string | undefined;
      let model: number | undefined;
      if (data.batch !== undefined) {
        id = hit.instanceId === undefined ? undefined : batches.get(data.batch)?.ids[hit.instanceId];
        model = data.batch;
      } else if (data.actor !== undefined) {
        id = data.actor;
        model = shown.get(data.actor)?.model;
      }
      if (id === undefined) continue;
      const geometry = (hit.object as Mesh).geometry;
      const partIndex = Math.round(geometry.getAttribute("partIndex").getX(hit.face.a));
      const slot = Math.round(geometry.getAttribute("mover").getX(hit.face.a));
      const count = model === undefined ? 0 : (rigs[model]?.movers.length ?? 0);
      return { id, ...(slot >= 0 && slot < count ? { mover: slot } : {}), partIndex };
    }
    return undefined;
  };

  const swingCache = new Map<string, readonly number[]>();
  const swings = (model: number, mover: number): readonly number[] => {
    const key = `${model}:${mover}`;
    const known = swingCache.get(key);
    if (known !== undefined) return known;
    const m = models[model];
    const r = rigs[model]?.movers[mover];
    const ways = m === undefined || r === undefined ? [] : swingWays(m.versions.near, r);
    swingCache.set(key, ways);
    return ways;
  };

  return { set, swings, pick, root };
}
