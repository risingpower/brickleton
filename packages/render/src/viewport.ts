import {
  ACESFilmicToneMapping,
  AmbientLight,
  BufferGeometry,
  CanvasTexture,
  Color,
  DirectionalLight,
  Fog,
  HalfFloatType,
  HemisphereLight,
  InstancedMesh,
  Mesh,
  type Object3D,
  PCFShadowMap,
  PerspectiveCamera,
  PMREMGenerator,
  Scene,
  SRGBColorSpace,
  Texture,
  Vector3,
  WebGLRenderer,
  WebGLRenderTarget,
} from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { GTAOPass } from "three/addons/postprocessing/GTAOPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { NIGHT } from "./baked.ts";

/** Distance fog range (studs) for the game look: keeps the island crisp and dissolves the ocean into the horizon before camera.far (2000). */
export const FOG_NEAR = 650;
export const FOG_FAR = 1850;

export interface Atmosphere {
  readonly skyTop: string;
  readonly skyMid: string;
  readonly skyHorizon: string;
  readonly fogColor: string;
  readonly hemisphereSky: string;
  readonly hemisphereGround: string;
  readonly hemisphereIntensity: number;
  readonly sunColor: string;
  readonly sunIntensity: number;
  readonly environmentIntensity: number;
}

interface AtmosphereStop {
  readonly skyTop: string;
  readonly skyMid: string;
  readonly skyHorizon: string;
  readonly hemisphereSky: string;
  readonly hemisphereGround: string;
  readonly hemisphereIntensity: number;
  readonly sunColor: string;
  readonly sunIntensity: number;
  readonly environmentIntensity: number;
}

const DAY_STOP: AtmosphereStop = {
  skyTop: "#9cc3dd",
  skyMid: "#c2dceb",
  skyHorizon: "#e3eef3",
  hemisphereSky: "#e6f1ff",
  hemisphereGround: "#5d6b4c",
  hemisphereIntensity: 0.65,
  sunColor: "#fff6e8",
  sunIntensity: 2.4,
  environmentIntensity: 0.55,
};

const SUNSET_STOP: AtmosphereStop = {
  skyTop: "#4b3d7a",
  skyMid: "#e8836b",
  skyHorizon: "#ffb87a",
  hemisphereSky: "#ffd1b3",
  hemisphereGround: "#4a3a4c",
  hemisphereIntensity: 0.52,
  sunColor: "#ff9b54",
  sunIntensity: 1.85,
  environmentIntensity: 0.38,
};

const NIGHT_STOP: AtmosphereStop = {
  skyTop: "#0b1530",
  skyMid: "#1c2948",
  skyHorizon: "#33405f",
  hemisphereSky: "#8ea3d8",
  hemisphereGround: "#1c2230",
  hemisphereIntensity: 0.25,
  sunColor: "#a9b9ff",
  sunIntensity: 0.35,
  environmentIntensity: 0.13,
};

/**
 * Computes sky, horizon fog, and lighting parameters for `night` in [0, 1], interpolating smoothly
 * from daylight (0) through a warm Miami golden-hour sunset (0.5) to evening/night (1).
 */
export function atmosphereAt(night: number): Atmosphere {
  const n = Math.min(1, Math.max(0, night));
  const from = n <= 0.5 ? DAY_STOP : SUNSET_STOP;
  const to = n <= 0.5 ? SUNSET_STOP : NIGHT_STOP;
  const t = n <= 0.5 ? n * 2 : (n - 0.5) * 2;
  const mixHex = (a: string, b: string): string => `#${new Color(a).lerp(new Color(b), t).getHexString()}`;
  const mixNum = (a: number, b: number): number => a + (b - a) * t;
  const skyHorizon = mixHex(from.skyHorizon, to.skyHorizon);
  return {
    skyTop: mixHex(from.skyTop, to.skyTop),
    skyMid: mixHex(from.skyMid, to.skyMid),
    skyHorizon,
    fogColor: skyHorizon,
    hemisphereSky: mixHex(from.hemisphereSky, to.hemisphereSky),
    hemisphereGround: mixHex(from.hemisphereGround, to.hemisphereGround),
    hemisphereIntensity: mixNum(from.hemisphereIntensity, to.hemisphereIntensity),
    sunColor: mixHex(from.sunColor, to.sunColor),
    sunIntensity: mixNum(from.sunIntensity, to.sunIntensity),
    environmentIntensity: mixNum(from.environmentIntensity, to.environmentIntensity),
  };
}

