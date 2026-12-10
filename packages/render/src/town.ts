import {
  Box3,
  type BufferGeometry,
  Group,
  InstancedMesh,
  type Intersection,
  LessEqualDepth,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  type Object3D,
  Quaternion,
  Raycaster,
  Vector2,
  Vector3,
} from "three";
import { type BakedMeshData, type BrickMaterials, bakedGeometry, brickMaterials, LDU_PER_STUD } from "./baked.ts";
import { type BlueprintMaterials, blueprintMaterials } from "./blueprint.ts";
import { findRoom, type RoomSize, type RoomSpot } from "./room.ts";
import type { Viewport } from "./viewport.ts";

export type DistanceVersion = "near" | "mid" | "far";
export const DISTANCE_VERSIONS: readonly DistanceVersion[] = ["near", "mid", "far"];

/** One model as the town draws it. */
export interface TownModel {
  readonly key: string;
  /** What its builder called it, when the bake knows. */
  readonly name?: string;
  readonly partIds: readonly string[];
  /** LDraw ID and colour per part index (for finding which part a missing piece is). */
  readonly parts?: readonly { readonly ldraw: string; readonly colour: number }[];
  /** Bounds in LDU, LDraw axes. */
  readonly bounds: { readonly min: readonly number[]; readonly max: readonly number[] };
  readonly versions: Readonly<Record<DistanceVersion, BakedMeshData>>;
  /** The full-brick mesh, fetched the first time a building of this model is opened. */
  loadFull(): Promise<BakedMeshData>;
}

export interface Building {
  /** The caller's name for it (a placement ID), returned by picks. */
  readonly id: string;
  /** Index into the town's models. */
  readonly model: number;
  /** Where the middle of the model's footprint stands, studs. */
  readonly x: number;
  readonly z: number;
  /** Height of the ground it stands on (default 0). */
  readonly y?: number;
  /** Quarter turns about the vertical. */
  readonly turns: number;
  /** Part indices to draw as blueprint ghosts (missing pieces); the build is shown brick by brick. */
  readonly missing?: readonly number[];
  /** Drawn see-through, brick by brick (a set not checked yet: build in progress). */
  readonly faded?: boolean;
}

/** How much of a faded build shows: its front surfaces only, at this opacity. */
export const FADED_OPACITY = 0.5;

export interface TownOptions {
  /** Projected size (pixels) above which near is drawn, and above which mid is drawn. */
  readonly nearPx: number;
  readonly midPx: number;
  /** Fraction a size must pass a threshold by before the version changes back (stops flicker). */
  readonly hysteresis: number;
}

export const DEFAULT_TOWN_OPTIONS: TownOptions = { nearPx: 200, midPx: 40, hysteresis: 0.1 };

export interface PickResult {
  /** Index into the current buildings. */
  readonly building: number;
  readonly id: string;
  readonly partIndex: number;
  readonly partId: string;
  /** Whether the building was showing full bricks. */
  readonly full: boolean;
}

export interface TownStats {
  readonly buildings: Readonly<Record<DistanceVersion, number>>;
  readonly full: number;
  /** Triangles of the buildings drawn in the main pass (no shadows or post-processing). */
  readonly mainPassTriangles: number;
}

export interface Town {
  /** The buildings drawn now. */
  buildings(): readonly Building[];
  /** Replaces the buildings drawn. Buildings opened as full bricks keep their state by ID. */
  setBuildings(buildings: readonly Building[]): void;
  /** Shows a building as full bricks (true) or baked (false). Resolves once the geometry is ready. */
  setFull(building: number, full: boolean): Promise<void>;
  isFull(building: number): boolean;
  /** Tints one part of a building's model by part index (-1 for none), on baked and full meshes. */
  highlight(building: number, partIndex: number): void;
  pick(ndcX: number, ndcY: number): PickResult | undefined;
  /**
   * Room in or on a model for something of `size`, in the model's own frame (its lot's middle,
   * unturned), leaving the spots `taken`. Loads the model's full bricks the first time.
   */
  roomIn(model: number, size: RoomSize, taken: readonly (RoomSpot & RoomSize)[]): Promise<RoomSpot | undefined>;
  /** A building's middle in normalised device coordinates, or undefined when off screen. */
  project(building: number): { x: number; y: number } | undefined;
  stats(): TownStats;
  /** How the last setFull spent its time loading (zero when the model's full mesh was ready). */
  lastLoad(): { readonly fetchMs: number; readonly geometryMs: number };
  readonly root: Object3D;
}

