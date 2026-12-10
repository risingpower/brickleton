import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { Store } from "../src/events/store.ts";
import { buildRoad, cityOfPlates, groundMap, NO_ROADS, type Roads, sceneryOf, TILE } from "../src/town/city.ts";
import {
  nearestFit,
  PLATE,
  type PlateKind,
  spotsFor,
  type TownBuild,
  type TownCommand,
  type TownState,
  type Turns,
  townModel,
  whyNot,
  zoneFor,
  zoneShare,
} from "../src/town/town.ts";

const AT = "2026-10-28T01:00:00Z";
type Town = Store<TownState, TownCommand, never>;

function must(store: Town, command: TownCommand): void {
  const r = store.propose(command, AT);
  if (!r.ok) throw new Error(`${command.kind}: ${r.reason}`);
}

const T = ["GGGRWW", "GGGRWW", "RRRRGW", "GGGRGG"];
const groundOf = (rows: readonly string[]): PlateKind[] =>
  rows.flatMap((r) => [...r].map((c) => (c === "R" ? "road" : c === "W" ? "water" : "grass")));

function cityTown(rows = T): Town {
  const store: Town = new Store(townModel as never);
  must(store, { kind: "found", width: rows[0]?.length ?? 1, depth: rows.length, ground: groundOf(rows) });
  must(store, { kind: "make-city" });
  return store;
}

const car: TownBuild = { id: "car", name: "Car", footprint: { width: 15, depth: 6 }, type: "vehicle" };
const house: TownBuild = { id: "house", name: "House", footprint: { width: 16, depth: 12 }, type: "building" };

describe("a city from baseplates", () => {
  it("turns a T of road plates into three roads meeting at a junction, with pavements", () => {
    const { roads } = cityOfPlates(6, 4, groundOf(T));
    expect(Object.keys(roads.nodes)).toHaveLength(4);
    expect(Object.keys(roads.edges)).toHaveLength(3);
    const map = groundMap({ plates: { width: 6, depth: 4 }, ground: groundOf(T), ...cityOfPlates(6, 4, groundOf(T)) });
    // Down the middle of a road plate it is road; at its edge, pavement; grass and water stay.
    expect(map.at(16, 80)).toBe("road");
    expect(map.at(16, 65)).toBe("paving");
    expect(map.at(16, 16)).toBe("grass");
    expect(map.at(180, 10)).toBe("water");
  });

  it("keeps every grass and water stud as it was, and every road stud road or pavement", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 5 }),
        fc.integer({ min: 1, max: 4 }),
        fc.array(fc.constantFrom<PlateKind>("grass", "road", "water"), { minLength: 20, maxLength: 20 }),
        (w, d, cells) => {
          const ground = cells.slice(0, w * d);
          const city = cityOfPlates(w, d, ground);
          const plates = groundMap({ plates: { width: w, depth: d }, ground });
          const after = groundMap({ plates: { width: w, depth: d }, ground, ...city });
          for (let z = 0; z < d * PLATE; z += 3) {
            for (let x = 0; x < w * PLATE; x += 3) {
              const was = plates.at(x, z);
              const now = after.at(x, z);
              if (was === "road") expect(["road", "paving"]).toContain(now);
              else if (was === "water") expect(now).toBe("water");
              // A grass stud may become pavement beside a road that ends at the plate's edge, never road.
              else expect(["grass", "paving"]).toContain(now);
            }
          }
        },
      ),
      { numRuns: 60 },
    );
  });

  it("stores builds that can't stand on the city's ground, in the same change", () => {
    const store: Town = new Store(townModel as never);
    must(store, { kind: "found", width: 6, depth: 4, ground: groundOf(T) });
    must(store, { kind: "add-build", build: car });
    must(store, { kind: "add-build", build: { ...car, id: "edge", name: "Edge car" } });
    // One down the road's middle, one on its very edge (a pavement once it is a city).
    must(store, { kind: "place", build: "car", x: 10, z: 72, turns: 0 });
    must(store, { kind: "place", build: "edge", x: 40, z: 64, turns: 0 });
    must(store, { kind: "make-city" });
    expect(Object.values(store.state.placements).map((p) => p.build)).toEqual(["car"]);
  });
});

