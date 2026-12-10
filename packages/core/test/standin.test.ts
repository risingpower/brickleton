import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  type Bounds,
  type FillerPart,
  generateStandIn,
  parseAssembly,
  type StandInInput,
  type StandInPart,
  standInKind,
  type Transform,
} from "../src/index.ts";

// Made-up parts with LDraw-like bounds: origin at the top of the body, studs 4 LDU above it.
const box = (w: number, h: number, d: number, studs = true): Bounds => ({
  min: [-w * 10, studs ? -4 : 0, -d * 10],
  max: [w * 10, h, d * 10],
});
const brick = (n: number, colour: number, quantity: number): StandInPart => ({
  part: `b1x${n}`,
  colour,
  quantity,
  name: `Brick 1 x ${n}`,
  category: "Bricks",
  bounds: box(n, 24, 1),
});
const plate = (w: number, d: number, colour: number, quantity: number): StandInPart => ({
  part: `p${w}x${d}`,
  colour,
  quantity,
  name: `Plate ${d} x ${w}`,
  category: "Plates",
  bounds: box(w, 8, d),
});
const window = (w: number, h: number, quantity: number): StandInPart => ({
  part: `w${w}x${h}`,
  colour: 15,
  quantity,
  name: `Window 1 x ${w} x ${h}`,
  category: "Windows and Doors",
  bounds: box(w, h * 24, 1),
});
const slope = (n: number, quantity: number): StandInPart => ({
  part: `s2x${n}`,
  colour: 4,
  quantity,
  name: `Slope 45 2 x ${n}`,
  category: "Bricks Sloped",
  bounds: box(n, 24, 2),
});
const tyre: StandInPart = {
  part: "tyre",
  colour: 0,
  quantity: 4,
  name: "Tyre 14 x 6",
  category: "Wheels and Tyres",
  bounds: { min: [-7, -14, -14], max: [7, 14, 14] },
};
const hull: StandInPart = {
  part: "hull",
  colour: 1,
  quantity: 1,
  name: "Boat Hull 8 x 16",
  category: "Transportation - Sea and Air",
  bounds: box(16, 40, 8),
};
const detail = (k: number, w: number, h: number, d: number, quantity: number): StandInPart => ({
  part: `d${k}`,
  colour: 14,
  quantity,
  name: `Detail ${k}`,
  category: "Bricks Special",
  bounds: { min: [-w * 10 + 1, -4, -d * 10 + 1], max: [w * 10 - 1, h, d * 10 - 1] },
});

const FILLERS = {
  bricks: [1, 2, 4, 8].map((n): FillerPart => ({ part: `f1x${n}`, name: `Brick 1 x ${n}`, bounds: box(n, 24, 1) })),
  plates: [
    [1, 1],
    [2, 1],
    [4, 1],
    [4, 2],
    [8, 4],
  ].map(([w = 1, d = 1]): FillerPart => ({ part: `fp${w}x${d}`, name: `Plate ${d} x ${w}`, bounds: box(w, 8, d) })),
};

const input = (parts: StandInPart[]): StandInInput => ({ setNumber: "90001-1", name: "Test", parts, fillers: FILLERS });

/** A placed part's box in the stand-in's frame (rotations are quarter turns about y), studs left out. */
function placedBox(parts: readonly StandInPart[], ldraw: string, t: Transform): { min: number[]; max: number[] } {
  const b =
    parts.find((p) => p.part === ldraw)?.bounds ??
    [...FILLERS.bricks, ...FILLERS.plates].find((f) => f.part === ldraw)?.bounds;
  if (b === undefined) throw new Error(`no bounds for ${ldraw}`);
  const [x, y, z, a, , c, , , , g, , i] = t;
  const xs = [b.min[0], b.max[0]].flatMap((px) => [b.min[2], b.max[2]].map((pz) => a * px + c * pz + x));
  const zs = [b.min[0], b.max[0]].flatMap((px) => [b.min[2], b.max[2]].map((pz) => g * px + i * pz + z));
  const top = b.max[1] - b.min[1] > 4 ? b.min[1] + 4 : b.min[1];
  return { min: [Math.min(...xs), top + y, Math.min(...zs)], max: [Math.max(...xs), b.max[1] + y, Math.max(...zs)] };
}

const overlap = (p: { min: number[]; max: number[] }, q: { min: number[]; max: number[] }) =>
  [0, 1, 2].every((k) => (p.min[k] ?? 0) + 0.5 < (q.max[k] ?? 0) && (q.min[k] ?? 0) + 0.5 < (p.max[k] ?? 0));

