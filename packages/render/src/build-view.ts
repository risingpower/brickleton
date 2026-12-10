// The Build screen's 3D view: a model on a building mat, part by part, in the game's look. One mesh per
// part, so parts come and go and a click finds which one it hit. A see-through ghost shows where the part in hand
// would go, and hints glow where a known build has it: green the best guess (it breathes), then yellow, then orange. Drag to look around, right-drag (or two fingers) to pan, wheel to zoom. Positions in and out are LDraw
// units and axes (-Y up), as the build is.

import { BUILD_MAT_STUDS } from "@brickleton/core/read";
import {
  AmbientLight,
  Box3,
  DirectionalLight,
  Group,
  HemisphereLight,
  Matrix4,
  Mesh,
  MeshPhysicalMaterial,
  type Object3D,
  PerspectiveCamera,
  Plane,
  Raycaster,
  Scene,
  Vector2,
  Vector3,
  WebGLRenderer,
} from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { type BakedMeshData, bakedGeometry, brickMaterials, LDU_PER_STUD, linearColours } from "./baked.ts";
import { createBaseplate } from "./baseplate.ts";
import { createViewport, type Viewport } from "./viewport.ts";

export type Ldu3 = readonly [number, number, number];

export interface BuildPick {
  /** The part hit, or none for the mat. */
  readonly part: string | undefined;
  readonly point: Ldu3;
  /** The hit face's outward normal. */
  readonly normal: Ldu3;
  /** Where the pointer's ray meets the mat's top (under its studs), if it does. */
  readonly onMat: Ldu3 | undefined;
}

export interface BuildView {
  readonly viewport: Viewport;
  addPart(id: string, mesh: BakedMeshData): void;
  removePart(id: string): void;
  /** Swaps a part's mesh (a new colour). */
  replacePart(id: string, mesh: BakedMeshData): void;
  select(id: string | undefined): void;
  /** Shows these parts faded, out of play (the model while a piece is built apart beside it); none, all as they are. */
  dim(ids: readonly string[]): void;
  /** Stops the camera following the pointer (a part is being dragged), or lets it again. */
  holdCamera(held: boolean): void;
  /** The part in hand where it would go; `ok` false shows it red (it can't go there). None hides it. */
  showGhost(mesh: BakedMeshData | undefined, ok?: boolean): void;
  /** Where the part in hand goes, best guess first (rank 1). None clears them. */
  showHints(hints: readonly { readonly mesh: BakedMeshData; readonly rank: number }[]): void;
  pick(ndcX: number, ndcY: number): BuildPick | undefined;
  /** The ray from the eye through a point on the canvas (LDraw axes, the model's frame). */
  ray(ndcX: number, ndcY: number): { readonly origin: Ldu3; readonly dir: Ldu3 };
  /**
   * Shows the model turned (over, on its side) and lifted off the mat, as a person turns a model in their hands: `r`
   * (row-major, LDraw) then `t` take the model's frame to where it shows. None stands it back on the mat. Parts, the
   * ghost and the glows go with it; picks and rays come back in the model's frame, and the mat can't be picked.
   */
  turnModel(turn: { readonly r: readonly number[]; readonly t: Ldu3 } | undefined): void;
  /** Where a point of the model (its frame) shows, LDraw axes. */
  shown(point: Ldu3): Ldu3;
  /** Points the camera at the model's box (LDraw), keeping the angle. */
  frame(min: Ldu3, max: Ldu3): void;
  /** A picture of a part on its own, as a data URL. */
  thumbnail(mesh: BakedMeshData, size: number): string;
  dispose(): void;
}

const MAT_STUDS = BUILD_MAT_STUDS; // as placement takes the mat to be
const matTop = new Plane(new Vector3(0, 1, 0), 0);

const toWorld = (v: Ldu3): Vector3 => new Vector3(v[0] / LDU_PER_STUD, -v[1] / LDU_PER_STUD, -v[2] / LDU_PER_STUD);
const toLdu = (v: Vector3): Ldu3 => [v.x * LDU_PER_STUD, -v.y * LDU_PER_STUD, -v.z * LDU_PER_STUD];