describe("roads", () => {
  const size = { width: 400, depth: 400 };
  const built = (roads: Roads, ...lines: [number, number, number, number][]): Roads =>
    lines.reduce((net, [x0, z0, x1, z1]) => {
      const next = buildRoad(net, { x: x0, z: z0 }, { x: x1, z: z1 }, undefined, size);
      if (typeof next === "string") throw new Error(next);
      return next;
    }, roads);

  it("makes a crossroads where two roads cross, and a T where one ends on another", () => {
    const cross = built(NO_ROADS, [20, 100, 200, 100], [100, 20, 100, 200]);
    expect(Object.keys(cross.edges)).toHaveLength(4);
    const middle = Object.values(cross.nodes).find((n) => Math.abs(n.x - 100) < 1 && Math.abs(n.z - 100) < 1);
    expect(middle).toBeDefined();
    const tee = built(NO_ROADS, [20, 100, 200, 100], [100, 100, 100, 200]);
    expect(Object.keys(tee.edges)).toHaveLength(3);
  });

  it("joins a road's end to a nearby end instead of leaving a gap", () => {
    const net = built(NO_ROADS, [20, 100, 100, 100], [104, 102, 104, 200]);
    expect(Object.keys(net.nodes)).toHaveLength(3);
  });

  it("refuses roads that are too short, outside the town, or already there", () => {
    expect(typeof buildRoad(NO_ROADS, { x: 10, z: 10 }, { x: 14, z: 10 }, undefined, size)).toBe("string");
    expect(typeof buildRoad(NO_ROADS, { x: 10, z: 10 }, { x: 500, z: 10 }, undefined, size)).toBe("string");
    const one = built(NO_ROADS, [20, 100, 200, 100]);
    expect(typeof buildRoad(one, { x: 20, z: 100 }, { x: 200, z: 100 }, undefined, size)).toBe("string");
  });

  it("builds a curved road through its bend", () => {
    const net = buildRoad(NO_ROADS, { x: 20, z: 20 }, { x: 200, z: 200 }, { x: 200, z: 20 }, size);
    if (typeof net === "string") throw new Error(net);
    const map = groundMap({ plates: { width: 13, depth: 13 }, ground: [], roads: net });
    // The curve passes near (155, 65), not through the straight line's middle (110, 110).
    expect(map.at(155, 65)).toBe("road");
    expect(map.at(110, 110)).not.toBe("road");
  });

  it("won't run a road through a building, or take away the road a car stands on", () => {
    const store = cityTown();
    must(store, { kind: "add-build", build: house });
    must(store, { kind: "place", build: "house", x: 30, z: 40, turns: 0 });
    expect(store.propose({ kind: "build-road", from: { x: 5, z: 46 }, to: { x: 90, z: 46 } }, AT)).toEqual({
      ok: false,
      reason: "House is in the way",
    });
    must(store, { kind: "add-build", build: car });
    must(store, { kind: "place", build: "car", x: 10, z: 72, turns: 0 });
    const edge = Object.values(store.state.roads?.edges ?? {}).find((e) => {
      const a = store.state.roads?.nodes[e.a];
      return a !== undefined && a.x < 20;
    });
    if (edge === undefined) throw new Error("no road at the west end");
    expect(store.propose({ kind: "remove-road", edge: edge.id }, AT).ok).toBe(false);
  });
});

describe("city tiles", () => {
  it("paints ground and zones, but never from under a build", () => {
    const store = cityTown();
    const width = store.state.tiles?.width ?? 0;
    must(store, { kind: "paint-tiles", tiles: [0, 1, width, width + 1], ground: "water", zone: "park" });
    expect(groundMap(store.state).at(1, 1)).toBe("water");
    expect(store.state.tiles?.zones[0]).toBe("park");
    must(store, { kind: "add-build", build: house });
    must(store, { kind: "place", build: "house", x: 30, z: 40, turns: 0 });
    const under = Math.floor(44 / TILE) * width + Math.floor(34 / TILE);
    expect(store.propose({ kind: "paint-tiles", tiles: [under], ground: "sand" }, AT).ok).toBe(false);
    // A zone is only a label: painting one under a build is fine.
    must(store, { kind: "paint-tiles", tiles: [under], zone: "homes" });
  });

  it("grows east and south with grass, keeping everything where it was", () => {
    const store = cityTown();
    must(store, { kind: "grow", east: 2, south: 1 });
    expect(store.state.plates).toEqual({ width: 8, depth: 5 });
    const map = groundMap(store.state);
    expect(map.at(16, 80)).toBe("road");
    expect(map.at(250, 150)).toBe("grass");
  });
});