const house = [
  brick(4, 71, 30),
  brick(2, 71, 20),
  brick(2, 4, 6),
  plate(8, 6, 7, 2),
  window(2, 2, 3),
  window(4, 3, 1),
  slope(2, 6),
  detail(1, 2, 20, 2, 3),
];

describe("standInKind", () => {
  it("reads windows and doors as a building, a hull as a boat, four tyres as a vehicle", () => {
    expect(standInKind(house)).toBe("building");
    expect(standInKind([hull, brick(2, 4, 4)])).toBe("boat");
    expect(standInKind([tyre, plate(4, 2, 0, 3), brick(2, 4, 4)])).toBe("vehicle");
    expect(standInKind([{ ...detail(2, 4, 8, 1, 1), name: "Rotor 3 Blade" }, brick(2, 4, 4)])).toBe("aircraft");
  });

  it("reads a set named for a vehicle as that vehicle, windows and all, if it has wheels", () => {
    const van = [tyre, window(2, 2, 2), brick(2, 4, 4)];
    expect(standInKind(van, "Pizza Van")).toBe("vehicle");
    expect(standInKind(van, "Fire Station")).toBe("building");
    expect(standInKind([window(2, 2, 2), brick(2, 4, 4)], "Pizza Van")).toBe("building");
    // A whole word only: "Card shop" is not a car.
    expect(standInKind(van, "Card Shop")).toBe("building");
  });
});

