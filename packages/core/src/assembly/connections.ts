import type { Connection, ConnectionKind, Part, PartId, Transform } from "./types.ts";

// v0 connection graph: LDCad SNAP_CYL connectors only (studs, anti-studs, pin holes, axles).
// Clips, fingers and generic snaps are typed in the schema but not computed yet.

/** A connector as the parts converter exports it from the LDCad shadow library, in part space (LDU). */
export interface ConnectorSpec {
  readonly kind: "cyl" | "clp" | "fgr" | "gen";
  readonly gender: "M" | "F";
  readonly id?: string;
  /** Raw LDCad sections, e.g. "R 8 2 R 6 16 R 8 2". */
  readonly secs?: string;
  /** The cylinder is centred on `pos` rather than starting there. */
  readonly center?: boolean;
  /** LDCad cylinder caps: none, one (the default), two, A or B. */
  readonly caps?: string;
  /** Generic snaps and fingers only join their own group. */
  readonly group?: string;
  /** Finger widths, raw. */
  readonly seq?: string;
  /** Finger or clip radius. */
  readonly radius?: number;
  /** Clip length. */
  readonly length?: number;
  /** Generic snap shape, raw, e.g. "box 4 2 4". */
  readonly bounding?: string;
  readonly pos: readonly [number, number, number];
  /** Row-major 3x3, including scale. The cylinder runs along minus its Y column. */
  readonly ori: readonly [number, number, number, number, number, number, number, number, number];
}

export type ConnectorLookup = (ldraw: string) => readonly ConnectorSpec[] | undefined;

export interface ConnectionOptions {
  /** Largest gap, in LDU, still counted as touching. */
  readonly tolerance?: number;
}

interface Section {
  readonly shape: string;
  readonly radius: number;
  readonly length: number;
}

interface Cylinder {
  readonly part: number;
  readonly gender: "M" | "F";
  readonly id: string;
  readonly start: readonly [number, number, number];
  /** Unit axis. */
  readonly axis: readonly [number, number, number];
  readonly length: number;
  readonly radius: number;
  readonly axle: boolean;
}

export function parseSections(secs: string): Section[] {
  const tokens = secs.trim().split(/\s+/);
  if (tokens.length % 3 !== 0) throw new SyntaxError(`Bad SNAP_CYL secs "${secs}"`);
  const sections: Section[] = [];
  for (let i = 0; i < tokens.length; i += 3) {
    const shape = tokens[i] ?? "";
    const radius = Number(tokens[i + 1]);
    const length = Number(tokens[i + 2]);
    if (!/^[A-Za-z_]+$/.test(shape) || !Number.isFinite(radius) || !Number.isFinite(length)) {
      throw new SyntaxError(`Bad SNAP_CYL secs "${secs}"`);
    }
    sections.push({ shape: shape.toUpperCase(), radius, length });
  }
  return sections;
}

function apply(t: Transform, p: readonly [number, number, number]): [number, number, number] {
  const [x, y, z, a, b, c, d, e, f, g, h, i] = t;
  return [a * p[0] + b * p[1] + c * p[2] + x, d * p[0] + e * p[1] + f * p[2] + y, g * p[0] + h * p[1] + i * p[2] + z];
}

function rotate(t: Transform, v: readonly [number, number, number]): [number, number, number] {
  const [, , , a, b, c, d, e, f, g, h, i] = t;
  return [a * v[0] + b * v[1] + c * v[2], d * v[0] + e * v[1] + f * v[2], g * v[0] + h * v[1] + i * v[2]];
}

function cylindersOf(part: Part, index: number, connectors: readonly ConnectorSpec[]): Cylinder[] {
  const out: Cylinder[] = [];
  for (const connector of connectors) {
    if (connector.kind !== "cyl" || !connector.secs) continue;
    const sections = parseSections(connector.secs);
    if (sections.length === 0) continue;
    // LDCad cylinders run from pos along -Y of ori (a stud from 0 up to -4, a 2x2 brick's anti-stud
    // from 24 up to 4), as the shadow library's own parts show.
    const [, b, , , e, , , h] = connector.ori;
    const axisWorld = rotate(part.transform, [-b, -e, -h]);
    const scale = Math.hypot(...axisWorld);
    if (scale === 0) continue;
    const axis: [number, number, number] = [axisWorld[0] / scale, axisWorld[1] / scale, axisWorld[2] / scale];
    const length = sections.reduce((sum, section) => sum + section.length, 0) * scale;
    const pos = apply(part.transform, connector.pos);
    const start: [number, number, number] = connector.center
      ? [pos[0] - (axis[0] * length) / 2, pos[1] - (axis[1] * length) / 2, pos[2] - (axis[2] * length) / 2]
      : pos;
    out.push({
      part: index,
      gender: connector.gender,
      id: (connector.id ?? "").toLowerCase(),
      start,
      axis,
      length,
      radius: Math.max(...sections.map((section) => section.radius)),
      axle: sections.some((section) => section.shape === "A"),
    });
  }
  return out;
}

