import type { CameraView, Viewport } from "@brickleton/render";

/** A fixed scene for the look harness: built once, viewed from fixed cameras. */
export interface FixedScene {
  readonly views: readonly CameraView[];
  build(viewport: Viewport): void;
  /** Called after the camera is set for a view, for scenes that change more than the camera. */
  showView?(name: string): Promise<void>;
}

export const scenes: Readonly<Record<string, () => Promise<FixedScene>>> = {
  "empty-baseplate": async () => (await import("./empty-baseplate.ts")).scene,
  "look-test": async () => (await import("./look-test.ts")).scene,
};
