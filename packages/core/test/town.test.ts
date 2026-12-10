import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { replay, Store } from "../src/events/store.ts";
import { guessBuildType } from "../src/town/guess.ts";
import {
  BUILD_TYPES,
  type BuildType,
  type CoveredStud,
  coveredAt,
  firstFit,
  footprintAt,
  inStorage,
  NEAR,
  nearestFit,
  PLATE,
  type PlateKind,
  spotsFor,
  type TownCommand,
  type TownState,
  type Turns,
  townModel,
  whyNot,
} from "../src/town/town.ts";

const AT = "2026-10-27T01:00:00Z";

function town(width = 2, depth = 2, ground?: PlateKind[]): Store<TownState, TownCommand, never> {
  const store = new Store(townModel);
  const founded = store.propose({ kind: "found", width, depth, ...(ground ? { ground } : {}) }, AT);
  expect(founded.ok).toBe(true);
  return store as unknown as Store<TownState, TownCommand, never>;
}

function must(store: Store<TownState, TownCommand, never>, command: TownCommand): void {
  const result = store.propose(command, AT);
  if (!result.ok) throw new Error(result.reason);
}

const house = { id: "house", name: "House", footprint: { width: 8, depth: 4 } };
const shop = { id: "shop", name: "Shop", footprint: { width: 6, depth: 6 } };

describe("town", () => {
  it("places a build on grass, keeps the rest in storage, and stores it again", () => {
    const store = town();
    must(store, { kind: "add-build", build: house });
    must(store, { kind: "add-build", build: shop });
    must(store, { kind: "place", build: "house", x: 2, z: 3, turns: 0 });
    expect(Object.values(store.state.placements)).toEqual([{ id: "l0", build: "house", x: 2, z: 3, turns: 0 }]);
    expect(inStorage(store.state).map((b) => b.id)).toEqual(["shop"]);
    must(store, { kind: "store", placement: "l0" });
    expect(inStorage(store.state).map((b) => b.id)).toEqual(["house", "shop"]);
  });

  it("rejects overlaps, roads, water, the town's edge, half studs and placing twice", () => {
    const store = town(2, 1, ["grass", "road"]);
    must(store, { kind: "add-build", build: house });
    must(store, { kind: "add-build", build: shop });
    must(store, { kind: "place", build: "house", x: 0, z: 0, turns: 0 });
    const tries: [TownCommand, string][] = [
      [{ kind: "place", build: "shop", x: 4, z: 2, turns: 0 }, "overlaps House"],
      [{ kind: "place", build: "shop", x: 30, z: 0, turns: 0 }, "on road: builds stand on land"],
      [{ kind: "place", build: "shop", x: 0, z: 30, turns: 0 }, "outside the town"],
      [{ kind: "place", build: "shop", x: 10.5, z: 10, turns: 0 }, "builds snap to whole studs"],
      [{ kind: "place", build: "house", x: 10, z: 10, turns: 0 }, "that build is already placed; move it instead"],
      [{ kind: "set-plate", px: 0, pz: 0, plate: "water" }, "House stands there"],
    ];
    for (const [command, reason] of tries) expect(store.propose(command, AT)).toEqual({ ok: false, reason });
    // Touching edges is fine.
    must(store, { kind: "place", build: "shop", x: 8, z: 0, turns: 0 });
  });

  it("turns swap a footprint's sides", () => {
    expect(footprintAt(house.footprint, 1, 2, 1)).toEqual({ x: 1, z: 2, width: 4, depth: 8 });
    const store = town(1, 1);
    must(store, { kind: "add-build", build: house });
    // 8 wide does not fit at x = 26, but turned it is 4 wide.
    expect(whyNot(store.state, "house", 26, 0, 0)).toBe("outside the town");
    expect(whyNot(store.state, "house", 26, 0, 1)).toBeUndefined();
  });

  it("finds nothing under names an object inherits, and only knows three plate kinds", () => {
    const store = town();
    for (const name of ["toString", "constructor", "__proto__"]) {
      expect(store.propose({ kind: "store", placement: name }, AT).ok).toBe(false);
      expect(store.propose({ kind: "place", build: name, x: 0, z: 0, turns: 0 }, AT).ok).toBe(false);
    }
    expect(store.propose({ kind: "set-plate", px: 0, pz: 0, plate: "lava" as PlateKind }, AT)).toEqual({
      ok: false,
      reason: "plates are grass, road or water",
    });
  });

  it("finds the first spot a build fits, or none", () => {
    const store = town(1, 1, ["grass"]);
    must(store, { kind: "add-build", build: house });
    must(store, { kind: "add-build", build: shop });
    must(store, { kind: "place", build: "house", x: 0, z: 0, turns: 0 });
    expect(firstFit(store.state, "shop", 0)).toEqual({ x: 8, z: 0 });
    const big = { id: "big", name: "Big", footprint: { width: 33, depth: 2 } };
    must(store, { kind: "add-build", build: big });
    expect(firstFit(store.state, "big", 0)).toBeUndefined();
    expect(firstFit(store.state, "big", 1)).toBeUndefined();
  });

  it("finds the spot nearest a point, clear of other builds", () => {
    const store = town(1, 1, ["grass"]);
    must(store, { kind: "add-build", build: house });
    must(store, { kind: "add-build", build: shop });
    must(store, { kind: "place", build: "house", x: 0, z: 0, turns: 0 });
    // Its middle right on the point when there is room.
    expect(nearestFit(store.state, "shop", 0, 16, 16)).toEqual({ x: 13, z: 13 });
    // By the corner the house stands on: just below the house, the nearest clear spot.
    expect(nearestFit(store.state, "shop", 0, 2, 2)).toEqual({ x: 0, z: 4 });
    const big = { id: "big", name: "Big", footprint: { width: 33, depth: 2 } };
    must(store, { kind: "add-build", build: big });
    expect(nearestFit(store.state, "big", 0, 16, 16)).toBeUndefined();
  });

  it("moves a build without colliding with itself", () => {
    const store = town();
    must(store, { kind: "add-build", build: house });
    must(store, { kind: "place", build: "house", x: 0, z: 0, turns: 0 });
    must(store, { kind: "move", placement: "l0", x: 2, z: 0, turns: 0 });
    expect(Object.values(store.state.placements)).toMatchObject([{ id: "l0", x: 2, z: 0 }]);
  });
});

