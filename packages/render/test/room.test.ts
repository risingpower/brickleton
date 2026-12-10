import { describe, expect, it } from "vitest";
import { findRoom } from "../src/room.ts";

/** Quads facing up (+y) as two triangles each, counter-clockwise seen from above (+y, so x then -z). */
function floors(rects: { x0: number; x1: number; z0: number; z1: number; y: number }[]) {
  const positions: number[] = [];
  const indices: number[] = [];
  for (const r of rects) {
    const base = positions.length / 3;
    positions.push(r.x0, r.y, r.z1, r.x1, r.y, r.z1, r.x1, r.y, r.z0, r.x0, r.y, r.z0);
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  return { positions, indices };
}

describe("findRoom", () => {
  // A 10x10 lot: a ground floor plate (y 0.4) everywhere, a roof (y 6) over the left half.
  const house = floors([
    { x0: -5, x1: 5, z0: -5, z1: 5, y: 0.4 },
    { x0: -5, x1: 0, z0: -5, z1: 5, y: 6 },
  ]);

  it("puts a small build inside, under the roof, before on top of anything", () => {
    const spot = findRoom(house.positions, house.indices, 10, 10, { width: 2, depth: 2, height: 2 });
    expect(spot).toMatchObject({ covered: true });
    expect(spot?.y).toBeCloseTo(0.4);
    expect(spot?.x).toBeLessThan(0);
  });

  it("goes on top when there is no headroom inside, and turns to fit", () => {
    const spot = findRoom(house.positions, house.indices, 10, 10, { width: 2, depth: 2, height: 8 });
    expect(spot).toMatchObject({ covered: false });
    // A long thing 9 deep fits under the roof only lengthways along z.
    const long = findRoom(house.positions, house.indices, 10, 10, { width: 9, depth: 3, height: 2 });
    expect(long).toMatchObject({ turns: 1, covered: true });
  });

  it("leaves spots already taken, and finds nothing where nothing fits", () => {
    const first = findRoom(house.positions, house.indices, 10, 10, { width: 5, depth: 10, height: 2 });
    expect(first).toMatchObject({ x: -2.5, z: 0, covered: true });
    const taken = first ? [{ ...first, width: 5, depth: 10, height: 2 }] : [];
    const second = findRoom(house.positions, house.indices, 10, 10, { width: 5, depth: 10, height: 2 }, taken);
    expect(second).toMatchObject({ x: 2.5, covered: false });
    expect(findRoom(house.positions, house.indices, 10, 10, { width: 11, depth: 2, height: 1 })).toBeUndefined();
  });
});
