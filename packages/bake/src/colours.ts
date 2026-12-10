// LDraw colour codes to RGBA, from LDConfig.ldr.

export type Rgba = readonly [number, number, number, number];

export interface ColourTable {
  readonly rgba: ReadonlyMap<number, Rgba>;
  /** Edge colour code per colour code (hex edges become direct colours 0x2RRGGBB). */
  readonly edge: ReadonlyMap<number, number>;
}

/** Shown for a colour code the table does not know, so it stands out. */
export const UNKNOWN_RGBA: Rgba = [255, 0, 255, 255];

function hex(value: string | undefined): [number, number, number] | undefined {
  if (value === undefined || !/^#[0-9A-Fa-f]{6}$/.test(value)) return undefined;
  const rgb = Number.parseInt(value.slice(1), 16);
  return [(rgb >> 16) & 255, (rgb >> 8) & 255, rgb & 255];
}

/** Every `0 !COLOUR` line: VALUE, optional ALPHA (default opaque) and EDGE. */
export function parseColourTable(ldconfig: string): ColourTable {
  const rgba = new Map<number, Rgba>();
  const edge = new Map<number, number>();
  for (const line of ldconfig.split(/\r?\n/)) {
    const tokens = line.trim().split(/\s+/);
    if (tokens[0] !== "0" || tokens[1] !== "!COLOUR") continue;
    const after = (key: string): string | undefined => {
      const at = tokens.indexOf(key);
      return at < 0 ? undefined : tokens[at + 1];
    };
    const code = Number(after("CODE"));
    const value = hex(after("VALUE"));
    if (!Number.isInteger(code) || value === undefined) continue;
    const alpha = Number(after("ALPHA") ?? 255);
    rgba.set(code, [value[0], value[1], value[2], Number.isInteger(alpha) ? alpha : 255]);
    const edgeText = after("EDGE");
    const edgeHex = hex(edgeText);
    if (edgeHex !== undefined) edge.set(code, 0x2000000 + ((edgeHex[0] << 16) | (edgeHex[1] << 8) | edgeHex[2]));
    else if (edgeText !== undefined && Number.isInteger(Number(edgeText))) edge.set(code, Number(edgeText));
  }
  return { rgba, edge };
}

/** RGBA for a colour code: the table's, an opaque direct colour (0x2RRGGBB), or undefined. */
export function lookupRgba(table: ColourTable, code: number): Rgba | undefined {
  const known = table.rgba.get(code);
  if (known !== undefined) return known;
  if (code >= 0x2000000 && code <= 0x2ffffff) return [(code >> 16) & 255, (code >> 8) & 255, code & 255, 255];
  return undefined;
}
