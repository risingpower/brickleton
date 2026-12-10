// LDraw library lookup: search order, low-res substitution and a parse cache. Pure TS; file access is injected.
import { type ParsedFile, parseLDraw } from "./parse.ts";
import type { FileReader } from "./types.ts";

export interface ResolvedFile {
  /** Library-relative path that was found, e.g. "p/8/stud.dat". */
  path: string;
  /** True for anything under p/ (primitives, including p/48 and p/8). */
  primitive: boolean;
  /** File name without directories or ".dat", lower case, e.g. "stud" for "8\stud.dat". */
  base: string;
  parsed: ParsedFile;
}

/** Normalises a reference from a type 1 line: lower case, forward slashes. */
export function normaliseName(name: string): string {
  return name.trim().toLowerCase().replace(/\\/g, "/");
}

/**
 * LDraw search order: parts/ then p/. Sub-folders come from the name itself, so "s\x.dat" finds parts/s/x.dat and
 * "48\x.dat" / "8\x.dat" find p/48/x.dat / p/8/x.dat.
 */
export const SEARCH_ROOTS = ["parts/", "p/"] as const;

export class Library {
  private readonly cache = new Map<string, ResolvedFile | null>();
  private readonly read: FileReader;

  constructor(read: FileReader) {
    this.read = read;
  }

  /** Looks up a library-relative path directly. */
  load(path: string): ResolvedFile | undefined {
    const cached = this.cache.get(path);
    if (cached !== undefined) return cached ?? undefined;
    const text = this.read(path);
    if (text === undefined) {
      this.cache.set(path, null);
      return undefined;
    }
    const file = path.slice(path.lastIndexOf("/") + 1);
    const resolved: ResolvedFile = {
      path,
      primitive: path.startsWith("p/"),
      base: file.endsWith(".dat") ? file.slice(0, -4) : file,
      parsed: parseLDraw(text),
    };
    this.cache.set(path, resolved);
    return resolved;
  }

  /**
   * Resolves a subfile reference. With `lowRes`, a primitive (p/ or p/48/) is swapped for p/8/ of the same file
   * name when one exists.
   */
  resolve(name: string, lowRes = false): ResolvedFile | undefined {
    const normal = normaliseName(name);
    for (const root of SEARCH_ROOTS) {
      const found = this.load(root + normal);
      if (found === undefined) continue;
      if (lowRes && found.primitive && !found.path.startsWith("p/8/")) {
        const file = found.path.slice(found.path.lastIndexOf("/") + 1);
        const low = this.load(`p/8/${file}`);
        if (low !== undefined) return low;
      }
      return found;
    }
    return undefined;
  }
}

/** Edge colour per colour code from LDConfig.ldr. Values are colour codes; hex edges become direct colours. */
export function parseLdConfig(text: string): Map<number, number> {
  const edges = new Map<number, number>();
  for (const line of text.split(/\r?\n/)) {
    const tokens = line.trim().split(/\s+/);
    if (tokens[0] !== "0" || tokens[1] !== "!COLOUR") continue;
    const codeAt = tokens.indexOf("CODE");
    const edgeAt = tokens.indexOf("EDGE");
    const code = Number(tokens[codeAt + 1]);
    const edge = tokens[edgeAt + 1];
    if (codeAt < 0 || edgeAt < 0 || !Number.isInteger(code) || edge === undefined) continue;
    if (edge.startsWith("#")) {
      const rgb = Number.parseInt(edge.slice(1), 16);
      if (Number.isInteger(rgb)) edges.set(code, 0x2000000 + rgb);
    } else if (Number.isInteger(Number(edge))) {
      edges.set(code, Number(edge));
    }
  }
  return edges;
}
