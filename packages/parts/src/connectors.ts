// Connectors from the LDCad shadow library. Pure TS.
//
// Semantics (LDCad meta spec, https://www.melkert.net/LDCad/tech/meta):
// - A shadow file has the same library-relative path as the LDraw file it patches. Its meta lines are appended to
//   that file, so they are applied after everything the file inherits from its subfiles.
// - Connectors are inherited through type 1 lines, transformed by the line's matrix.
// - SNAP_CYL / SNAP_CLP / SNAP_FGR / SNAP_GEN add a connector at `pos` with orientation `ori` (row-major 3x3, the
//   snap's local Y is its axis). `grid` repeats it: "[C] nx [C] nz sx sz" or "[C] nx [C] ny [C] nz sx sy sz", with C
//   centring that axis; offsets are in the snap's local frame (pos + ori * offset).
// - SNAP_INCL [ref=...] includes every connector of another file (its own inherited ones included), placed by its
//   pos/ori and repeated by its grid.
// - SNAP_CLEAR removes the connectors collected so far in this file (inherited included), or only those whose id
//   matches [id=...] (case-insensitive).
// - Scale: matrices are composed in full; at the end each snap keeps only the scale its [scale=] mode allows
//   (none by default, YOnly, ROnly, YandR), so an axle primitive stretched in Y keeps its Y length in `ori`.
// - Lines written `0 //!LDCAD ...` are commented out and ignored (the parser only reads `0 !LDCAD`).
// - Gender: CYL and GEN use [gender], FGR uses [genderOfs]. CLP (a clip, which grips a bar) has none in the spec and
//   is recorded as "F", since it mates with a male cylinder.
import { type Affine, affineFromLine, compose } from "./flatten.ts";
import type { Library, ResolvedFile } from "./library.ts";
import type { Connector, ConnectorKind, Mat3, Vec3 } from "./types.ts";

export interface ConnectorResult {
  connectors: Connector[];
  /** Problems found in the shadow data (bad grids, missing SNAP_INCL refs). */
  warnings: string[];
}

const KINDS: Record<string, ConnectorKind> = { CYL: "cyl", CLP: "clp", FGR: "fgr", GEN: "gen" };

function parseNumbers(value: string | undefined): number[] | undefined {
  if (value === undefined) return undefined;
  const out = value
    .split(/\s+/)
    .filter((t) => t !== "")
    .map(Number);
  return out.every(Number.isFinite) ? out : undefined;
}

/** Grid offsets in the snap's local frame, or undefined if the grid string is malformed. */
export function gridOffsets(grid: string): Vec3[] | undefined {
  const values: { n: number; centre: boolean }[] = [];
  let centre = false;
  for (const token of grid.split(/\s+/).filter((t) => t !== "")) {
    if (token.toUpperCase() === "C") {
      centre = true;
      continue;
    }
    const n = Number(token);
    if (!Number.isFinite(n)) return undefined;
    values.push({ n, centre });
    centre = false;
  }
  const axes = values.length === 4 ? 2 : values.length === 6 ? 3 : 0;
  if (axes === 0) return undefined;
  const counts = values.slice(0, axes);
  const steps = values.slice(axes).map((v) => v.n);
  const lists = counts.map((count, axis): number[] => {
    const step = steps[axis] ?? 0;
    if (!Number.isInteger(count.n) || count.n < 1) return [];
    const start = count.centre ? (-(count.n - 1) * step) / 2 : 0;
    return Array.from({ length: count.n }, (_, k) => start + k * step);
  });
  const [xs = [], second = [], third] = lists;
  const ys = axes === 3 ? second : [0];
  const zs = axes === 3 ? (third ?? []) : second;
  const out: Vec3[] = [];
  for (const z of zs) for (const y of ys) for (const x of xs) out.push([x, y, z]);
  return out.length > 0 ? out : undefined;
}

function placement(attrs: ReadonlyMap<string, string>): Affine | undefined {
  const pos = parseNumbers(attrs.get("pos")) ?? [0, 0, 0];
  const ori = parseNumbers(attrs.get("ori")) ?? [1, 0, 0, 0, 1, 0, 0, 0, 1];
  if (pos.length !== 3 || ori.length !== 9) return undefined;
  return affineFromLine([...pos, ...ori]);
}

/** One placement per grid cell (or just `base` without a grid). */
function gridPlacements(base: Affine, grid: string | undefined): Affine[] | undefined {
  if (grid === undefined) return [base];
  const offsets = gridOffsets(grid);
  if (offsets === undefined) return undefined;
  return offsets.map(([x, y, z]) => compose(base, [1, 0, 0, 0, 1, 0, 0, 0, 1, x, y, z]));
}

/** How a snap takes scale from the matrices that place it (LDCad [scale=]). */
type ScaleMode = "none" | "yonly" | "ronly" | "yandr";

/** A connector while it is being collected: the full matrix, scale untouched, plus its scale mode. */
interface Pending {
  connector: Connector;
  scale: ScaleMode;
}

/** Removes scale from the columns the scale mode does not keep (X=0, Y=1, Z=2). */
function applyScaleMode(ori: Mat3, mode: ScaleMode): Mat3 {
  const out: Mat3 = [...ori];
  const keep = mode === "yandr" ? [0, 1, 2] : mode === "yonly" ? [1] : mode === "ronly" ? [0, 2] : [];
  for (let col = 0; col < 3; col++) {
    if (keep.includes(col)) continue;
    const len = Math.hypot(out[col] ?? 0, out[col + 3] ?? 0, out[col + 6] ?? 0);
    if (len === 0) continue;
    for (let row = 0; row < 3; row++) out[row * 3 + col] = (out[row * 3 + col] ?? 0) / len;
  }
  return out;
}

