import { runCompare } from "./compare-page.ts";
import { runTown } from "./town-page.ts";

export async function runScalePage(canvas: HTMLCanvasElement, page: string, params: URLSearchParams): Promise<void> {
  const set = params.get("set") ?? "60009";
  if (page === "town") return runTown(canvas, set);
  if (page === "compare") return runCompare(canvas, set, params);
  throw new Error(`Unknown scale page "${page}"`);
}
