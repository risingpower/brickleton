// `import-reader steps <set>`: a set's booklet steps for the Build screen, as data/import/<set>/steps.json
// (core's BookletSteps), with the booklet pages that have steps copied beside it under pages/. Each step's parts are
// its callout items resolved through the parts stage's assignment to an LDraw part and colour, as reconcile.ts
// resolves them. Reads only files under <reader>/data/, read-only; writes only under `out`. The pages stay in the
// git-ignored data/ on this machine (booklets are never shared).
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import {
  type BookletModel,
  type BookletStep,
  type BookletSteps,
  STEPS_FORMAT,
  STEPS_VERSION,
  type StepPart,
} from "@brickleton/core";
import { type InventoryLine, normaliseLDrawId, parseCallouts, parseInventory, parseLayout } from "./formats.ts";
import { SourceReader, setNumber, stringify } from "./import-set.ts";
import { modelsOf } from "./models.ts";

export interface StepsOptions {
  readonly readerRoot: string;
  readonly out: string;
  /** A part's title and size (its bounding box volume), from the part cache, for ranking candidates. */
  readonly partInfo?: (ldraw: string) => PartInfo | undefined;
}

export interface PartInfo {
  readonly title: string;
  readonly size: number;
}

/** How many candidates a step with an unidentified piece offers. */
export const MAYBE_MAX = 8;

/**
 * What an unidentified piece probably is: the set's parts that no step claims (its quantity less every identified
 * item's), biggest first, leaving out minifigure parts, which booklets don't call out by step.
 */
function candidatesOf(
  layout: ReturnType<typeof parseLayout>,
  callouts: ReadonlyMap<string, string | null>,
  inventory: ReadonlyMap<string, InventoryLine>,
  partInfo: (ldraw: string) => PartInfo | undefined,
): StepPart[] {
  const claimed = new Map<string, number>();
  for (const page of layout.pages) {
    for (const step of page.steps) {
      for (const item of step.items) {
        const element = callouts.get(item.itemId);
        if (element != null) claimed.set(element, (claimed.get(element) ?? 0) + item.qty);
      }
    }
  }
  const spare: StepPart[] = [];
  for (const line of inventory.values()) {
    const qty = line.qty - (claimed.get(line.elementId) ?? 0);
    if (qty <= 0 || line.ldrawPart === null || line.ldrawColour === null) continue;
    const ldraw = normaliseLDrawId(line.ldrawPart);
    if (/^~?minifig/i.test(partInfo(ldraw)?.title ?? "")) continue;
    const same = spare.findIndex((p) => p.ldraw === ldraw && p.colour === line.ldrawColour);
    const was = spare[same];
    if (was !== undefined) spare[same] = { ...was, qty: was.qty + qty };
    else spare.push({ ldraw, colour: line.ldrawColour, qty });
  }
  const size = (p: StepPart): number => partInfo(p.ldraw)?.size ?? 0;
  return spare
    .sort((a, b) => size(b) - size(a) || a.ldraw.localeCompare(b.ldraw) || a.colour - b.colour)
    .slice(0, MAYBE_MAX);
}

interface PageInfo {
  readonly png: string;
  readonly width: number;
  readonly height: number;
}

/** pages.json's pages by "booklet|page", or none if the reader has no usable pages.json. */
function pagesOf(json: unknown): Map<string, PageInfo> {
  const pages = new Map<string, PageInfo>();
  const list = typeof json === "object" && json !== null ? (json as { pages?: unknown }).pages : undefined;
  if (!Array.isArray(list)) return pages;
  for (const p of list as unknown[]) {
    const { booklet, page, png, width, height } = (p ?? {}) as Record<string, unknown>;
    if (typeof booklet !== "number" || typeof page !== "number" || typeof png !== "string") continue;
    if (typeof width !== "number" || typeof height !== "number" || width <= 0 || height <= 0) continue;
    pages.set(`${booklet}|${page}`, { png, width, height });
  }
  return pages;
}

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));