function finish(p: Pending): Connector {
  return { ...p.connector, ori: applyScaleMode(p.connector.ori, p.scale) };
}

/**
 * Drops exact duplicates (same everything, position and orientation equal to 1e-6 LDU). They arise when a shadow
 * file SNAP_INCLs a subpart its LDraw file also references (e.g. 3003.dat and s\3003s01.dat, after the library
 * moved 3003's geometry into that subpart), and a second identical connector at the same place means nothing.
 */
function dedupe(list: Connector[]): Connector[] {
  const seen = new Set<string>();
  const round = (v: number): number => Math.round(v * 1e6) / 1e6 + 0;
  return list.filter((c) => {
    const key = JSON.stringify([c.kind, c.id, c.gender, c.caps, c.secs, c.center, c.pos.map(round), c.ori.map(round)]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Places a connector given in a child frame into the parent frame, keeping the full matrix. */
function place(m: Affine, p: Pending): Pending {
  const c = p.connector;
  const local = compose(m, affineFromLine([...c.pos, ...c.ori]));
  const ori: Mat3 = [local[0], local[1], local[2], local[3], local[4], local[5], local[6], local[7], local[8]];
  return { connector: { ...c, pos: [local[9], local[10], local[11]], ori }, scale: p.scale };
}

export class ConnectorCollector {
  private readonly library: Library;
  private readonly shadow: Library;
  private readonly cache = new Map<string, Pending[]>();
  private readonly inProgress = new Set<string>();
  private readonly warnings: string[] = [];

  /** `library` resolves LDraw files; `shadow` reads shadow files by the same library-relative paths. */
  constructor(library: Library, shadow: Library) {
    this.library = library;
    this.shadow = shadow;
  }

  collect(root: ResolvedFile): ConnectorResult {
    this.warnings.length = 0;
    const connectors = this.forFile(root);
    return { connectors: dedupe(connectors.map(finish)), warnings: [...this.warnings] };
  }

  private forFile(file: ResolvedFile): Pending[] {
    const cached = this.cache.get(file.path);
    if (cached !== undefined) return cached;
    if (this.inProgress.has(file.path)) {
      this.warnings.push(`${file.path}: circular reference`);
      return [];
    }
    this.inProgress.add(file.path);
    let out: Pending[] = [];
    for (const cmd of file.parsed.commands) {
      if (cmd.type !== 1) continue;
      const child = this.library.resolve(cmd.file);
      if (child === undefined) continue; // reported as a missing subfile by the flattener
      const m = affineFromLine(cmd.m);
      for (const c of this.forFile(child)) out.push(place(m, c));
    }
    const shadow = this.shadow.load(file.path);
    if (shadow !== undefined) {
      for (const cmd of shadow.parsed.commands) {
        if (cmd.type !== "snap") continue;
        const where = `${file.path}: SNAP_${cmd.meta}`;
        if (cmd.meta === "CLEAR") {
          const id = cmd.attrs.get("id")?.toLowerCase();
          out = id === undefined ? [] : out.filter((p) => p.connector.id?.toLowerCase() !== id);
          continue;
        }
        const base = placement(cmd.attrs);
        const cells = base === undefined ? undefined : gridPlacements(base, cmd.attrs.get("grid"));
        if (cells === undefined) {
          this.warnings.push(`${where}: bad pos, ori or grid`);
          continue;
        }
        if (cmd.meta === "INCL") {
          const ref = cmd.attrs.get("ref");
          const target = ref === undefined ? undefined : this.library.resolve(ref);
          if (target === undefined) {
            this.warnings.push(`${where}: ref not found: ${ref ?? "(none)"}`);
            continue;
          }
          const included = this.forFile(target);
          for (const cell of cells) for (const c of included) out.push(place(cell, c));
          continue;
        }
        const kind = KINDS[cmd.meta];
        if (kind === undefined) continue;
        // LDCad's default gender (and finger gender offset) is M.
        const genderValue = (cmd.attrs.get(kind === "fgr" ? "genderofs" : "gender") ?? "M").trim().toUpperCase();
        const gender = kind === "clp" ? "F" : genderValue === "F" ? "F" : genderValue === "M" ? "M" : undefined;
        if (gender === undefined) {
          this.warnings.push(`${where}: no gender`);
          continue;
        }
        const proto: Connector = { kind, gender, pos: [0, 0, 0], ori: [1, 0, 0, 0, 1, 0, 0, 0, 1] };
        const id = cmd.attrs.get("id");
        const caps = cmd.attrs.get("caps");
        const secs = cmd.attrs.get("secs");
        if (id !== undefined) proto.id = id;
        if (caps !== undefined) proto.caps = caps;
        if (secs !== undefined) proto.secs = secs;
        if (cmd.attrs.get("center")?.toLowerCase() === "true") proto.center = true;
        // What placement needs from fingers (seq, radius), clips (radius, length) and generic snaps (group, bounding).
        for (const key of ["group", "seq", "bounding"] as const) {
          const value = cmd.attrs.get(key)?.trim();
          if (value !== undefined && value !== "") proto[key] = value;
        }
        for (const key of ["radius", "length"] as const) {
          const value = Number(cmd.attrs.get(key));
          if (cmd.attrs.has(key) && Number.isFinite(value)) proto[key] = value;
        }
        const scaleAttr = (cmd.attrs.get("scale") ?? "none").toLowerCase();
        const scale: ScaleMode =
          scaleAttr === "yonly" || scaleAttr === "ronly" || scaleAttr === "yandr" ? scaleAttr : "none";
        for (const cell of cells) out.push(place(cell, { connector: proto, scale }));
      }
    }
    this.inProgress.delete(file.path);
    this.cache.set(file.path, out);
    return out;
  }
}
