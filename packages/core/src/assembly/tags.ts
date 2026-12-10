import type { Assembly } from "./types.ts";

/** Tag on every twin of an official set. */
export const TWIN_TAG = "twin";

/** Twins of official sets can never be exported for trading. */
export function canExportForTrading(assembly: Pick<Assembly, "tags">): boolean {
  return !assembly.tags.includes(TWIN_TAG);
}
