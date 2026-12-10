// Assembly schema v0: the save format. Mirrored by
// packages/core/schema/assembly-v0.schema.json; the contract tests keep the two in step.

/** Stable part ID: "p" + base-36 counter. Never reused, never renumbered. */
export type PartId = string;

/** LDraw colour code, including direct colours 0x2RRGGBB. */
export type LDrawColour = number;

/** LDraw order: x y z a b c d e f g h i (translation, then the row-major 3x3). LDU, -Y up. */
export type Transform = readonly [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
];

export const ASSEMBLY_FORMAT = "brickleton.assembly";
export const ASSEMBLY_VERSION = 0;

export interface Assembly {
  readonly format: typeof ASSEMBLY_FORMAT;
  readonly version: typeof ASSEMBLY_VERSION;
  readonly id: string;
  readonly name: string;
  /** Assembly-space transforms, in build order. */
  readonly parts: readonly Part[];
  readonly connections: readonly Connection[];
  /** What the build is, e.g. "vehicle", "twin", "set:60009-1", "model:b1m3". */
  readonly tags: readonly string[];
  readonly state: AssemblyState;
  /** The next stable part ID to allocate. Always greater than every ID ever used. */
  readonly nextPartId: number;
  /** Structure from an LDraw import, kept so export loses nothing. */
  readonly ldraw?: LDrawDocument;
  readonly provenance?: Provenance;
}

export interface Part {
  readonly id: PartId;
  /** LDraw part ID: lower case, no ".dat", forward slashes (e.g. "3001", "s/3001s01"). */
  readonly ldraw: string;
  readonly colour: LDrawColour;
  readonly transform: Transform;
  /** Opaque build-step label (an LDraw STEP number or a booklet step key). */
  readonly step?: string;
  /** Where an LDraw import found this part. Absent for parts added since. */
  readonly source?: PartSource;
}

export interface PartSource {
  /** Line indices from the main file down: each "sub" line, then the "part" line. */
  readonly path: readonly number[];
}

export type ConnectionKind = "stud" | "axle" | "pin" | "clip" | "hinge" | "other";

export interface Connection {
  readonly a: PartId;
  readonly b: PartId;
  readonly kind: ConnectionKind;
}

export interface PartState {
  readonly missing?: true;
  /** 0 (intact) to 1 (destroyed). */
  readonly damaged?: number;
}

export interface AssemblyState {
  readonly parts: Readonly<Record<PartId, PartState>>;
}

export interface Provenance {
  readonly importer: string;
  readonly source: string;
  readonly sha256?: string;
  readonly note?: string;
}

export interface LDrawDocument {
  /** True for a multi-part document (0 FILE blocks); false for a single LDR. */
  readonly mpd: boolean;
  /** Raw lines before the first 0 FILE of an MPD. */
  readonly preamble?: readonly string[];
  /** files[0] is the main model. */
  readonly files: readonly LDrawFile[];
}

export interface LDrawFile {
  readonly name: string;
  /** "data" for an MPD 0 !DATA block. */
  readonly kind?: "data";
  /** The block was closed with 0 NOFILE. */
  readonly nofile?: true;
  readonly lines: readonly LDrawLine[];
}

export type LDrawLine =
  /** Type 0, verbatim (header, STEP, BFC, comments, unknown meta). */
  | { readonly kind: "meta"; readonly text: string }
  /** Type 1 to a part. Holds the line as written; the Part holds the resolved, current values. */
  | {
      readonly kind: "part";
      readonly name: string;
      readonly colour: LDrawColour;
      readonly transform: Transform;
    }
  /** Type 1 to another file in this document. */
  | {
      readonly kind: "sub";
      readonly name: string;
      readonly colour: LDrawColour;
      readonly transform: Transform;
    }
  /** Types 2 to 5 in a model file, verbatim. */
  | { readonly kind: "geom"; readonly text: string };
