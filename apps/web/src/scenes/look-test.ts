import lookTestHtml from "../../../../docs/reference/look-test.html?raw";
import type { FixedScene } from "./index.ts";

// The agreed look test, shown unchanged over the viewport so the
// harness screenshots the reference the game is judged against. Its own buttons set the views.
let frame: HTMLIFrameElement | undefined;

async function ready(): Promise<Document> {
  const doc = frame?.contentDocument;
  if (!frame || !doc) throw new Error("look-test frame missing");
  const deadline = performance.now() + 30_000;
  // The page hides #loading once its scene is built (three.js loads from a CDN).
  while (doc.getElementById("loading")?.hidden !== true || doc.getElementById("scene") === null) {
    if (performance.now() > deadline) throw new Error("look-test did not finish loading");
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return doc;
}

export const scene: FixedScene = {
  views: [
    { name: "day", position: [0, 40, 40], target: [0, 0, 0] },
    { name: "evening", position: [0, 40, 40], target: [0, 0, 0] },
  ],
  build() {
    frame = document.createElement("iframe");
    frame.title = "Brickleton look test";
    frame.style.cssText = "position:fixed;inset:0;width:100%;height:100%;border:0;background:#cfe2ee";
    frame.srcdoc = lookTestHtml;
    document.body.append(frame);
  },
  async showView(name) {
    const doc = await ready();
    doc.getElementById(name)?.click();
    // Let the page settle: damping and the sky change take a few frames.
    for (let i = 0; i < 30; i++) await new Promise((resolve) => requestAnimationFrame(resolve));
  },
};
