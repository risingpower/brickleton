// BrickLink wanted list XML (the "Upload" format of the wanted list page).

import type { MergedOrder, OrderLine } from "./types.ts";

export interface WantedItem {
  readonly itemId: string;
  readonly colour: number;
  readonly quantity: number;
}

export interface WantedListExport {
  readonly items: readonly WantedItem[];
  readonly xml: string;
  /** Order lines without a BrickLink item or colour ID: not in the list. */
  readonly missingBricklinkId: readonly OrderLine[];
}

/** Whether XML 1.0 can hold this code point (the Char production). */
function isXmlChar(cp: number): boolean {
  return (
    cp === 0x9 ||
    cp === 0xa ||
    cp === 0xd ||
    (cp >= 0x20 && cp <= 0xd7ff) ||
    (cp >= 0xe000 && cp <= 0xfffd) ||
    (cp >= 0x10000 && cp <= 0x10ffff)
  );
}

/** Escapes text for XML element content and attributes. Drops characters XML 1.0 cannot hold. */
export function escapeXml(text: string): string {
  let out = "";
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    if (!isXmlChar(cp)) continue;
    out +=
      ch === "&"
        ? "&amp;"
        : ch === "<"
          ? "&lt;"
          : ch === ">"
            ? "&gt;"
            : ch === '"'
              ? "&quot;"
              : ch === "'"
                ? "&apos;"
                : ch;
  }
  return out;
}

/**
 * A BrickLink wanted list: one ITEM (type P) per BrickLink item and colour, quantities added
 * together when several order lines map to the same one. Items are in item then colour order.
 */
export function bricklinkWantedList(order: MergedOrder): WantedListExport {
  const totals = new Map<string, { itemId: string; colour: number; quantity: number }>();
  const missingBricklinkId: OrderLine[] = [];
  for (const line of order.lines) {
    const { bricklinkItem: itemId, bricklinkColour: colour } = line;
    if (itemId === undefined || itemId === "" || colour === undefined) {
      missingBricklinkId.push(line);
      continue;
    }
    const key = `${itemId}\u0000${colour}`;
    const t = totals.get(key);
    if (t === undefined) totals.set(key, { itemId, colour, quantity: line.quantity });
    else t.quantity += line.quantity;
  }
  const items = [...totals.values()].sort((a, b) =>
    a.itemId === b.itemId ? a.colour - b.colour : a.itemId < b.itemId ? -1 : 1,
  );
  const body = items
    .map(
      (i) =>
        `<ITEM><ITEMTYPE>P</ITEMTYPE><ITEMID>${escapeXml(i.itemId)}</ITEMID><COLOR>${i.colour}</COLOR><MINQTY>${i.quantity}</MINQTY></ITEM>`,
    )
    .join("\n");
  const xml = `<INVENTORY>\n${body}${body === "" ? "" : "\n"}</INVENTORY>\n`;
  return { items, xml, missingBricklinkId };
}
