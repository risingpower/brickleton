import { createViewport } from "@brickleton/render";
import { installLookApi } from "./look.ts";
import { scenes } from "./scenes/index.ts";

async function main(): Promise<void> {
  const canvas = document.querySelector<HTMLCanvasElement>("#view");
  if (!canvas) throw new Error("Missing #view canvas");
  const params = new URLSearchParams(window.location.search);
  // The scale test reads local data (data/bake/), so it is a page of its own, not a fixed scene.
  const scale = params.get("scale");
  if (scale !== null) {
    const { runScalePage } = await import("./scale/index.ts");
    await runScalePage(canvas, scale, params);
    return;
  }
  const name = params.get("scene");
  // No scene asked for: the game itself.
  if (name === null) {
    const { runGame } = await import("./game/game.ts");
    await runGame(canvas);
    return;
  }
  const viewport = createViewport(canvas);

  const load = scenes[name];
  if (!load) throw new Error(`Unknown scene "${name}". Known: ${Object.keys(scenes).join(", ")}`);
  const fixed = await load();
  fixed.build(viewport);
  const first = fixed.views[0];
  if (first) viewport.setView(first);
  installLookApi(name, fixed, viewport);
}

main().catch((error: unknown) => {
  window.__lookError = error instanceof Error ? error.message : String(error);
  window.__scaleError = window.__lookError;
  console.error(error);
});
