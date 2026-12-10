// Shared types for the parts converter and the mesh cache. Pure TS: no Node, no DOM.

/** Where a triangle (or line) came from, taken from the primitive chain. See features.ts for the rules. */
export type Feature = "body" | "stud" | "stud-under" | "logo";

/** Feature codes as stored per triangle (Uint8). */
export const FEATURE_CODE: Readonly<Record<Feature, number>> = { body: 0, stud: 1, "stud-under": 2, logo: 3 };
export const FEATURE_BY_CODE: readonly Feature[] = ["body", "stud", "stud-under", "logo"];

/**
 * Colour slots stored per triangle and line (Int32).
 * - MAIN_COLOUR (-1): LDraw colour 16 reaching the part's top level, i.e. "the colour the part is placed in".
 * - MAIN_EDGE_COLOUR (-2): LDraw colour 24 reaching the top level, i.e. "the edge colour of the part's colour".
 * - >= 0: a fixed LDraw colour code (including direct colours 0x2RRGGBB, used for the edge of a fixed colour).
 */
export const MAIN_COLOUR = -1;
export const MAIN_EDGE_COLOUR = -2;

/** Per-triangle flag bits (Uint8). */
export const FLAG_DOUBLE_SIDED = 1;

export type Vec3 = [number, number, number];
/** Row-major 3x3 (LDraw order a b c d e f g h i). */
export type Mat3 = [number, number, number, number, number, number, number, number, number];

export type ConnectorKind = "cyl" | "clp" | "fgr" | "gen";

/** A connection point from the LDCad shadow library, in part space (LDU). Grids are already expanded. */
export interface Connector {
  kind: ConnectorKind;
  id?: string;
  gender: "M" | "F";
  caps?: string;
  /** Raw LDCad `secs` string, e.g. "R 6 4" or "A 6 1". */
  secs?: string;
  /** LDCad [center=true]: the shape is centred on pos rather than starting there. */
  center?: boolean;
  /** LDCad [group]: generic snaps and fingers only join their own group. */
  group?: string;
  /** Finger widths, raw (SNAP_FGR [seq]). */
  seq?: string;
  /** Finger or clip radius (SNAP_FGR / SNAP_CLP [radius]). */
  radius?: number;
  /** Clip length (SNAP_CLP [length]). */
  length?: number;
  /** Generic snap shape, raw (SNAP_GEN [bounding]), e.g. "box 4 2 4". */
  bounding?: string;
  pos: Vec3;
  /**
   * Full 3x3 (row-major) from the subfile chain and the snap's own ori, keeping scale as LDCad's [scale=] allows:
   * none (default) removes all scale, YOnly keeps the Y column's, ROnly keeps X and Z, YandR keeps all. The snap's
   * local Y (the ori Y column) is its axis, so |Y column| × the secs lengths is the scaled length.
   */
  ori: Mat3;
}

export interface Bounds {
  min: Vec3;
  max: Vec3;
}

/** One distance version of a part. Vertices are indexed; colour, feature and flags are per triangle. */
export interface MeshLod {
  /** xyz per vertex, LDU, part space. */
  positions: Float32Array;
  /** Unit normal per vertex. */
  normals: Float32Array;
  /** Three per triangle, counter-clockwise front faces (LDraw's -Y up, so CCW as seen in LDraw's frame). */
  indices: Uint16Array | Uint32Array;
  triangleColours: Int32Array;
  triangleFeatures: Uint8Array;
  triangleFlags: Uint8Array;
  /** Type 2 lines: 6 floats per line. */
  edges: Float32Array;
  edgeColours: Int32Array;
  /** Type 5 lines: 12 floats per line (p1, p2, control1, control2). */
  conditionals: Float32Array;
  conditionalColours: Int32Array;
}

export const LOD_NAMES = ["lod0", "lod1", "lod2"] as const;
export type LodName = (typeof LOD_NAMES)[number];

export interface PartMesh {
  id: string;
  bounds: Bounds;
  connectors: Connector[];
  lods: [MeshLod, MeshLod, MeshLod];
  /** Triangles for placement (fit.ts: 9 numbers each, the booklet reader's order), when the cache has them. */
  fit?: Float32Array;
}

/** Reads a library-relative path such as "parts/3001.dat" or "p/8/stud.dat" (lower case, forward slashes). */
export type FileReader = (path: string) => string | undefined;