describe("generateStandIn", () => {
  it("builds a house from a house's parts: a valid assembly with its windows and slopes", () => {
    const { kind, assembly } = generateStandIn(input(house));
    expect(kind).toBe("building");
    expect(parseAssembly(JSON.parse(JSON.stringify(assembly))).ok).toBe(true);
    const used = (part: string) => assembly.parts.filter((p) => p.ldraw === part).length;
    expect(used("w2x2") + used("w4x3")).toBe(4);
    expect(used("s2x2")).toBeGreaterThan(0);
    expect(assembly.tags).toEqual(expect.arrayContaining(["standin", "set:90001-1", "type:building"]));
  });

  it("keeps a building's walls and roof each to one colour, and leaves odd parts off the roof", () => {
    // Bricks in three colours: too few of the second to close a course, so no plinth either.
    const parts = [...house, brick(1, 14, 5), plate(4, 2, 1, 2)];
    const { assembly } = generateStandIn(input(parts));
    const bricks = assembly.parts.filter((p) => /^(b|f)1x/.test(p.ldraw));
    expect(new Set(bricks.map((p) => p.colour))).toEqual(new Set([71]));
    const top = Math.min(
      ...assembly.parts.filter((p) => p.ldraw.startsWith("p") || p.ldraw.startsWith("fp")).map((p) => p.transform[1]),
    );
    const roof = assembly.parts.filter(
      (p) => (p.ldraw.startsWith("p") || p.ldraw.startsWith("fp")) && p.transform[1] === top,
    );
    expect(roof.length).toBeGreaterThan(0);
    expect(new Set(roof.map((p) => p.colour)).size).toBe(1);
    expect(assembly.parts.some((p) => p.ldraw.startsWith("d"))).toBe(false);
  });

  it("rigs a vehicle's tyres to roll and an aircraft's rotor to spin; a building has no rig", () => {
    const car = generateStandIn(input([tyre, plate(4, 2, 0, 6), brick(2, 4, 12)]));
    expect(car.rig?.forward).toEqual([-1, 0, 0]);
    expect(car.rig?.canFly).toBe(false);
    const wheels = car.rig?.movers ?? [];
    expect(wheels.map((m) => m.kind)).toEqual(["wheel", "wheel", "wheel", "wheel"]);
    for (const m of wheels) {
      const part = car.assembly.parts.find((p) => p.id === m.parts[0]);
      expect(part?.ldraw).toBe("tyre");
      // The axle is at the tyre's middle, its radius up from the ground (LDU, -y up).
      expect(m.pivot[1]).toBeCloseTo(-14);
      expect(m.radius).toBeCloseTo(14);
      expect(Math.abs(m.pivot[0] - (part?.transform[0] ?? 0))).toBeLessThan(0.01);
    }
    const heli = generateStandIn(
      input([{ ...detail(9, 4, 8, 1, 1), name: "Rotor 3 Blade" }, plate(4, 2, 15, 6), brick(2, 4, 12)]),
    );
    expect(heli.kind).toBe("aircraft");
    expect(heli.rig?.canFly).toBe(true);
    expect(heli.rig?.movers.filter((m) => m.kind === "propeller")).toHaveLength(1);
    expect(generateStandIn(input(house)).rig).toBeUndefined();
  });

  it("puts a boat's cabin on its own hull, and a vehicle on its tyres", () => {
    const boat = generateStandIn(input([hull, brick(2, 4, 20), plate(4, 2, 15, 4)]));
    expect(boat.kind).toBe("boat");
    expect(boat.assembly.parts[0]?.ldraw).toBe("hull");
    const car = generateStandIn(input([tyre, plate(4, 2, 0, 6), brick(2, 4, 12)]));
    expect(car.kind).toBe("vehicle");
    expect(car.assembly.parts.filter((p) => p.ldraw === "tyre")).toHaveLength(4);
  });

  const part = fc.oneof(
    fc
      .record({
        n: fc.constantFrom(1, 2, 3, 4, 6, 8),
        c: fc.constantFrom(1, 4, 15, 71),
        q: fc.integer({ min: 1, max: 40 }),
      })
      .map((r) => brick(r.n, r.c, r.q)),
    fc
      .record({
        w: fc.integer({ min: 1, max: 8 }),
        d: fc.integer({ min: 1, max: 8 }),
        q: fc.integer({ min: 1, max: 6 }),
      })
      .map((r) => plate(r.w, r.d, 7, r.q)),
    fc
      .record({
        w: fc.integer({ min: 1, max: 4 }),
        h: fc.integer({ min: 1, max: 6 }),
        q: fc.integer({ min: 1, max: 4 }),
      })
      .map((r) => window(r.w, r.h, r.q)),
    fc.record({ n: fc.integer({ min: 1, max: 4 }), q: fc.integer({ min: 1, max: 8 }) }).map((r) => slope(r.n, r.q)),
    fc
      .record({
        k: fc.integer({ min: 0, max: 30 }),
        w: fc.integer({ min: 1, max: 6 }),
        h: fc.integer({ min: 4, max: 60 }),
        d: fc.integer({ min: 1, max: 6 }),
        q: fc.integer({ min: 1, max: 5 }),
      })
      .map((r) => detail(r.k, r.w, r.h, r.d, r.q)),
    fc.constant(tyre),
    fc.constant(hull),
  );
  // One line per part and colour, as a parts list has.
  const list = fc
    .array(part, { minLength: 1, maxLength: 14 })
    .map((ps) => [...new Map(ps.map((p) => [`${p.part} ${p.colour}`, p])).values()]);

  it("never uses more of a part than the set has; anything else is a filler in one colour", () => {
    fc.assert(
      fc.property(list, (parts) => {
        const { assembly, fillers } = generateStandIn(input(parts));
        const left = new Map(parts.map((p) => [`${p.part} ${p.colour}`, p.quantity]));
        const fillerColours = new Set<number>();
        let extra = 0;
        for (const p of assembly.parts) {
          const key = `${p.ldraw} ${p.colour}`;
          const n = left.get(key);
          if (n !== undefined && n > 0) left.set(key, n - 1);
          else {
            expect(p.ldraw.startsWith("f")).toBe(true);
            fillerColours.add(p.colour);
            extra++;
          }
        }
        expect(extra).toBe(fillers);
        expect(fillerColours.size).toBeLessThanOrEqual(1);
        expect(parseAssembly(JSON.parse(JSON.stringify(assembly))).ok).toBe(true);
      }),
      { numRuns: 200 },
    );
  });

  it("never puts two parts in the same space, and nothing goes below the ground", () => {
    fc.assert(
      fc.property(list, (parts) => {
        const { assembly } = generateStandIn(input(parts));
        const boxes = assembly.parts.map((p) => ({ id: p.id, ...placedBox(parts, p.ldraw, p.transform) }));
        for (const [k, a] of boxes.entries()) {
          expect(a.max[1]).toBeLessThanOrEqual(0.001);
          for (const b of boxes.slice(k + 1)) {
            if (overlap(a, b)) throw new Error(`${a.id} and ${b.id} overlap: ${JSON.stringify([a, b])}`);
          }
        }
      }),
      { numRuns: 200 },
    );
  });

  it("gives the same stand-in for the same parts in any order", () => {
    fc.assert(
      fc.property(list, fc.integer(), (parts, seed) => {
        const shuffled = [...parts].sort(
          (a, b) => ((a.part.length * 31 + seed) % 7) - ((b.part.length * 31 + seed) % 7),
        );
        expect(generateStandIn(input(shuffled))).toEqual(generateStandIn(input(parts)));
      }),
      { numRuns: 50 },
    );
  });
});
