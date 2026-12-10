// Binary part-mesh format (.bkpm). Pure TS, runs in Node and the browser.
//
// Layout, little-endian:
//   0   4 bytes  magic "BKPM"
//   4   u32      format version (FORMAT_VERSION)
//   8   u32      header byte length H (a multiple of 4)
//   12  H bytes  header: ASCII JSON (non-ASCII escaped as \uXXXX), space-padded
//   12+H         sections, each starting on a 4-byte boundary, for lod0, lod1, lod2 in turn:
//                positions f32[3V], normals f32[3V], indices u16|u32[3T], triangle colours i32[T],
//                triangle features u8[T], triangle flags u8[T], edges f32[6E], edge colours i32[E],
//                conditionals f32[12C], conditional colours i32[C]
//                then (version 2) the placement triangles f32[9F] (fit.ts)
// The header holds the part id, bounds, connectors, per LOD the counts V, T, E, C and the index type, and F. Version 1 files (no F) still decode.
// Every section's offset follows from the counts, so there are no offsets to get wrong.
import type { Bounds, Connector, MeshLod, PartMesh } from "./types.ts";

export const MAGIC = "BKPM";
export const FORMAT_VERSION = 2;

interface LodHeader {
  vertices: number;
  triangles: number;
  edges: number;
  conditionals: number;
  index: "u16" | "u32";
}

interface Header {
  id: string;
  bounds: Bounds;
  connectors: Connector[];
  lods: LodHeader[];
  /** Placement triangles (version 2). */
  fit?: number;
}

const align4 = (n: number): number => (n + 3) & ~3;

function asciiJson(value: unknown): string {
  return JSON.stringify(value).replace(/[\u007f-￿]/g, (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, "0")}`);
}

function sections(lod: MeshLod): ArrayBufferView[] {
  return [
    lod.positions,
    lod.normals,
    lod.indices,
    lod.triangleColours,
    lod.triangleFeatures,
    lod.triangleFlags,
    lod.edges,
    lod.edgeColours,
    lod.conditionals,
    lod.conditionalColours,
  ];
}

export function encodePartMesh(mesh: PartMesh): Uint8Array {
  const header: Header = {
    id: mesh.id,
    bounds: mesh.bounds,
    connectors: mesh.connectors,
    lods: mesh.lods.map((lod) => ({
      vertices: lod.positions.length / 3,
      triangles: lod.triangleColours.length,
      edges: lod.edgeColours.length,
      conditionals: lod.conditionalColours.length,
      index: lod.indices instanceof Uint16Array ? "u16" : "u32",
    })),
    fit: (mesh.fit?.length ?? 0) / 9,
  };
  let json = asciiJson(header);
  json += " ".repeat(align4(json.length) - json.length);
  const views: ArrayBufferView[] = [...mesh.lods.flatMap(sections), mesh.fit ?? new Float32Array(0)];
  const total = 12 + json.length + views.reduce((sum, v) => sum + align4(v.byteLength), 0);
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  for (let i = 0; i < 4; i++) out[i] = MAGIC.charCodeAt(i);
  dv.setUint32(4, FORMAT_VERSION, true);
  dv.setUint32(8, json.length, true);
  for (let i = 0; i < json.length; i++) out[12 + i] = json.charCodeAt(i);
  let offset = 12 + json.length;
  for (const view of views) {
    out.set(new Uint8Array(view.buffer, view.byteOffset, view.byteLength), offset);
    offset += align4(view.byteLength);
  }
  return out;
}

export class PartMeshFormatError extends Error {}

/** Decodes a .bkpm file. Typed arrays are views into `bytes` (no copies). */
export function decodePartMesh(bytes: ArrayBuffer): PartMesh {
  const u8 = new Uint8Array(bytes);
  const dv = new DataView(bytes);
  if (u8.length < 12 || String.fromCharCode(u8[0] ?? 0, u8[1] ?? 0, u8[2] ?? 0, u8[3] ?? 0) !== MAGIC) {
    throw new PartMeshFormatError("not a BKPM part mesh");
  }
  const version = dv.getUint32(4, true);
  if (version !== FORMAT_VERSION && version !== 1) throw new PartMeshFormatError(`unsupported BKPM version ${version}`);
  const headerLength = dv.getUint32(8, true);
  let json = "";
  for (let i = 0; i < headerLength; i++) json += String.fromCharCode(u8[12 + i] ?? 0);
  const header = JSON.parse(json) as Header;
  let offset = 12 + headerLength;
  const take = <T>(make: (buffer: ArrayBuffer, byteOffset: number, length: number) => T, size: number, n: number) => {
    if (offset + size * n > bytes.byteLength) throw new PartMeshFormatError("truncated BKPM part mesh");
    const view = make(bytes, offset, n);
    offset += align4(size * n);
    return view;
  };
  const f32 = (n: number) => take((b, o, l) => new Float32Array(b, o, l), 4, n);
  const i32 = (n: number) => take((b, o, l) => new Int32Array(b, o, l), 4, n);
  const u8s = (n: number) => take((b, o, l) => new Uint8Array(b, o, l), 1, n);
  const lods = header.lods.map(
    (h): MeshLod => ({
      positions: f32(h.vertices * 3),
      normals: f32(h.vertices * 3),
      indices:
        h.index === "u16"
          ? take((b, o, l) => new Uint16Array(b, o, l), 2, h.triangles * 3)
          : take((b, o, l) => new Uint32Array(b, o, l), 4, h.triangles * 3),
      triangleColours: i32(h.triangles),
      triangleFeatures: u8s(h.triangles),
      triangleFlags: u8s(h.triangles),
      edges: f32(h.edges * 6),
      edgeColours: i32(h.edges),
      conditionals: f32(h.conditionals * 12),
      conditionalColours: i32(h.conditionals),
    }),
  );
  const fit = header.fit ? f32(header.fit * 9) : undefined;
  const [lod0, lod1, lod2] = lods;
  if (lod0 === undefined || lod1 === undefined || lod2 === undefined || lods.length !== 3) {
    throw new PartMeshFormatError("BKPM part mesh must hold exactly three LODs");
  }
  return {
    id: header.id,
    bounds: header.bounds,
    connectors: header.connectors,
    lods: [lod0, lod1, lod2],
    ...(fit === undefined ? {} : { fit }),
  };
}