export interface CameraView {
  readonly name: string;
  readonly position: readonly [number, number, number];
  readonly target: readonly [number, number, number];
}

export interface FrameStats {
  /** Every draw call in the frame, shadow and post-processing passes included. */
  readonly drawCalls: number;
  /** Every triangle submitted in the frame, shadow and post-processing passes included. */
  readonly triangles: number;
}

/**
 * "plain" (default) is the original viewport the fixed scenes were budgeted with. "game" is the
 * agreed look (docs/reference/look-test.html): ACES tone mapping, a room environment, a sky
 * gradient, hemisphere light and a warm sun with soft 4096 shadows, and GTAO.
 */
export interface ViewportOptions {
  readonly look?: "plain" | "game";
}

export interface Viewport {
  readonly scene: Scene;
  readonly camera: PerspectiveCamera;
  readonly sun: DirectionalLight;
  readonly canvas: HTMLCanvasElement;
  readonly gpuRenderer: string;
  readonly gpuVendor: string;
  add(object: Object3D): void;
  /**
   * Leaves an object out of the ambient-occlusion pass: a thin see-through layer on the ground (tyre
   * marks) would otherwise shade itself black there, whatever its colour or how faded.
   */
  withoutShading(object: Object3D): void;
  setView(view: CameraView): void;
  /** Stats from the most recent rendered frame. */
  lastFrame(): FrameStats;
  /** Estimated bytes of geometry and texture data in the scene. WebGL exposes no real GPU memory figure. */
  estimateGpuBytes(): number;
  /**
   * Day (0) to night (1), for the game look: the sky darkens, the sun turns to moonlight, and
   * see-through bricks (windows, lamps) glow. The plain look ignores it.
   */
  setNight(night: number): void;
  /**
   * Stops (true) or restarts drawing, for while another screen covers this one. Frame listeners stop with it, so
   * whatever runs on frames (the living town) waits too.
   */
  setPaused(paused: boolean): void;
  /** Called after every rendered frame with the requestAnimationFrame timestamp. */
  onFrame(listener: (time: number) => void): void;
  /** Called before every frame is rendered, after the camera is set. */
  onBeforeFrame(listener: () => void): void;
  /** A world point in normalised device coordinates. */
  project(x: number, y: number, z: number): { x: number; y: number };
  /**
   * Resolves when the GPU has finished the next frame rendered from now, so a change made before
   * calling is drawn, not just submitted.
   */
  frameDone(): Promise<void>;
  dispose(): void;
}

