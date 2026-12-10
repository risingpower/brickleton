import type { LDrawColour, LDrawDocument, LDrawFile, LDrawLine, Transform } from "../assembly/types.ts";
import { normaliseName } from "./document.ts";

/** Parses an LDraw model (LDR, or MPD with 0 FILE / 0 !DATA blocks). Blank lines and spacing are formatting and are dropped. */
export function parseLDraw(text: string, mainName = "main.ldr"): LDrawDocument {
  const rawLines = text
    .split(/\r\n|\r|\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "");
  const mpd = rawLines.some((line) => isFileStart(line) !== undefined);

  interface RawFile {
    name: string;
    kind?: "data";
    nofile?: true;
    lines: string[];
  }
  const preamble: string[] = [];
  const rawFiles: RawFile[] = [];
  let current: RawFile | undefined = mpd ? undefined : { name: mainName, lines: [] };
  if (current) rawFiles.push(current);

  for (const line of rawLines) {
    if (mpd) {
      const start = isFileStart(line);
      if (start) {
        current = start.data ? { name: start.name, kind: "data", lines: [] } : { name: start.name, lines: [] };
        rawFiles.push(current);
        continue;
      }
      if (/^0\s+NOFILE$/i.test(line)) {
        if (!current) throw new SyntaxError("0 NOFILE outside a file");
        current.nofile = true;
        current = undefined;
        continue;
      }
      if (!current) {
        preamble.push(line);
        continue;
      }
    }
    if (!current) throw new SyntaxError("Line outside a file");
    current.lines.push(line);
  }

  const modelNames = new Set(rawFiles.filter((file) => file.kind !== "data").map((file) => normaliseName(file.name)));
  const files: LDrawFile[] = rawFiles.map((file) => {
    const lines = file.lines.map((line, index) =>
      file.kind === "data" ? metaLine(line, file.name, index) : parseLine(line, modelNames, file.name, index),
    );
    return {
      name: file.name,
      ...(file.kind ? { kind: file.kind } : {}),
      ...(file.nofile ? { nofile: true as const } : {}),
      lines,
    };
  });
  if (files.length === 0) throw new SyntaxError("Document has no files");
  return { mpd, ...(preamble.length > 0 ? { preamble } : {}), files };
}

function isFileStart(line: string): { name: string; data: boolean } | undefined {
  const match = /^0\s+(FILE|!DATA)\s+(.+)$/i.exec(line);
  if (!match?.[1] || !match[2]) return undefined;
  return { name: match[2].trim(), data: match[1].toUpperCase() === "!DATA" };
}

function metaLine(line: string, file: string, index: number): LDrawLine {
  if (!/^0(\s|$)/.test(line)) throw new SyntaxError(`${file}:${index + 1}: data block holds a non-meta line`);
  return { kind: "meta", text: line };
}

function parseLine(line: string, modelNames: ReadonlySet<string>, file: string, index: number): LDrawLine {
  const where = `${file}:${index + 1}`;
  const type = /^(\d+)(\s|$)/.exec(line)?.[1];
  switch (type) {
    case "0":
      return { kind: "meta", text: line };
    case "2":
    case "3":
    case "4":
    case "5":
      return { kind: "geom", text: line };
    case "1": {
      // "1 colour x y z a b c d e f g h i name": the name is the rest of the line and may hold spaces.
      const match = /^1\s+(\S+)((?:\s+\S+){12})\s+(.+)$/.exec(line);
      if (!match?.[1] || !match[2] || !match[3]) throw new SyntaxError(`${where}: malformed type 1 line`);
      const colour = parseColour(match[1], where);
      const numbers = match[2]
        .trim()
        .split(/\s+/)
        .map((token) => parseNumber(token, where));
      const transform = numbers as unknown as Transform;
      const name = match[3];
      const kind = modelNames.has(normaliseName(name)) ? "sub" : "part";
      return { kind, name, colour, transform };
    }
    default:
      throw new SyntaxError(`${where}: unknown line type`);
  }
}

export function parseColour(token: string, where = "colour"): LDrawColour {
  const value = /^0x[0-9a-f]+$/i.test(token)
    ? Number.parseInt(token.slice(2), 16)
    : /^\d+$/.test(token)
      ? Number(token)
      : Number.NaN;
  if (!Number.isSafeInteger(value)) throw new SyntaxError(`${where}: bad colour "${token}"`);
  return value;
}

function parseNumber(token: string, where: string): number {
  const value = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(token) ? Number(token) : Number.NaN;
  if (!Number.isFinite(value)) throw new SyntaxError(`${where}: bad number "${token}"`);
  return value;
}
