import { describe, expect, it } from "vitest";
// By path, not "@brickleton/core": tsc 7 -b otherwise sees core twice in different letter case (TS1149).
import { parseSetParts } from "../../../packages/core/src/index.ts";
import { describeWithLocalData } from "../../../tests/helpers/local-data.ts";
import { type CacheIndex, readCache, setInventory, setPartsOf } from "../src/inventory.ts";

const box = { min: [0, 0, 0], max: [1, 1, 1] } as unknown as CacheIndex["parts"][string]["bounds"];
const cache: CacheIndex = {
  parts: {
    "3001": { title: "Brick 2 x 4", bounds: box },
    "3010": { title: "Brick 1 x 4", bounds: box },
    "3023": { title: "Plate 1 x 2", bounds: box },
    "973c01": { title: "Minifig Torso", bounds: box },
  },
};
const item = (part: string, colour: number, quantity: number, name: string, category: string) => ({
  part,
  colour,
  quantity,
  name,
  category,
});

describe("a set's parts for the tray", () => {
  it("offers the box's parts the cache has, in tray groups by name, stickers left out and the rest counted missing", () => {
    const parts = setPartsOf(
      "90001-1",
      {
        items: [
          item("3001", 4, 2, "Brick 2 x 4", "Bricks"),
          item("3010", 4, 1, "Brick 1 x 4", "Bricks"),
          item("3023", 15, 3, "Plate 1 x 2", "Plates"),
          item("973c01", 1, 1, "Minifig Torso", "Minifig Upper Body"),
          item("sticker1", 9999, 1, "Sticker Sheet", "Stickers"),
          item("99999", 4, 2, "Brick Special", "Bricks Special"), // not in the cache
        ],
        missing: 5,
      },
      cache,
    );
    expect(parts.parts.map((p) => [p.ldraw, p.group, p.qty])).toEqual([
      ["3010", "Bricks", 1], // "1 x 4" before "2 x 4"
      ["3001", "Bricks", 2],
      ["973c01", "Minifig bits", 1],
      ["3023", "Plates", 3],
    ]);
    expect(parts.missing).toBe(7);
    expect(parseSetParts(JSON.parse(JSON.stringify(parts)))).toEqual({ ok: true, parts });
  });
});

describeWithLocalData(
  "a real set's parts for the tray",
  ["rebrickable/inventory_parts.csv", "rebrickable/inventories.csv", "cache/parts/index.json"],
  () => {
    it("reads 60009's box from Rebrickable into a file the Build screen reads", () => {
      const inventory = setInventory("60009-1");
      expect(inventory).toBeDefined();
      if (inventory === undefined) return;
      const parts = setPartsOf("60009-1", inventory, readCache());
      expect(parseSetParts(JSON.parse(JSON.stringify(parts))).ok).toBe(true);
      // The boat's hull slope and the car's base are in the box.
      expect(parts.parts.some((p) => p.ldraw === "4515" && p.colour === 0)).toBe(true);
      expect(parts.parts.reduce((n, p) => n + p.qty, 0)).toBeGreaterThan(300);
    });
  },
);
