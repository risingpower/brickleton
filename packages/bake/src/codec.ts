// The baked-model file (.bkbm): "BKBM", format version (u32 LE), header length (u32 LE), a JSON
// header, then each version's arrays in header order, every array 4-byte aligned, little-endian.

import type { BakedMesh } from "./pack.ts";

export const BAKED_MAGIC = "BKBM";
/** 2 added each part's LDraw ID and colour (so the game can find which part a missing piece is). */
export const BAKED_FORMAT_VERSION = 2;

export type VersionName = "full" | "near" | "mid" | "far";

export interface BakedModel {
  readonly id: string;
  readonly name: string;
  /** Stable part ID per part index; the mesh's `parts` attribute indexes this table. */
  readonly partIds: readonly string[];
  /** LDraw ID and colour per part index. */
  readonly parts: readonly { readonly ldraw: string; readonly colour: number }[];
  /** Bounds of the whole model in LDU, LDraw axes. */
  readonly bounds: { readonly min: readonly number[]; readonly max: readonly number[] };
  readonly versions: Readonly<Partial<Record<VersionName, BakedMesh>>>;
}

interface Header {
  readonly id: string;
  readonly name: string;
  readonly partIds: readonly string[];
  readonly parts: readonly { readonly ldraw: string; readonly colour: number }[];
  readonly bounds: BakedModel["bounds"];
  readonly versions: readonly {
    readonly name: VersionName;
    readonly vertices: number;
    readonly indices: number;
    readonly opaqueIndexCount: number;
  }[];
}

export class BakedFormatError extends Error {}

const align4 = (n: number): number => (n + 3) & ~3;

export function encodeBakedModel(model: BakedModel): Uint8Array<ArrayBuffer> {
  const entries = (Object.entries(model.versions) as [VersionName, BakedMesh][]).filter(([, mesh]) => mesh);
  const header: Header = {
    id: model.id,
    name: model.name,
    partIds: model.partIds,
    parts: model.parts,
    bounds: model.bounds,
    versions: entries.map(([name, mesh]) => ({
      name,
      vertices: mesh.positions.length / 3,
      indices: mesh.indices.length,
      opaqueIndexCount: mesh.opaqueIndexCount,
    })),
  };
  // ASCII only (anything else escaped), so bytes and characters agree without TextEncoder.
  const text = JSON.stringify(header).replace(
    /[^\x20-\x7e]/g,
    (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
  const json = Uint8Array.from(text, (ch) => ch.charCodeAt(0));
  const arrays: ArrayBufferView[] = entries.flatMap(([, m]) => [m.positions, m.normals, m.colours, m.parts, m.indices]);
  let size = 12 + align4(json.byteLength);
  for (const a of arrays) size += align4(a.byteLength);
  const out = new Uint8Array(size);
  const dv = new DataView(out.buffer);
  for (let i = 0; i < 4; i++) out[i] = BAKED_MAGIC.charCodeAt(i);
  dv.setUint32(4, BAKED_FORMAT_VERSION, true);
  dv.setUint32(8, align4(json.byteLength), true);
  out.set(json, 12);
  // Pad the header with spaces so it stays valid JSON.
  out.fill(0x20, 12 + json.byteLength, 12 + align4(json.byteLength));
  let offset = 12 + align4(json.byteLength);
  for (const a of arrays) {
    out.set(new Uint8Array(a.buffer, a.byteOffset, a.byteLength), offset);
    offset += align4(a.byteLength);
  }
  return out;
}

/** Decodes a .bkbm file. Typed arrays are views into `bytes`. */
export function decodeBakedModel(bytes: ArrayBuffer): BakedModel {
  const u8 = new Uint8Array(bytes);
  const dv = new DataView(bytes);
  if (u8.length < 12 || String.fromCharCode(u8[0] ?? 0, u8[1] ?? 0, u8[2] ?? 0, u8[3] ?? 0) !== BAKED_MAGIC) {
    throw new BakedFormatError("not a BKBM baked model");
  }
  const version = dv.getUint32(4, true);
  if (version !== BAKED_FORMAT_VERSION) throw new BakedFormatError(`unsupported BKBM version ${version}`);
  const headerLength = dv.getUint32(8, true);
  let text = "";
  for (let i = 0; i < headerLength; i++) text += String.fromCharCode(u8[12 + i] ?? 0);
  const header = JSON.parse(text) as Header;
  let offset = 12 + headerLength;
  const take = <T>(make: (o: number, n: number) => T, size: number, n: number): T => {
    if (offset + size * n > bytes.byteLength) throw new BakedFormatError("truncated BKBM baked model");
    const view = make(offset, n);
    offset += align4(size * n);
    return view;
  };
  const versions: Partial<Record<VersionName, BakedMesh>> = {};
  for (const v of header.versions) {
    versions[v.name] = {
      positions: take((o, n) => new Float32Array(bytes, o, n), 4, v.vertices * 3),
      normals: take((o, n) => new Float32Array(bytes, o, n), 4, v.vertices * 3),
      colours: take((o, n) => new Uint8Array(bytes, o, n), 1, v.vertices * 4),
      parts: take((o, n) => new Uint16Array(bytes, o, n), 2, v.vertices),
      indices: take((o, n) => new Uint32Array(bytes, o, n), 4, v.indices),
      opaqueIndexCount: v.opaqueIndexCount,
    };
  }
  return {
    id: header.id,
    name: header.name,
    partIds: header.partIds,
    parts: header.parts,
    bounds: header.bounds,
    versions,
  };
}