export function createBuildView(canvas: HTMLCanvasElement): BuildView {
  const viewport = createViewport(canvas, { look: "game" });
  const { scene, camera } = viewport;
  const mat = createBaseplate(MAT_STUDS, 0x4a9c4f);
  mat.name = "mat";
  scene.add(mat);
  const sun = viewport.sun;
  const reach = MAT_STUDS * 0.75;
  Object.assign(sun.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach, near: 1, far: 400 });
  sun.position.set(-18, 60, 40);
  sun.shadow.camera.updateProjectionMatrix();

  const controls = new OrbitControls(camera, canvas);
  controls.target.set(0, 1, 0);
  controls.enableDamping = true;
  // Never under the mat: the model's underside is reached by turning the model over (turnModel).
  controls.maxPolarAngle = Math.PI * 0.49;
  controls.minDistance = 4;
  controls.maxDistance = 140;
  camera.position.set(14, 16, 22);
  controls.update();
  viewport.onBeforeFrame(() => controls.update());

  const materials = brickMaterials();
  const selected = brickMaterials();
  selected.highlight(0);
  const faded = brickMaterials();
  for (const m of faded.materials) {
    m.transparent = true;
    m.opacity = 0.35;
  }
  let dimmed = new Set<string>();
  const ghostOk = new MeshPhysicalMaterial({
    vertexColors: true,
    transparent: true,
    opacity: 0.85,
    roughness: 0.3,
    emissive: 0x2fbf71,
    emissiveIntensity: 0.5,
    depthWrite: false,
  });
  ghostOk.onBeforeCompile = linearColours;
  const ghostBad = ghostOk.clone();
  ghostBad.emissive.set(0xff3b30);
  ghostBad.opacity = 0.45;
  ghostBad.onBeforeCompile = linearColours;

  const hintLooks = [0x2fbf71, 0xf5c518, 0xff8a1f].map((colour, i) => {
    const m = new MeshPhysicalMaterial({
      color: colour,
      transparent: true,
      opacity: i === 0 ? 0.5 : 0.32,
      roughness: 0.4,
      emissive: colour,
      emissiveIntensity: 0.55,
      depthWrite: false,
    });
    return m;
  });
  let hintMeshes: Mesh[] = [];
  // The best guess breathes, so it reads as "here" and not as part of the model.
  viewport.onBeforeFrame(() => {
    const best = hintLooks[0];
    if (best !== undefined && hintMeshes.length > 0) best.opacity = 0.38 + 0.2 * Math.sin(performance.now() / 260);
  });

  const meshes = new Map<string, Mesh>();
  let chosen: string | undefined;
  const meshOf = (id: string, data: BakedMeshData): Mesh => {
    const mesh = new Mesh(
      bakedGeometry(data),
      (id === chosen ? selected : dimmed.has(id) ? faded : materials).materials,
    );
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData["part"] = id;
    return mesh;
  };
  const drop = (mesh: Object3D | undefined): void => {
    if (mesh === undefined) return;
    mesh.parent?.remove(mesh);
    if (mesh instanceof Mesh) mesh.geometry.dispose();
  };
  let ghost: Mesh | undefined;
  // The model, its ghost and its glows, as the model is turned in the hands (or not: then it's where it is).
  const root = new Group();
  root.matrixAutoUpdate = false;
  scene.add(root);
  let turn: { readonly r: readonly number[]; readonly t: Ldu3 } | undefined;
  const r3 = (i: number): number => turn?.r[i] ?? (i % 4 === 0 ? 1 : 0);
  /** A model point where it shows, and back. */
  const shown = (p: Ldu3): Ldu3 => {
    const t = turn?.t;
    return t === undefined
      ? p
      : ([0, 1, 2].map(
          (i) => r3(i * 3) * p[0] + r3(i * 3 + 1) * p[1] + r3(i * 3 + 2) * p[2] + (t[i] ?? 0),
        ) as unknown as Ldu3);
  };
  const unturnDir = (d: Ldu3): Ldu3 =>
    turn === undefined
      ? d
      : ([0, 1, 2].map((i) => r3(i) * d[0] + r3(3 + i) * d[1] + r3(6 + i) * d[2]) as unknown as Ldu3);
  const unturn = (p: Ldu3): Ldu3 =>
    turn === undefined ? p : unturnDir([p[0] - turn.t[0], p[1] - turn.t[1], p[2] - turn.t[2]]);

  const raycaster = new Raycaster();
  const pointer = new Vector2();
  let thumbs: { renderer: WebGLRenderer; scene: Scene; camera: PerspectiveCamera } | undefined;

  return {
    viewport,
    addPart(id, data) {
      drop(meshes.get(id));
      const mesh = meshOf(id, data);
      meshes.set(id, mesh);
      root.add(mesh);
    },
    removePart(id) {
      drop(meshes.get(id));
      meshes.delete(id);
      if (chosen === id) chosen = undefined;
    },
    replacePart(id, data) {
      this.addPart(id, data);
    },
    holdCamera(held) {
      controls.enabled = !held;
    },
    dim(ids) {
      dimmed = new Set(ids);
      for (const [id, mesh] of meshes) {
        if (id !== chosen) mesh.material = (dimmed.has(id) ? faded : materials).materials;
        mesh.castShadow = !dimmed.has(id);
      }
    },
    select(id) {
      const before = chosen === undefined ? undefined : meshes.get(chosen);
      if (before) before.material = (chosen !== undefined && dimmed.has(chosen) ? faded : materials).materials;
      chosen = id;
      const now = id === undefined ? undefined : meshes.get(id);
      if (now) now.material = selected.materials;
    },
    showGhost(data, ok = true) {
      drop(ghost);
      ghost = undefined;
      if (data === undefined) return;
      ghost = new Mesh(bakedGeometry(data), ok ? ghostOk : ghostBad);
      ghost.renderOrder = 1;
      root.add(ghost);
    },
    showHints(hints) {
      for (const mesh of hintMeshes) drop(mesh);
      hintMeshes = hints.map(({ mesh: data, rank }) => {
        const mesh = new Mesh(bakedGeometry(data), hintLooks[Math.min(rank, hintLooks.length) - 1]);
        mesh.renderOrder = 1;
        root.add(mesh);
        return mesh;
      });
    },
    pick(x, y) {
      pointer.set(x, y);
      raycaster.setFromCamera(pointer, camera);
      const targets: Object3D[] = turn !== undefined ? [...meshes.values()] : [...meshes.values(), mat];
      const hit = raycaster.intersectObjects(targets, true)[0];
      if (hit === undefined) return undefined;
      let owner: Object3D | null = hit.object;
      while (owner !== null && owner.userData["part"] === undefined && owner !== mat) owner = owner.parent;
      const part = owner?.userData["part"];
      const normal = hit.face?.normal.clone().transformDirection(hit.object.matrixWorld) ?? new Vector3(0, 1, 0);
      const ground = turn !== undefined ? null : raycaster.ray.intersectPlane(matTop, new Vector3());
      return {
        part: typeof part === "string" ? part : undefined,
        point: unturn(toLdu(hit.point)),
        normal: unturnDir([normal.x, -normal.y, -normal.z]),
        onMat: ground === null ? undefined : toLdu(ground),
      };
    },
    ray(x, y) {
      pointer.set(x, y);
      raycaster.setFromCamera(pointer, camera);
      const { origin, direction } = raycaster.ray;
      return { origin: unturn(toLdu(origin)), dir: unturnDir([direction.x, -direction.y, -direction.z]) };
    },
    turnModel(next) {
      turn = next;
      // The same turn in three.js axes (y and z flipped, studs not LDU): D r D, and t scaled and flipped.
      const m = new Matrix4();
      if (next !== undefined) {
        const f = [1, -1, -1];
        const e = (i: number, j: number): number => (f[i] ?? 1) * r3(i * 3 + j) * (f[j] ?? 1);
        m.set(
          e(0, 0),
          e(0, 1),
          e(0, 2),
          next.t[0] / LDU_PER_STUD,
          e(1, 0),
          e(1, 1),
          e(1, 2),
          -next.t[1] / LDU_PER_STUD,
          e(2, 0),
          e(2, 1),
          e(2, 2),
          -next.t[2] / LDU_PER_STUD,
          0,
          0,
          0,
          1,
        );
      }
      root.matrix.copy(m);
      root.matrixWorldNeedsUpdate = true;
    },
    shown,
    frame(min, max) {
      const corners = [0, 1, 2, 3, 4, 5, 6, 7].map((c) =>
        toWorld(shown([c & 1 ? max[0] : min[0], c & 2 ? max[1] : min[1], c & 4 ? max[2] : min[2]])),
      );
      const box = new Box3().setFromPoints(corners);
      const centre = box.getCenter(new Vector3());
      const shift = centre.clone().sub(controls.target);
      controls.target.copy(centre);
      camera.position.add(shift);
      // Far enough back that the whole box fits the view, with room round it.
      const radius = Math.max(box.getSize(new Vector3()).length() / 2, 3);
      const want = Math.min((radius / Math.sin((camera.fov * Math.PI) / 360)) * 1.3, controls.maxDistance);
      camera.position.sub(centre).setLength(want).add(centre);
      controls.update();
    },
    thumbnail(data, size) {
      if (thumbs === undefined) {
        const renderer = new WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
        const s = new Scene();
        s.add(new HemisphereLight("#ffffff", "#8a8f99", 1.6), new AmbientLight(0xffffff, 0.3));
        const light = new DirectionalLight(0xffffff, 1.8);
        light.position.set(-3, 6, 4);
        s.add(light);
        thumbs = { renderer, scene: s, camera: new PerspectiveCamera(26, 1, 0.1, 500) };
      }
      thumbs.renderer.setSize(size, size, false);
      thumbs.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      const mesh = new Mesh(bakedGeometry(data), materials.materials);
      thumbs.scene.add(mesh);
      const box = new Box3().setFromObject(mesh);
      const centre = box.getCenter(new Vector3());
      const radius = box.getSize(new Vector3()).length() / 2;
      const distance = radius / Math.sin((thumbs.camera.fov * Math.PI) / 360);
      thumbs.camera.position.copy(centre).add(new Vector3(0.62, 0.55, 0.78).setLength(distance));
      thumbs.camera.lookAt(centre);
      thumbs.renderer.render(thumbs.scene, thumbs.camera);
      const url = thumbs.renderer.domElement.toDataURL("image/png");
      thumbs.scene.remove(mesh);
      mesh.geometry.dispose();
      return url;
    },
    dispose() {
      controls.dispose();
      for (const mesh of meshes.values()) drop(mesh);
      drop(ghost);
      for (const mesh of hintMeshes) drop(mesh);
      for (const m of hintLooks) m.dispose();
      thumbs?.renderer.dispose();
      thumbs?.renderer.forceContextLoss();
      viewport.dispose();
    },
  };
}
