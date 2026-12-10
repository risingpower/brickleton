// @brickleton/bake: Assembly to baked game mesh: hidden-part removal, simplification, distance versions, part-ID map.
// Pure TS (no Node, no DOM): the offline CLI is tools/bake, and the browser can decode baked files.
export {
  type BakedVersionName,
  type BakeProfile,
  type BakeReport,
  type BakeResult,
  bakeAssembly,
  DEFAULT_PROFILE,
  type PartMeshLookup,
  type VersionProfile,
  type VersionReport,
} from "./bake.ts";
export {
  BAKED_FORMAT_VERSION,
  BAKED_MAGIC,
  BakedFormatError,
  type BakedModel,
  decodeBakedModel,
  encodeBakedModel,
  type VersionName,
} from "./codec.ts";
export { type ColourTable, lookupRgba, parseColourTable, type Rgba, UNKNOWN_RGBA } from "./colours.ts";
export { type Expansion, expandParts, type LodLookup, type Soup } from "./expand.ts";
export { type BakedMesh, CREASE_DEG, packParts, packSimplified } from "./pack.ts";
export { type ShapeCell, shapeOf } from "./shape.ts";
export { type PartTriangles, type SimplifiedPart, simplifyPart } from "./simplify.ts";
export { type Vec3, type Visibility, type VisibilityOptions, viewDirections, visibleTriangles } from "./visibility.ts";
