import { describe, expect, it } from "vitest";
import type { BakedMesh } from "../src/index.ts";
import { shapeOf } from "../src/index.ts";

/** A mesh of boxes, one part each: just the corner vertices, which is all shapeOf reads. */
function boxes(list: { x: [number, number]; y: [number, number]; z: [number, number] }[]): BakedMesh {
  const positions: number[] = [];
  const parts: number[] = [];
  list.forEach((b, part) => {
    for (const x of b.x)
      for (const y of b.y)
        for (const z of b.z) {
          positions.push(x, y, z);
          parts.push(part);
        }
  });
  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(positions.length),
    colours: new Uint8Array((positions.length / 3) * 4),
    parts: new Uint16Array(parts),
    indices: new Uint32Array(0),
    opaqueIndexCount: 0,
  };
}

function boundsOf(mesh: BakedMesh) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  mesh.positions.forEach((v, k) => {
    min[k % 3] = Math.min(min[k % 3] ?? 0, v);
    max[k % 3] = Math.max(max[k % 3] ?? 0, v);
  });
  return { min, max };
}

describe("shapeOf", () => {
  it("marks the base, a pier off it, and an overhang, in the town's frame (LDraw z flipped)", () => {
    // LDU, LDraw axes (-y up, the ground at y = 0): an 8x8-stud base, a 2x4 pier off its +z side
    // (towards the back in LDraw, so the top rows in the town's frame), and a balcony overhead.
    const mesh = boxes([
      { x: [0, 160], y: [-8, 0], z: [0, 160] },
      { x: [0, 40], y: [-8, 0], z: [160, 240] },
      { x: [120, 160], y: [-100, -80], z: [160, 200] },
    ]);
    const rows = shapeOf(mesh, boundsOf(mesh)).split("/");
    expect(rows).toHaveLength(12);
    expect(rows.every((r) => r.length === 8)).toBe(true);
    // Row 0 is the largest LDraw z: the pier's far end.
    expect(rows[0]).toBe("~~......");
    expect(rows[2]).toBe("~~....^^");
    expect(rows[4]).toBe("########");
    expect(rows[11]).toBe("########");
  });

  it("calls a stray patch off the base (a hose on the ground) plain ground, not a pier", () => {
    const mesh = boxes([
      { x: [0, 160], y: [-8, 0], z: [0, 160] },
      { x: [160, 180], y: [-8, 0], z: [0, 20] },
    ]);
    const rows = shapeOf(mesh, boundsOf(mesh)).split("/");
    expect(rows.join("")).not.toContain("~");
    expect(rows[7]).toBe("#########");
  });

  it("has no pier without a base: a small build's ground studs are all standing", () => {
    const mesh = boxes([
      { x: [0, 40], y: [-8, 0], z: [0, 40] },
      { x: [40, 80], y: [-8, 0], z: [0, 40] },
    ]);
    expect(shapeOf(mesh, boundsOf(mesh))).toBe("####/####");
  });
});
