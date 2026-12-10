// pnpm scale-test [--set 60009] [--shots]
// Measures the scale test in the installed Chrome on the real GPU: load time, frame rate
// at default zoom and fully zoomed out, swap to full bricks and back, triangles drawn and memory.
// Writes screenshots and metrics.json to artifacts/scale-test/. Needs `pnpm bake <set>` first.
// --shots takes the screenshots only (quick, for judging the look).
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { chromium, type Page } from "playwright-core";
import { createServer } from "vite";
import {
  CHROME_ARGS,
  percentile,
  powerSource,
  repoRoot,
  SAMPLE_MS,
  SOFTWARE_RENDERER,
  STALL_MS,
  VIEWPORT,
  WARMUP_MS,
  watchWindow,
  webRoot,
} from "./shared.ts";

const outDir = join(repoRoot, "artifacts/scale-test");
const LOADS = 5;
const round = (value: number, places = 1): number => Number(value.toFixed(places));

async function openTown(page: Page, baseUrl: string, set: string): Promise<void> {
  await page.goto(`${baseUrl}?scale=town&set=${encodeURIComponent(set)}`);
  await page.bringToFront();
  await page.waitForFunction(() => window.__scale !== undefined || window.__scaleError !== undefined, null, {
    timeout: 120_000,
  });
  const error = await page.evaluate(() => window.__scaleError);
  if (error !== undefined) throw new Error(`town failed to load: ${error}`);
}

interface FrameRate {
  readonly view: string;
  readonly valid: boolean;
  readonly invalidReasons: readonly string[];
  readonly avgFps: number;
  readonly p95FrameMs: number;
  readonly worstFrameMs: number;
  readonly drawCalls: number;
  readonly triangles: number;
  readonly mainPassTriangles: number;
  readonly versions: Readonly<Record<string, number>>;
}