describe("build types", () => {
  // A 3x2-plate town: a road plate between two grass plates, with water below the road.
  //   grass road  grass
  //   grass water grass
  const ground: PlateKind[] = ["grass", "road", "grass", "grass", "water", "grass"];
  const typed = (id: string, type: BuildType, width = 6, depth = 6) => ({
    id,
    name: id,
    footprint: { width, depth },
    type,
  });

  it("puts vehicles on roads, boats on water, and everything else on grass", () => {
    const store = town(3, 2, ground);
    for (const t of BUILD_TYPES) must(store, { kind: "add-build", build: typed(t, t) });
    expect(whyNot(store.state, "vehicle", 40, 4, 0)).toBeUndefined();
    expect(whyNot(store.state, "vehicle", 4, 4, 0)).toBe("on grass: a vehicle goes on a road");
    expect(whyNot(store.state, "boat", 40, 40, 0)).toBeUndefined();
    expect(whyNot(store.state, "boat", 40, 4, 0)).toBe("on road: a boat goes on water");
    // A boat's raised stern only hangs over the ground, but it can't be beached there: it is on the water all over
    // (a boat once sat half on the grass).
    const stern = {
      id: "stern",
      name: "Stern",
      footprint: { width: 4, depth: 1 },
      shape: "^^##",
      type: "boat" as const,
    };
    must(store, { kind: "add-build", build: stern });
    expect(whyNot(store.state, "stern", 32 - 2, 40, 0)).toBe("on grass: a boat goes on water");
    expect(whyNot(store.state, "stern", 32, 40, 0)).toBeUndefined();
    expect(whyNot(store.state, "aircraft", 4, 4, 0)).toBeUndefined();
    expect(whyNot(store.state, "aircraft", 40, 4, 0)).toBe("on road: builds stand on land");
    expect(whyNot(store.state, "prop", 40, 4, 0)).toBeUndefined();
    expect(whyNot(store.state, "prop", 40, 40, 0)).toBe("on water: a small item goes on land, a road or another build");
  });

  it("wants a road near a building (a yard's width), and a waterfront building on grass and water by a road", () => {
    const store = town(3, 2, ground);
    must(store, { kind: "add-build", build: typed("house", "building") });
    must(store, { kind: "add-build", build: typed("dock", "waterfront") });
    // Touching the road plate (x 32 to 63), or up to 16 studs short of it, even across a corner.
    expect(whyNot(store.state, "house", 26, 4, 0)).toBeUndefined();
    expect(whyNot(store.state, "house", 11, 4, 0)).toBeUndefined();
    expect(whyNot(store.state, "house", 26, 32, 0)).toBeUndefined();
    expect(whyNot(store.state, "house", 10, 4, 0)).toBe("a building needs a road near it");
    // Without a known pier: some grass, and water under it or touching it.
    expect(whyNot(store.state, "dock", 26, 29, 0)).toBeUndefined();
    expect(whyNot(store.state, "dock", 4, 40, 0)).toBe("a waterfront building needs a road near it");
    expect(whyNot(store.state, "dock", 26, 4, 0)).toBe("a waterfront building needs water under or beside it");
    expect(whyNot(store.state, "dock", 28, 32, 0)).toBeUndefined();
    // All over the water is not a house with a pier.
    expect(whyNot(store.state, "dock", 40, 32, 0)).toBe("a waterfront building needs land under it");
    // Painting away the road a house needs is refused.
    must(store, { kind: "place", build: "house", x: 11, z: 4, turns: 0 });
    expect(store.propose({ kind: "set-plate", px: 1, pz: 0, plate: "grass" }, AT)).toEqual({
      ok: false,
      reason: "house needs that road near it",
    });
  });

  it("changes a build's type only if it can still stand where it is, and never paints the ground from under it", () => {
    const store = town(3, 2, ground);
    must(store, { kind: "add-build", build: typed("car", "vehicle", 4, 8) });
    must(store, { kind: "place", build: "car", x: 40, z: 4, turns: 0 });
    expect(store.propose({ kind: "set-type", build: "car", type: "boat" }, AT)).toEqual({
      ok: false,
      reason: "on road: a boat goes on water; move it or put it in storage first",
    });
    expect(store.propose({ kind: "set-plate", px: 1, pz: 0, plate: "grass" }, AT)).toEqual({
      ok: false,
      reason: "car stands there",
    });
    must(store, { kind: "store", placement: "l0" });
    must(store, { kind: "set-type", build: "car", type: "boat" });
    expect(store.state.builds["car"]?.type).toBe("boat");
    expect(store.propose({ kind: "set-type", build: "car", type: "lava" as BuildType }, AT).ok).toBe(false);
  });

  it("lets small items overlap other builds on grass or road, but not stand on water", () => {
    const store = town(3, 2, ground);
    must(store, { kind: "add-build", build: typed("house", "building", 10, 10) });
    must(store, { kind: "add-build", build: typed("chest", "prop", 2, 2) });
    must(store, { kind: "add-build", build: typed("crate", "prop", 2, 2) });
    must(store, { kind: "place", build: "house", x: 22, z: 4, turns: 0 });
    // Over the house's lot, and the crate on the same spot: small items overlap each other too.
    must(store, { kind: "place", build: "chest", x: 25, z: 6, turns: 0 });
    must(store, { kind: "place", build: "crate", x: 25, z: 6, turns: 0 });
    expect(whyNot(store.state, "chest", 44, 44, 0)).toBe(
      "on water: a small item goes on land, a road or another build",
    );
  });

  it("parks a build in another, and stores it with its host", () => {
    const store = town(3, 2, ground);
    must(store, { kind: "add-build", build: typed("house", "building", 10, 10) });
    must(store, { kind: "add-build", build: typed("car", "vehicle", 4, 6) });
    must(store, { kind: "add-build", build: typed("shop", "building", 10, 10) });
    must(store, { kind: "place", build: "house", x: 22, z: 4, turns: 0 });
    const park = { kind: "park" as const, build: "car", host: "l0", x: 1, z: -2, y: 0.4, turns: 1 as Turns };
    must(store, park);
    expect(store.state.parked?.["car"]).toEqual({ build: "car", host: "l0", x: 1, z: -2, y: 0.4, turns: 1 });
    expect(inStorage(store.state).map((b) => b.id)).toEqual(["shop"]);
    const refused: [TownCommand, string][] = [
      [park, "it is already parked"],
      [{ kind: "place", build: "car", x: 40, z: 4, turns: 0 }, "it is parked; take it out first"],
      [{ ...park, build: "shop" }, "a building can't go inside another build"],
      [{ ...park, build: "nope" }, 'no build "nope"'],
      [
        { kind: "set-type", build: "car", type: "building" },
        "a building can't be inside another build; take it out first",
      ],
    ];
    for (const [command, reason] of refused) expect(store.propose(command, AT)).toEqual({ ok: false, reason });
    must(store, { kind: "add-build", build: typed("van", "vehicle", 4, 6) });
    for (const [command, reason] of [
      [{ ...park, build: "van", host: "l9" }, 'no placement "l9"'],
      [{ ...park, build: "van", x: 6 }, "that is outside house"],
      [{ ...park, build: "van", y: -1 }, "a parked build needs a place inside its host"],
    ] as [TownCommand, string][]) {
      expect(store.propose(command, AT)).toEqual({ ok: false, reason });
    }
    must(store, { kind: "store", placement: "l0" });
    expect(store.state.parked).toEqual({});
    expect(inStorage(store.state).map((b) => b.id)).toEqual(["house", "car", "shop", "van"]);
    must(store, { kind: "place", build: "house", x: 22, z: 4, turns: 0 });
    must(store, { ...park, host: "l1" });
    must(store, { kind: "unpark", build: "car" });
    expect(store.propose({ kind: "unpark", build: "car" }, AT)).toEqual({ ok: false, reason: "it isn't parked" });
  });

  describe("shapes", () => {
    // An L: a 3x3 lot whose top-right stud is empty, with an overhang at the bottom right.
    //   ##.
    //   ###
    //   ##^
    const ell = { id: "ell", name: "Ell", footprint: { width: 3, depth: 3 }, shape: "##./###/##^" };
    const key = (c: CoveredStud) => `${c.x},${c.z}${c.cell}`;

    it("turns a shape with its build, a quarter turn taking x, z to z, -x about the middle", () => {
      expect(coveredAt(ell, 10, 20, 0).map(key).sort()).toEqual(
        ["10,20#", "11,20#", "10,21#", "11,21#", "12,21#", "10,22#", "11,22#", "12,22^"].sort(),
      );
      // A quarter turn: the overhang (2, 2) goes to (2, 0) and the empty corner (2, 0) to (0, 0).
      const turned = coveredAt(ell, 10, 20, 1).map(key);
      expect(turned).toContain("12,20^");
      expect(turned.some((k) => k.startsWith("10,20"))).toBe(false);
      expect(turned).toHaveLength(8);
      // A half turn: the overhang to (0, 0), the empty corner to (0, 2).
      expect(coveredAt(ell, 10, 20, 2).map(key).sort()).toEqual(
        ["10,20^", "11,20#", "12,20#", "10,21#", "11,21#", "12,21#", "11,22#", "12,22#"].sort(),
      );
    });

    it("lets another build use the studs a shape leaves empty, and refuses shapes that don't fit", () => {
      const store = town(1, 1);
      const notch = { id: "notch", name: "Notch", footprint: { width: 3, depth: 3 }, shape: "##./###/###" };
      must(store, { kind: "add-build", build: notch });
      must(store, { kind: "add-build", build: { id: "peg", name: "Peg", footprint: { width: 1, depth: 1 } } });
      must(store, { kind: "place", build: "notch", x: 0, z: 0, turns: 0 });
      expect(whyNot(store.state, "peg", 2, 0, 0)).toBeUndefined();
      expect(whyNot(store.state, "peg", 1, 0, 0)).toBe("overlaps Notch");
      const bad = { id: "bad", name: "Bad", footprint: { width: 3, depth: 2 }, shape: "###" };
      expect(store.propose({ kind: "add-build", build: bad }, AT)).toEqual({
        ok: false,
        reason: "a shape has one row of studs per stud of depth, each as wide as the footprint",
      });
    });

    it("gives a build from before shapes its shape, unless it can't stand where it is with it", () => {
      const store = town(1, 1);
      must(store, { kind: "add-build", build: { id: "old", name: "Old", footprint: { width: 3, depth: 3 } } });
      must(store, { kind: "add-build", build: { id: "peg", name: "Peg", footprint: { width: 1, depth: 1 } } });
      must(store, { kind: "place", build: "old", x: 0, z: 0, turns: 0 });
      must(store, { kind: "set-shape", build: "old", shape: "##./###/###" });
      expect(whyNot(store.state, "peg", 2, 0, 0)).toBeUndefined();
      expect(store.propose({ kind: "set-shape", build: "old", shape: "###" }, AT).ok).toBe(false);
      expect(store.propose({ kind: "set-shape", build: "old", shape: "##./###/###" }, AT)).toEqual({
        ok: false,
        reason: "it already has that shape",
      });
    });

    it("stands a waterfront building's house on grass and its pier over water", () => {
      // grass water / road road: the pier column (the third) must be over the water plate, a road below.
      const store = town(2, 2, ["grass", "water", "road", "road"]);
      const house = {
        id: "pier",
        name: "Pier",
        footprint: { width: 3, depth: 4 },
        shape: "##~/##~/##~/##~",
        type: "waterfront" as const,
      };
      must(store, { kind: "add-build", build: house });
      expect(whyNot(store.state, "pier", 30, 28, 0)).toBeUndefined();
      expect(whyNot(store.state, "pier", 26, 28, 0)).toBe("on grass: a waterfront building's pier goes over water");
      expect(whyNot(store.state, "pier", 31, 28, 0)).toBe("on water: a waterfront building's house stands on land");
    });
  });

  it("finds the first spot that suits the type", () => {
    const store = town(3, 2, ground);
    must(store, { kind: "add-build", build: typed("boat", "boat") });
    must(store, { kind: "add-build", build: typed("house", "building") });
    expect(firstFit(store.state, "boat", 0)).toEqual({ x: 32, z: 32 });
    // The first spot with the road within 16 studs: its last stud at x 16, 16 short of the road at 32.
    expect(firstFit(store.state, "house", 0)).toEqual({ x: 11, z: 0 });
  });
});

