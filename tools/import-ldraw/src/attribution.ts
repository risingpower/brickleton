import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { AttributionEntry, AttributionFile } from "./types.ts";

export function readAttributionFile(filePath: string): AttributionFile {
  if (!existsSync(filePath)) {
    return { format: "brickleton.attribution", version: 1, entries: [] };
  }
  const parsed = JSON.parse(readFileSync(filePath, "utf8")) as Partial<AttributionFile>;
  const entries = Array.isArray(parsed.entries) ? (parsed.entries as AttributionEntry[]) : [];
  return { format: "brickleton.attribution", version: 1, entries };
}

/**
 * Appends or updates an attribution entry (matched by `entry.id`) in `ATTRIBUTION.json`,
 * keeping entries sorted by `id` for deterministic output.
 */
export function upsertAttribution(filePath: string, entry: AttributionEntry): AttributionFile {
  const existing = readAttributionFile(filePath);
  const filtered = existing.entries.filter((e) => e.id !== entry.id);
  const entries = [...filtered, entry].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const next: AttributionFile = {
    format: "brickleton.attribution",
    version: 1,
    entries,
  };
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, `${JSON.stringify(next, null, 2)}\n`);
  return next;
}
