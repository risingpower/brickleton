import { Group, Matrix4, Mesh, Quaternion, Sphere, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import {
  actorMatrix,
  forwardHeading,
  growForPoses,
  ropeEnds,
  subMesh,
  swingWays,
  writeMoverRow,
} from "../src/actors.ts";
import type { BakedMeshData } from "../src/baked.ts";

/** Two triangles of part 0 (opaque) and one of part 1 (transparent), sharing no vertices. */
const mesh: BakedMeshData = {
  positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 2, 0, 0, 3, 0, 0, 2, 1, 0, 5, 0, 0, 6, 0, 0, 5, 1, 0]),
  normals: new Float32Array(27),
  colours: new Uint8Array(36),
  parts: new Uint16Array([0, 0, 0, 0, 0, 0, 1, 1, 1]),
  indices: new Uint32Array([0, 1, 2, 3, 4, 5, 6, 7, 8]),
  opaqueIndexCount: 6,
};

describe("actors", () => {
  it("stands an instance exactly where the scene graph stands an actor drawn alone", () => {
    // The hierarchy an actor drawn alone has: outer (place, heading), tilt (middle, lean), the mesh (lot offset).
    const lean = new Vector3(0.6, 0, 0.8);
    const offset = new Vector3(-3.5, 2.25, 1.5);
    for (const [x, y, z, heading, pitch, yawOffset, middle] of [
      [0, 0, 0, 0, 0, 0, 1],
      [12.5, 3, -40.25, 1.3, 0.2, -0.7, 2.5],
      [-200, 0.5, 77, -2.9, -0.4, Math.PI, 0.75],
    ] as const) {
      const outer = new Group();
      outer.position.set(x, y, z);
      outer.rotation.set(0, heading - yawOffset, 0);
      const tilt = new Group();
      tilt.position.set(0, middle, 0);
      tilt.quaternion.setFromAxisAngle(lean, pitch);
      const mesh = new Mesh();
      mesh.position.copy(offset).add(new Vector3(0, -middle, 0));
      tilt.add(mesh);
      outer.add(tilt);
      outer.updateMatrixWorld(true);
      const m = actorMatrix(new Matrix4(), { x, y, z, heading, pitch }, yawOffset, lean, middle, offset);
      expect([...m.elements]).toEqual([...mesh.matrixWorld.elements]);
    }
  });

  it("packs each instance's mover matrices into its own texture row, column by column", () => {
    const slots = 3;
    const data = new Float32Array(4 * slots * 16);
    const mats = [0, 1, 2].map((k) => new Matrix4().makeTranslation(k + 1, 10 * (k + 1), 100 * (k + 1)));
    writeMoverRow(data, 2, slots, mats);
    const row = 2 * slots * 16;
    expect([...data.slice(0, row)].every((v) => v === 0)).toBe(true);
    for (let k = 0; k < slots; k++) {
      // Column 3 of slot k (texel 4k + 3) is its translation.
      expect([...data.slice(row + k * 16 + 12, row + k * 16 + 16)]).toEqual([k + 1, 10 * (k + 1), 100 * (k + 1), 1]);
    }
    expect([...data.slice(row + slots * 16)].every((v) => v === 0)).toBe(true);
  });

  it("bounds a model in every pose its moving parts can take, so culling never hides one in view", () => {
    // A seeded walk over random models: points, pivots (some well outside the model), and turns about them.
    let seed = 7;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    const point = (spread: number) =>
      new Vector3((rand() - 0.5) * spread, (rand() - 0.5) * spread, (rand() - 0.5) * spread);
    for (let model = 0; model < 50; model++) {
      const points = Array.from({ length: 40 }, () => point(20));
      const pivots = Array.from({ length: 3 }, () => point(model % 5 === 0 ? 60 : 20));
      const sphere = growForPoses(new Sphere().setFromPoints(points), pivots);
      for (const v of points) {
        for (const p of pivots) {
          for (let k = 0; k < 4; k++) {
            const q = new Quaternion(rand() - 0.5, rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize();
            const turned = v.clone().sub(p).applyQuaternion(q).add(p);
            expect(turned.distanceTo(sphere.center)).toBeLessThanOrEqual(sphere.radius + 1e-9);
          }
        }
      }
    }
  });

  it("cuts out the triangles of chosen parts, keeping which are opaque", () => {
    const one = subMesh(mesh, (p) => p === 1);
    expect([...one.indices]).toEqual([0, 1, 2]);
    expect(one.opaqueIndexCount).toBe(0);
    expect([...one.positions.slice(0, 3)]).toEqual([5, 0, 0]);
    const zero = subMesh(mesh, (p) => p === 0);
    expect(zero.indices.length).toBe(6);
    expect(zero.opaqueIndexCount).toBe(6);
  });

  it("hangs a rope from its end nearer the build's middle", () => {
    // A rope along x from 2 to 10 studs; the build's middle is at the origin.
    const positions = new Float32Array([2, 0, 0, 10, 0, 0, 6, 0.1, 0, 6, -0.1, 0]);
    const ends = ropeEnds(positions, new Vector3());
    expect(ends?.pin.x).toBeCloseTo(2);
    expect(ends?.free.x).toBeCloseTo(10);
  });

  it("reads a rig's forward as a heading (LDraw -z is world +z)", () => {
    const rig = (forward: [number, number, number]) => ({ forward, canFly: false, movers: [] });
    expect(forwardHeading(rig([0, 0, -1]))).toBeCloseTo(0);
    expect(forwardHeading(rig([1, 0, 0]))).toBeCloseTo(Math.PI / 2);
    expect(forwardHeading(undefined)).toBeUndefined();
  });

  it("swings a flap only the way it has room, up first", () => {
    // A flap (part 0) hinged along z at the origin, lying along +x; a floor (part 1) just under it
    // (LDraw +y is down), and a post (part 2) holding the hinge.
    const flap = [40, 0, 0, 40, 0, 20, 30, 0, 10, 40, 4, 10];
    const floor = [-50, 6, -10, 100, 100, 30, -50, 100, 30, 100, 6, -10];
    const post = [-4, -4, -4, 4, 4, 24];
    const positions = new Float32Array([...flap, ...floor, ...post]);
    const parts = new Uint16Array([0, 0, 0, 0, 1, 1, 1, 1, 2, 2]);
    const mesh: BakedMeshData = {
      positions,
      normals: new Float32Array(positions.length),
      colours: new Uint8Array((positions.length / 3) * 4),
      parts,
      indices: new Uint32Array([0, 1, 2]),
      opaqueIndexCount: 3,
    };
    const ways = swingWays(mesh, { kind: "hinge", parts: [0], pivot: [0, 0, 0], axis: [0, 0, 1], radius: 40 });
    expect(ways).toHaveLength(1);
    // Turning by that angle about +z lifts the far edge: its y goes negative (up).
    const a = ways[0] ?? 0;
    expect(40 * Math.sin(a)).toBeLessThan(0);
  });
});