describe("opening a crate", () => {
  const crate = { id: "crate", name: "60052 Cargo Train", footprint: { width: 16, depth: 16 }, set: "s0" };

  it("turns a crate into its stand-in where it stands, keeping its set and name", () => {
    const store = town(2, 1, ["grass", "road"]);
    must(store, { kind: "add-build", build: crate });
    must(store, { kind: "place", build: "crate", x: 16, z: 4, turns: 0 });
    must(store, {
      kind: "unpack",
      build: "crate",
      model: "standin-60052-1",
      footprint: { width: 12, depth: 8 },
      type: "building",
      shape: Array(8).fill("#".repeat(12)).join("/"),
    });
    expect(store.state.builds["crate"]).toMatchObject({
      name: "60052 Cargo Train",
      set: "s0",
      model: "standin-60052-1",
      footprint: { width: 12, depth: 8 },
      type: "building",
    });
    expect(Object.values(store.state.placements)).toHaveLength(1);
  });

  it("refuses a build that is not a crate, and a stand-in that would not fit where the crate stands", () => {
    const store = town(2, 1, ["grass", "road"]);
    must(store, { kind: "add-build", build: crate });
    must(store, { kind: "add-build", build: { ...house, model: "b3m1" } });
    must(store, { kind: "place", build: "crate", x: 16, z: 0, turns: 0 });
    const unpack = (build: string, width: number): TownCommand => ({
      kind: "unpack",
      build,
      model: "standin-1",
      footprint: { width, depth: 8 },
    });
    expect(store.propose(unpack("house", 4), AT)).toEqual({
      ok: false,
      reason: "it isn't a crate; it is already built",
    });
    expect(store.propose(unpack("crate", 24), AT)).toMatchObject({ ok: false });
    expect(String((store.propose(unpack("crate", 24), AT) as { reason?: string }).reason)).toMatch(
      /put it in storage first$/,
    );
    must(store, { kind: "store", placement: "l0" });
    must(store, unpack("crate", 24));
  });
});