interface ModelRender {
  readonly model: TownModel;
  readonly materials: BrickMaterials;
  meshes: Record<DistanceVersion, InstancedMesh>;
  capacity: number;
  readonly triangles: Record<DistanceVersion, number>;
  /** Placement of the model's origin for a building at the lot centre, before the lot transform. */
  readonly offset: Vector3;
  readonly radius: number;
  full?: { mesh: BufferGeometry; materials: BrickMaterials; triangles: number };
  fullLoading?: Promise<void> | undefined;
}

function triangleCount(mesh: BakedMeshData): number {
  return mesh.indices.length / 3;
}

/**
 * The distance version for a building `px` pixels across that last drew `was`. Moving to more
 * detail needs the size past a threshold by the hysteresis, and moving back needs it under by as
 * much, so a building sitting on a threshold does not flicker.
 */
export function chooseVersion(px: number, was: DistanceVersion, options: TownOptions): DistanceVersion {
  const up = 1 + options.hysteresis;
  const down = 1 - options.hysteresis;
  const nearAt = was === "near" ? options.nearPx * down : options.nearPx * up;
  const midAt = was === "far" ? options.midPx * up : options.midPx * down;
  return px >= nearAt ? "near" : px >= midAt ? "mid" : "far";
}

/** Draws baked models as buildings: instanced per model and distance version, opened as full bricks on request. */
export function createTown(
  viewport: Viewport,
  models: readonly TownModel[],
  options: TownOptions = DEFAULT_TOWN_OPTIONS,
): Town {
  const root = new Group();
  root.name = "town";
  viewport.add(root);

  const makeMeshes = (model: TownModel, materials: BrickMaterials, capacity: number) => {
    const make = (version: DistanceVersion): InstancedMesh => {
      const mesh = new InstancedMesh(bakedGeometry(model.versions[version]), materials.materials, capacity);
      mesh.count = 0;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      // Instances move between versions every frame; bounds are handled by the LOD pass.
      mesh.frustumCulled = false;
      mesh.name = `${model.key}:${version}`;
      root.add(mesh);
      return mesh;
    };
    return { near: make("near"), mid: make("mid"), far: make("far") };
  };

  const renders: ModelRender[] = models.map((model) => {
    const materials = brickMaterials();
    const [x0 = 0, y0 = 0, z0 = 0] = model.bounds.min;
    const [x1 = 0, y1 = 0, z1 = 0] = model.bounds.max;
    // Centre the footprint on the building's spot and stand the lowest point (largest LDraw y) on the ground.
    const offset = new Vector3(-(x0 + x1) / 2 / LDU_PER_STUD, y1 / LDU_PER_STUD, (z0 + z1) / 2 / LDU_PER_STUD);
    const radius = Math.hypot(x1 - x0, y1 - y0, z1 - z0) / 2 / LDU_PER_STUD;
    return {
      model,
      materials,
      meshes: makeMeshes(model, materials, 1),
      capacity: 1,
      triangles: {
        near: triangleCount(model.versions.near),
        mid: triangleCount(model.versions.mid),
        far: triangleCount(model.versions.far),
      },
      offset,
      radius,
    };
  });

  let buildings: readonly Building[] = [];
  let transforms: Matrix4[] = [];
  let centres: Vector3[] = [];
  let version: DistanceVersion[] = [];
  /** Half the extent of the buildings, studs, for the shadow fit. */
  const half = { x: 1, z: 1 };

  const setBuildings = (next: readonly Building[]): void => {
    buildings = next;
    transforms = next.map((b) => {
      const r = renders[b.model];
      const q = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), (b.turns * Math.PI) / 2);
      const local = new Matrix4().makeTranslation(r?.offset ?? new Vector3());
      return new Matrix4().compose(new Vector3(b.x, b.y ?? 0, b.z), q, new Vector3(1, 1, 1)).multiply(local);
    });
    centres = next.map((b) => {
      const r = renders[b.model];
      const [, y0 = 0] = r?.model.bounds.min ?? [];
      const [, y1 = 0] = r?.model.bounds.max ?? [];
      return new Vector3(b.x, (b.y ?? 0) + (y1 - y0) / 2 / LDU_PER_STUD, b.z);
    });
    version = next.map(() => "far");
    renders.forEach((r, k) => {
      const needed = next.filter((b) => b.model === k).length;
      if (needed <= r.capacity) return;
      // Grow by doubling, so adding buildings one at a time stays cheap.
      for (const v of DISTANCE_VERSIONS) {
        root.remove(r.meshes[v]);
        r.meshes[v].geometry.dispose();
        r.meshes[v].dispose();
      }
      r.capacity = Math.max(needed, r.capacity * 2);
      r.meshes = makeMeshes(r.model, r.materials, r.capacity);
    });
    half.x = Math.max(1, ...next.map((b) => Math.abs(b.x) + (renders[b.model]?.radius ?? 0)));
    half.z = Math.max(1, ...next.map((b) => Math.abs(b.z) + (renders[b.model]?.radius ?? 0)));
    ghostsDirty = true;
    // Picks map instance slots to buildings; until the next frame refills them, they are stale.
    slotsStale = true;
    // Full-brick views follow their building by ID; ones whose building is gone close.
    const ids = new Set(next.map((b) => b.id));
    for (const [id, shown] of fullMeshes) {
      if (!ids.has(id)) {
        root.remove(shown.mesh);
        for (const m of shown.materials.materials) m.dispose();
        fullMeshes.delete(id);
        full.delete(id);
        continue;
      }
      const index = next.findIndex((b) => b.id === id);
      const t = transforms[index];
      if (t) {
        shown.mesh.matrix.copy(t);
        shown.mesh.matrixWorldNeedsUpdate = true;
      }
    }
  };

  let ghostsDirty = false;
  let slotsStale = false;
  /** Buildings shown brick by brick with missing parts as blueprint ghosts, by building ID. */
  const ghosts = new Map<string, { plastic: Mesh; ghost: Mesh; materials: BlueprintMaterials; model: number }>();
  /**
   * Faded buildings, by building ID: a depth-only pass so only the front surfaces show, then the
   * plastic see-through on top. No shadow, so the lot reads as not really there yet.
   */
  const faded = new Map<string, { depth: Mesh; colour: Mesh; materials: BrickMaterials; model: number }>();
  const full = new Set<string>();
  const fullMeshes = new Map<string, { mesh: Mesh; materials: BrickMaterials }>();
  const slots: Record<DistanceVersion, number[]>[] = renders.map(() => ({ near: [], mid: [], far: [] }));
  let stats: TownStats = { buildings: { near: 0, mid: 0, far: 0 }, full: 0, mainPassTriangles: 0 };

  const pixelsPerUnitAt = (distance: number): number => {
    const camera = viewport.camera;
    const height = viewport.canvas.clientHeight;
    return height / (2 * distance * Math.tan((camera.fov * Math.PI) / 360));
  };

  const update = (): void => {
    const camera = viewport.camera;
    const counts = { near: 0, mid: 0, far: 0 };
    let triangles = 0;
    for (const s of slots) {
      s.near.length = 0;
      s.mid.length = 0;
      s.far.length = 0;
    }
    buildings.forEach((b, i) => {
      const r = renders[b.model];
      const centre = centres[i];
      if (r === undefined || centre === undefined) return;
      if (full.has(b.id) || ghosts.has(b.id) || faded.has(b.id)) {
        triangles += r.full?.triangles ?? 0;
        return;
      }
      const px = 2 * r.radius * pixelsPerUnitAt(Math.max(0.001, centre.distanceTo(camera.position)));
      const next = chooseVersion(px, version[i] ?? "far", options);
      version[i] = next;
      slots[b.model]?.[next].push(i);
      counts[next]++;
      triangles += r.triangles[next];
    });
    renders.forEach((r, k) => {
      for (const v of DISTANCE_VERSIONS) {
        const list = slots[k]?.[v] ?? [];
        const mesh = r.meshes[v];
        list.forEach((building, slot) => {
          const t = transforms[building];
          if (t) mesh.setMatrixAt(slot, t);
        });
        mesh.count = list.length;
        mesh.instanceMatrix.needsUpdate = true;
        // Instances move between meshes every frame; a raycast must not use last frame's bounds.
        mesh.boundingSphere = null;
      }
    });
    stats = { buildings: counts, full: full.size, mainPassTriangles: triangles };
    slotsStale = false;
  };
  viewport.onBeforeFrame(update);

  // Fit the sun's shadow camera to the part of the town in view, so shadows stay sharp up close
  // and still cover everything zoomed out.
  const tallest = Math.max(1, ...renders.map((r) => r.radius * 2));
  const sunDirection = viewport.sun.position.clone().normalize();
  const fitShadow = (): void => {
    const camera = viewport.camera;
    camera.updateMatrixWorld();
    const footprint = new Box3();
    const ray = new Raycaster();
    for (const [x, y] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
      [0, 0],
    ] as const) {
      ray.setFromCamera(new Vector2(x, y), camera);
      const { origin, direction } = ray.ray;
      // Where the corner ray meets the ground, or the town's edge for rays that never do.
      const t = direction.y < -1e-6 ? -origin.y / direction.y : Number.POSITIVE_INFINITY;
      const reach = Math.min(t, Math.hypot(half.x, half.z) * 4);
      const p = origin.clone().addScaledVector(direction, reach);
      p.x = Math.min(half.x, Math.max(-half.x, p.x));
      p.z = Math.min(half.z, Math.max(-half.z, p.z));
      footprint.expandByPoint(new Vector3(p.x, 0, p.z));
    }
    footprint.expandByScalar(Math.max(...renders.map((r) => r.radius), 1));
    footprint.max.y = tallest;
    footprint.min.y = 0;
    const centre = footprint.getCenter(new Vector3());
    const sun = viewport.sun;
    const reach = footprint.getSize(new Vector3()).length() + 50;
    sun.position.copy(centre).addScaledVector(sunDirection, reach);
    sun.target.position.copy(centre);
    sun.target.updateMatrixWorld();
    sun.updateMatrixWorld();
    const shadowCamera = sun.shadow.camera;
    shadowCamera.position.copy(sun.position);
    shadowCamera.lookAt(centre);
    shadowCamera.updateMatrixWorld();
    const view = shadowCamera.matrixWorldInverse;
    const box = new Box3();
    for (const x of [footprint.min.x, footprint.max.x])
      for (const y of [footprint.min.y, footprint.max.y])
        for (const z of [footprint.min.z, footprint.max.z]) box.expandByPoint(new Vector3(x, y, z).applyMatrix4(view));
    shadowCamera.left = box.min.x;
    shadowCamera.right = box.max.x;
    shadowCamera.bottom = box.min.y;
    shadowCamera.top = box.max.y;
    shadowCamera.near = Math.max(0.1, -box.max.z - 10);
    shadowCamera.far = -box.min.z + 10;
    shadowCamera.updateProjectionMatrix();
  };
  viewport.onBeforeFrame(fitShadow);
  viewport.add(viewport.sun.target);

  let lastLoad = { fetchMs: 0, geometryMs: 0 };
  const loadFull = async (r: ModelRender): Promise<void> => {
    if (r.full !== undefined) {
      lastLoad = { fetchMs: 0, geometryMs: 0 };
      return;
    }
    r.fullLoading ??= (async () => {
      const started = performance.now();
      const data = await r.model.loadFull().catch((error: unknown) => {
        // Let a later open try again rather than keep the failure.
        r.fullLoading = undefined;
        throw error;
      });
      const fetched = performance.now();
      r.full = { mesh: bakedGeometry(data), materials: brickMaterials(), triangles: triangleCount(data) };
      lastLoad = { fetchMs: fetched - started, geometryMs: performance.now() - fetched };
    })();
    await r.fullLoading;
  };

  const dropFaded = (id: string): void => {
    const f = faded.get(id);
    if (f === undefined) return;
    root.remove(f.depth, f.colour);
    for (const m of f.materials.materials) m.dispose();
    (f.depth.material as MeshBasicMaterial).dispose();
    faded.delete(id);
  };
  /** Brings faded buildings in line with the current buildings (loading full meshes as needed). */
  const syncFaded = (): void => {
    const wanted = new Map(buildings.map((b, i) => [b.id, { b, i }]));
    for (const [id, f] of faded) {
      const w = wanted.get(id);
      if (w === undefined || w.b.faded !== true || w.b.model !== f.model) dropFaded(id);
    }
    for (const { b, i } of wanted.values()) {
      if (b.faded !== true) continue;
      const r = renders[b.model];
      if (r === undefined) continue;
      const existing = faded.get(b.id);
      if (existing) {
        const t = transforms[i];
        if (t === undefined) continue;
        for (const mesh of [existing.depth, existing.colour]) {
          mesh.matrix.copy(t);
          mesh.matrixWorldNeedsUpdate = true;
        }
        continue;
      }
      loadFull(r)
        .then(() => {
          const still = buildings.find((x) => x.id === b.id);
          if (r.full === undefined || faded.has(b.id) || still?.faded !== true) return;
          const depth = new Mesh(r.full.mesh, new MeshBasicMaterial({ colorWrite: false }));
          depth.renderOrder = 4;
          const materials = brickMaterials();
          for (const m of materials.materials) {
            m.transparent = true;
            m.opacity = FADED_OPACITY;
            m.depthWrite = false;
            m.depthFunc = LessEqualDepth;
          }
          const colour = new Mesh(r.full.mesh, materials.materials);
          colour.renderOrder = 5;
          for (const mesh of [depth, colour]) {
            mesh.matrixAutoUpdate = false;
            mesh.name = `${r.model.key}:full:${b.id}`;
            root.add(mesh);
          }
          faded.set(b.id, { depth, colour, materials, model: b.model });
          ghostsDirty = true;
        })
        .catch((error: unknown) => console.error("could not load a full-brick mesh", error));
    }
  };

  const dropGhost = (id: string): void => {
    const g = ghosts.get(id);
    if (g === undefined) return;
    root.remove(g.plastic, g.ghost);
    g.materials.dispose();
    ghosts.delete(id);
  };
  /** Brings ghosted buildings in line with the current buildings (loading full meshes as needed). */
  const syncGhosts = (): void => {
    ghostsDirty = false;
    const wanted = new Map(buildings.map((b, i) => [b.id, { b, i }]));
    for (const [id, g] of ghosts) {
      const w = wanted.get(id);
      if (w === undefined || (w.b.missing?.length ?? 0) === 0 || w.b.model !== g.model) dropGhost(id);
    }
    for (const { b, i } of wanted.values()) {
      if ((b.missing?.length ?? 0) === 0) continue;
      const r = renders[b.model];
      if (r === undefined) continue;
      const place = (g: { plastic: Mesh; ghost: Mesh; materials: BlueprintMaterials }) => {
        const t = transforms[i];
        if (t === undefined) return;
        for (const mesh of [g.plastic, g.ghost]) {
          mesh.matrix.copy(t);
          mesh.matrixWorldNeedsUpdate = true;
        }
        g.materials.setMissing(b.missing ?? []);
      };
      const existing = ghosts.get(b.id);
      if (existing) {
        place(existing);
        continue;
      }
      loadFull(r)
        .then(() => {
          // Still wanted, and not made meanwhile? Then build it now.
          const still = buildings.find((x) => x.id === b.id);
          if (r.full === undefined || ghosts.has(b.id) || (still?.missing?.length ?? 0) === 0) return;
          const materials = blueprintMaterials(r.model.partIds.length);
          const plastic = new Mesh(r.full.mesh, materials.plastic);
          plastic.castShadow = true;
          plastic.receiveShadow = true;
          plastic.customDepthMaterial = materials.depth;
          const ghost = new Mesh(r.full.mesh, materials.ghost);
          ghost.renderOrder = 5;
          for (const mesh of [plastic, ghost]) {
            mesh.matrixAutoUpdate = false;
            mesh.name = `${r.model.key}:full:${b.id}`;
            root.add(mesh);
          }
          ghosts.set(b.id, { plastic, ghost, materials, model: b.model });
          ghostsDirty = true;
        })
        .catch((error: unknown) => console.error("could not load a full-brick mesh", error));
    }
  };
  viewport.onBeforeFrame(() => {
    if (!ghostsDirty) return;
    syncGhosts();
    syncFaded();
  });

  const raycaster = new Raycaster();
  const partOf = (hit: Intersection): number => {
    const geometry = (hit.object as Mesh).geometry;
    const attribute = geometry.getAttribute("partIndex");
    const vertex = hit.face?.a;
    return vertex === undefined ? -1 : attribute.getX(vertex);
  };

  return {
    buildings: () => buildings,
    setBuildings,
    root,
    async setFull(building, show) {
      const b = buildings[building];
      const r = b === undefined ? undefined : renders[b.model];
      const t = transforms[building];
      if (b === undefined || r === undefined || t === undefined) return;
      lastLoad = { fetchMs: 0, geometryMs: 0 };
      if (!show) {
        full.delete(b.id);
        const shown = fullMeshes.get(b.id);
        if (shown) shown.mesh.visible = false;
        return;
      }
      await loadFull(r);
      const geometry = r.full;
      if (geometry === undefined) return;
      let shown = fullMeshes.get(b.id);
      if (shown === undefined) {
        // Materials per building, so its highlight is its own; the geometry is shared per model.
        const materials = brickMaterials();
        const mesh = new Mesh(geometry.mesh, materials.materials);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.matrixAutoUpdate = false;
        mesh.matrix.copy(t);
        mesh.matrixWorldNeedsUpdate = true;
        mesh.name = `${r.model.key}:full:${b.id}`;
        root.add(mesh);
        shown = { mesh, materials };
        fullMeshes.set(b.id, shown);
      }
      shown.mesh.visible = true;
      full.add(b.id);
    },
    isFull: (building) => {
      const b = buildings[building];
      return b !== undefined && full.has(b.id);
    },
    highlight(building, partIndex) {
      const b = buildings[building];
      if (b === undefined) return;
      renders[b.model]?.materials.highlight(partIndex);
      fullMeshes.get(b.id)?.materials.highlight(partIndex);
    },
    pick(ndcX, ndcY) {
      if (slotsStale) update();
      raycaster.setFromCamera(new Vector2(ndcX, ndcY), viewport.camera);
      const targets: Object3D[] = [];
      for (const r of renders) for (const v of DISTANCE_VERSIONS) if (r.meshes[v].count > 0) targets.push(r.meshes[v]);
      for (const [id, shown] of fullMeshes) if (full.has(id)) targets.push(shown.mesh);
      for (const g of ghosts.values()) targets.push(g.plastic);
      for (const f of faded.values()) targets.push(f.depth);
      const hit = raycaster.intersectObjects(targets, false)[0];
      if (hit === undefined) return undefined;
      let building = -1;
      if (hit.object instanceof InstancedMesh) {
        const [model, v] = hit.object.name.split(":");
        const k = renders.findIndex((r) => r.model.key === model);
        building = slots[k]?.[v as DistanceVersion]?.[hit.instanceId ?? -1] ?? -1;
      } else {
        const id = hit.object.name.split(":").slice(2).join(":");
        building = buildings.findIndex((b) => b.id === id);
      }
      const b = buildings[building];
      const r = b === undefined ? undefined : renders[b.model];
      const partIndex = partOf(hit);
      const partId = r?.model.partIds[partIndex];
      if (b === undefined || r === undefined || partId === undefined) return undefined;
      return { building, id: b.id, partIndex, partId, full: full.has(b.id) };
    },
    async roomIn(model, size, taken) {
      const r = renders[model];
      if (r === undefined) return undefined;
      await loadFull(r);
      const mesh = r.full?.mesh;
      if (mesh === undefined) return undefined;
      const source = mesh.getAttribute("position");
      const positions = new Float32Array(source.count * 3);
      for (let v = 0; v < source.count; v++) {
        positions[v * 3] = source.getX(v) + r.offset.x;
        positions[v * 3 + 1] = source.getY(v) + r.offset.y;
        positions[v * 3 + 2] = source.getZ(v) + r.offset.z;
      }
      const [x0 = 0, , z0 = 0] = r.model.bounds.min;
      const [x1 = 0, , z1 = 0] = r.model.bounds.max;
      const width = Math.max(1, Math.ceil((x1 - x0) / LDU_PER_STUD - 1e-6));
      const depth = Math.max(1, Math.ceil((z1 - z0) / LDU_PER_STUD - 1e-6));
      const index = mesh.getIndex();
      if (index === null) return undefined;
      return findRoom(positions, index.array, width, depth, size, taken);
    },
    project(building) {
      const centre = centres[building];
      if (centre === undefined) return undefined;
      const p = centre.clone().project(viewport.camera);
      if (Math.abs(p.x) > 1 || Math.abs(p.y) > 1 || p.z > 1) return undefined;
      return { x: p.x, y: p.y };
    },
    stats: () => stats,
    lastLoad: () => lastLoad,
  };
}
