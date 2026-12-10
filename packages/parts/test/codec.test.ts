import { describe, expect, it } from "vitest";
import { decodePartMesh, encodePartMesh, type PartMesh, PartMeshFormatError } from "../src/index.ts";
import { convert, TRI_UP } from "./helpers.ts";

const CCW = "0 BFC CERTIFY CCW";
const ID = "1 0 0 0 1 0 0 0 1";

const library = {
  "p/stud.dat": [
    "0 Stud",
    CCW,
    "4 16 0 0 0 0 0 6 6 0 6 6 0 0",
    "2 24 0 0 0 6 0 0",
    "5 24 0 0 0 0 1 0 1 0 0 -1 0 0",
  ].join("\n"),
  "p/logo.dat": ["0 Logo", CCW, `3 16 ${TRI_UP}`].join("\n"),
  "parts/s/body.dat": ["0 Body", `3 4 ${TRI_UP}`, "4 16 0 0 0 0 0 10 10 0 10 10 0 0"].join("\n"),
  "parts/a.dat": [
    "0 Part ünïcode",
    CCW,
    `1 16 0 0 0 ${ID} s\\body.dat`,
    `1 16 0 -4 0 ${ID} stud.dat`,
    `1 16 0 -8 0 ${ID} logo.dat`,
  ].join("\n"),
};
const shadow = { "p/stud.dat": "0 !LDCAD SNAP_CYL [ID=stüdC] [gender=M] [caps=one] [secs=R 6 4] [grid=C 2 1 20 0]" };

function plain(mesh: PartMesh): unknown {
  return JSON.parse(
    JSON.stringify(mesh, (_key, value: unknown) =>
      ArrayBuffer.isView(value) ? Array.from(value as Uint8Array) : value,
    ),
  );
}

describe("part mesh codec", () => {
  it("round-trips every LOD, connector and bound", () => {
    const mesh = convert("a", library, shadow);
    const bytes = encodePartMesh(mesh);
    const decoded = decodePartMesh(bytes.slice().buffer);
    expect(plain(decoded)).toEqual(plain(mesh));
    expect(decoded.connectors[0]?.id).toBe("stüdC");
    expect(decoded.lods[0].indices).toBeInstanceOf(Uint16Array);
    expect(decoded.lods[0].edges.length).toBeGreaterThan(0);
    expect(decoded.lods[0].conditionals.length).toBeGreaterThan(0);
  });

  it("carries placement triangles when there are some, and none when there aren't", () => {
    const mesh = convert("a", library, shadow);
    const fit = Float32Array.from({ length: 18 }, (_, i) => i / 2);
    const decoded = decodePartMesh(encodePartMesh({ ...mesh, fit }).slice().buffer);
    expect(Array.from(decoded.fit ?? [])).toEqual(Array.from(fit));
    const { fit: _fit, ...rest } = decoded;
    expect(plain(rest)).toEqual(plain(mesh));
    expect(decodePartMesh(encodePartMesh(mesh).slice().buffer).fit).toBeUndefined();
  });

  it("still reads a version 1 file (from before placement triangles)", () => {
    const mesh = convert("a", library, shadow);
    const bytes = encodePartMesh(mesh).slice();
    new DataView(bytes.buffer).setUint32(4, 1, true);
    expect(plain(decodePartMesh(bytes.buffer))).toEqual(plain(mesh));
  });

  it("is deterministic: the same inputs give identical bytes", () => {
    const a = encodePartMesh(convert("a", library, shadow));
    const b = encodePartMesh(convert("a", { ...library }, { ...shadow }));
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
  });

  it("uses 32-bit indices when there are more than 65536 vertices", () => {
    const mesh = convert("a", library, shadow);
    const n = 70_000;
    const big: PartMesh = {
      ...mesh,
      lods: [
        {
          ...mesh.lods[0],
          positions: new Float32Array(n * 3).map((_, i) => i),
          normals: new Float32Array(n * 3),
          indices: Uint32Array.from([0, 1, n - 1]),
          triangleColours: Int32Array.from([-1]),
          triangleFeatures: Uint8Array.from([0]),
          triangleFlags: Uint8Array.from([0]),
        },
        mesh.lods[1],
        mesh.lods[2],
      ],
    };
    const decoded = decodePartMesh(encodePartMesh(big).slice().buffer);
    expect(decoded.lods[0].indices).toBeInstanceOf(Uint32Array);
    expect([...decoded.lods[0].indices]).toEqual([0, 1, n - 1]);
    expect(decoded.lods[0].positions[n * 3 - 1]).toBe(n * 3 - 1);
  });

  it("rejects bytes that are not a part mesh, or are cut short", () => {
    expect(() => decodePartMesh(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]).buffer)).toThrow(
      PartMeshFormatError,
    );
    const bytes = encodePartMesh(convert("a", library, shadow));
    expect(() => decodePartMesh(bytes.slice(0, bytes.length - 8).buffer)).toThrow(PartMeshFormatError);
  });
});