export function createViewport(canvas: HTMLCanvasElement, options: ViewportOptions = {}): Viewport {
  const game = options.look === "game";
  const renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(game ? Math.min(window.devicePixelRatio, 2) : window.devicePixelRatio);
  renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);
  renderer.shadowMap.enabled = true;
  // PCF with a blur radius is three.js's soft shadow now (PCFSoftShadowMap was removed).
  renderer.shadowMap.type = PCFShadowMap;

  const gl = renderer.getContext();
  const debugInfo = gl.getExtension("WEBGL_debug_renderer_info");
  const gpuRenderer = String(gl.getParameter(debugInfo ? debugInfo.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
  const gpuVendor = String(gl.getParameter(debugInfo ? debugInfo.UNMASKED_VENDOR_WEBGL : gl.VENDOR));

  const scene = new Scene();
  const sun = new DirectionalLight(0xffffff, 2.2);
  const hemisphere = new HemisphereLight("#e6f1ff", "#5d6b4c", 0.65);
  let fog: Fog | undefined;
  sun.castShadow = true;
  if (game) {
    const initial = atmosphereAt(0);
    renderer.toneMapping = ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1;
    scene.background = skyGradient(initial.skyTop, initial.skyMid, initial.skyHorizon);
    fog = new Fog(initial.fogColor, FOG_NEAR, FOG_FAR);
    scene.fog = fog;
    const pmrem = new PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();
    scene.environmentIntensity = initial.environmentIntensity;
    hemisphere.color.set(initial.hemisphereSky);
    hemisphere.groundColor.set(initial.hemisphereGround);
    hemisphere.intensity = initial.hemisphereIntensity;
    scene.add(hemisphere);
    sun.color.set(initial.sunColor);
    sun.intensity = initial.sunIntensity;
    sun.position.set(-12, 48, 34);
    sun.shadow.mapSize.set(4096, 4096);
    sun.shadow.bias = -0.0002;
    sun.shadow.normalBias = 0.02;
    sun.shadow.radius = 4;
  } else {
    scene.background = new Color(0xbfd8ef);
    scene.add(new AmbientLight(0xffffff, 0.6));
    sun.position.set(30, 50, 20);
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.left = -40;
    sun.shadow.camera.right = 40;
    sun.shadow.camera.top = 40;
    sun.shadow.camera.bottom = -40;
  }
  scene.add(sun);

  const camera = game
    ? new PerspectiveCamera(28, canvas.clientWidth / canvas.clientHeight, 1, 2000)
    : new PerspectiveCamera(45, canvas.clientWidth / canvas.clientHeight, 0.1, 2000);
  const listeners: Array<(time: number) => void> = [];
  const beforeListeners: Array<() => void> = [];
  const fenceWaiters: Array<() => void> = [];
  let composer: EffectComposer | undefined;
  let ao: GTAOPass | undefined;
  const unshaded: Object3D[] = [];
  if (game) {
    // Multisampled, so edges stay as smooth as the plain renderer's antialiasing.
    composer = new EffectComposer(renderer, new WebGLRenderTarget(1, 1, { type: HalfFloatType, samples: 4 }));
    composer.setSize(canvas.clientWidth, canvas.clientHeight);
    composer.addPass(new RenderPass(scene, camera));
    ao = new GTAOPass(scene, camera, 1, 1);
    ao.updateGtaoMaterial({ radius: 0.55, distanceExponent: 1.5, thickness: 1.2, scale: 1.0, samples: 16 });
    ao.blendIntensity = 0.85;
    // Objects left out of the occlusion pass are hidden while it draws its normals and depth.
    const pass = ao;
    const render = pass.render.bind(pass);
    pass.render = (...args: Parameters<GTAOPass["render"]>) => {
      const shown = unshaded.filter((o) => o.visible);
      for (const o of shown) o.visible = false;
      render(...args);
      for (const o of shown) o.visible = true;
    };
    composer.addPass(ao);
    composer.addPass(new OutputPass());
    // Several render calls make one frame, so frame stats are reset by hand.
    renderer.info.autoReset = false;
  }
  let stats: FrameStats = { drawCalls: 0, triangles: 0 };
  let handle = 0;
  let paused = false;

  const resize = (): void => {
    renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);
    composer?.setSize(canvas.clientWidth, canvas.clientHeight);
    camera.aspect = canvas.clientWidth / canvas.clientHeight;
    camera.updateProjectionMatrix();
  };
  window.addEventListener("resize", resize);

  const pixel = new Uint8Array(4);
  // Reading one pixel back makes the GPU finish everything drawn so far (a fence's status is only
  // updated when Chrome gets round to it, so polling one measures Chrome, not the GPU).
  const finish = (waiters: Array<() => void>): void => {
    const gl = renderer.getContext();
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    for (const resolve of waiters) resolve();
  };

  const loop = (time: number): void => {
    if (paused) {
      handle = requestAnimationFrame(loop);
      return;
    }
    for (const listener of beforeListeners) listener();
    if (composer) {
      renderer.info.reset();
      composer.render();
    } else {
      renderer.render(scene, camera);
    }
    stats = { drawCalls: renderer.info.render.calls, triangles: renderer.info.render.triangles };
    if (fenceWaiters.length > 0) finish(fenceWaiters.splice(0));
    for (const listener of listeners) listener(time);
    handle = requestAnimationFrame(loop);
  };
  handle = requestAnimationFrame(loop);

  return {
    scene,
    camera,
    sun,
    canvas,
    gpuRenderer,
    gpuVendor,
    add: (object) => {
      scene.add(object);
    },
    setView: (view) => {
      camera.position.set(...view.position);
      camera.lookAt(...view.target);
    },
    setNight(night) {
      if (!game) return;
      const n = Math.min(1, Math.max(0, night));
      NIGHT.value = n;
      const atmo = atmosphereAt(n);
      if (scene.background instanceof CanvasTexture) scene.background.dispose();
      scene.background = skyGradient(atmo.skyTop, atmo.skyMid, atmo.skyHorizon);
      fog?.color.set(atmo.fogColor);
      hemisphere.color.set(atmo.hemisphereSky);
      hemisphere.groundColor.set(atmo.hemisphereGround);
      hemisphere.intensity = atmo.hemisphereIntensity;
      sun.color.set(atmo.sunColor);
      sun.intensity = atmo.sunIntensity;
      scene.environmentIntensity = atmo.environmentIntensity;
    },
    setPaused(p) {
      paused = p;
    },
    withoutShading(object) {
      unshaded.push(object);
    },
    lastFrame: () => stats,
    estimateGpuBytes: () => estimateBytes(scene),
    onFrame: (listener) => {
      listeners.push(listener);
    },
    onBeforeFrame: (listener) => {
      beforeListeners.push(listener);
    },
    project(x, y, z) {
      camera.updateMatrixWorld();
      const p = new Vector3(x, y, z).project(camera);
      return { x: p.x, y: p.y };
    },
    frameDone: () =>
      new Promise<void>((resolve) => {
        fenceWaiters.push(resolve);
      }),
    dispose: () => {
      cancelAnimationFrame(handle);
      window.removeEventListener("resize", resize);
      if (scene.background instanceof CanvasTexture) scene.background.dispose();
      ao?.dispose();
      composer?.dispose();
      renderer.dispose();
    },
  };
}

