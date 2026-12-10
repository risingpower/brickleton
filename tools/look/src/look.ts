// pnpm look <scene> | pnpm look:all
// Serves apps/web, opens it in the installed Chrome on the real GPU, writes
// screenshots from each fixed view and a metrics JSON to artifacts/look/<scene>/.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Page } from "playwright-core";
import { createServer } from "vite";
import {
  artifactsRoot,
  CHROME_ARGS,
  type Metrics,
  metricsPath,
  type PowerSource,
  percentile,
  powerSource,
  SAMPLE_MS,
  SOFTWARE_RENDERER,
  STALL_MS,
  sceneNames,
  VIEWPORT,
  WARMUP_MS,
  watchWindow,
  webRoot,
} from "./shared.ts";

interface PageInfo {
  readonly gpuRenderer: string;
  readonly gpuVendor: string;
  readonly devicePixelRatio: number;
  readonly views: readonly string[];
}

const round = (value: number, places = 2): number => Number(value.toFixed(places));

async function lookAt(page: Page, baseUrl: string, scene: string, browser: string): Promise<Metrics> {
  const outDir = join(artifactsRoot, scene);
  mkdirSync(outDir, { recursive: true });
  const powerBefore = powerSource();

  await page.goto(`${baseUrl}?scene=${encodeURIComponent(scene)}`);
  await page.bringToFront();
  await page.waitForFunction(() => window.__look !== undefined || window.__lookError !== undefined, null, {
    timeout: 30_000,
  });
  const error = await page.evaluate(() => window.__lookError);
  if (error !== undefined) throw new Error(`Scene "${scene}" failed to load: ${error}`);

  const info = await page.evaluate((): PageInfo => {
    const look = window.__look;
    if (!look) throw new Error("window.__look missing");
    return {
      gpuRenderer: look.gpuRenderer,
      gpuVendor: look.gpuVendor,
      devicePixelRatio: look.devicePixelRatio,
      views: [...look.views],
    };
  });
  console.log(`GPU renderer: ${info.gpuRenderer}`);
  if (SOFTWARE_RENDERER.test(info.gpuRenderer) || SOFTWARE_RENDERER.test(info.gpuVendor)) {
    throw new Error(
      `SOFTWARE RENDERER DETECTED: "${info.gpuRenderer}" (${info.gpuVendor}). Measurements would be meaningless; refusing to run.`,
    );
  }

  const views: Record<string, { drawCalls: number; triangles: number; screenshot: string }> = {};
  for (const view of info.views) {
    await page.evaluate((name) => window.__look?.setView(name), view);
    const screenshot = `${view}.png`;
    await page.screenshot({ path: join(outDir, screenshot) });
    const stats = await page.evaluate(() => window.__look?.sample(100));
    if (!stats) throw new Error("sample() returned nothing");
    views[view] = { drawCalls: stats.drawCalls, triangles: stats.triangles, screenshot };
  }

  const measuredView = info.views[0];
  if (measuredView === undefined) throw new Error(`Scene "${scene}" has no views`);
  await page.evaluate((name) => window.__look?.setView(name), measuredView);
  await page.evaluate((ms) => window.__look?.sample(ms), WARMUP_MS);
  const cdp = await page.context().newCDPSession(page);
  const watched = await watchWindow(
    cdp,
    page.evaluate((ms) => window.__look?.sample(ms), SAMPLE_MS),
  );
  await cdp.detach();
  const sample: LookSample | undefined = watched.result;
  if (!sample) throw new Error("sample() returned nothing");
  const windowHidden = watched.states.some((state) => state !== "normal" && state !== "maximized");
  const longestFrameMs = Math.max(0, ...sample.frameTimesMs);
  const gpuBytes = await page.evaluate(() => window.__look?.gpuBytesEstimate() ?? null);
  const powerAfter = powerSource();
  const power: PowerSource = powerBefore === powerAfter ? powerBefore : "battery";

  const invalidReasons: string[] = [];
  if (sample.hiddenAtAnyPoint) invalidReasons.push("page reported hidden during sampling");
  if (windowHidden) invalidReasons.push(`browser window left the visible state (${watched.states.join(", ")})`);
  if (longestFrameMs > STALL_MS) invalidReasons.push(`frames stalled for ${round(longestFrameMs)} ms`);
  if (sample.frameTimesMs.length === 0) invalidReasons.push("no frames sampled");

  const metrics: Metrics = {
    scene,
    capturedAt: new Date().toISOString(),
    valid: invalidReasons.length === 0,
    invalidReasons,
    visibleThroughout: !sample.hiddenAtAnyPoint && !windowHidden && longestFrameMs <= STALL_MS,
    power,
    gpu: { renderer: info.gpuRenderer, vendor: info.gpuVendor },
    browser,
    viewport: { ...VIEWPORT, devicePixelRatio: info.devicePixelRatio },
    measuredView,
    sampleSeconds: round(sample.durationMs / 1000, 3),
    frames: sample.frameTimesMs.length,
    avgFps: round(sample.frameTimesMs.length / (sample.durationMs / 1000), 1),
    p95FrameMs: round(percentile(sample.frameTimesMs, 95)),
    drawCalls: sample.drawCalls,
    triangles: sample.triangles,
    views,
    gpuMemory: {
      estimatedBytes: gpuBytes,
      note: "Estimate from scene geometry and texture sizes; WebGL exposes no real GPU memory figure.",
    },
  };
  writeFileSync(metricsPath(scene), `${JSON.stringify(metrics, null, 2)}\n`);
  return metrics;
}

async function main(): Promise<void> {
  const arg = process.argv[2];
  const known = sceneNames();
  if (arg === undefined) throw new Error(`Usage: pnpm look <scene> | pnpm look:all. Scenes: ${known.join(", ")}`);
  const scenes = arg === "--all" ? known : [arg];
  for (const scene of scenes) {
    if (!known.includes(scene)) throw new Error(`Unknown scene "${scene}". Scenes: ${known.join(", ")}`);
  }

  const server = await createServer({ root: webRoot, logLevel: "warn", server: { port: 5199, strictPort: false } });
  await server.listen();
  const baseUrl = server.resolvedUrls?.local[0];
  if (baseUrl === undefined) throw new Error("Vite did not report a local URL");

  const browser = await chromium.launch({ channel: "chrome", headless: false, args: CHROME_ARGS });
  let invalid = false;
  try {
    const page = await browser.newPage({ viewport: VIEWPORT });
    for (const scene of scenes) {
      const m = await lookAt(page, baseUrl, scene, `Chrome ${browser.version()}`);
      console.log(
        `${scene}: ${m.avgFps} fps avg, p95 ${m.p95FrameMs} ms, ${m.drawCalls} draw calls, ${m.triangles} triangles, ` +
          `power ${m.power}, visible ${m.visibleThroughout} -> ${metricsPath(scene)}`,
      );
      if (!m.valid) {
        invalid = true;
        console.error(`INVALID RUN for ${scene}: ${m.invalidReasons.join("; ")}`);
      }
    }
  } finally {
    await browser.close();
    await server.close();
  }
  if (invalid) process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