export function importSteps(
  set: string,
  options: StepsOptions,
): { steps: BookletSteps; written: string[]; summary: string } {
  if (!/^[0-9]+(-[0-9]+)?$/.test(set)) throw new Error(`not a set number: ${set}`);
  const reader = new SourceReader(options.readerRoot);
  const run = `data/runs/${set.replace(/-1$/, "")}`;
  const layoutJson = reader.json(`${run}/layout.json`);
  const layout = parseLayout(layoutJson, `${run}/layout.json`);
  const callouts = new Map(
    parseCallouts(reader.json(`${run}/callouts.json`), `${run}/callouts.json`).map((c) => [c.itemId, c.assigned]),
  );
  const inventory = new Map(
    parseInventory(reader.json(`${run}/inventory.json`), `${run}/inventory.json`).map((l) => [l.elementId, l]),
  );
  const maybe = candidatesOf(layout, callouts, inventory, options.partInfo ?? (() => undefined));
  const pages = reader.has(`${run}/pages.json`) ? pagesOf(reader.json(`${run}/pages.json`)) : new Map();
  // Where each step's number is printed (layout.json keeps a bbox the typed layout leaves out).
  const boxes = new Map<string, readonly number[]>();
  for (const page of (layoutJson as { pages: { steps?: { step_id: string; bbox?: unknown }[] }[] }).pages) {
    for (const s of page.steps ?? []) {
      if (Array.isArray(s.bbox) && s.bbox.length === 4 && s.bbox.every((n) => typeof n === "number")) {
        boxes.set(s.step_id, s.bbox as number[]);
      }
    }
  }

  const importDir = join(options.out, "import", set);
  const pagesDir = join(importDir, "pages");
  rmSync(pagesDir, { recursive: true, force: true });
  const written: string[] = [];
  const copied = new Set<string>();

  const models: BookletModel[] = modelsOf(layout).map((model) => ({
    key: model.key,
    steps: model.steps.map((step): BookletStep => {
      const parts: StepPart[] = [];
      let unknown = 0;
      for (const item of step.items) {
        const element = callouts.get(item.itemId) ?? null;
        const line = element === null ? undefined : inventory.get(element);
        if (line === undefined || line.ldrawPart === null || line.ldrawColour === null) {
          unknown += item.qty;
          continue;
        }
        const ldraw = normaliseLDrawId(line.ldrawPart);
        const same = parts.findIndex((p) => p.ldraw === ldraw && p.colour === line.ldrawColour);
        const was = parts[same];
        if (was !== undefined) parts[same] = { ...was, qty: was.qty + item.qty };
        else parts.push({ ldraw, colour: line.ldrawColour, qty: item.qty });
      }
      const info = pages.get(`${step.booklet}|${step.page}`);
      let page: string | null = null;
      if (info !== undefined && reader.has(`data/${info.png}`)) {
        page = basename(info.png);
        if (!copied.has(page)) {
          mkdirSync(pagesDir, { recursive: true });
          const target = join(pagesDir, page);
          writeFileSync(target, reader.read(`data/${info.png}`));
          written.push(target);
          copied.add(page);
        }
      }
      const box = boxes.get(step.stepId);
      const at: readonly [number, number] | null =
        info === undefined || box === undefined
          ? null
          : [
              clamp01(((box[0] ?? 0) + (box[2] ?? 0)) / 2 / info.width),
              clamp01(((box[1] ?? 0) + (box[3] ?? 0)) / 2 / info.height),
            ];
      return {
        id: step.stepId,
        number: step.number,
        sub: step.context !== "main",
        page,
        at,
        parts,
        unknown,
        maybe: unknown > 0 ? maybe : [],
      };
    }),
  }));

  const steps: BookletSteps = { format: STEPS_FORMAT, version: STEPS_VERSION, set: setNumber(set), models };
  const target = join(importDir, "steps.json");
  mkdirSync(importDir, { recursive: true });
  writeFileSync(target, stringify(steps));
  written.push(target);
  const summary = models
    .map((m) => {
      const n = m.steps.reduce((sum, s) => sum + s.parts.reduce((k, p) => k + p.qty, 0), 0);
      const unknown = m.steps.reduce((sum, s) => sum + s.unknown, 0);
      return `${m.key}: ${m.steps.length} steps, ${n} parts${unknown > 0 ? `, ${unknown} unidentified` : ""}`;
    })
    .join("\n");
  return { steps, written, summary: `${summary}\n${copied.size} booklet pages copied` };
}