function kindOf(male: Cylinder, female: Cylinder): ConnectionKind {
  if (male.axle || female.axle) return "axle";
  // Anti-studs are long female cylinders (a brick's whole height), so only the male's length or a
  // pin-hole ID marks a pin.
  if (male.length > 8 || female.id.includes("conn") || female.id.includes("peg")) return "pin";
  return "stud";
}

/**
 * Whether a male and a female cylinder mate: on the same line (parallel axes, offset within
 * tolerance), with overlapping or touching extents, and the male no wider than the female.
 */
function mates(male: Cylinder, female: Cylinder, tolerance: number): boolean {
  const dot = male.axis[0] * female.axis[0] + male.axis[1] * female.axis[1] + male.axis[2] * female.axis[2];
  if (Math.abs(dot) < 0.999) return false;
  if (male.radius > female.radius + tolerance) return false;
  const d: [number, number, number] = [
    male.start[0] - female.start[0],
    male.start[1] - female.start[1],
    male.start[2] - female.start[2],
  ];
  const along = d[0] * female.axis[0] + d[1] * female.axis[1] + d[2] * female.axis[2];
  const perpendicular = Math.hypot(
    d[0] - along * female.axis[0],
    d[1] - along * female.axis[1],
    d[2] - along * female.axis[2],
  );
  if (perpendicular > tolerance) return false;
  // Extents along the female axis: female [0, length]; male from `along` in the direction `dot`.
  const maleEnd = along + Math.sign(dot) * male.length;
  const maleMin = Math.min(along, maleEnd);
  const maleMax = Math.max(along, maleEnd);
  return maleMin <= female.length + tolerance && maleMax >= -tolerance;
}

/**
 * The connection graph of a set of parts: one connection per connected pair, of the kind of the
 * first mating found (by connector order). Deterministic for the same input.
 */
export function computeConnections(
  parts: readonly Part[],
  lookup: ConnectorLookup,
  options: ConnectionOptions = {},
): Connection[] {
  const tolerance = options.tolerance ?? 0.5;
  const males: Cylinder[] = [];
  const females: Cylinder[] = [];
  parts.forEach((part, index) => {
    for (const cylinder of cylindersOf(part, index, lookup(part.ldraw) ?? [])) {
      (cylinder.gender === "M" ? males : females).push(cylinder);
    }
  });

  // Bucket females by a coarse grid over their start, spread far enough that any male whose
  // start lies within reach of a female lands in a cell holding it.
  const cell = 40;
  const longestMale = males.reduce((longest, male) => Math.max(longest, male.length), 0);
  const key = (p: readonly number[]): string => p.map((v) => Math.floor(v / cell)).join(",");
  const grid = new Map<string, Cylinder[]>();
  for (const female of females) {
    const reach = Math.ceil((female.length + longestMale + tolerance) / cell) + 1;
    const base = female.start.map((v) => Math.floor(v / cell));
    const [bx, by, bz] = [base[0] ?? 0, base[1] ?? 0, base[2] ?? 0];
    for (let dx = -reach; dx <= reach; dx++)
      for (let dy = -reach; dy <= reach; dy++)
        for (let dz = -reach; dz <= reach; dz++) {
          const k = `${bx + dx},${by + dy},${bz + dz}`;
          const list = grid.get(k) ?? [];
          list.push(female);
          grid.set(k, list);
        }
  }

  const found = new Map<string, Connection>();
  const ids: readonly PartId[] = parts.map((part) => part.id);
  for (const male of males) {
    for (const female of grid.get(key(male.start)) ?? []) {
      if (female.part === male.part || !mates(male, female, tolerance)) continue;
      const [a, b] = male.part < female.part ? [male.part, female.part] : [female.part, male.part];
      const pair = `${a}:${b}`;
      const idA = ids[a];
      const idB = ids[b];
      if (found.has(pair) || idA === undefined || idB === undefined) continue;
      found.set(pair, { a: idA, b: idB, kind: kindOf(male, female) });
    }
  }
  return [...found.entries()]
    .sort(([p], [q]) => {
      const [pa = 0, pb = 0] = p.split(":").map(Number);
      const [qa = 0, qb = 0] = q.split(":").map(Number);
      return pa - qa || pb - qb;
    })
    .map(([, connection]) => connection);
}