describe("rules on city ground", () => {
  // spotsFor must agree with whyNot stud for stud on any city, as on any baseplate town.
  it("finds a spot exactly where whyNot finds nothing wrong", () => {
    const line = fc.tuple(
      fc.integer({ min: 0, max: 96 }),
      fc.integer({ min: 0, max: 96 }),
      fc.integer({ min: 0, max: 96 }),
      fc.integer({ min: 0, max: 96 }),
    );
    fc.assert(
      fc.property(
        fc.array(line, { maxLength: 3 }),
        fc.array(fc.nat(575), { maxLength: 40 }),
        fc.constantFrom<TownBuild>(car, house, { ...house, id: "boat", type: "boat" }),
        fc.constantFrom<Turns>(0, 1),
        (lines, water, build, turns) => {
          const store = cityTown(["GGG", "GGG", "GGG"]);
          for (const [x0, z0, x1, z1] of lines)
            store.propose({ kind: "build-road", from: { x: x0, z: z0 }, to: { x: x1, z: z1 } }, AT);
          if (water.length > 0) store.propose({ kind: "paint-tiles", tiles: water, ground: "water" }, AT);
          must(store, { kind: "add-build", build });
          const fits = new Set(spotsFor(store.state, build.id, turns).fits.map((f) => `${f.x},${f.z}`));
          for (let z = 0; z < 96; z += 5) {
            for (let x = 0; x < 96; x += 5) {
              const ok = whyNot(store.state, build.id, x, z, turns) === undefined;
              expect(fits.has(`${x},${z}`)).toBe(ok);
            }
          }
        },
      ),
      { numRuns: 40 },
    );
  });
});

describe("scenery", () => {
  it("grows trees in a park and lamps beside the pavements, never on a lot, and the same every time", () => {
    const store = cityTown(["GGGG", "RRRR", "GGGG"]);
    const width = store.state.tiles?.width ?? 0;
    const park = [...Array(width * 8).keys()];
    must(store, { kind: "paint-tiles", tiles: park, zone: "park" });
    const lot = { x: 20, z: 10, width: 16, depth: 12 };
    const trees = sceneryOf(store.state, [lot]);
    expect(trees.length).toBeGreaterThan(10);
    expect(sceneryOf(store.state, [lot])).toEqual(trees);
    const map = groundMap(store.state);
    expect(trees.some((t) => t.kind === "lamp")).toBe(true);
    for (const t of trees) {
      // Trees and flowers on grass; lamps on the verge, their 2 x 2 base clear of the pavement
      // people walk on.
      expect(map.at(t.x, t.z)).toBe("grass");
      if (t.kind === "lamp")
        for (const [dx, dz] of [
          [-1, -1],
          [0, -1],
          [-1, 0],
          [0, 0],
        ] as const)
          expect(map.at(t.x + dx, t.z + dz)).toBe("grass");
      expect(t.x >= lot.x - 2 && t.x < lot.x + lot.width + 2 && t.z >= lot.z - 2 && t.z < lot.z + lot.depth + 2).toBe(
        false,
      );
    }
  });
});

describe("undoing a road", () => {
  it("puts the network back as it was, unless a car now stands on the road it would take away", () => {
    const store = cityTown(["GGG", "GGG", "GGG"]);
    const before = store.state.roads;
    must(store, { kind: "build-road", from: { x: 10, z: 40 }, to: { x: 90, z: 40 } });
    if (before === undefined) throw new Error("no roads");
    must(store, { kind: "add-build", build: car });
    must(store, { kind: "place", build: "car", x: 30, z: 37, turns: 0 });
    expect(store.propose({ kind: "set-roads", roads: before }, AT).ok).toBe(false);
    must(store, { kind: "store", placement: Object.keys(store.state.placements)[0] ?? "" });
    must(store, { kind: "set-roads", roads: before });
    expect(store.state.roads).toEqual(before);
    // A network whose roads end nowhere is refused.
    const broken = { nodes: {}, edges: { e0: { id: "e0", a: "n0", b: "n1" } }, next: 2 };
    expect(store.propose({ kind: "set-roads", roads: broken }, AT).ok).toBe(false);
  });
});