describe("guessBuildType", () => {
  // LDraw descriptions as the parts library gives them.
  const fill = (n: number) => new Array<string>(n).fill("Brick  2 x  4");
  it("reads hulls, rotors, wheels and steering as boat, aircraft, vehicle and boat", () => {
    expect(guessBuildType(["Boat Hull Small", ...fill(20)])).toBe("boat");
    expect(guessBuildType(["Propeller  4 Blade  5 Diameter", ...fill(30)])).toBe("aircraft");
    expect(guessBuildType(["Wheel Rim 12 x 11", "Tyre 12/ 40", "Tyre 12/ 40", "Car Steering Stand", ...fill(20)])).toBe(
      "vehicle",
    );
    expect(guessBuildType(["Car Steering Stand and Wheel (Complete)", "Minifig Life Jacket", ...fill(20)])).toBe(
      "boat",
    );
    expect(guessBuildType(["Plate  2 x  2 with 2 Wheel Pins", ...fill(30)])).toBe("building");
  });
  it("calls a building with a strip of ground off its base (a pier) waterfront", () => {
    expect(guessBuildType(fill(40), "####/####/~~~~/~~~~/~~~~")).toBe("waterfront");
    expect(guessBuildType(fill(40), "####/####/~~~~")).toBe("building");
  });
  it("calls a handful of parts a small item, and the rest buildings", () => {
    expect(guessBuildType(fill(7))).toBe("prop");
    expect(guessBuildType(fill(40))).toBe("building");
  });
});

