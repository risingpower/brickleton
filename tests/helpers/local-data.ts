// Tests that need local, never-committed data from data/ use this so they skip
// with a clear message on machines (or CI) where the files aren't present.
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, it } from "vitest";

export const dataRoot = resolve(import.meta.dirname, "../../data");

/** Paths under data/ that are missing. */
export function missingLocalData(paths: readonly string[]): string[] {
  return paths.filter((path) => !existsSync(join(dataRoot, path)));
}

/** describe() that skips, naming the missing files, unless every path under data/ exists. */
export function describeWithLocalData(name: string, paths: readonly string[], body: () => void): void {
  const missing = missingLocalData(paths);
  if (missing.length === 0) {
    describe(name, body);
    return;
  }
  const message = `needs local data not present: ${missing.map((path) => `data/${path}`).join(", ")}`;
  console.warn(`[skipped] ${name}: ${message}`);
  // The body is not run: describe.skip still collects it, and a body that reads the files would throw.
  describe.skip(`${name} [skipped: ${message}]`, () => {
    it.skip(message, () => {});
  });
}
