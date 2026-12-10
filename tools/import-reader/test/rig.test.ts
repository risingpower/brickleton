import { describe, expect, it } from "vitest";
import { type Block, matchParts, type ReaderRig } from "../src/rig.ts";

const rig = (parts: [string, number][]): ReaderRig => ({
  format: "booklet-reader rig 1",
  session: "s",
  parts,
  forward: [1, 0, 0],
  can_fly: false,
  movers: [],
});

describe("matching the reader's part order to the importer's", () => {
  it("matches placements given in another order", () => {
    // Importer: placement A (two parts) then B; the reader lists B first.
    const blocks: Block[] = [
      {
        raw: [
          ["3001.dat", 4],
          ["3003.dat", 1],
        ],
        first: 0,
        order: 1,
      },
      { raw: [["4624.dat", 0]], first: 2, order: 0 },
    ];
    expect(
      matchParts(
        rig([
          ["4624.dat", 0],
          ["3001.dat", 4],
          ["3003.dat", 1],
        ]),
        blocks,
      ),
    ).toEqual([2, 0, 1]);
  });

  it("takes placements holding the same parts in the reader's order", () => {
    const blocks: Block[] = [
      { raw: [["wheel.dat", 0]], first: 0, order: 5 },
      { raw: [["wheel.dat", 0]], first: 1, order: 2 },
    ];
    expect(
      matchParts(
        rig([
          ["wheel.dat", 0],
          ["wheel.dat", 0],
        ]),
        blocks,
      ),
    ).toEqual([1, 0]);
  });

  it("says why when the parts don't match", () => {
    const blocks: Block[] = [{ raw: [["3001.dat", 4]], first: 0, order: 0 }];
    expect(typeof matchParts(rig([["3001.dat", 1]]), blocks)).toBe("string");
    expect(typeof matchParts(rig([]), blocks)).toBe("string");
  });
});
