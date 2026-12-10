// When pnpm perf fails on frame rate: does it look like the machine was busy rather than the code slower? The scene
// drew what its budget says (the same draw calls and triangles) and other apps are using the processor or the screen,
// so it says which, and what to close. It only explains: the check still fails.
import { execFileSync } from "node:child_process";
import { cpus, loadavg } from "node:os";
import { basename } from "node:path";

export interface Busy {
  /** The app, as a person knows it ("Google Chrome", "WindowServer"). */
  readonly name: string;
  /** Its processes' CPU, summed (100 is one core). */
  readonly cpu: number;
}

/** What a process's path says the app is: the .app it's inside, else its own name. */
export function appOf(path: string): string {
  const app = path.match(/\/([^/]+)\.app\//)?.[1];
  return app ?? basename(path);
}

/** The apps using the most CPU now (from `ps`), this process and its children aside, busiest first. */
export function busyApps(lines: readonly string[], minCpu = 15): Busy[] {
  const sums = new Map<string, number>();
  for (const line of lines) {
    const m = line.trim().match(/^([\d.]+)\s+(.+)$/);
    if (m === null) continue;
    const cpu = Number(m[1]);
    const name = appOf(m[2] ?? "");
    if (!Number.isFinite(cpu) || name === "node" || name === "ps") continue;
    sums.set(name, (sums.get(name) ?? 0) + cpu);
  }
  return [...sums]
    .map(([name, cpu]) => ({ name, cpu: Math.round(cpu) }))
    .filter((b) => b.cpu >= minCpu)
    .sort((a, b) => b.cpu - a.cpu);
}

const WHAT: readonly [RegExp, string][] = [
  [/^Google Chrome|^Chromium|^Safari|^Firefox|^Arc$/, "a browser tab (the game open, or another test run)"],
  [/^WindowServer$/, "drawing the screen: screen sharing, recording or a busy display"],
  [/^zoom|^Microsoft Teams|^Slack|^Discord|^FaceTime/i, "a call or screen share"],
  [/^python|^pytest|^Python$/i, "Python jobs (another project's tests?)"],
  [/^mds|^mdworker|^Spotlight/, "Spotlight indexing"],
];

/**
 * Why a frame-rate failure looks like a busy machine, in a few lines for the person, or none if nothing says so: the
 * scene unchanged (its draw calls and triangles as budgeted) and something else busy (an app, or a high load).
 */
export function contended(
  scene: { readonly drawCalls: number; readonly triangles: number },
  budget: { readonly drawCalls: number; readonly triangles: number },
  busy: readonly Busy[],
  load: number,
  cores: number,
): string[] {
  if (scene.drawCalls > budget.drawCalls || scene.triangles > budget.triangles) return [];
  const loaded = load > cores * 0.75;
  if (busy.length === 0 && !loaded) return [];
  const lines = [
    `The scene drew what its budget says (${scene.drawCalls} draw calls, ${scene.triangles} triangles), so this looks like a busy machine, not slower code:`,
    ...busy.slice(0, 5).map((b) => {
      const what = WHAT.find(([re]) => re.test(b.name))?.[1];
      return `  ${b.name} is using ${b.cpu}% CPU${what === undefined ? "" : ` (${what})`}`;
    }),
    ...(loaded ? [`  the load is ${load.toFixed(1)} on ${cores} cores`] : []),
    "Close what you can and push again. The check still fails until it measures within budget.",
  ];
  return lines;
}

/** The machine now: the busiest apps and the 1-minute load. */
export function machineNow(): { busy: Busy[]; load: number; cores: number } {
  let lines: string[] = [];
  try {
    lines = execFileSync("ps", ["-Ao", "pcpu=,comm="], { encoding: "utf8" }).split("\n");
  } catch {
    lines = [];
  }
  return { busy: busyApps(lines), load: loadavg()[0] ?? 0, cores: cpus().length };
}
