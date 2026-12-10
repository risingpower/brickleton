// Flattens a part into triangles and lines in part space, with full BFC, colour inheritance and feature tags.
// Pure TS.
import { nextFeature } from "./features.ts";
import type { Library, ResolvedFile } from "./library.ts";
import type { Command } from "./parse.ts";
import { type Feature, MAIN_COLOUR, MAIN_EDGE_COLOUR } from "./types.ts";

/** Affine transform: row-major 3x3 linear part (a..i) then translation (x y z). */
export type Affine = [number, number, number, number, number, number, number, number, number, number, number, number];

export const IDENTITY: Affine = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];

/** From a type 1 line's 12 numbers (x y z a b c d e f g h i). */
export function affineFromLine(m: readonly number[]): Affine {
  const [x = 0, y = 0, z = 0, a = 1, b = 0, c = 0, d = 0, e = 1, f = 0, g = 0, h = 0, i = 1] = m;
  return [a, b, c, d, e, f, g, h, i, x, y, z];
}

/** parent ∘ child. */
export function compose(p: Affine, c: Affine): Affine {
  const [a, b, cc, d, e, f, g, h, i, x, y, z] = p;
  const [A, B, C, D, E, F, G, H, I, X, Y, Z] = c;
  return [
    a * A + b * D + cc * G,
    a * B + b * E + cc * H,
    a * C + b * F + cc * I,
    d * A + e * D + f * G,
    d * B + e * E + f * H,
    d * C + e * F + f * I,
    g * A + h * D + i * G,
    g * B + h * E + i * H,
    g * C + h * F + i * I,
    a * X + b * Y + cc * Z + x,
    d * X + e * Y + f * Z + y,
    g * X + h * Y + i * Z + z,
  ];
}

export function determinant(m: Affine): number {
  const [a, b, c, d, e, f, g, h, i] = m;
  return a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
}

function transformInto(m: Affine, p: readonly number[], from: number, out: number[]): void {
  const u = p[from] ?? 0;
  const v = p[from + 1] ?? 0;
  const w = p[from + 2] ?? 0;
  out.push(
    m[0] * u + m[1] * v + m[2] * w + m[9],
    m[3] * u + m[4] * v + m[5] * w + m[10],
    m[6] * u + m[7] * v + m[8] * w + m[11],
  );
}

/** Flattened geometry before indexing. Parallel arrays; one entry per triangle or line. */
export interface Soup {
  /** 9 floats per triangle, wound counter-clockwise for front faces. */
  triangles: number[];
  triangleColours: number[];
  triangleFeatures: Feature[];
  /** True where BFC does not apply (uncertified, or NOCLIP in the chain): draw both sides. */
  triangleDoubleSided: boolean[];
  edges: number[];
  edgeColours: number[];
  edgeFeatures: Feature[];
  conditionals: number[];
  conditionalColours: number[];
  conditionalFeatures: Feature[];
  /** Subfile references that could not be found, normalised, sorted, unique. */
  missing: string[];
  /** Every library path read while flattening, sorted. */
  filesUsed: string[];
}

export interface FlattenOptions {
  /** Use p/8/ substitutes for primitives where they exist. */
  lowRes: boolean;
  /** Edge colour for a fixed colour code (LDConfig). */
  edgeColours: ReadonlyMap<number, number>;
}

/** Fallback edge colour for a fixed colour LDConfig does not list: black, as LDraw renderers do. */
const UNKNOWN_EDGE = 0;
const MAX_DEPTH = 64;