const turns = fc.constantFrom<Turns>(0, 1, 2, 3);
const ids = ["a", "b", "c", "d", "e"] as const;
const footprint = fc.record({ width: fc.integer({ min: 1, max: 40 }), depth: fc.integer({ min: 1, max: 40 }) });
const command: fc.Arbitrary<TownCommand> = fc.oneof(
  {
    weight: 4,
    arbitrary: fc.record({
      kind: fc.constant("place" as const),
      build: fc.constantFrom(...ids),
      x: fc.integer({ min: -4, max: 3 * PLATE }),
      z: fc.integer({ min: -4, max: 2 * PLATE }),
      turns,
    }),
  },
  {
    weight: 3,
    arbitrary: fc.record({
      kind: fc.constant("move" as const),
      placement: fc.constantFrom("l0", "l1", "l2", "l3", "l4"),
      x: fc.integer({ min: 0, max: 3 * PLATE }),
      z: fc.integer({ min: 0, max: 2 * PLATE }),
      turns,
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({ kind: fc.constant("store" as const), placement: fc.constantFrom("l0", "l1", "l2") }),
  },
  {
    // Open a crate, placed or not: the stand-in may be bigger, smaller or another type.
    weight: 1,
    arbitrary: fc.record(
      {
        kind: fc.constant("unpack" as const),
        build: fc.constantFrom(...ids),
        model: fc.constantFrom("standin-1", "standin-2"),
        footprint: fc.record({ width: fc.integer({ min: 1, max: 20 }), depth: fc.integer({ min: 1, max: 20 }) }),
        type: fc.constantFrom(...BUILD_TYPES),
      },
      { requiredKeys: ["kind", "build", "model", "footprint"] },
    ),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant("set-plate" as const),
      px: fc.integer({ min: 0, max: 2 }),
      pz: fc.integer({ min: 0, max: 1 }),
      plate: fc.constantFrom<PlateKind>("grass", "road", "water"),
    }),
  },
);
/** A 3x2-plate town of grass with five untyped builds of random sizes in storage, then 10 to 60 proposals. */
const scenario = fc.record({
  footprints: fc.array(footprint, { minLength: 5, maxLength: 5 }),
  types: fc.constant<(BuildType | undefined)[]>([undefined, undefined, undefined, undefined, undefined]),
  ground: fc.constant<PlateKind[]>(new Array<PlateKind>(6).fill("grass")),
  shapes: fc.constant<(string[] | undefined)[]>([undefined, undefined, undefined, undefined, undefined]),
  commands: fc.array(command, { minLength: 10, maxLength: 60 }),
});

