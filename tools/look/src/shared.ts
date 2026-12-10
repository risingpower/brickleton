import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join, resolve } from "node:path";

export const repoRoot = resolve(import.meta.dirname, "../../..");
export const webRoot = join(repoRoot, "apps/web");
export const artifactsRoot = join(repoRoot, "artifacts/look");
export const budgetPath = join(repoRoot, "perf-budget.json");

export type PowerSource = "ac" | "battery" | "unknown";

export interface Metrics {
  readonly scene: string;
  readonly capturedAt: string;
  /** False if anything made the measurement untrustworthy; see invalidReasons. */
  readonly valid: boolean;
  readonly invalidReasons: readonly string[];
  readonly visibleThroughout: boolean;
  readonly power: PowerSource;
  readonly gpu: { readonly renderer: string; readonly vendor: string };
  readonly browser: string;
  readonly viewport: { readonly width: number; readonly height: number; readonly devicePixelRatio: number };
  readonly measuredView: string;
  readonly sampleSeconds: number;
  readonly frames: number;
  readonly avgFps: number;
  readonly p95FrameMs: number;
  readonly drawCalls: number;
  readonly triangles: number;
  readonly views: Readonly<
    Record<string, { readonly drawCalls: number; readonly triangles: number; readonly screenshot: string }>
  >;
  readonly gpuMemory: { readonly estimatedBytes: number | null; readonly note: string };
}

export function sceneNames(): string[] {
  return readdirSync(join(webRoot, "src/scenes"))
    .filter((file) => file.endsWith(".ts") && file !== "index.ts")
    .map((file) => file.slice(0, -3))
    .sort();
}

export function metricsPath(scene: string): string {
  return join(artifactsRoot, scene, "metrics.json");
}

/** Minimal CDP surface the window watcher needs (satisfied by playwright-core's CDPSession). */
export interface CdpLike {
  send(method: "Browser.getWindowForTarget"): Promise<{ windowId: number }>;
  send(method: "Browser.getWindowBounds", params: { windowId: number }): Promise<{ bounds: { windowState?: string } }>;
}

/**
 * Polls the real browser window state while `during` runs. The page's own
 * visibilityState can't be trusted under automation with backgrounding
 * disabled, so this is the authoritative "stayed visible" signal.
 */
export async function watchWindow<T>(
  cdp: CdpLike,
  during: Promise<T>,
  intervalMs = 100,
): Promise<{ result: T; states: string[] }> {
  const { windowId } = await cdp.send("Browser.getWindowForTarget");
  const states = new Set<string>();
  let done = false;
  const poll = (async () => {
    while (!done) {
      const { bounds } = await cdp.send("Browser.getWindowBounds", { windowId });
      states.add(bounds.windowState ?? "unknown");
      await new Promise((resolve) => setTimeout(resolve, intervalMs));
    }
  })();
  try {
    return { result: await during, states: [...states] };
  } finally {
    done = true;
    await poll;
  }
}

export const WARMUP_MS = 2_000;
export const SAMPLE_MS = 10_000;
export const VIEWPORT = { width: 1280, height: 800 };
/** A gap this long between frames means the page was throttled or not presented. */
export const STALL_MS = 250;
export const SOFTWARE_RENDERER = /swiftshader|llvmpipe|softpipe|software|basic render|mesa offscreen/i;

// Chrome must not throttle or background a window the harness is driving, and
// frame rate is measured uncapped so regressions above the display rate show.
export const CHROME_ARGS = [
  "--disable-background-timer-throttling",
  "--disable-renderer-backgrounding",
  "--disable-backgrounding-occluded-windows",
  "--disable-gpu-vsync",
  "--disable-frame-rate-limit",
  "--ignore-gpu-blocklist",
  `--window-size=${VIEWPORT.width},${VIEWPORT.height + 100}`,
];

export function powerSource(): PowerSource {
  try {
    const out = execFileSync("pmset", ["-g", "batt"], { encoding: "utf8" });
    if (out.includes("'AC Power'")) return "ac";
    if (out.includes("'Battery Power'")) return "battery";
  } catch {
    // Not macOS or pmset unavailable.
  }
  return "unknown";
}

export function percentile(values: readonly number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, index)] ?? Number.NaN;
}
