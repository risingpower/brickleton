import type { Viewport } from "@brickleton/render";
import type { FixedScene } from "./scenes/index.ts";

/** What the look harness (tools/look) drives through window.__look. */
export interface LookApi {
  readonly scene: string;
  readonly gpuRenderer: string;
  readonly gpuVendor: string;
  readonly devicePixelRatio: number;
  readonly views: readonly string[];
  setView(name: string): Promise<void>;
  sample(durationMs: number): Promise<LookSample>;
  gpuBytesEstimate(): number;
}

export interface LookSample {
  readonly durationMs: number;
  readonly frameTimesMs: readonly number[];
  readonly hiddenAtAnyPoint: boolean;
  readonly drawCalls: number;
  readonly triangles: number;
}

declare global {
  interface Window {
    __look?: LookApi;
    __lookError?: string;
  }
}

export function installLookApi(name: string, fixed: FixedScene, viewport: Viewport): void {
  const frameWaiters: Array<(time: number) => void> = [];
  viewport.onFrame((time) => {
    for (const waiter of frameWaiters.splice(0)) waiter(time);
  });
  const nextFrame = (): Promise<number> => new Promise((resolve) => frameWaiters.push(resolve));

  window.__look = {
    scene: name,
    gpuRenderer: viewport.gpuRenderer,
    gpuVendor: viewport.gpuVendor,
    devicePixelRatio: window.devicePixelRatio,
    views: fixed.views.map((view) => view.name),
    async setView(viewName) {
      const view = fixed.views.find((candidate) => candidate.name === viewName);
      if (!view) throw new Error(`Scene "${name}" has no view "${viewName}"`);
      viewport.setView(view);
      await fixed.showView?.(viewName);
      for (let i = 0; i < 3; i++) await nextFrame();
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
      if (document.visibilityState !== "visible") hidden = true;
      const { drawCalls, triangles } = viewport.lastFrame();
      return { durationMs: now - start, frameTimesMs, hiddenAtAnyPoint: hidden, drawCalls, triangles };
    },
    gpuBytesEstimate: () => viewport.estimateGpuBytes(),
  };
}