async function frameRate(page: Page, view: string): Promise<FrameRate> {
  await page.evaluate((name) => window.__scale?.setView(name), view);
  await page.evaluate((ms) => window.__scale?.sample(ms), WARMUP_MS);
  const cdp = await page.context().newCDPSession(page);
  const watched = await watchWindow(
    cdp,
    page.evaluate((ms) => window.__scale?.sample(ms), SAMPLE_MS),
  );
  await cdp.detach();
  const sample = watched.result;
  if (!sample) throw new Error("sample() returned nothing");
  const worst = Math.max(0, ...sample.frameTimesMs);
  const invalidReasons: string[] = [];
  if (sample.hiddenAtAnyPoint) invalidReasons.push("page hidden during sampling");
  if (watched.states.some((s) => s !== "normal" && s !== "maximized"))
    invalidReasons.push(`window left the visible state (${watched.states.join(", ")})`);
  if (worst > STALL_MS) invalidReasons.push(`frames stalled for ${round(worst)} ms`);
  return {
    view,
    valid: invalidReasons.length === 0,
    invalidReasons,
    avgFps: round(sample.frameTimesMs.length / (sample.durationMs / 1000)),
    p95FrameMs: round(percentile(sample.frameTimesMs, 95), 2),
    worstFrameMs: round(worst, 2),
    drawCalls: sample.drawCalls,
    triangles: sample.triangles,
    mainPassTriangles: sample.mainPassTriangles,
    versions: sample.versions,
  };
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    args: process.argv.slice(2),
    options: { set: { type: "string", default: "60009" }, shots: { type: "boolean", default: false } },
  });
  const set = values.set;
  mkdirSync(outDir, { recursive: true });
  const powerBefore = powerSource();

  const server = await createServer({ root: webRoot, logLevel: "warn", server: { port: 5199, strictPort: false } });
  await server.listen();
  const baseUrl = server.resolvedUrls?.local[0];
  if (baseUrl === undefined) throw new Error("Vite did not report a local URL");
  const browser = await chromium.launch({ channel: "chrome", headless: false, args: CHROME_ARGS });
  try {
    const page = await browser.newPage({ viewport: VIEWPORT });

    // Load time: the first navigation also warms Vite's transform cache, so it is reported apart.
    const loads: { loadMs: number; cacheLoadMs: number; timings: Readonly<Record<string, number>> }[] = [];
    for (let i = 0; i < (values.shots ? 1 : LOADS + 1); i++) {
      await openTown(page, baseUrl, set);
      const load = await page.evaluate(() => {
        const s = window.__scale;
        if (!s) throw new Error("no __scale");
        return { loadMs: s.loadMs, cacheLoadMs: s.cacheLoadMs, timings: s.timings };
      });
      loads.push(load);
    }
    const info = await page.evaluate(() => {
      const s = window.__scale;
      if (!s) throw new Error("no __scale");
      return { gpuRenderer: s.gpuRenderer, gpuVendor: s.gpuVendor, dpr: s.devicePixelRatio, views: [...s.views] };
    });
    console.log(`GPU renderer: ${info.gpuRenderer}`);
    if (SOFTWARE_RENDERER.test(info.gpuRenderer) || SOFTWARE_RENDERER.test(info.gpuVendor)) {
      throw new Error(`SOFTWARE RENDERER DETECTED: "${info.gpuRenderer}". Refusing to measure.`);
    }

    for (const view of info.views) {
      await page.evaluate((name) => window.__scale?.setView(name), view);
      // Let the frame settle (shadows refit, distance versions chosen) before the shot.
      await page.evaluate(() => window.__scale?.sample(300));
      await page.screenshot({ path: join(outDir, `town-${view}.png`) });
    }

    // Click a building in the close view: it opens as full bricks with the clicked part highlighted.
    await page.evaluate(() => window.__scale?.setView("close"));
    const target = await page.evaluate(() => {
      const s = window.__scale;
      if (!s) return undefined;
      for (let b = 0; b < s.buildings; b++) {
        const p = s.screenOf(b);
        if (p && p.x > 200 && p.x < 1080 && p.y > 150 && p.y < 650 && s.hitTest(p.x, p.y)?.building === b) return p;
      }
      return undefined;
    });
    let clickPick: ScalePick | undefined;
    if (target) {
      await page.mouse.click(target.x, target.y);
      await page.waitForFunction(() => window.__scale?.lastPick() !== undefined, null, { timeout: 10_000 });
      await page.evaluate(() => window.__scale?.sample(500));
      clickPick = await page.evaluate(() => window.__scale?.lastPick());
      await page.screenshot({ path: join(outDir, "town-close-opened.png") });
      await page.mouse.click(target.x, target.y);
      await page.evaluate(() => window.__scale?.sample(300));
    }
    // Side by side per model: full bricks, then near, mid and far, each from the same camera with
    // the same part highlighted, laid out as one labelled sheet.
    const manifest = JSON.parse(readFileSync(join(repoRoot, "data/bake", set, "manifest.json"), "utf8")) as {
      models: { key: string }[];
    };
    const compared: { model: string; partId: string; screenshot: string; triangles: Record<string, number> }[] = [];
    for (const { key } of manifest.models) {
      const shots: { version: string; png: Buffer; triangles: number }[] = [];
      let partId = "";
      for (const version of ["full", "near", "mid", "far"]) {
        await page.goto(`${baseUrl}?scale=compare&set=${encodeURIComponent(set)}&model=${key}&version=${version}`);
        await page.waitForFunction(() => window.__compare !== undefined || window.__scaleError !== undefined, null, {
          timeout: 60_000,
        });
        const error = await page.evaluate(() => window.__scaleError);
        if (error !== undefined) throw new Error(`compare ${key} ${version} failed: ${error}`);
        await page.evaluate(() => window.__compare?.ready());
        const png = await page.screenshot({ path: join(outDir, `compare-${key}-${version}.png`) });
        const state = await page.evaluate(() => ({
          partId: window.__compare?.partId ?? "",
          triangles: window.__compare?.triangles ?? 0,
        }));
        partId = state.partId;
        shots.push({ version, png, triangles: state.triangles });
      }
      const full = shots[0]?.triangles ?? 1;
      const cell = (s: { version: string; png: Buffer; triangles: number }): string =>
        `<figure><img src="data:image/png;base64,${s.png.toString("base64")}"><figcaption><b>${s.version === "full" ? "Full bricks" : `Baked ${s.version}`}</b> ${s.triangles.toLocaleString("en-GB")} triangles${s.version === "full" ? "" : ` (${((100 * s.triangles) / full).toFixed(1)}%)`}</figcaption></figure>`;
      await page.setContent(
        `<!doctype html><style>body{margin:0;background:#f7f7f4;font:14px system-ui;color:#1e2329}main{display:grid;grid-template-columns:1fr 1fr;gap:6px;padding:6px}figure{margin:0;position:relative}img{width:100%;display:block;border-radius:6px}figcaption{position:absolute;left:10px;top:8px;background:#f7f7f4e6;padding:4px 8px;border-radius:6px}header{padding:8px 12px 0;font-weight:600}</style><header>${key}: highlighted part ${partId}</header><main>${shots.map(cell).join("")}</main>`,
      );
      const screenshot = `compare-${key}.png`;
      await page.screenshot({ path: join(outDir, screenshot), fullPage: true });
      compared.push({
        model: key,
        partId,
        screenshot,
        triangles: Object.fromEntries(shots.map((s) => [s.version, s.triangles])),
      });
    }
    await openTown(page, baseUrl, set);

    if (values.shots) {
      console.log(`screenshots in ${outDir}; clicked ${clickPick?.partId ?? "nothing"}`);
      return;
    }

    const rates = [await frameRate(page, "default"), await frameRate(page, "zoomed-out")];
    // Again at device pixel ratio 2: the laptop's own Retina screen, four times the pixels.
    const retina = await browser.newPage({ viewport: VIEWPORT, deviceScaleFactor: 2 });
    await openTown(retina, baseUrl, set);
    const retinaRates = [await frameRate(retina, "default"), await frameRate(retina, "zoomed-out")];
    await retina.screenshot({ path: join(outDir, "town-zoomed-out-retina.png") });
    await retina.close();
    await page.bringToFront();

    // Swap: one building of each model, in the default view. The first open of a model fetches and
    // builds its full-brick mesh; the second is the steady state.
    await page.evaluate(() => window.__scale?.setView("default"));
    const swaps = await page.evaluate(async () => {
      const s = window.__scale;
      if (!s) throw new Error("no __scale");
      const out = [];
      // The page's first pixel readback (how swap() knows the GPU finished) costs ANGLE about 300 ms
      // once; pay it on a no-op so it is not charged to a swap. The app itself never reads back.
      await s.swap(0, false);
      // Opening a building whose model has not been opened yet loads its full-brick mesh (fetchMs > 0):
      // one such first open per model, then the same building again warm.
      for (let building = 0; building < s.buildings && out.length < 5; building++) {
        const first = await s.swap(building, true);
        const firstClose = await s.swap(building, false);
        if (first.fetchMs === 0) continue;
        const again = await s.swap(building, true);
        const againClose = await s.swap(building, false);
        out.push({ building, first, firstClose, again, againClose });
      }
      return out;
    });
    const memory = await page.evaluate(() => window.__scale?.memory());

    const powerAfter = powerSource();
    const power = powerBefore === powerAfter ? powerBefore : "battery";
    const timed = loads.slice(1);
    const median = (xs: number[]): number => percentile(xs, 50);
    const metrics = {
      set,
      capturedAt: new Date().toISOString(),
      power,
      valid: power === "ac" && [...rates, ...retinaRates].every((r) => r.valid),
      gpu: { renderer: info.gpuRenderer, vendor: info.gpuVendor },
      browser: `Chrome ${browser.version()}`,
      viewport: { ...VIEWPORT, devicePixelRatio: info.dpr },
      load: {
        runs: timed.length,
        medianLoadMs: round(median(timed.map((l) => l.loadMs))),
        medianCacheLoadMs: round(median(timed.map((l) => l.cacheLoadMs))),
        firstNavigationLoadMs: round(loads[0]?.loadMs ?? Number.NaN),
        runsDetail: timed,
        note: "loadMs: navigation start to the first frame with all 60 buildings. cacheLoadMs: from the town module starting (fetch, decode, build, first frame).",
      },
      frameRates: rates,
      frameRatesRetina: retinaRates,
      swaps,
      swapWorstRoundTripMs: round(Math.max(...swaps.map((s) => s.again.totalMs + s.againClose.totalMs))),
      swapWorstFirstRoundTripMs: round(Math.max(...swaps.map((s) => s.first.totalMs + s.firstClose.totalMs))),
      click: clickPick ?? null,
      compared,
      memory,
    };
    writeFileSync(join(outDir, "metrics.json"), `${JSON.stringify(metrics, null, 2)}\n`);
    for (const r of [...rates, ...retinaRates.map((r) => ({ ...r, view: `${r.view} @2x` }))]) {
      console.log(
        `${r.view}: ${r.avgFps} fps, p95 ${r.p95FrameMs} ms, ${r.drawCalls} calls, ${r.triangles} tris (${r.mainPassTriangles} main pass), versions ${JSON.stringify(r.versions)}${r.valid ? "" : ` INVALID: ${r.invalidReasons.join("; ")}`}`,
      );
    }
    console.log(
      `load median ${metrics.load.medianLoadMs} ms (cache part ${metrics.load.medianCacheLoadMs} ms); swap worst round trip ${metrics.swapWorstRoundTripMs} ms (first ${metrics.swapWorstFirstRoundTripMs} ms); power ${power}`,
    );
    console.log(`-> ${join(outDir, "metrics.json")}`);
    if (!metrics.valid) process.exitCode = 1;
  } finally {
    await browser.close();
    await server.close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
