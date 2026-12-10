// pnpm perf: compares artifacts/look/<scene>/metrics.json against perf-budget.json.
// Fails on any regression beyond tolerance, an invalid run, a run not on mains
// power, a missing measurement, or a measured scene with no budget.
import { existsSync, readFileSync } from "node:fs";
import { contended, machineNow } from "./contention.ts";
import { budgetPath, type Metrics, metricsPath, sceneNames } from "./shared.ts";

type Budgeted = "avgFps" | "p95FrameMs" | "drawCalls" | "triangles";

interface Budget {
  /** Allowed regression as a fraction of the budget value, per metric. */
  readonly tolerance: Readonly<Record<Budgeted, number>>;
  readonly scenes: Readonly<Record<string, Readonly<Record<Budgeted, number>>>>;
  /** Scenes that are screenshot references only (e.g. look-test, an iframe): not budgeted. */
  readonly reference?: readonly string[];
}

/** Higher is better for fps; lower is better for everything else. */
const HIGHER_IS_BETTER: Readonly<Record<Budgeted, boolean>> = {
  avgFps: true,
  p95FrameMs: false,
  drawCalls: false,
  triangles: false,
};

const budget = JSON.parse(readFileSync(budgetPath, "utf8")) as Budget;
const failures: string[] = [];
/** Scenes that failed on frame rate or frame time only, for the busy-machine note. */
const slow: { metrics: Metrics; limits: Readonly<Record<Budgeted, number>> }[] = [];

for (const scene of budget.reference ?? []) console.log(`skip ${scene}: reference scene, screenshots only`);
for (const scene of sceneNames()) {
  if (budget.reference?.includes(scene)) continue;
  if (!(scene in budget.scenes)) failures.push(`${scene}: no budget in perf-budget.json (adding one needs approval)`);
}

for (const [scene, limits] of Object.entries(budget.scenes)) {
  const path = metricsPath(scene);
  if (!existsSync(path)) {
    failures.push(`${scene}: no metrics at ${path}; run pnpm look ${scene}`);
    continue;
  }
  const metrics = JSON.parse(readFileSync(path, "utf8")) as Metrics;
  if (!metrics.valid) failures.push(`${scene}: invalid run (${metrics.invalidReasons.join("; ")})`);
  if (metrics.power !== "ac") failures.push(`${scene}: run was on ${metrics.power} power, not mains`);

  for (const key of Object.keys(HIGHER_IS_BETTER) as Budgeted[]) {
    const limit = limits[key];
    const actual = metrics[key];
    const tolerance = budget.tolerance[key];
    const bound = HIGHER_IS_BETTER[key] ? limit * (1 - tolerance) : limit * (1 + tolerance);
    const ok = HIGHER_IS_BETTER[key] ? actual >= bound : actual <= bound;
    const line = `${scene}.${key}: ${actual} (budget ${limit}, ${HIGHER_IS_BETTER[key] ? "min" : "max"} ${Number(bound.toFixed(2))})`;
    console.log(`${ok ? "ok  " : "FAIL"} ${line}`);
    if (!ok) failures.push(line);
    if (!ok && (key === "avgFps" || key === "p95FrameMs") && !slow.some((x) => x.metrics === metrics)) {
      slow.push({ metrics, limits });
    }
  }
}

if (failures.length > 0) {
  console.error(`\npnpm perf failed:\n  ${failures.join("\n  ")}`);
  const machine = slow.length > 0 ? machineNow() : undefined;
  for (const { metrics, limits } of slow) {
    const note = machine && contended(metrics, limits, machine.busy, machine.load, machine.cores);
    if (note && note.length > 0) console.error(`\n${note.join("\n")}`);
  }
  process.exitCode = 1;
} else {
  console.log("\npnpm perf: within budget");
}
