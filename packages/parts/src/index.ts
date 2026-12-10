// @brickleton/parts: offline LDraw-to-mesh-cache converter. This entry point is pure TS (no Node, no DOM), so the
// baker and the browser can use the decoder; the Node CLI is src/cli.ts.
export { decodePartMesh, encodePartMesh, FORMAT_VERSION, PartMeshFormatError } from "./codec.ts";
export { ConnectorCollector, gridOffsets } from "./connectors.ts";
export { CONVERTER_VERSION, type Converter, type ConvertResult, createConverter } from "./convert.ts";
export { classifyPrimitive, STUD_UNDER } from "./features.ts";
export { fitTriangles } from "./fit.ts";
export { flattenPart, type Soup } from "./flatten.ts";
export { Library, normaliseName, parseLdConfig, type ResolvedFile } from "./library.ts";
export { buildMesh, filterSoup, SMOOTH_ANGLE_DEG } from "./mesh.ts";
export { parseLDraw } from "./parse.ts";
export * from "./types.ts";
