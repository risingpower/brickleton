import { partIdFor } from "../assembly/ids.ts";
import { place } from "../assembly/transform.ts";
import {
  ASSEMBLY_FORMAT,
  ASSEMBLY_VERSION,
  type Assembly,
  type LDrawColour,
  type LDrawDocument,
  type LDrawFile,
  type Part,
  type Provenance,
  type Transform,
} from "../assembly/types.ts";
import { findFile, normaliseName } from "./document.ts";
import { parseLDraw } from "./parse.ts";

/** LDraw's "inherit the parent's colour" code. */
export const MAIN_COLOUR = 16;

export interface LDrawImportOptions {
  readonly id: string;
  readonly name?: string;
  readonly tags?: readonly string[];
  readonly provenance?: Provenance;
}

/** The assembly's LDraw part ID for a type 1 line's file name. */
export function partIdOfName(name: string): string {
  return normaliseName(name).replace(/\.dat$/, "");
}

/** The colour a type 1 line resolves to inside a parent of colour `parent`. */
export function resolveColour(line: LDrawColour, parent: LDrawColour): LDrawColour {
  return line === MAIN_COLOUR ? parent : line;
}

export function importLDrawText(text: string, options: LDrawImportOptions, mainName?: string): Assembly {
  return importLDraw(parseLDraw(text, mainName), options);
}

/** Flattens an LDraw document into an assembly, keeping the document for lossless export. */
export function importLDraw(document: LDrawDocument, options: LDrawImportOptions): Assembly {
  const main = document.files[0];
  if (!main || main.kind === "data") throw new Error("The first file of an LDraw document must be a model");
  const parts: Part[] = [];

  const walk = (
    file: LDrawFile,
    world: Transform | undefined,
    colour: LDrawColour,
    prefix: readonly number[],
    open: readonly string[],
    step: string | undefined,
  ): void => {
    let stepIndex = 1;
    file.lines.forEach((line, index) => {
      const here = step ?? String(stepIndex);
      if (line.kind === "meta" && prefix.length === 0 && /^0\s+(ROT)?STEP(\s|$)/i.test(line.text)) stepIndex++;
      if (line.kind === "part") {
        parts.push({
          id: partIdFor(parts.length),
          ldraw: partIdOfName(line.name),
          colour: resolveColour(line.colour, colour),
          transform: place(world, line.transform),
          step: here,
          source: { path: [...prefix, index] },
        });
      } else if (line.kind === "sub") {
        const child = findFile(document, line.name);
        if (!child) throw new Error(`${file.name}: no file "${line.name}"`);
        const key = normaliseName(child.name);
        if (open.includes(key)) throw new Error(`Submodel cycle through "${child.name}"`);
        walk(
          child,
          place(world, line.transform),
          resolveColour(line.colour, colour),
          [...prefix, index],
          [...open, key],
          here,
        );
      }
    });
  };
  walk(main, undefined, MAIN_COLOUR, [], [normaliseName(main.name)], undefined);

  return {
    format: ASSEMBLY_FORMAT,
    version: ASSEMBLY_VERSION,
    id: options.id,
    name: options.name ?? main.name,
    parts,
    connections: [],
    tags: [...(options.tags ?? [])],
    state: { parts: {} },
    nextPartId: parts.length,
    ldraw: document,
    ...(options.provenance ? { provenance: options.provenance } : {}),
  };
}
