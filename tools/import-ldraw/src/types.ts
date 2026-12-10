import type { Assembly, BuildType } from "@brickleton/core";

export const MOC_TAGS = ["building", "vehicle", "boat", "aircraft"] as const;
export type MocTag = (typeof MOC_TAGS)[number];

export function isMocTag(value: string): value is MocTag {
  return (MOC_TAGS as readonly string[]).includes(value);
}

export type Vec3 = readonly [number, number, number];

export interface PartBounds {
  readonly min: Vec3;
  readonly max: Vec3;
}

export interface PartCacheEntry {
  readonly file: string;
  readonly title: string;
  readonly ldrawOrg?: string | null;
  readonly licence?: string | null;
  readonly triangles?: Readonly<Record<string, number>>;
  readonly vertices?: Readonly<Record<string, number>>;
  readonly bounds: PartBounds;
  readonly connectors?: number;
  readonly missing?: readonly string[];
}

export interface PartCacheIndex {
  readonly converterVersion: string;
  readonly format: number;
  readonly library?: {
    readonly ldconfig: string | null;
    readonly newestPartUpdate: string | null;
  };
  readonly inputsHash?: string;
  readonly parts: Readonly<Record<string, PartCacheEntry>>;
}

export interface PartMetadata {
  readonly title: string;
  readonly bounds?: PartBounds;
}

export interface HullBounds {
  readonly min: Vec3;
  readonly max: Vec3;
  readonly widthStuds: number;
  readonly lengthStuds: number;
  readonly draftLdu: number;
}

export interface MocRigMover {
  readonly kind: "wheel" | "propeller";
  readonly parts: readonly string[];
  readonly hub: string;
  readonly pivot: Vec3;
  readonly axis: Vec3;
  readonly radius: number;
}

/** Play rig for an imported MOC, compatible with Brickleton's BuildRig format (`<id>.rig.json`). */
export interface MocRig {
  readonly format: "brickleton rig 1";
  readonly source: string;
  readonly forward: Vec3;
  readonly canFly: boolean;
  readonly movers: readonly MocRigMover[];
  readonly ropes: readonly { readonly part: string; readonly pin: 0 | 1 | null }[];
  readonly hullBounds?: HullBounds;
}

export interface AttributionEntry {
  readonly id: string;
  readonly name: string;
  readonly tag: MocTag;
  readonly author?: string;
  readonly license?: string;
  readonly source?: string;
  readonly importedAt: string;
  readonly sha256: string;
}

export interface AttributionFile {
  readonly format: "brickleton.attribution";
  readonly version: 1;
  readonly entries: readonly AttributionEntry[];
}

export interface NormaliseResult {
  readonly assembly: Assembly;
  /** Translation applied to every part in LDU: [dx, dy, dz]. */
  readonly offset: Vec3;
  /** Grounded & centred bounding box in LDU. */
  readonly bounds: PartBounds;
  readonly footprintStuds: { readonly width: number; readonly depth: number };
}

export interface BakeMocManifestEntry {
  readonly key: string;
  readonly id: string;
  readonly baked: string;
  readonly full: string;
  readonly type: BuildType;
  readonly shape: string;
  readonly rig?: string;
}

export interface ImportLDrawMocOptions {
  /** Path to the source .ldr or .mpd file. */
  readonly inputPath: string;
  readonly id: string;
  readonly name: string;
  readonly tag: MocTag;
  readonly author?: string;
  readonly license?: string;
  readonly source?: string;
  /** Brickleton data directory (default: <repoRoot>/data). */
  readonly dataDir: string;
  /** Skip the bake step when true (default: false). */
  readonly skipBake?: boolean;
  /** Fixed timestamp ISO string for deterministic tests. */
  readonly importedAt?: string;
  readonly log?: (line: string) => void;
}

export interface ImportLDrawMocResult {
  readonly assembly: Assembly;
  readonly assemblyPath: string;
  readonly rig?: MocRig;
  readonly rigPath?: string;
  readonly attributionPath: string;
  readonly bakedDir?: string;
  readonly compiledParts: readonly string[];
  readonly missingParts: readonly string[];
  readonly warnings: readonly string[];
  readonly offset: Vec3;
  readonly bounds: PartBounds;
  readonly footprintStuds: { readonly width: number; readonly depth: number };
}