/** The same with typed builds on mixed ground, placing near plate edges so road, water and waterfront lots come up. */
const typedPlace: fc.Arbitrary<TownCommand> = fc.record({
  kind: fc.constant("place" as const),
  build: fc.constantFrom(...ids),
  x: fc.tuple(fc.integer({ min: 0, max: 2 }), fc.integer({ min: -4, max: 30 })).map(([p, o]) => p * PLATE + o),
  z: fc.tuple(fc.integer({ min: 0, max: 1 }), fc.integer({ min: -4, max: 30 })).map(([p, o]) => p * PLATE + o),
  turns,
});
const parking: fc.Arbitrary<TownCommand> = fc.oneof(
  fc.record({
    kind: fc.constant("park" as const),
    build: fc.constantFrom(...ids),
    host: fc.constantFrom("l0", "l1", "l2", "l3", "l4"),
    x: fc.integer({ min: -2, max: 2 }),
    z: fc.integer({ min: -2, max: 2 }),
    y: fc.integer({ min: 0, max: 6 }),
    turns,
  }),
  fc.record({ kind: fc.constant("unpark" as const), build: fc.constantFrom(...ids) }),
);
const typedScenario = fc.record({
  footprints: fc.array(fc.record({ width: fc.integer({ min: 1, max: 20 }), depth: fc.integer({ min: 1, max: 20 }) }), {
    minLength: 5,
    maxLength: 5,
  }),
  types: fc.array(fc.option(fc.constantFrom(...BUILD_TYPES), { nil: undefined }), { minLength: 5, maxLength: 5 }),
  // Random shapes (cut to each footprint), mostly standing studs, some empty, pier and overhead.
  shapes: fc.array(
    fc.option(fc.array(fc.constantFrom(".", "#", "#", "#", "~", "^"), { minLength: 400, maxLength: 400 }), {
      nil: undefined,
    }),
    { minLength: 5, maxLength: 5 },
  ),
  ground: fc.array(fc.constantFrom<PlateKind>("grass", "road", "water"), { minLength: 6, maxLength: 6 }),
  commands: fc.array(
    fc.oneof(
      { weight: 3, arbitrary: typedPlace },
      { weight: 2, arbitrary: command },
      { weight: 2, arbitrary: parking },
    ),
    {
      minLength: 10,
      maxLength: 60,
    },
  ),
});

