// LDraw file parser: text to a list of commands. Pure TS.

export type BfcCommand =
  | { kind: "certify"; ccw: boolean }
  | { kind: "nocertify" }
  | { kind: "winding"; ccw: boolean }
  | { kind: "clip"; ccw: boolean | undefined }
  | { kind: "noclip" }
  | { kind: "invertnext" };

export type Command =
  | { type: 1; colour: number; m: number[]; file: string }
  | { type: 2; colour: number; p: number[] }
  | { type: 3; colour: number; p: number[] }
  | { type: 4; colour: number; p: number[] }
  | { type: 5; colour: number; p: number[] }
  | { type: "bfc"; cmds: BfcCommand[] }
  | { type: "snap"; meta: string; attrs: Map<string, string> };

export interface ParsedFile {
  title: string;
  /** `0 !LDRAW_ORG ...` value, if present. */
  ldrawOrg: string | undefined;
  /** `0 !LICENSE ...` value, if present. */
  licence: string | undefined;
  commands: Command[];
  /** Lines that could not be parsed, with their line numbers (1-based). */
  errors: string[];
}

const SNAP_META = /^SNAP_(CYL|CLP|FGR|GEN|INCL|CLEAR)$/;
const ATTR = /\[([^=\]]+)=([^\]]*)\]/g;

function numbers(tokens: string[], from: number, count: number): number[] | undefined {
  const out: number[] = [];
  for (let i = from; i < from + count; i++) {
    const token = tokens[i];
    if (token === undefined) return undefined;
    const value = Number(token);
    if (!Number.isFinite(value)) return undefined;
    out.push(value);
  }
  return out;
}

function parseColour(token: string | undefined): number | undefined {
  if (token === undefined) return undefined;
  // Direct colours may be written as 0x2RRGGBB.
  const value = token.startsWith("0x") || token.startsWith("0X") ? Number.parseInt(token.slice(2), 16) : Number(token);
  return Number.isInteger(value) ? value : undefined;
}

function parseBfc(tokens: string[]): BfcCommand[] {
  const cmds: BfcCommand[] = [];
  const words = tokens.slice(2).map((t) => t.toUpperCase());
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const next = words[i + 1];
    const winding = next === "CW" ? false : next === "CCW" ? true : undefined;
    switch (word) {
      case "CERTIFY":
        cmds.push({ kind: "certify", ccw: winding ?? true });
        if (winding !== undefined) i++;
        break;
      case "NOCERTIFY":
        cmds.push({ kind: "nocertify" });
        break;
      case "CLIP":
        cmds.push({ kind: "clip", ccw: winding });
        if (winding !== undefined) i++;
        break;
      case "NOCLIP":
        cmds.push({ kind: "noclip" });
        break;
      case "CW":
        cmds.push({ kind: "winding", ccw: false });
        break;
      case "CCW":
        cmds.push({ kind: "winding", ccw: true });
        break;
      case "INVERTNEXT":
        cmds.push({ kind: "invertnext" });
        break;
      default:
        break;
    }
  }
  return cmds;
}

export function parseLDraw(text: string): ParsedFile {
  const commands: Command[] = [];
  const errors: string[] = [];
  let title = "";
  let ldrawOrg: string | undefined;
  let licence: string | undefined;
  let first = true;
  const lines = text.split(/\r?\n/);
  for (let n = 0; n < lines.length; n++) {
    const raw = (lines[n] ?? "").trim();
    if (raw === "") continue;
    const tokens = raw.split(/\s+/);
    const type = tokens[0];
    if (type === "0") {
      if (first) title = raw.slice(1).trim();
      first = false;
      const word = tokens[1] ?? "";
      if (word === "BFC") commands.push({ type: "bfc", cmds: parseBfc(tokens) });
      else if (word === "!LDRAW_ORG") ldrawOrg = tokens.slice(2).join(" ");
      else if (word === "!LICENSE") licence = tokens.slice(2).join(" ");
      else if (word === "!LDCAD" && SNAP_META.test(tokens[2] ?? "")) {
        const attrs = new Map<string, string>();
        for (const match of raw.matchAll(ATTR)) {
          const key = match[1];
          const value = match[2];
          if (key !== undefined && value !== undefined) attrs.set(key.trim().toLowerCase(), value.trim());
        }
        commands.push({ type: "snap", meta: (tokens[2] ?? "").slice(5), attrs });
      }
      continue;
    }
    first = false;
    const colour = parseColour(tokens[1]);
    if (type === "1") {
      const m = numbers(tokens, 2, 12);
      // The file name is everything after the matrix and may contain spaces.
      const file = tokens.slice(14).join(" ");
      if (colour === undefined || m === undefined || file === "") errors.push(`line ${n + 1}: bad type 1 line`);
      else commands.push({ type: 1, colour, m, file });
      continue;
    }
    const counts: Record<string, number> = { "2": 6, "3": 9, "4": 12, "5": 12 };
    const count = type === undefined ? undefined : counts[type];
    if (count === undefined) {
      errors.push(`line ${n + 1}: unknown line type ${type ?? ""}`);
      continue;
    }
    const p = numbers(tokens, 2, count);
    if (colour === undefined || p === undefined) {
      errors.push(`line ${n + 1}: bad type ${type} line`);
      continue;
    }
    if (type === "2") commands.push({ type: 2, colour, p });
    else if (type === "3") commands.push({ type: 3, colour, p });
    else if (type === "4") commands.push({ type: 4, colour, p });
    else commands.push({ type: 5, colour, p });
  }
  return { title, ldrawOrg, licence, commands, errors };
}
