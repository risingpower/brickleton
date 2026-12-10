import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { type LotMarker, placeSigns, type SignSpot } from "../src/markers.ts";

const overlaps = (a: SignSpot["area"], b: SignSpot["area"]) => a.x0 < b.x1 && b.x0 < a.x1 && a.z0 < b.z1 && b.z0 < a.z1;
const tape = (k: LotMarker) => ({ x0: k.x - 0.8, z0: k.z - 0.8, x1: k.x + k.width + 0.8, z1: k.z + k.depth + 0.8 });

describe("placeSigns", () => {
  it("gives builds side by side a sign each, none on top of another", () => {
    // A dock house with a car on one side and a boat moored on the other, all not checked yet.
    const lots: LotMarker[] = [
      { kind: "in-progress", x: 100, z: 20, width: 17, depth: 32 },
      { kind: "in-progress", x: 88, z: 40, width: 10, depth: 12 },
      { kind: "in-progress", x: 119, z: 30, width: 8, depth: 22 },
    ];
    const signs = placeSigns(lots);
    expect(signs.every((s) => s !== undefined)).toBe(true);
    const areas = signs.flatMap((s) => (s ? [s.area] : []));
    for (const [i, a] of areas.entries()) {
      for (const b of areas.slice(i + 1)) expect(overlaps(a, b)).toBe(false);
    }
  });

  it("never puts a sign on another sign or inside another lot's tape", () => {
    const lot = fc.record({
      kind: fc.constantFrom<LotMarker["kind"]>("in-progress", "for-sale", "sold", "missing", "crate"),
      x: fc.integer({ min: -60, max: 60 }),
      z: fc.integer({ min: -60, max: 60 }),
      width: fc.integer({ min: 2, max: 32 }),
      depth: fc.integer({ min: 2, max: 32 }),
    });
    fc.assert(
      fc.property(fc.array(lot, { maxLength: 12 }), (lots) => {
        const signs = placeSigns(lots);
        signs.forEach((s, i) => {
          if (lots[i]?.kind === "crate") expect(s).toBeUndefined();
          if (s === undefined) return;
          lots.forEach((other, k) => {
            if (k !== i) expect(overlaps(s.area, tape(other))).toBe(false);
          });
          signs.forEach((t, k) => {
            if (k !== i && t !== undefined) expect(overlaps(s.area, t.area)).toBe(false);
          });
        });
      }),
      { numRuns: 300 },
    );
  });
});