function run(
  {
    footprints,
    types,
    shapes,
    ground,
    commands,
  }: {
    footprints: { width: number; depth: number }[];
    types: (BuildType | undefined)[];
    shapes: (string[] | undefined)[];
    ground: PlateKind[];
    commands: TownCommand[];
  },
  snapshotEvery = 200,
): Store<TownState, TownCommand, never> {
  const store = new Store(townModel, { snapshotEvery }) as unknown as Store<TownState, TownCommand, never>;
  store.propose({ kind: "found", width: 3, depth: 2, ground }, AT);
  footprints.forEach((f, i) => {
    const type = types[i];
    const cells = shapes[i];
    const shape =
      cells === undefined
        ? undefined
        : Array.from({ length: f.depth }, (_, j) => cells.slice(j * f.width, (j + 1) * f.width).join("")).join("/");
    const build = {
      id: ids[i] ?? "a",
      name: `Build ${i}`,
      footprint: f,
      ...(type === undefined ? {} : { type }),
      ...(shape === undefined ? {} : { shape }),
    };
    store.propose({ kind: "add-build", build }, AT);
  });
  for (const c of commands) store.propose(c, AT);
  return store;
}

describe("town properties", () => {
  it("generates runs that really place several builds (so the properties below bite)", () => {
    const placed = fc
      .sample(scenario, { numRuns: 200, seed: 1 })
      .map((s) => Object.keys(run(s).state.placements).length);
    expect(placed.filter((n) => n >= 2).length).toBeGreaterThan(50);
    const typed = fc.sample(typedScenario, { numRuns: 200, seed: 1 }).map((s) => run(s).state);
    expect(typed.filter((t) => Object.keys(t.placements).length >= 2).length).toBeGreaterThan(50);
    // And every type gets placed somewhere across the runs (waterfront lots, which need a road and
    // water both touching, are rare, so this looks across more runs).
    const placedTypes = new Set(
      fc
        .sample(typedScenario, { numRuns: 2000, seed: 1 })
        .map((s) => run(s).state)
        .flatMap((t) => Object.values(t.placements).map((p) => t.builds[p.build]?.type ?? "untyped")),
    );
    for (const type of BUILD_TYPES) expect(placedTypes).toContain(type);
    // And builds get parked, and shaped builds placed, so those checks bite too.
    const typedStores = fc.sample(typedScenario, { numRuns: 400, seed: 2 }).map((s) => run(s));
    const typedRuns = typedStores.map((store) => store.state);
    // Runs where something was parked at some point (it may since have gone back to storage).
    const parkedEver = typedStores.filter((store) => JSON.stringify(store.save().events).includes('"town.parked"'));
    expect(parkedEver.length).toBeGreaterThan(20);
    // And crates get opened, some of them where they stand.
    const unpacked = typedStores.map((store) =>
      store.save().events.filter((e) => JSON.stringify(e).includes('"town.unpacked"')),
    );
    expect(unpacked.filter((events) => events.length > 0).length).toBeGreaterThan(20);
    expect(
      typedRuns.filter((t) => Object.values(t.placements).some((p) => t.builds[p.build]?.shape !== undefined)).length,
    ).toBeGreaterThan(20);
  });

  it("never lets builds overlap (but small items) or stand on ground their type does not allow, whatever is proposed", () => {
    const on: Record<BuildType | "untyped", PlateKind[]> = {
      untyped: ["grass"],
      building: ["grass"],
      waterfront: ["grass", "water"],
      vehicle: ["road"],
      boat: ["water"],
      aircraft: ["grass"],
      prop: ["grass", "road"],
    };
    const beside: Record<BuildType | "untyped", PlateKind[]> = {
      untyped: [],
      building: ["road"],
      waterfront: ["road"],
      vehicle: [],
      boat: [],
      aircraft: [],
      prop: [],
    };
    fc.assert(
      fc.property(fc.oneof(scenario, typedScenario), (s) => {
        const state = run(s).state;
        const plate = (x: number, z: number) =>
          x < 0 || z < 0 || x >= 3 * PLATE || z >= 2 * PLATE
            ? undefined
            : state.ground[Math.floor(z / PLATE) * state.plates.width + Math.floor(x / PLATE)];
        const placed = Object.values(state.placements).map((p) => {
          const b = state.builds[p.build];
          if (b === undefined) throw new Error("placement of an unknown build");
          return {
            area: footprintAt(b.footprint, p.x, p.z, p.turns),
            studs: coveredAt(b, p.x, p.z, p.turns),
            type: b.type,
          };
        });
        const keys = (studs: CoveredStud[]) => new Set(studs.map((c) => `${c.x},${c.z}`));
        for (const [i, { area: a, studs, type }] of placed.entries()) {
          // Only small items overlap, stud by stud.
          for (const { studs: others, type: other } of placed.slice(i + 1)) {
            if (type === "prop" || other === "prop") continue;
            const mine = keys(studs);
            for (const c of others) expect(mine.has(`${c.x},${c.z}`)).toBe(false);
          }
          // Every stud that stands on the ground is on ground its type allows (a pier over water).
          const pier = type === "waterfront" && studs.some((c) => c.cell === "~");
          const under = new Set<PlateKind | undefined>();
          for (const c of studs) {
            // Overhead studs hang over anything, except a boat's: it is on the water all over.
            if (c.cell === "^" && type !== "boat") continue;
            const p = plate(c.x, c.z);
            under.add(p);
            if (pier) expect(p).toBe(c.cell === "~" ? "water" : "grass");
            else expect(on[type ?? "untyped"]).toContain(p);
          }
          const ring: (PlateKind | undefined)[] = [];
          for (let x = a.x; x < a.x + a.width; x++) ring.push(plate(x, a.z - 1), plate(x, a.z + a.depth));
          for (let z = a.z; z < a.z + a.depth; z++) ring.push(plate(a.x - 1, z), plate(a.x + a.width, z));
          // Within NEAR studs of the lot, corners included.
          const near = new Set<PlateKind | undefined>();
          for (let z = a.z - NEAR; z < a.z + a.depth + NEAR; z++) {
            for (let x = a.x - NEAR; x < a.x + a.width + NEAR; x++) near.add(plate(x, z));
          }
          for (const kind of beside[type ?? "untyped"]) expect(near.has(kind)).toBe(true);
          if (type === "waterfront" && !pier) {
            expect(under.has("grass")).toBe(true);
            expect(under.has("water") || ring.includes("water")).toBe(true);
          }
        }
        // A parked build is not also out in town, its host is, and it is never a building.
        const placedBuilds = new Set(Object.values(state.placements).map((p) => p.build));
        for (const parked of Object.values(state.parked ?? {})) {
          expect(placedBuilds.has(parked.build)).toBe(false);
          expect(state.placements[parked.host]).toBeDefined();
          expect(["building", "waterfront"]).not.toContain(state.builds[parked.build]?.type);
        }
      }),
      { numRuns: 300 },
    );
  });

  it("finds exactly the spots whyNot allows, whatever the town, build, shape and turn", () => {
    fc.assert(
      fc.property(typedScenario, fc.constantFrom(...ids), turns, (s, build, turn) => {
        const state = run(s).state;
        const placement = Object.values(state.placements).find((p) => p.build === build);
        const { fits } = spotsFor(state, build, turn, placement?.id);
        const allowed: string[] = [];
        for (let z = 0; z < 2 * PLATE; z++) {
          for (let x = 0; x < 3 * PLATE; x++) {
            if (whyNot(state, build, x, z, turn, placement?.id) === undefined) allowed.push(`${x},${z}`);
          }
        }
        expect(fits.map((f) => `${f.x},${f.z}`)).toEqual(allowed);
      }),
      // Each run checks every stud of the town against whyNot, so fewer runs go a long way.
      { numRuns: 30 },
    );
  });

  it("names what stands in the way of spots whose ground would suit", () => {
    const store = new Store(townModel) as unknown as Store<TownState, TownCommand, never>;
    must(store, { kind: "found", width: 1, depth: 1, ground: ["water"] });
    must(store, {
      kind: "add-build",
      build: { id: "a", name: "Big boat", footprint: { width: 30, depth: 30 }, type: "boat" },
    });
    must(store, {
      kind: "add-build",
      build: { id: "b", name: "Small boat", footprint: { width: 8, depth: 8 }, type: "boat" },
    });
    must(store, { kind: "place", build: "a", x: 1, z: 1, turns: 0 });
    const spots = spotsFor(store.state, "b", 0);
    expect(spots.fits).toEqual([]);
    expect(spots.blockers).toEqual([{ build: "a", name: "Big boat", spots: 25 * 25 }]);
  });

  it("loads a save back to the same state, across snapshots", () => {
    fc.assert(
      fc.property(fc.oneof(scenario, typedScenario), fc.integer({ min: 1, max: 7 }), (s, every) => {
        const store = run(s, every);
        const save = JSON.parse(JSON.stringify(store.save()));
        expect(replay(townModel, save)).toEqual(store.state);
      }),
      { numRuns: 100 },
    );
  });
});