describe("pavements", () => {
  it("keeps buildings off a road's pavement, though they may stand on paving painted beside it", () => {
    const store = cityTown(["GGG", "GGG", "GGG"]);
    // Road z 28..52, pavements z 24..28 and 52..56.
    must(store, { kind: "build-road", from: { x: 10, z: 40 }, to: { x: 90, z: 40 } });
    must(store, { kind: "add-build", build: house });
    expect(whyNot(store.state, "house", 30, 53, 0)).toMatch(/pavement/);
    expect(whyNot(store.state, "house", 30, 56, 0)).toBeUndefined();
    // spotsFor agrees: no spot covers a pavement stud.
    const map = groundMap(store.state);
    for (const s of spotsFor(store.state, "house", 0).fits) {
      for (let z = s.z; z < s.z + 12; z++) for (let x = s.x; x < s.x + 16; x++) expect(map.pavement(x, z)).toBe(false);
    }
    // A plaza of paving by the road is fine to build on.
    const width = store.state.tiles?.width ?? 0;
    const row = 56 / TILE;
    const plaza = [];
    for (let tz = row; tz < row + 3; tz++) for (let tx = 7; tx < 11; tx++) plaza.push(tz * width + tx);
    must(store, { kind: "paint-tiles", tiles: plaza, ground: "paving" });
    expect(groundMap(store.state).at(30, 57)).toBe("paving");
    expect(groundMap(store.state).pavement(30, 57)).toBe(false);
    expect(whyNot(store.state, "house", 28, 56, 0)).toBeUndefined();
    // Cars and small items are not buildings: a prop may still go on the pavement.
    must(store, {
      kind: "add-build",
      build: { id: "bench", name: "Bench", footprint: { width: 2, depth: 2 }, type: "prop" },
    });
    expect(whyNot(store.state, "bench", 60, 53, 0)).toBeUndefined();
  });

  it("keeps a build with no type yet (a crate) off a road's pavement too", () => {
    const store = cityTown(["GGG", "GGG", "GGG"]);
    must(store, { kind: "build-road", from: { x: 10, z: 40 }, to: { x: 90, z: 40 } });
    must(store, { kind: "add-build", build: { id: "crate", name: "Crate", footprint: { width: 16, depth: 16 } } });
    expect(whyNot(store.state, "crate", 30, 53, 0)).toMatch(/pavement/);
    expect(whyNot(store.state, "crate", 30, 56, 0)).toBeUndefined();
  });
});

describe("zones suggest what goes where", () => {
  it("reads what a build suits from its name: homes, shops, industry or a park; vehicles none", () => {
    const b = (name: string, type: NonNullable<TownBuild["type"]>) => ({ name, type });
    expect(zoneFor(b("Family House", "building"))).toBe("homes");
    expect(zoneFor(b("Bakery · 1 of 2", "building"))).toBe("shops");
    expect(zoneFor(b("Pizza Shop", "building"))).toBe("shops");
    expect(zoneFor(b("Cargo Depot", "waterfront"))).toBe("industry");
    expect(zoneFor(b("Park Fountain", "prop"))).toBe("park");
    // A small item only ever suits a park; a vehicle suits no zone; a name that says nothing, none.
    expect(zoneFor(b("Shop Sign", "prop"))).toBeUndefined();
    expect(zoneFor(b("Garage Truck", "vehicle"))).toBeUndefined();
    expect(zoneFor(b("Helicopter Arrest · 6 of 6", "building"))).toBeUndefined();
  });

  it("puts a new build in the zone it suits when there is room there not far off, else simply nearest", () => {
    const store = cityTown(["GGGGGG", "GGGGGG", "GGGGGG"]);
    must(store, { kind: "build-road", from: { x: 4, z: 48 }, to: { x: 188, z: 48 } });
    const home: TownBuild = { id: "home", name: "Cosy Cottage", footprint: { width: 16, depth: 12 }, type: "building" };
    must(store, { kind: "add-build", build: home });
    // Looking at the west end: with no zones it goes there.
    const plain = nearestFit(store.state, "home", 0, 20, 70);
    expect(plain).toBeDefined();
    expect(plain?.x ?? 999).toBeLessThan(40);
    // Homes painted a little way east, south of the road: it goes there instead.
    const width = store.state.tiles?.width ?? 0;
    const homes: number[] = [];
    for (let tz = 56 / TILE; tz < 80 / TILE; tz++)
      for (let tx = 100 / TILE; tx < 140 / TILE; tx++) homes.push(tz * width + tx);
    must(store, { kind: "paint-tiles", tiles: homes, zone: "homes" });
    const suited = nearestFit(store.state, "home", 0, 20, 70);
    expect(suited).toBeDefined();
    if (suited === undefined) return;
    expect(zoneShare(store.state, home, suited.x, suited.z, 0, "homes")).toBeGreaterThanOrEqual(0.5);
    // A build that suits no zone still goes to the nearest spot.
    must(store, { kind: "add-build", build: { ...home, id: "hq", name: "Headquarters" } });
    expect(nearestFit(store.state, "hq", 0, 20, 70)).toEqual(plain);
    // Too far out of its way, it doesn't go: looking far west of a zone 300 studs off.
    const far = cityTown(["GGGGGGGGGGGGGG", "GGGGGGGGGGGGGG"]);
    must(far, { kind: "build-road", from: { x: 4, z: 8 }, to: { x: 444, z: 8 } });
    must(far, { kind: "add-build", build: home });
    const w = far.state.tiles?.width ?? 0;
    const east: number[] = [];
    for (let tz = 24 / TILE; tz < 40 / TILE; tz++)
      for (let tx = 380 / TILE; tx < 420 / TILE; tx++) east.push(tz * w + tx);
    must(far, { kind: "paint-tiles", tiles: east, zone: "homes" });
    expect(nearestFit(far.state, "home", 0, 20, 20)?.x ?? 999).toBeLessThan(60);
  });
});