function estimateBytes(root: Object3D): number {
  const geometries = new Set<BufferGeometry>();
  const textures = new Set<Texture>();
  let bytes = 0;
  root.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    if (object.geometry instanceof BufferGeometry) geometries.add(object.geometry);
    if (object instanceof InstancedMesh) bytes += object.instanceMatrix.array.byteLength;
    const materials: unknown[] = Array.isArray(object.material) ? object.material : [object.material];
    for (const material of materials) {
      if (typeof material !== "object" || material === null) continue;
      for (const value of Object.values(material)) {
        if (value instanceof Texture) textures.add(value);
      }
    }
  });
  for (const geometry of geometries) {
    for (const attribute of Object.values(geometry.attributes)) {
      if ("array" in attribute) bytes += attribute.array.byteLength;
    }
    if (geometry.index) bytes += geometry.index.array.byteLength;
  }
  for (const texture of textures) {
    const image: unknown = texture.image;
    if (typeof image === "object" && image !== null && "width" in image && "height" in image) {
      bytes += Number(image.width) * Number(image.height) * 4;
    }
  }
  return bytes;
}

function skyGradient(top: string, mid: string, bottom: string): CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 2;
  canvas.height = 256;
  const context = canvas.getContext("2d");
  if (context) {
    const gradient = context.createLinearGradient(0, 0, 0, 256);
    gradient.addColorStop(0, top);
    gradient.addColorStop(0.55, mid);
    gradient.addColorStop(1, bottom);
    context.fillStyle = gradient;
    context.fillRect(0, 0, 2, 256);
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}
