// The scale test's town: 60 baked buildings on a grid. Click a building to open it as full bricks
// with the clicked part highlighted by its ID; click it again to close it.
import {
  type Building,
  type CameraView,
  createGround,
  createTown,
  createViewport,
  LOT_TOP,
  type PickResult,
  type TownModel,
} from "@brickleton/render";
import { type LoadTimings, loadModels } from "./load.ts";

/** Lot pitch in studs: the widest model (the helicopter, rotor included) is 38 studs across. */
const LOT = 44;
const COLUMNS = 10;
const ROWS = 6;
/** Studs of road between lots. */
const ROAD = 8;

export interface ScaleSample {
  readonly durationMs: number;
  readonly frameTimesMs: readonly number[];
  readonly hiddenAtAnyPoint: boolean;
  readonly drawCalls: number;
  readonly triangles: number;
  readonly mainPassTriangles: number;
  readonly versions: Readonly<Record<string, number>>;
}

export interface ScaleApi {
  readonly page: "town";
  readonly gpuRenderer: string;
  readonly gpuVendor: string;
  readonly devicePixelRatio: number;
  /** Milliseconds from navigation start to the first frame with every building drawn. */
  readonly loadMs: number;
  /** Milliseconds from this module starting to that first frame: the mesh cache part of loading. */
  readonly cacheLoadMs: number;
  readonly timings: LoadTimings & { readonly buildMs: number; readonly firstFrameMs: number };
  readonly views: readonly string[];
  readonly buildings: number;
  setView(name: string): Promise<void>;
  sample(durationMs: number): Promise<ScaleSample>;
  /**
   * Opens (true) or closes a building. Resolves once the GPU has finished the frame showing it,
   * with the time taken and where it went.
   */
  swap(
    building: number,
    full: boolean,
  ): Promise<{ totalMs: number; fetchMs: number; geometryMs: number; frameMs: number }>;
  /** Screen position of a building's middle, in CSS pixels, or undefined if off screen. */
  screenOf(building: number): { x: number; y: number } | undefined;
  lastPick(): PickResult | undefined;
  /** What a click at this point (CSS pixels) would hit, without clicking. */
  hitTest(x: number, y: number): PickResult | undefined;
  memory(): { jsHeapBytes: number | null; gpuBytesEstimate: number };
}

declare global {
  interface Window {
    __scale?: ScaleApi;
    __scaleError?: string;
  }
}

/** A seeded shuffle, so the town is the same every run. */
function shuffled<T>(items: readonly T[], seed: number): T[] {
  const out = [...items];
  let s = seed;
  const next = (): number => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    const a = out[i];
    const b = out[j];
    if (a === undefined || b === undefined) continue;
    out[i] = b;
    out[j] = a;
  }
  return out;
}

export function townLayout(modelCount: number): Building[] {
  const cells = Array.from({ length: COLUMNS * ROWS }, (_, i) => i);
  // Every model the same number of times, in a mixed order.
  const models = shuffled(
    cells.map((i) => i % modelCount),
    7,
  );
  const turns = shuffled(
    cells.map((i) => i % 4),
    13,
  );
  return cells.map((i) => ({
    id: `b${i}`,
    model: models[i] ?? 0,
    x: ((i % COLUMNS) - (COLUMNS - 1) / 2) * LOT,
    z: (Math.floor(i / COLUMNS) - (ROWS - 1) / 2) * LOT,
    y: LOT_TOP,
    turns: turns[i] ?? 0,
  }));
}

export const TOWN_VIEWS: readonly CameraView[] = [
  // A city-builder view: a neighbourhood of a dozen lots, as the town is played.
  { name: "default", position: [95, 105, 125], target: [0, 0, 0] },
  // Every building in view.
  { name: "zoomed-out", position: [330, 520, 560], target: [0, 0, 10] },
  // Standing in the street, looking down a road.
  { name: "street", position: [0, 3.5, 88], target: [0, 6, -40] },
];

/** The town views plus "close": on the first lot of the largest model, for the swap screenshot. */
function viewsFor(buildings: readonly Building[], models: readonly TownModel[]): CameraView[] {
  const volume = (m: TownModel): number =>
    m.bounds.max.reduce((product, max, axis) => product * (max - (m.bounds.min[axis] ?? 0)), 1);
  const largest = models.reduce((best, m, i) => (volume(m) > volume(models[best] ?? m) ? i : best), 0);
  const b = buildings.find((building) => building.model === largest) ?? buildings[0];
  const [x, z] = [b?.x ?? 0, b?.z ?? 0];
  return [...TOWN_VIEWS, { name: "close", position: [x + 50, 42, z + 62], target: [x, 5, z] }];
}

