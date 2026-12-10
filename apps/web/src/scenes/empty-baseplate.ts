import { createBaseplate } from "@brickleton/render";
import type { FixedScene } from "./index.ts";

export const scene: FixedScene = {
  views: [
    { name: "mayor", position: [0, 40, 40], target: [0, 0, 0] },
    { name: "overhead", position: [0, 70, 0.01], target: [0, 0, 0] },
    { name: "street", position: [-14, 2, 14], target: [10, 0, -10] },
  ],
  build(viewport) {
    viewport.add(createBaseplate(48));
  },
};
