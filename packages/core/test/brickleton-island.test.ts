import { describe, expect, it } from "vitest";
import { Store } from "../src/events/store.ts";
import {
  BRICKLETON_ISLAND_LOTS,
  BRICKLETON_ISLAND_PLATES,
  BRICKLETON_ISLAND_SIZE,
  brickletonIslandCommands,
  brickletonIslandScenery,
  createBrickletonIsland,
} from "../src/town/brickleton-island.ts";
import { groundMap, TILE } from "../src/town/city.ts";
import { type TownBuild, type TownCommand, type TownState, townModel, whyNot } from "../src/town/town.ts";

const AT = "2026-12-10T12:00:00Z";
type Town = Store<TownState, TownCommand, never>;

function buildBrickletonTown(): Town {
  const store: Town = new Store(townModel as never);
  for (const command of brickletonIslandCommands()) {
    const result = store.propose(command, AT);
    if (!result.ok) throw new Error(`${command.kind} rejected: ${result.reason}`);
  }
  return store;
}

describe("Brickleton Island preset", () => {
  it("builds a deterministic 24x16 plate city through existing town commands", () => {
    const a = createBrickletonIsland();
    const b = createBrickletonIsland();
    expect(a).toEqual(b);
    expect(a.plates).toEqual({ width: 24, depth: 16 });
    expect(BRICKLETON_ISLAND_PLATES).toEqual({ width: 24, depth: 16 });
    expect(BRICKLETON_ISLAND_SIZE).toEqual({ width: 768, depth: 512 });

    const store = buildBrickletonTown();
    expect(store.state.plates).toEqual(BRICKLETON_ISLAND_PLATES);
    expect(store.state.tiles).toEqual(a.tiles);
    expect(store.state.roads).toEqual(a.roads);
  });

  it("has a valid, single-component road network linking Star Island across the causeway to Ocean Drive", () => {
    const preset = createBrickletonIsland();
    const { nodes, edges, next } = preset.roads;
    const nodeIds = Object.keys(nodes);
    const edgeList = Object.values(edges);
    expect(nodeIds.length).toBeGreaterThanOrEqual(10);
    expect(edgeList.length).toBeGreaterThanOrEqual(14);

    // Every edge references existing nodes inside the town bounds, and `next` is strictly above all numeric IDs.
    for (const id of [...nodeIds, ...Object.keys(edges)]) {
      expect(Number(id.slice(1))).toBeLessThan(next);
    }
    for (const n of Object.values(nodes)) {
      expect(n.x).toBeGreaterThanOrEqual(0);
      expect(n.x).toBeLessThanOrEqual(BRICKLETON_ISLAND_SIZE.width);
      expect(n.z).toBeGreaterThanOrEqual(0);
      expect(n.z).toBeLessThanOrEqual(BRICKLETON_ISLAND_SIZE.depth);
    }
    for (const e of edgeList) {
      expect(nodes[e.a]).toBeDefined();
      expect(nodes[e.b]).toBeDefined();
    }

    // Road network has curved segments (Ocean Drive ends + Star Island oval loop).
    expect(edgeList.filter((e) => e.bend !== undefined).length).toBeGreaterThanOrEqual(6);

    // BFS proves every road node is reachable from every other (Star Island connected to Miami Beach).
    const adj = new Map<string, string[]>();
    for (const e of edgeList) {
      adj.set(e.a, [...(adj.get(e.a) ?? []), e.b]);
      adj.set(e.b, [...(adj.get(e.b) ?? []), e.a]);
    }
    const start = nodeIds[0] as string;
    const seen = new Set<string>([start]);
    const queue = [start];
    while (queue.length > 0) {
      const cur = queue.shift() as string;
      for (const nxt of adj.get(cur) ?? []) {
        if (!seen.has(nxt)) {
          seen.add(nxt);
          queue.push(nxt);
        }
      }
    }
    expect(seen.size).toBe(nodeIds.length);

    // Causeway runs over Biscayne Bay (water on both north and south sides at x=300, z=256).
    const map = groundMap(preset);
    expect(map.at(300, 256)).toBe("road");
    expect(map.at(300, 236)).toBe("water");
    expect(map.at(300, 276)).toBe("water");
  });

  it("surrounds the islands with a wide connected navigable sea ring and bay for boats", () => {
    const store = buildBrickletonTown();
    const map = groundMap(store.state);

    // Wide outer sea border on all four sides (at least 48 studs from every edge).
    expect(map.count("water", 0, 0, BRICKLETON_ISLAND_SIZE.width, 48)).toBe(BRICKLETON_ISLAND_SIZE.width * 48);
    expect(
      map.count(
        "water",
        0,
        BRICKLETON_ISLAND_SIZE.depth - 48,
        BRICKLETON_ISLAND_SIZE.width,
        BRICKLETON_ISLAND_SIZE.depth,
      ),
    ).toBe(BRICKLETON_ISLAND_SIZE.width * 48);
    expect(map.count("water", 0, 0, 48, BRICKLETON_ISLAND_SIZE.depth)).toBe(48 * BRICKLETON_ISLAND_SIZE.depth);
    expect(
      map.count(
        "water",
        BRICKLETON_ISLAND_SIZE.width - 48,
        0,
        BRICKLETON_ISLAND_SIZE.width,
        BRICKLETON_ISLAND_SIZE.depth,
      ),
    ).toBe(48 * BRICKLETON_ISLAND_SIZE.depth);

    // Flood-fill all navigable 4x4 water cells to verify the outer ocean, north bay, south bay,
    // marina slips, and Star Island dock waters are all in one connected water body.
    const tw = BRICKLETON_ISLAND_SIZE.width / TILE;
    const td = BRICKLETON_ISLAND_SIZE.depth / TILE;
    const isWaterTile = (tx: number, tz: number): boolean =>
      map.count("water", tx * TILE, tz * TILE, (tx + 1) * TILE, (tz + 1) * TILE) === TILE * TILE;

    const visited = new Uint8Array(tw * td);
    const queue: number[] = [0]; // (0, 0) is open ocean in the NW corner
    visited[0] = 1;
    let reached = 0;
    while (queue.length > 0) {
      const idx = queue.shift() as number;
      reached++;
      const tx = idx % tw;
      const tz = Math.floor(idx / tw);
      for (const [dx, dz] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ] as const) {
        const nx = tx + dx;
        const nz = tz + dz;
        if (nx < 0 || nz < 0 || nx >= tw || nz >= td) continue;
        const nIdx = nz * tw + nx;
        if (visited[nIdx] === 1 || !isWaterTile(nx, nz)) continue;
        visited[nIdx] = 1;
        queue.push(nIdx);
      }
    }
    expect(reached).toBeGreaterThan(8000);

    // Key navigable points: NE ocean, SE ocean, SW ocean, north Biscayne Bay, marina slip, Star Island dock bay.
    const waypoints: readonly [number, number][] = [
      [740, 20],
      [740, 490],
      [20, 490],
      [300, 180],
      [352, 320],
      [272, 332],
    ];
    for (const [x, z] of waypoints) {
      const idx = Math.floor(z / TILE) * tw + Math.floor(x / TILE);
      expect(visited[idx]).toBe(1);
    }

    // Boats can be placed in the outer ocean, marina slip, and beside Star Island's dock.
    const boat: TownBuild = { id: "speedboat", name: "Speedboat", footprint: { width: 12, depth: 6 }, type: "boat" };
    expect(store.propose({ kind: "add-build", build: boat }, AT).ok).toBe(true);
    expect(whyNot(store.state, "speedboat", 344, 320, 0)).toBeUndefined();
    expect(whyNot(store.state, "speedboat", 268, 332, 0)).toBeUndefined();
    expect(whyNot(store.state, "speedboat", 720, 240, 0)).toBeUndefined();
  });

  it("provides non-overlapping landmark lots, valid zones, and a sandy eastern beach", () => {
    const store = buildBrickletonTown();
    const map = groundMap(store.state);

    // No two landmark lots overlap.
    for (let i = 0; i < BRICKLETON_ISLAND_LOTS.length; i++) {
      const a = BRICKLETON_ISLAND_LOTS[i];
      if (a === undefined) continue;
      for (let j = i + 1; j < BRICKLETON_ISLAND_LOTS.length; j++) {
        const b = BRICKLETON_ISLAND_LOTS[j];
        if (b === undefined) continue;
        const overlap = a.x < b.x + b.width && b.x < a.x + a.width && a.z < b.z + b.depth && b.z < a.z + a.depth;
        expect(overlap, `${a.id} overlaps ${b.id}`).toBe(false);
      }
    }

    // Every landmark lot can actually hold a build of its role according to core's placement rules.
    for (const lot of BRICKLETON_ISLAND_LOTS) {
      if (lot.role === "park") continue;
      const type = lot.role === "helipad" ? "aircraft" : "building";
      const build: TownBuild = {
        id: `test-${lot.id}`,
        name: lot.name,
        footprint: { width: lot.width, depth: lot.depth },
        type,
      };
      expect(store.propose({ kind: "add-build", build }, AT).ok).toBe(true);
      expect(whyNot(store.state, build.id, lot.x, lot.z, 0), `lot ${lot.id}`).toBeUndefined();
    }

    // All four zone types exist and eastern beachfront has extensive sand.
    const zones = new Set(store.state.tiles?.zones ?? []);
    expect(zones.has("shops")).toBe(true);
    expect(zones.has("homes")).toBe(true);
    expect(zones.has("park")).toBe(true);
    expect(zones.has("industry")).toBe(true);
    expect(map.count("sand", 628, 80, 692, 432)).toBeGreaterThan(8000);
  });

  it("grows deterministic Miami scenery clear of roads, water, pavements, and lots", () => {
    const preset = createBrickletonIsland();
    const list = brickletonIslandScenery(preset, preset.lots);
    expect(list).toEqual(brickletonIslandScenery(preset, preset.lots));
    expect(list.length).toBeGreaterThan(40);

    const kinds = new Set(list.map((s) => s.kind));
    expect(kinds.has("palm")).toBe(true);
    expect(kinds.has("palm-tall")).toBe(true);
    expect(kinds.has("umbrella")).toBe(true);
    expect(kinds.has("umbrella-teal")).toBe(true);
    expect(kinds.has("lifeguard")).toBe(true);
    expect(kinds.has("lamp-deco")).toBe(true);
    expect(kinds.has("flowers")).toBe(true);

    const map = groundMap(preset);
    for (const s of list) {
      const g = map.at(s.x, s.z);
      expect(g).not.toBe("water");
      expect(g).not.toBe("road");
      expect(map.pavement(s.x, s.z)).toBe(false);
      if (s.kind === "umbrella" || s.kind === "umbrella-teal" || s.kind === "lifeguard") {
        expect(g).toBe("sand");
      }
      const pad = s.kind === "lamp-deco" ? 1 : 2;
      for (const l of preset.lots) {
        const inside = s.x >= l.x - pad && s.x < l.x + l.width + pad && s.z >= l.z - pad && s.z < l.z + l.depth + pad;
        expect(inside, `scenery ${s.kind} at (${s.x},${s.z}) inside lot ${l.id}`).toBe(false);
      }
    }
  });
});