function nextFrame(): Promise<number> {
  return new Promise((resolve) => requestAnimationFrame(resolve));
}

export async function runTown(canvas: HTMLCanvasElement, set: string): Promise<void> {
  const moduleStart = performance.now();
  const viewport = createViewport(canvas, { look: "game" });
  const { models, timings } = await loadModels(set);
  const buildStart = performance.now();
  const buildings = townLayout(models.length);
  for (const object of createGround(buildings, LOT, ROAD)) viewport.add(object);
  const town = createTown(viewport, models);
  town.setBuildings(buildings);
  const views = viewsFor(buildings, models);
  const first = views[0];
  if (first) viewport.setView(first);
  const buildMs = performance.now() - buildStart;
  const frameStart = performance.now();
  // The first frame compiles the shaders and uploads every buffer; two frames make sure it was shown.
  await nextFrame();
  await nextFrame();
  const loaded = performance.now();

  let picked: PickResult | undefined;
  let busy = false;
  const pickAt = (clientX: number, clientY: number): PickResult | undefined => {
    const rect = canvas.getBoundingClientRect();
    return town.pick(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
  };
  canvas.addEventListener("click", (event) => {
    if (busy) return;
    const hit = pickAt(event.clientX, event.clientY);
    if (hit === undefined) return;
    busy = true;
    const open = !hit.full;
    picked = open ? hit : undefined;
    town
      .setFull(hit.building, open)
      .then(() => town.highlight(hit.building, open ? hit.partIndex : -1))
      .finally(() => {
        busy = false;
      });
  });

  window.__scale = {
    page: "town",
    gpuRenderer: viewport.gpuRenderer,
    gpuVendor: viewport.gpuVendor,
    devicePixelRatio: window.devicePixelRatio,
    loadMs: loaded,
    cacheLoadMs: loaded - moduleStart,
    timings: { ...timings, buildMs, firstFrameMs: loaded - frameStart },
    views: views.map((v) => v.name),
    buildings: buildings.length,
    async setView(name) {
      const view = views.find((v) => v.name === name);
      if (!view) throw new Error(`no view "${name}"`);
      viewport.setView(view);
      for (let i = 0; i < 5; i++) await nextFrame();
    },
    async sample(durationMs) {
      let hidden = document.visibilityState !== "visible";
      const onVisibility = (): void => {
        if (document.visibilityState !== "visible") hidden = true;
      };
      document.addEventListener("visibilitychange", onVisibility);
      const frameTimesMs: number[] = [];
      const start = await nextFrame();
      let previous = start;
      let now = start;
      while (now - start < durationMs) {
        now = await nextFrame();
        frameTimesMs.push(now - previous);
        previous = now;
      }
      document.removeEventListener("visibilitychange", onVisibility);
      const { drawCalls, triangles } = viewport.lastFrame();
      const stats = town.stats();
      return {
        durationMs: now - start,
        frameTimesMs,
        hiddenAtAnyPoint: hidden || document.visibilityState !== "visible",
        drawCalls,
        triangles,
        mainPassTriangles: stats.mainPassTriangles,
        versions: { ...stats.buildings, full: stats.full },
      };
    },
    async swap(building, full) {
      const start = performance.now();
      await town.setFull(building, full);
      const changed = performance.now();
      // On screen: the GPU has finished the first frame drawn after the change.
      await viewport.frameDone();
      const done = performance.now();
      return { totalMs: done - start, ...town.lastLoad(), frameMs: done - changed };
    },
    screenOf(building) {
      const p = town.project(building);
      if (p === undefined) return undefined;
      const rect = canvas.getBoundingClientRect();
      return { x: rect.left + ((p.x + 1) / 2) * rect.width, y: rect.top + ((1 - p.y) / 2) * rect.height };
    },
    lastPick: () => picked,
    hitTest: (x, y) => pickAt(x, y),
    memory() {
      const memory = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
      return { jsHeapBytes: memory?.usedJSHeapSize ?? null, gpuBytesEstimate: viewport.estimateGpuBytes() };
    },
  };
}
