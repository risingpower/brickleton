import type { LDrawDocument, LDrawFile, LDrawLine } from "../assembly/types.ts";

type PartLine = Extract<LDrawLine, { kind: "part" }>;

export function normaliseName(name: string): string {
  return name.trim().replaceAll("\\", "/").toLowerCase();
}

/** The file of an MPD document a type 1 line refers to, if it is one of the document's own files. */
export function findFile(document: LDrawDocument, name: string): LDrawFile | undefined {
  const wanted = normaliseName(name);
  return document.files.find((file) => file.kind !== "data" && normaliseName(file.name) === wanted);
}

/** Follows a part's source path from the main file to its part line, or undefined if it leads nowhere. */
export function resolveSourcePath(document: LDrawDocument, path: readonly number[]): PartLine | undefined {
  let file = document.files[0];
  for (let depth = 0; depth < path.length; depth++) {
    const index = path[depth];
    if (file === undefined || index === undefined) return undefined;
    const line = file.lines[index];
    if (line === undefined) return undefined;
    const last = depth === path.length - 1;
    if (last) return line.kind === "part" ? line : undefined;
    if (line.kind !== "sub") return undefined;
    file = findFile(document, line.name);
  }
  return undefined;
}
