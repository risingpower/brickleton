import { localIn, place, sameTransform } from "../assembly/transform.ts";
import type { Assembly, LDrawColour, LDrawFile, Part, Transform } from "../assembly/types.ts";
import { findFile, normaliseName } from "./document.ts";
import { MAIN_COLOUR, partIdOfName, resolveColour } from "./import.ts";

/** Shortest text that parses back to exactly `n` (keeps -0). */
export function formatNumber(n: number): string {
  return Object.is(n, -0) ? "-0" : String(n);
}

export function formatColour(colour: LDrawColour): string {
  return colour >= 0x2000000 ? `0x${colour.toString(16).toUpperCase()}` : String(colour);
}

function typeOne(colour: LDrawColour, transform: Transform, name: string): string {
  return `1 ${formatColour(colour)} ${transform.map(formatNumber).join(" ")} ${name}`;
}

function fileNameOf(part: Part): string {
  const name = part.ldraw.replaceAll("/", "\\");
  return /\.(dat|ldr|mpd)$/.test(name) ? name : `${name}.dat`;
}

/**
 * Writes an assembly as LDraw. With an `ldraw` document from an import, the output keeps every line
 * of it, writing each part line from the part's current ID, colour and transform. A part line that
 * is unchanged is written exactly as it was read. Parts added since the import go at the end of the
 * main model. Instances of one submodel that no longer match are written as forks ("name~2.ldr").
 */
export function exportLDraw(assembly: Assembly): string {
  const document = assembly.ldraw;
  if (!document) {
    return `${[`0 ${assembly.name}`, ...assembly.parts.map((part) => typeOne(part.colour, part.transform, fileNameOf(part)))].join("\n")}\n`;
  }

  const bySource = new Map<string, Part>();
  const added: Part[] = [];
  for (const part of assembly.parts) {
    if (!part.source) {
      added.push(part);
      continue;
    }
    const key = part.source.path.join("/");
    if (bySource.has(key)) throw new Error(`Two parts share the LDraw source ${key}`);
    bySource.set(key, part);
  }

  // Distinct contents per submodel file, in first-use order; the first keeps the file's own name.
  const variants = new Map<string, string[][]>();
  const variantName = (file: LDrawFile, lines: string[]): string => {
    const key = normaliseName(file.name);
    const list = variants.get(key) ?? [];
    variants.set(key, list);
    const text = lines.join("\n");
    let index = list.findIndex((existing) => existing.join("\n") === text);
    if (index < 0) {
      list.push(lines);
      index = list.length - 1;
    }
    return forkName(file.name, index);
  };

  const render = (
    file: LDrawFile,
    world: Transform | undefined,
    colour: LDrawColour,
    prefix: readonly number[],
  ): string[] => {
    const out: string[] = [];
    file.lines.forEach((line, index) => {
      if (line.kind === "meta" || line.kind === "geom") {
        out.push(line.text);
      } else if (line.kind === "sub") {
        const child = findFile(document, line.name);
        if (!child) throw new Error(`${file.name}: no file "${line.name}"`);
        const lines = render(child, place(world, line.transform), resolveColour(line.colour, colour), [
          ...prefix,
          index,
        ]);
        const name = variantName(child, lines);
        out.push(typeOne(line.colour, line.transform, name === child.name ? line.name : name));
      } else {
        const part = bySource.get([...prefix, index].join("/"));
        if (!part) return; // removed since the import
        const unchanged =
          part.ldraw === partIdOfName(line.name) &&
          part.colour === resolveColour(line.colour, colour) &&
          sameTransform(part.transform, place(world, line.transform));
        if (unchanged) {
          out.push(typeOne(line.colour, line.transform, line.name));
          return;
        }
        if (part.colour === MAIN_COLOUR && colour !== MAIN_COLOUR) {
          // LDraw has no way to say "main colour" inside an instance that has a colour.
          throw new Error(`Part ${part.id} has colour 16 inside an instance of colour ${colour}`);
        }
        const lineColour = line.colour === MAIN_COLOUR && part.colour === colour ? MAIN_COLOUR : part.colour;
        const name = part.ldraw === partIdOfName(line.name) ? line.name : fileNameOf(part);
        out.push(typeOne(lineColour, localIn(world, part.transform), name));
      }
    });
    return out;
  };

  const [main, ...rest] = document.files;
  if (!main) throw new Error("LDraw document has no files");
  const mainLines = render(main, undefined, MAIN_COLOUR, []);
  for (const part of added) mainLines.push(typeOne(part.colour, part.transform, fileNameOf(part)));

  const out: string[] = [...(document.preamble ?? [])];
  const emit = (header: string, lines: readonly string[], nofile: boolean): void => {
    if (document.mpd) out.push(header);
    out.push(...lines);
    if (nofile) out.push("0 NOFILE");
  };
  emit(`0 FILE ${main.name}`, mainLines, main.nofile === true);
  for (const file of rest) {
    if (file.kind === "data") {
      emit(`0 !DATA ${file.name}`, file.lines.map(textOf), file.nofile === true);
      continue;
    }
    const used = variants.get(normaliseName(file.name));
    if (!used || used.length === 0) {
      // Not reached from the main model: written as it was read.
      emit(`0 FILE ${file.name}`, file.lines.map(textOf), file.nofile === true);
      continue;
    }
    used.forEach((lines, index) => {
      emit(`0 FILE ${forkName(file.name, index)}`, lines, file.nofile === true);
    });
  }
  return `${out.join("\n")}\n`;
}

function forkName(name: string, index: number): string {
  if (index === 0) return name;
  const dot = name.lastIndexOf(".");
  return dot > 0 ? `${name.slice(0, dot)}~${index + 1}${name.slice(dot)}` : `${name}~${index + 1}`;
}

function textOf(line: LDrawFile["lines"][number]): string {
  return line.kind === "meta" || line.kind === "geom" ? line.text : typeOne(line.colour, line.transform, line.name);
}