export function flattenPart(library: Library, root: ResolvedFile, options: FlattenOptions): Soup {
  const soup: Soup = {
    triangles: [],
    triangleColours: [],
    triangleFeatures: [],
    triangleDoubleSided: [],
    edges: [],
    edgeColours: [],
    edgeFeatures: [],
    conditionals: [],
    conditionalColours: [],
    conditionalFeatures: [],
    missing: [],
    filesUsed: [],
  };
  const missing = new Set<string>();
  const used = new Set<string>([root.path]);

  const resolveColour = (code: number, current: number): number => {
    if (code === 16) return current;
    if (code === 24) {
      if (current === MAIN_COLOUR || current === MAIN_EDGE_COLOUR) return MAIN_EDGE_COLOUR;
      return options.edgeColours.get(current) ?? UNKNOWN_EDGE;
    }
    return code;
  };

  const walk = (
    file: ResolvedFile,
    m: Affine,
    colour: number,
    invert: boolean,
    cullAllowed: boolean,
    feature: Feature,
    depth: number,
  ): void => {
    let certified = false;
    let ccw = true;
    let clip = true;
    let invertNext = false;
    const commands: readonly Command[] = file.parsed.commands;
    for (const cmd of commands) {
      if (cmd.type === "bfc") {
        for (const b of cmd.cmds) {
          if (b.kind === "certify") {
            certified = true;
            ccw = b.ccw;
          } else if (b.kind === "nocertify") certified = false;
          else if (b.kind === "winding") ccw = b.ccw;
          else if (b.kind === "clip") {
            clip = true;
            if (b.ccw !== undefined) ccw = b.ccw;
          } else if (b.kind === "noclip") clip = false;
          else invertNext = true;
        }
        continue;
      }
      if (cmd.type === "snap") continue;
      const culled = cullAllowed && certified && clip;
      if (cmd.type === 1) {
        const inverted = invertNext;
        invertNext = false;
        const child = library.resolve(cmd.file, options.lowRes);
        if (child === undefined) {
          missing.add(cmd.file.trim().toLowerCase().replace(/\//g, "\\"));
          continue;
        }
        if (depth >= MAX_DEPTH) {
          missing.add(`${cmd.file.trim().toLowerCase()} (recursion too deep)`);
          continue;
        }
        used.add(child.path);
        const local = affineFromLine(cmd.m);
        const childInvert = (invert !== determinant(local) < 0) !== inverted;
        walk(
          child,
          compose(m, local),
          resolveColour(cmd.colour, colour),
          childInvert,
          culled,
          nextFeature(feature, child.base, child.primitive),
          depth + 1,
        );
        continue;
      }
      // Any other drawing line cancels a dangling INVERTNEXT (it only applies to the next type 1 line).
      invertNext = false;
      const c = resolveColour(cmd.colour, colour);
      if (cmd.type === 2) {
        transformInto(m, cmd.p, 0, soup.edges);
        transformInto(m, cmd.p, 3, soup.edges);
        soup.edgeColours.push(c);
        soup.edgeFeatures.push(feature);
      } else if (cmd.type === 5) {
        for (let k = 0; k < 12; k += 3) transformInto(m, cmd.p, k, soup.conditionals);
        soup.conditionalColours.push(c);
        soup.conditionalFeatures.push(feature);
      } else {
        // Front faces come out CCW. A CW file, or an odd number of inversions above it, flips the order.
        const flip = ccw === invert;
        const corners =
          cmd.type === 3
            ? [[0, 1, 2]]
            : [
                [0, 1, 2],
                [0, 2, 3],
              ];
        for (const tri of corners) {
          const [i0 = 0, i1 = 1, i2 = 2] = flip ? [tri[0], tri[2], tri[1]] : tri;
          transformInto(m, cmd.p, i0 * 3, soup.triangles);
          transformInto(m, cmd.p, i1 * 3, soup.triangles);
          transformInto(m, cmd.p, i2 * 3, soup.triangles);
          soup.triangleColours.push(c);
          soup.triangleFeatures.push(feature);
          soup.triangleDoubleSided.push(!culled);
        }
      }
    }
  };

  walk(root, IDENTITY, MAIN_COLOUR, false, true, "body", 0);
  soup.missing = [...missing].sort();
  soup.filesUsed = [...used].sort();
  return soup;
}
