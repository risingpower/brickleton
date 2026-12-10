// Pick a Brick files: element ID and quantity, at most 400 distinct elements per file and 999 of each.

import type { MergedOrder, OrderLine } from "./types.ts";

export const PAB_MAX_ELEMENTS = 400;
export const PAB_MAX_QUANTITY = 999;

export interface PabItem {
  readonly elementId: string;
  readonly quantity: number;
}

export interface PabFile {
  readonly items: readonly PabItem[];
  readonly csv: string;
  readonly json: string;
}

export interface PabExport {
  readonly files: readonly PabFile[];
  /** Order lines with no element ID: not in any file, to be found another way. */
  readonly missingElementId: readonly OrderLine[];
}

/** One CSV field, quoted when it holds a comma, quote or line break (RFC 4180). */
export function csvField(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
}

function toCsv(items: readonly PabItem[]): string {
  return `${["elementId,quantity", ...items.map((i) => `${csvField(i.elementId)},${i.quantity}`)].join("\r\n")}\r\n`;
}

/**
 * Splits an order into Pick a Brick files. Each line uses its first element ID; lines sharing an
 * element ID are added together. An element over 999 is spread across files, 999 per file, and
 * no file holds the same element twice or more than 400 elements. Files are filled in rounds:
 * round r holds the r-th 999-chunk of every element still needing one, in element order, cut
 * into files of 400. Lines without an element ID are reported, not dropped silently.
 */
export function pickABrickFiles(order: MergedOrder): PabExport {
  const totals = new Map<string, number>();
  const missingElementId: OrderLine[] = [];
  for (const line of order.lines) {
    const element = line.elementIds[0];
    if (element === undefined) missingElementId.push(line);
    else totals.set(element, (totals.get(element) ?? 0) + line.quantity);
  }
  const remaining = [...totals].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const files: PabFile[] = [];
  while (remaining.length > 0) {
    const round: PabItem[] = [];
    for (let i = 0; i < remaining.length; ) {
      const entry = remaining[i];
      if (entry === undefined) break;
      const [elementId, left] = entry;
      const quantity = Math.min(left, PAB_MAX_QUANTITY);
      round.push({ elementId, quantity });
      if (left > quantity) {
        entry[1] = left - quantity;
        i += 1;
      } else {
        remaining.splice(i, 1);
      }
    }
    for (let start = 0; start < round.length; start += PAB_MAX_ELEMENTS) {
      const items = round.slice(start, start + PAB_MAX_ELEMENTS);
      files.push({ items, csv: toCsv(items), json: JSON.stringify(items) });
    }
  }
  return { files, missingElementId };
}
