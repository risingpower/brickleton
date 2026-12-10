import { BRICKLETON_ISLAND_PLATES, footprintAt, groundMap, Store, whyNot, worldModel } from "@brickleton/core";
import { describe, expect, it } from "vitest";
import {
  BRICKLETON_ISLAND_PLACEMENTS,
  brickletonIslandResidents,
  foundPreset,
  presetFromSearch,
  presetUrl,
  saveSlotFor,
} from "../src/game/presets.ts";

describe("town presets", () => {
  it("selects brickleton-island from ?preset=brickleton-island and defaults to brickleton", () => {
    expect(presetFromSearch("")).toBe("brickleton");
    expect(presetFromSearch("?preset=unknown")).toBe("brickleton");
    expect(presetFromSearch("?preset=brickleton-island")).toBe("brickleton-island");
    expect(presetFromSearch("?foo=1&preset=brickleton-island")).toBe("brickleton-island");
  });

  it("isolates Brickleton Island in its own save slot so the default world save is never touched", () => {
    expect(saveSlotFor("brickleton")).toBe("world");
    expect(saveSlotFor("brickleton-island")).toBe("world-brickleton-island");
    expect(saveSlotFor("brickleton-island")).not.toBe(saveSlotFor("brickleton"));
  });

  it("builds clean toggle URLs without dropping unrelated query parameters", () => {
    expect(presetUrl({ pathname: "/", search: "" }, "brickleton-island")).toBe("/?preset=brickleton-island");
    expect(presetUrl({ pathname: "/", search: "?preset=brickleton-island" }, "brickleton")).toBe("/");
    expect(presetUrl({ pathname: "/play", search: "?foo=bar&preset=brickleton-island" }, "brickleton")).toBe(
      "/play?foo=bar",
    );
  });

  it("founds Brickleton Island and Brickleton cleanly through worldModel", () => {
    const brickleton = new Store(worldModel);
    foundPreset(brickleton, "brickleton-island", "2026-12-10T12:00:00Z");
    expect(brickleton.state.town.plates).toEqual(BRICKLETON_ISLAND_PLATES);
    expect(brickleton.state.town.tiles).toBeDefined();
    expect(brickleton.state.town.roads).toBeDefined();

    const classic = new Store(worldModel);
    foundPreset(classic, "brickleton", "2026-12-10T12:00:00Z");
    expect(classic.state.town.plates).toEqual({ width: 12, depth: 8 });
  });

  it("populates Brickleton Island with all 7 landmarks and 10 playable vehicles accepted by core rules", () => {
    const brickleton = new Store(worldModel);
    foundPreset(brickleton, "brickleton-island", "2026-12-10T12:00:00Z");
    expect(BRICKLETON_ISLAND_PLACEMENTS).toHaveLength(17);
    expect(Object.keys(brickleton.state.town.builds)).toHaveLength(17);
    expect(Object.keys(brickleton.state.town.placements)).toHaveLength(17);

    // Every placement must pass whyNot (no overlapping lots, invalid ground, or missing road).
    for (const placement of Object.values(brickleton.state.town.placements)) {
      const reason = whyNot(
        brickleton.state.town,
        placement.build,
        placement.x,
        placement.z,
        placement.turns,
        placement.id,
      );
      expect(reason, `placement ${placement.build} at (${placement.x},${placement.z})`).toBeUndefined();
    }
  });

  it("populates Brickleton Island with a lively walking crowd clear of water, roads, and placed lots", () => {
    expect(brickletonIslandResidents([])).toEqual([]);

    const models = [
      "person-fig-001277",
      "person-fig-007837",
      "person-fig-007845",
      "person-fig-007846",
      "person-fig-007847",
    ];
    const residents = brickletonIslandResidents(models);
    expect(residents.length).toBeGreaterThanOrEqual(25);
    expect(residents.length).toBeLessThanOrEqual(45);
    expect(new Set(residents.map((r) => r.id)).size).toBe(residents.length);
    expect(new Set(residents.map((r) => r.model)).size).toBe(models.length);

    const brickleton = new Store(worldModel);
    foundPreset(brickleton, "brickleton-island", "2026-12-10T12:00:00Z");
    const map = groundMap(brickleton.state.town);
    const lots = Object.values(brickleton.state.town.placements).flatMap((p) => {
      const b = brickleton.state.town.builds[p.build];
      return b === undefined ? [] : [footprintAt(b.footprint, p.x, p.z, p.turns)];
    });

    for (const r of residents) {
      const g = map.at(Math.floor(r.start.x), Math.floor(r.start.z));
      expect(g, `${r.id} at (${r.start.x},${r.start.z})`).not.toBe("water");
      expect(g, `${r.id} at (${r.start.x},${r.start.z})`).not.toBe("road");
      const inLot = lots.some(
        (l) => r.start.x >= l.x && r.start.x < l.x + l.width && r.start.z >= l.z && r.start.z < l.z + l.depth,
      );
      expect(inLot, `${r.id} inside a placed lot at (${r.start.x},${r.start.z})`).toBe(false);
    }
  });
});
