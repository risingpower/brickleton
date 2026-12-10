import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { Store } from "../src/events/store.ts";
import { type AgentView, createPlay, PLAY_HZ } from "../src/play/play.ts";
import {
  type BrickletonSceneryKind,
  brickletonIslandCommands,
  brickletonIslandPeople,
  brickletonIslandScenery,
  createBrickletonIsland,
} from "../src/town/brickleton-island.ts";
import { groundMap, roadPath, sceneryOf } from "../src/town/city.ts";
import {
  coveredAt,
  nearestFit,
  PLATE,
  type PlateKind,
  plateAt,
  spotsFor,
  type TownBuild,
  type TownState,
  type Turns,
  townModel as townModelForTest,
} from "../src/town/town.ts";

/** A town from rows of plate letters (G grass, R road, W water) and builds placed at (x, z, turns). */
function townOf(rows: readonly string[], placed: readonly [TownBuild, number, number, Turns][]): TownState {
  const kind: Record<string, PlateKind> = { G: "grass", R: "road", W: "water" };
  const ground = rows.flatMap((r) => [...r].map((c) => kind[c] as PlateKind));
  return {
    plates: { width: rows[0]?.length ?? 0, depth: rows.length },
    ground,
    builds: Object.fromEntries(placed.map(([b]) => [b.id, b])),
    placements: Object.fromEntries(
      placed.map(([b, x, z, turns], i) => [`l${i}`, { id: `l${i}`, build: b.id, x, z, turns }]),
    ),
    nextPlacement: placed.length,
    parked: {},
  };
}

const car = (id: string): TownBuild => ({ id, name: id, footprint: { width: 15, depth: 6 }, type: "vehicle" });
const boat = (id: string): TownBuild => ({ id, name: id, footprint: { width: 19, depth: 6 }, type: "boat" });
const heli = (id: string): TownBuild => ({ id, name: id, footprint: { width: 39, depth: 33 }, type: "aircraft" });
const house = (id: string): TownBuild => ({ id, name: id, footprint: { width: 20, depth: 14 }, type: "building" });

const REDDIT = ["GGGRWW", "GGGRWW", "RRRRGW", "GGGRGG"];
/** Lot corner for a footprint of w x d centred on plate (px, pz). */
const onPlate = (px: number, pz: number, w: number, d: number): [number, number] => [
  px * PLATE + Math.floor((PLATE - w) / 2),
  pz * PLATE + Math.floor((PLATE - d) / 2),
];

const plateKindAt = (town: TownState, x: number, z: number) =>
  plateAt(town, Math.floor(x / PLATE), Math.floor(z / PLATE));

describe("play", () => {
  const town = townOf(REDDIT, [
    [car("car-a"), ...onPlate(0, 2, 15, 6), 0],
    [car("car-b"), ...onPlate(3, 0, 6, 15), 1],
    [boat("boat"), ...onPlate(5, 1, 19, 6), 0],
    [heli("heli"), 135, 94, 0],
    [house("house"), ...onPlate(1, 1, 20, 14), 0],
  ]);

  it("starts with every vehicle at home, facing the way it was put", () => {
    const play = createPlay(town, { seed: 7 });
    const views = play.agents();
    expect(views.map((v) => v.build).sort()).toEqual(["boat", "car-a", "car-b", "heli"]);
    for (const v of views) expect(v.mode).toBe("home");
    const a = play.agent("car-a");
    // Long side along x, unturned: facing +x.
    expect(a?.heading).toBeCloseTo(Math.PI / 2);
  });

  it("sends cars round the roads, boats round the water, and the helicopter up and back", () => {
    const play = createPlay(town, { seed: 3 });
    const seen = new Set<string>();
    let maxHeight = 0;
    for (let t = 0; t < PLAY_HZ * 120; t++) {
      play.step();
      for (const e of play.drain()) seen.add(`${e.type}:${e.build}`);
      for (const v of play.agents()) {
        if (v.kind === "car") expect(plateKindAt(town, v.x, v.z)).toBe("road");
        if (v.kind === "boat") expect(plateKindAt(town, v.x, v.z)).toBe("water");
        if (v.kind === "aircraft") maxHeight = Math.max(maxHeight, v.y);
      }
    }
    expect(seen).toContain("set-off:car-a");
    expect(seen).toContain("home:car-a");
    expect(seen).toContain("set-off:boat");
    expect(seen).toContain("took-off:heli");
    expect(seen).toContain("landed:heli");
    expect(maxHeight).toBeGreaterThan(20);
  });

  it("gives the same run for the same seed", () => {
    const run = () => {
      const play = createPlay(town, { seed: 11 });
      for (let t = 0; t < PLAY_HZ * 40; t++) play.step();
      return play.agents();
    };
    expect(run()).toEqual(run());
  });

  it("sets a car off when tapped, and puts everything back home and still on sendHome", () => {
    const play = createPlay(town, { seed: 5 });
    play.tap("car-b");
    expect(play.drain().map((e) => e.type)).toEqual(["honk", "set-off"]);
    for (let t = 0; t < PLAY_HZ * 3; t++) play.step();
    expect(play.agent("car-b")?.mode).not.toBe("home");
    play.sendHome();
    for (const v of play.agents()) {
      expect(v.mode).toBe("home");
      expect(v.speed).toBe(0);
    }
    // Long side along x, turned a quarter (x to -z): facing -z.
    expect(Math.abs(play.agent("car-b")?.heading ?? 0)).toBeCloseTo(Math.PI);
  });

  it("lets the player drive a car, but never into a building or the water", () => {
    const play = createPlay(town, { seed: 5 });
    play.drive("car-a");
    const blocked = new Set(coveredAt(house("house"), ...onPlate(1, 1, 20, 14), 0).map((c) => `${c.x},${c.z}`));
    // Full throttle, turning left then right, for a minute: whatever happens, never on a wall or in water.
    for (let t = 0; t < PLAY_HZ * 60; t++) {
      play.input({ throttle: 1, steer: Math.sin(t / 40), climb: 0 });
      play.step();
      const v = play.agent("car-a");
      if (v === undefined) throw new Error("gone");
      expect(v.mode).toBe("driven");
      expect(plateKindAt(town, v.x, v.z)).not.toBe("water");
      expect(blocked.has(`${Math.floor(v.x)},${Math.floor(v.z)}`)).toBe(false);
    }
    // Let go: it stays where it was left (not back home).
    const at = play.agent("car-a");
    play.drive(undefined);
    expect(play.agent("car-a")).toMatchObject({ mode: "left", x: at?.x, z: at?.z, speed: 0 });
  });

  it("flies only once it has lifted off", () => {
    const play = createPlay(town, { seed: 5 });
    play.drive("heli");
    play.input({ throttle: 1, steer: 0, climb: 0 });
    for (let t = 0; t < PLAY_HZ; t++) play.step();
    const parked = play.agent("heli");
    expect(parked?.x).toBeCloseTo(135 + 19.5);
    play.input({ throttle: 1, steer: 0, climb: 1 });
    for (let t = 0; t < PLAY_HZ * 3; t++) play.step();
    const flying = play.agent("heli");
    expect(flying?.airborne).toBe(true);
    expect(flying?.pitch).toBeGreaterThan(0);
  });

  it("sends a vehicle home when its home moves or its road goes", () => {
    const play = createPlay(town, { seed: 2 });
    play.tap("car-a");
    for (let t = 0; t < PLAY_HZ * 5; t++) play.step();
    const ground = [...town.ground];
    ground.fill("grass");
    ground[2 * 6 + 0] = "road";
    play.setTown({ ...town, ground });
    expect(play.agent("car-a")?.mode).toBe("home");
  });

  // Random road maps with cars on them.
  const map = fc
    .record({
      width: fc.integer({ min: 2, max: 6 }),
      depth: fc.integer({ min: 2, max: 5 }),
      cells: fc.array(fc.constantFrom<PlateKind>("road", "road", "grass", "water"), { minLength: 30, maxLength: 30 }),
      seed: fc.integer(),
      cars: fc.array(fc.tuple(fc.nat(), fc.constantFrom<Turns>(0, 1, 2, 3)), { minLength: 1, maxLength: 5 }),
    })
    .map(({ width, depth, cells, seed, cars }) => {
      const ground = cells.slice(0, width * depth);
      const roadPlates = ground.flatMap((k, i) => (k === "road" ? [i] : []));
      const used = new Set<number>();
      const placed: [TownBuild, number, number, Turns][] = [];
      cars.forEach(([pick, turns], i) => {
        if (roadPlates.length === 0) return;
        const plate = roadPlates[pick % roadPlates.length] as number;
        if (used.has(plate)) return;
        used.add(plate);
        const [w, d] = turns % 2 === 0 ? [15, 6] : [6, 15];
        placed.push([car(`c${i}`), ...onPlate(plate % width, Math.floor(plate / width), w, d), turns]);
      });
      const rows = Array.from({ length: depth }, (_, z) =>
        ground
          .slice(z * width, z * width + width)
          .map((k) => (k === "road" ? "R" : k === "water" ? "W" : "G"))
          .join(""),
      );
      return { town: townOf(rows, placed), seed };
    });

  it("keeps every car on the road and gets every car home within a couple of minutes of setting off", () => {
    fc.assert(
      fc.property(map, ({ town: t, seed }) => {
        const play = createPlay(t, { seed });
        const out = new Map<string, number>();
        let wrong: string | undefined;
        for (let tick = 0; tick < PLAY_HZ * 150 && wrong === undefined; tick++) {
          play.step();
          for (const v of play.agents()) {
            if (plateKindAt(t, v.x, v.z) !== "road") wrong = `${v.build} off the road at ${v.x},${v.z}`;
            if (v.mode === "home") out.delete(v.build);
            else out.set(v.build, (out.get(v.build) ?? 0) + 1);
            if ((out.get(v.build) ?? 0) >= PLAY_HZ * 120) wrong = `${v.build} not home after 120 s`;
          }
        }
        expect(wrong).toBeUndefined();
      }),
      { numRuns: 25 },
    );
  });

  it("keeps cars on a city's roads, curves and junctions included, and gets them home", () => {
    const line = fc.record({
      from: fc.record({ x: fc.integer({ min: 10, max: 180 }), z: fc.integer({ min: 10, max: 180 }) }),
      to: fc.record({ x: fc.integer({ min: 10, max: 180 }), z: fc.integer({ min: 10, max: 180 }) }),
      bend: fc.option(fc.record({ x: fc.integer({ min: 10, max: 180 }), z: fc.integer({ min: 10, max: 180 }) }), {
        nil: undefined,
      }),
    });
    fc.assert(
      fc.property(fc.array(line, { minLength: 1, maxLength: 4 }), fc.integer(), (lines, seed) => {
        const store = new Store(townModelForTest as never) as unknown as Store<TownState, never, never>;
        const propose = (c: unknown) =>
          (store as unknown as { propose: (c: unknown, at: string) => { ok: boolean } }).propose(
            c,
            "2026-10-28T02:00:00Z",
          );
        propose({ kind: "found", width: 6, depth: 6 });
        propose({ kind: "make-city" });
        for (const l of lines) propose({ kind: "build-road", ...l, ...(l.bend === undefined ? {} : { bend: l.bend }) });
        for (let i = 0; i < 3; i++) {
          propose({ kind: "add-build", build: car(`c${i}`) });
          for (const turns of [0, 1] as const) {
            const spot = spotsFor(store.state, `c${i}`, turns).fits[0];
            if (spot !== undefined && propose({ kind: "place", build: `c${i}`, ...spot, turns }).ok) break;
          }
        }
        const t = store.state;
        const map = groundMap(t);
        const play = createPlay(t, { seed });
        // A trip is about twenty seconds out, then home the long way round, with queues: a minute plus every road three times over.
        const roadLength = Object.values(t.roads?.edges ?? {}).reduce((n, e) => {
          const path = t.roads === undefined ? [] : roadPath(t.roads, e, 2);
          return (
            n + path.slice(1).reduce((m, p, i) => m + Math.hypot(p.x - (path[i]?.x ?? 0), p.z - (path[i]?.z ?? 0)), 0)
          );
        }, 0);
        const limit = 60 + (3 * roadLength) / 8;
        // Checked without expect() in the loop (thousands of ticks), then asserted once.
        const out = new Map<string, number>();
        let wrong: string | undefined;
        for (let tick = 0; tick < PLAY_HZ * (limit + 30) && wrong === undefined; tick++) {
          play.step();
          for (const v of play.agents()) {
            // On the road while out; easing into its spot it may brush the pavement, never more.
            const ground = map.at(Math.floor(v.x), Math.floor(v.z));
            const allowed = v.mode === "out" ? ["road"] : ["road", "paving"];
            if (!allowed.includes(ground ?? "")) wrong = `${v.build} ${v.mode} on ${ground} at ${v.x},${v.z}`;
            if (v.mode === "home") out.delete(v.build);
            else out.set(v.build, (out.get(v.build) ?? 0) + 1);
            if ((out.get(v.build) ?? 0) >= PLAY_HZ * limit) wrong = `${v.build} not home after ${limit} s`;
          }
        }
        expect(wrong).toBeUndefined();
      }),
      { numRuns: 8 },
    );
  });

  it("keeps a boat on its own lake, never sailing over land to the next", () => {
    const lakes = townOf(["WWGWW", "WWGWW"], [[boat("boat"), 10, 20, 0]]);
    const play = createPlay(lakes, { seed: 4 });
    play.tap("boat");
    let wrong: string | undefined;
    for (let t = 0; t < PLAY_HZ * 120 && wrong === undefined; t++) {
      play.step();
      const v = play.agent("boat");
      if (v === undefined) wrong = "gone";
      else if (plateKindAt(lakes, v.x, v.z) !== "water" || v.x > 64) wrong = `at ${v.x},${v.z}`;
    }
    expect(wrong).toBeUndefined();
  });

  it("walks people along the pavements of a city, crossing only where roads meet", () => {
    const store = new Store(townModelForTest as never) as unknown as {
      propose: (c: unknown, at: string) => { ok: boolean };
      state: TownState;
    };
    const propose = (c: unknown) => store.propose(c, "2026-10-28T03:00:00Z");
    propose({
      kind: "found",
      width: 6,
      depth: 4,
      ground: [
        "grass",
        "grass",
        "grass",
        "road",
        "grass",
        "grass",
        "road",
        "road",
        "road",
        "road",
        "road",
        "road",
        ...Array(12).fill("grass"),
      ],
    });
    propose({ kind: "make-city" });
    const t = store.state;
    const map = groundMap(t);
    const walkers = [0, 1, 2, 3, 4].map((i) => ({ id: `p${i}`, start: { x: 20 + i * 30, z: 30 } }));
    const play = createPlay(t, { seed: 9, people: walkers });
    let wrong: string | undefined;
    let walked = 0;
    for (let tick = 0; tick < PLAY_HZ * 120 && wrong === undefined; tick++) {
      play.step();
      for (const v of play.agents()) {
        if (v.kind !== "person" || v.mode === "home") continue;
        walked = Math.max(walked, v.odometer);
        const ground = map.at(Math.floor(v.x), Math.floor(v.z));
        if (ground !== "paving" && ground !== "road" && ground !== "grass") wrong = `${v.build} on ${ground}`;
        // On the road only near a junction or a dead end (where the pavement turns the corner).
        if (ground === "road") {
          const nodes = Object.values(t.roads?.nodes ?? {});
          if (!nodes.some((n) => Math.hypot(n.x - v.x, n.z - v.z) < 24))
            wrong = `${v.build} in the road at ${v.x},${v.z}`;
        }
      }
    }
    expect(wrong).toBeUndefined();
    expect(walked).toBeGreaterThan(60);
  });

  it("crosses at a junction on its zebras, never through the middle of it", () => {
    const store = new Store(townModelForTest as never) as unknown as {
      propose: (c: unknown, at: string) => { ok: boolean };
      state: TownState;
    };
    const p = (c: unknown) => store.propose(c, "2026-10-28T03:00:00Z");
    p({ kind: "found", width: 8, depth: 6 });
    p({ kind: "make-city" });
    // A crossroads at (120, 90), and a T at (200, 90).
    p({ kind: "build-road", from: { x: 10, z: 90 }, to: { x: 240, z: 90 } });
    p({ kind: "build-road", from: { x: 120, z: 10 }, to: { x: 120, z: 180 } });
    p({ kind: "build-road", from: { x: 200, z: 90 }, to: { x: 200, z: 180 } });
    const map = groundMap(store.state);
    let inside: string | undefined;
    let crossed = 0;
    for (let seed = 1; seed <= 4 && inside === undefined; seed++) {
      const people = [...Array(10).keys()].map((i) => ({ id: `p${i}`, start: { x: 20 + i * 22, z: 75 } }));
      const play = createPlay(store.state, { seed, people });
      for (let t = 0; t < PLAY_HZ * 150 && inside === undefined; t++) {
        play.step();
        for (const v of play.agents()) {
          if (map.at(Math.floor(v.x), Math.floor(v.z)) !== "road") continue;
          for (const j of [
            { x: 120, z: 90 },
            { x: 200, z: 90 },
          ]) {
            // Within the box where the roads meet (a road's half width either way).
            if (Math.abs(v.x - j.x) < 11 && Math.abs(v.z - j.z) < 11)
              inside = `seed ${seed}: ${v.build} at ${v.x.toFixed(1)},${v.z.toFixed(1)}`;
            else if (Math.abs(v.x - j.x) < 20 && Math.abs(v.z - j.z) < 20) crossed++;
          }
        }
      }
    }
    expect(inside).toBeUndefined();
    expect(crossed).toBeGreaterThan(0);
  });

  it("takes a stroll in a park now and then: a few seconds on the grass, clear of the trees, then on", () => {
    const store = new Store(townModelForTest as never) as unknown as {
      propose: (c: unknown, at: string) => { ok: boolean };
      state: TownState;
    };
    const p = (c: unknown) => store.propose(c, "2026-10-28T03:00:00Z");
    p({ kind: "found", width: 8, depth: 4 });
    p({ kind: "make-city" });
    p({ kind: "build-road", from: { x: 10, z: 40 }, to: { x: 240, z: 40 } });
    p({ kind: "build-road", from: { x: 120, z: 40 }, to: { x: 120, z: 120 } });
    const width = store.state.tiles?.width ?? 0;
    const depth = store.state.tiles?.depth ?? 0;
    // Everything south of the road's pavement a park.
    const park = [...Array(width * depth).keys()].filter((i) => Math.floor(i / width) * 4 >= 60);
    expect(p({ kind: "paint-tiles", tiles: park, zone: "park" }).ok).toBe(true);
    const map = groundMap(store.state);
    const trees = sceneryOf(store.state, []).filter((t) => t.kind !== "lamp");
    let lingered = 0;
    let onTree: string | undefined;
    for (let seed = 1; seed <= 4; seed++) {
      const people = [...Array(8).keys()].map((i) => ({ id: `p${i}`, start: { x: 20 + i * 28, z: 58 } }));
      const play = createPlay(store.state, { seed, people });
      const still = new Map<string, number>();
      for (let t = 0; t < PLAY_HZ * 150; t++) {
        play.step();
        for (const v of play.agents()) {
          if (v.mode !== "out" || v.z < 60) continue;
          const ground = map.at(Math.floor(v.x), Math.floor(v.z));
          if (ground !== "grass") continue;
          // Clear of a tree's canopy, not just its trunk.
          if (trees.some((tr) => Math.hypot(tr.x - v.x, tr.z - v.z) < 1.8)) onTree = `${v.build} at ${v.x},${v.z}`;
          const n = v.speed === 0 ? (still.get(v.build) ?? 0) + 1 : 0;
          still.set(v.build, n);
          if (n === PLAY_HZ * 3) lingered++;
        }
      }
    }
    expect(lingered).toBeGreaterThan(0);
    expect(onTree).toBeUndefined();
  });

  it("keeps errands, walks home and trips to a grand opening on the zebras too, never through a junction", () => {
    const store = new Store(townModelForTest as never) as unknown as {
      propose: (c: unknown, at: string) => { ok: boolean };
      state: TownState;
    };
    const p = (c: unknown) => store.propose(c, "2026-10-28T03:00:00Z");
    p({ kind: "found", width: 8, depth: 6 });
    p({ kind: "make-city" });
    p({ kind: "build-road", from: { x: 10, z: 90 }, to: { x: 240, z: 90 } });
    p({ kind: "build-road", from: { x: 120, z: 10 }, to: { x: 120, z: 180 } });
    p({ kind: "build-road", from: { x: 200, z: 90 }, to: { x: 200, z: 180 } });
    for (const [id, x, z] of [
      ["h1", 140, 60],
      ["h2", 60, 110],
      ["h3", 150, 110],
    ] as const) {
      p({ kind: "add-build", build: house(id) });
      expect(p({ kind: "place", build: id, x, z, turns: 0 }).ok).toBe(true);
    }
    const map = groundMap(store.state);
    let inside: string | undefined;
    for (let seed = 1; seed <= 3 && inside === undefined; seed++) {
      for (const [at, trigger] of [
        [9, "evening"],
        [20, "party"],
        [35, "evening"],
      ] as const) {
        const people = [...Array(10).keys()].map((i) => ({ id: `p${i}`, start: { x: 20 + i * 22, z: 75 } }));
        const play = createPlay(store.state, { seed, people });
        for (let t = 0; t < PLAY_HZ * at; t++) play.step();
        if (trigger === "evening") play.setEvening(true);
        else play.celebrate("h3");
        for (let t = 0; t < PLAY_HZ * 40 && inside === undefined; t++) {
          play.step();
          for (const v of play.agents()) {
            if (v.kind !== "person" || v.hidden || map.at(Math.floor(v.x), Math.floor(v.z)) !== "road") continue;
            for (const j of [
              { x: 120, z: 90 },
              { x: 200, z: 90 },
            ])
              if (Math.abs(v.x - j.x) < 11 && Math.abs(v.z - j.z) < 11)
                inside = `seed ${seed}, ${trigger} at ${at} s: ${v.build} at ${v.x.toFixed(1)},${v.z.toFixed(1)}`;
          }
        }
      }
    }
    expect(inside).toBeUndefined();
  });

  it("stops a person who is tapped, to wave", () => {
    const t = townOf(REDDIT, []);
    const play = createPlay(t, { seed: 1, people: [{ id: "p", start: { x: 40, z: 50 } }] });
    for (let i = 0; i < PLAY_HZ * 8; i++) play.step();
    play.drain();
    play.tap("p");
    expect(play.drain()).toEqual([{ type: "wave", build: "p" }]);
    for (let i = 0; i < PLAY_HZ; i++) play.step();
    expect(play.agent("p")?.speed ?? 1).toBeLessThan(0.2);
  });

  it("keeps a car on the road when the roads change while it is out (a smoke test: it passes with or without re-planning)", () => {
    const store = new Store(townModelForTest as never) as unknown as {
      propose: (c: unknown, at: string) => { ok: boolean; reason?: string };
      state: TownState;
    };
    const propose = (c: unknown) => store.propose(c, "2026-10-28T03:00:00Z");
    propose({ kind: "found", width: 8, depth: 6 });
    propose({ kind: "make-city" });
    propose({ kind: "build-road", from: { x: 10, z: 60 }, to: { x: 240, z: 60 } });
    propose({ kind: "build-road", from: { x: 120, z: 60 }, to: { x: 120, z: 180 } });
    propose({ kind: "add-build", build: car("c") });
    propose({ kind: "place", build: "c", x: 30, z: 60, turns: 0 });
    const play = createPlay(store.state, { seed: 3 });
    play.tap("c");
    for (let i = 0; i < PLAY_HZ * 6; i++) play.step();
    // A new crossing road, and the side road taken away, while the car is out.
    expect(propose({ kind: "build-road", from: { x: 200, z: 10 }, to: { x: 200, z: 180 } }).ok).toBe(true);
    const side = Object.values(store.state.roads?.edges ?? {}).find((e) => {
      const a = store.state.roads?.nodes[e.a];
      const b = store.state.roads?.nodes[e.b];
      return a !== undefined && b !== undefined && a.x === 120 && b.x === 120;
    });
    if (side !== undefined) propose({ kind: "remove-road", edge: side.id });
    play.setTown(store.state);
    const map = groundMap(store.state);
    let wrong: string | undefined;
    for (let i = 0; i < PLAY_HZ * 60 && wrong === undefined; i++) {
      play.step();
      const v = play.agent("c");
      const ground = v === undefined ? undefined : map.at(Math.floor(v.x), Math.floor(v.z));
      if (v !== undefined && v.mode === "out" && ground !== "road") wrong = `out on ${ground} at ${v.x},${v.z}`;
    }
    expect(wrong).toBeUndefined();
  });

  // Found by review, 28 Oct: each failed before its fix.
  describe("found by review", () => {
    const cityStore = () => {
      const store = new Store(townModelForTest as never) as unknown as {
        propose: (c: unknown, at: string) => { ok: boolean; reason?: string };
        state: TownState;
      };
      return { store, p: (c: unknown) => store.propose(c, "2026-10-28T03:00:00Z") };
    };

    it("sends a car home, not across the grass, when the road joining it to home is taken away", () => {
      // Over several seeds (the car must be on the far road when the joining road goes); every time
      // that happens, it must stay on road or pavement.
      let triggered = 0;
      for (let seed = 1; seed <= 12; seed++) {
        const { store, p } = cityStore();
        p({ kind: "found", width: 8, depth: 7 });
        p({ kind: "make-city" });
        p({ kind: "build-road", from: { x: 10, z: 60 }, to: { x: 240, z: 60 } });
        p({ kind: "build-road", from: { x: 10, z: 180 }, to: { x: 240, z: 180 } });
        p({ kind: "build-road", from: { x: 120, z: 60 }, to: { x: 120, z: 180 } });
        p({ kind: "add-build", build: car("c") });
        expect(p({ kind: "place", build: "c", x: 30, z: 172, turns: 0 }).ok).toBe(true);
        const play = createPlay(store.state, { seed });
        play.tap("c");
        let removed = false;
        let wrong: string | undefined;
        for (let i = 0; i < PLAY_HZ * 200 && wrong === undefined; i++) {
          play.step();
          const v = play.agent("c");
          if (v === undefined) throw new Error("gone");
          if (!removed && v.mode !== "home" && v.z < 70) {
            for (const e of Object.values(store.state.roads?.edges ?? {})) {
              const a = store.state.roads?.nodes[e.a];
              const b = store.state.roads?.nodes[e.b];
              if (a !== undefined && b !== undefined && Math.abs(a.x - 120) < 4 && Math.abs(b.x - 120) < 4)
                p({ kind: "remove-road", edge: e.id });
            }
            play.setTown(store.state);
            removed = true;
          }
          const g = groundMap(store.state).at(Math.floor(v.x), Math.floor(v.z));
          if (removed && g !== "road" && g !== "paving") wrong = `seed ${seed}: ${v.mode} on ${g} at ${v.x},${v.z}`;
        }
        if (removed) triggered++;
        expect(wrong).toBeUndefined();
      }
      expect(triggered).toBeGreaterThan(0);
    });

    it("keeps a boat off the land going round a corner of its lake", () => {
      const lake = townOf(["WWWW", "GGGW", "GGGW"], [[boat("b"), 6, 13, 0]]);
      const map = groundMap(lake);
      let dry = 0;
      for (let seed = 1; seed <= 15; seed++) {
        const play = createPlay(lake, { seed });
        play.tap("b");
        for (let t = 0; t < PLAY_HZ * 90; t++) {
          play.step();
          const v = play.agent("b");
          if (v !== undefined && map.at(Math.floor(v.x), Math.floor(v.z)) !== "water") dry++;
        }
      }
      expect(dry).toBe(0);
    });

    it("walks a person out of a front yard well back from the road", () => {
      const { store, p } = cityStore();
      p({ kind: "found", width: 6, depth: 4 });
      p({ kind: "make-city" });
      p({ kind: "build-road", from: { x: 10, z: 60 }, to: { x: 180, z: 60 } });
      p({ kind: "add-build", build: house("h") });
      expect(p({ kind: "place", build: "h", x: 80, z: 91, turns: 0 }).ok).toBe(true);
      const play = createPlay(store.state, { seed: 1, people: [{ id: "p", start: { x: 90, z: 98 } }] });
      for (let i = 0; i < PLAY_HZ * 60; i++) play.step();
      expect(play.agent("p")?.odometer ?? 0).toBeGreaterThan(30);
    });
  });

  it("chases a car tapped while it is out: it speeds, and the helicopter follows it", () => {
    const play = createPlay(town, { seed: 4 });
    play.tap("car-a");
    for (let i = 0; i < PLAY_HZ * 3; i++) play.step();
    play.drain();
    play.tap("car-a");
    // The helicopter takes off to give chase.
    expect(play.drain()).toEqual([
      { type: "took-off", build: "heli" },
      { type: "chase", build: "car-a", by: "heli" },
    ]);
    let closest = Number.POSITIVE_INFINITY;
    let fastest = 0;
    for (let i = 0; i < PLAY_HZ * 25; i++) {
      play.step();
      const car = play.agent("car-a");
      const heli = play.agent("heli");
      if (car === undefined || heli === undefined) throw new Error("gone");
      fastest = Math.max(fastest, car.speed);
      if (heli.airborne && i > PLAY_HZ * 10) closest = Math.min(closest, Math.hypot(car.x - heli.x, car.z - heli.z));
    }
    expect(fastest).toBeGreaterThan(9);
    expect(closest).toBeLessThan(20);
    // It all ends: the helicopter comes back down (it may go up again later on its own).
    play.drain();
    let landed = false;
    for (let i = 0; i < PLAY_HZ * 120 && !landed; i++) {
      play.step();
      landed = play.drain().some((e) => e.type === "landed" && e.build === "heli");
    }
    expect(landed).toBe(true);
  });

  it("pulls over for a chase coming up behind", () => {
    const road = townOf(
      ["RRRRRRRR"],
      [
        [car("ahead"), 60, 13, 0],
        [car("chased"), 20, 13, 0],
      ],
    );
    const play = createPlay(road, { seed: 2 });
    play.tap("ahead");
    play.tap("chased");
    for (let i = 0; i < PLAY_HZ; i++) play.step();
    play.tap("chased");
    expect(play.drain().some((e) => e.type === "chase")).toBe(true);
    let pulledOver = false;
    for (let i = 0; i < PLAY_HZ * 30 && !pulledOver; i++) {
      play.step();
      const a = play.agent("ahead");
      const c = play.agent("chased");
      if (a === undefined || c === undefined) throw new Error("gone");
      const fx = Math.sin(c.heading);
      const fz = Math.cos(c.heading);
      const d = Math.hypot(a.x - c.x, a.z - c.z);
      const inFront = d > 0 && ((a.x - c.x) * fx + (a.z - c.z) * fz) / d > 0.5;
      if (a.mode !== "home" && inFront && d < 30 && a.speed < 0.3) pulledOver = true;
    }
    expect(pulledOver).toBe(true);
  });

  describe("errands", () => {
    const withHouse = () => {
      const store = new Store(townModelForTest as never) as unknown as {
        propose: (c: unknown, at: string) => { ok: boolean; reason?: string };
        state: TownState;
      };
      const p = (c: unknown) => store.propose(c, "2026-10-28T03:00:00Z");
      p({ kind: "found", width: 8, depth: 4 });
      p({ kind: "make-city" });
      p({ kind: "build-road", from: { x: 10, z: 60 }, to: { x: 240, z: 60 } });
      p({ kind: "build-road", from: { x: 120, z: 60 }, to: { x: 120, z: 120 } });
      p({ kind: "add-build", build: house("h") });
      expect(p({ kind: "place", build: "h", x: 150, z: 80, turns: 0 }).ok).toBe(true);
      return { store, p };
    };

    it("sends people into buildings now and then, hidden while inside the lot, and out of the door again", () => {
      const { store } = withHouse();
      const lot = { x0: 150, z0: 80, x1: 170, z1: 94 };
      let went = 0;
      let cameOut = 0;
      let wrong: string | undefined;
      for (let seed = 1; seed <= 6; seed++) {
        const play = createPlay(store.state, {
          seed,
          people: [0, 1, 2].map((i) => ({ id: `p${i}`, start: { x: 40 + i * 60, z: 70 } })),
        });
        const wasInside = new Set<string>();
        for (let t = 0; t < PLAY_HZ * 180; t++) {
          play.step();
          for (const v of play.agents()) {
            if (v.hidden) {
              if (v.x < lot.x0 - 1 || v.x > lot.x1 + 1 || v.z < lot.z0 - 1 || v.z > lot.z1 + 1)
                wrong = `${v.build} hidden outside the lot at ${v.x},${v.z}`;
              if (!wasInside.has(v.build)) went++;
              wasInside.add(v.build);
            } else if (wasInside.delete(v.build)) {
              cameOut++;
              // Out of the door, not standing in the building.
              if (v.x > lot.x0 && v.x < lot.x1 && v.z > lot.z0 && v.z < lot.z1)
                wrong = `${v.build} came out inside the lot at ${v.x},${v.z}`;
            }
          }
        }
      }
      expect(wrong).toBeUndefined();
      expect(went).toBeGreaterThan(0);
      expect(cameOut).toBeGreaterThan(0);
    });

    it("brings whoever is inside a building out to wave when it is tapped", () => {
      const { store } = withHouse();
      let checked = 0;
      for (let seed = 1; seed <= 6; seed++) {
        const play = createPlay(store.state, {
          seed,
          people: [0, 1, 2].map((i) => ({ id: `p${i}`, start: { x: 40 + i * 60, z: 70 } })),
        });
        for (let t = 0; t < PLAY_HZ * 180; t++) {
          play.step();
          const inside = play.agents().filter((v) => v.hidden);
          if (inside.length === 0) continue;
          play.drain();
          play.tap("h");
          play.step();
          const waves = play
            .drain()
            .filter((e) => e.type === "wave")
            .map((e) => e.build);
          expect(waves.sort()).toEqual(inside.map((v) => v.build).sort());
          for (const v of inside) {
            const now = play.agent(v.build);
            expect(now?.hidden).toBe(false);
            expect(now?.speed).toBe(0);
          }
          checked++;
          break;
        }
      }
      expect(checked).toBeGreaterThan(0);
    });

    it("sends most people indoors and every vehicle home in the evening, and brings them out in the morning", () => {
      const { store, p } = withHouse();
      p({ kind: "add-build", build: car("c") });
      expect(p({ kind: "place", build: "c", x: 20, z: 57, turns: 0 }).ok).toBe(true);
      const people = [0, 1, 2, 3].map((i) => ({ id: `p${i}`, start: { x: 140 + i * 8, z: 76 } }));
      const play = createPlay(store.state, { seed: 3, people });
      for (let t = 0; t < PLAY_HZ * 30; t++) play.step();
      play.setEvening(true);
      for (let t = 0; t < PLAY_HZ * 120; t++) play.step();
      const indoors = () => play.agents().filter((v) => v.kind === "person" && v.hidden).length;
      expect(indoors()).toBeGreaterThanOrEqual(2);
      expect(play.agent("c")?.mode).toBe("home");
      // It stays home all evening...
      for (let t = 0; t < PLAY_HZ * 60; t++) play.step();
      expect(play.agent("c")?.mode).toBe("home");
      expect(indoors()).toBeGreaterThanOrEqual(2);
      // ...unless tapped.
      play.tap("c");
      expect(play.agent("c")?.mode).not.toBe("home");
      play.setEvening(false);
      for (let t = 0; t < PLAY_HZ * 20; t++) play.step();
      expect(indoors()).toBe(0);
    });

    it("lets nobody sleep in when morning comes while they are still walking home", () => {
      const { store } = withHouse();
      const people = [0, 1, 2, 3].map((i) => ({ id: `p${i}`, start: { x: 140 + i * 8, z: 76 } }));
      for (let seed = 1; seed <= 4; seed++) {
        const play = createPlay(store.state, { seed, people });
        for (let t = 0; t < PLAY_HZ * 30; t++) play.step();
        play.setEvening(true);
        for (let t = 0; t < PLAY_HZ * 2; t++) play.step();
        play.setEvening(false);
        // An ordinary visit lasts under half a minute; nobody stays in longer.
        const hiddenFor = new Map<string, number>();
        let longest = 0;
        for (let t = 0; t < PLAY_HZ * 240; t++) {
          play.step();
          for (const v of play.agents()) {
            const n = v.hidden ? (hiddenFor.get(v.build) ?? 0) + 1 : 0;
            hiddenFor.set(v.build, n);
            longest = Math.max(longest, n);
          }
        }
        expect(longest).toBeLessThan(PLAY_HZ * 30);
      }
    });

    it("has cars call at buildings: stopped outside a while, then on", () => {
      const { store, p } = withHouse();
      p({ kind: "add-build", build: car("c") });
      expect(p({ kind: "place", build: "c", x: 20, z: 57, turns: 0 }).ok).toBe(true);
      let stoppedOutside = 0;
      for (let seed = 1; seed <= 8; seed++) {
        const play = createPlay(store.state, { seed });
        for (let t = 0; t < PLAY_HZ * 150; t++) {
          play.step();
          const v = play.agent("c");
          if (v !== undefined && v.mode === "out" && v.speed < 0.05 && Math.hypot(v.x - 160, v.z - 87) < 40)
            stoppedOutside++;
        }
      }
      // Stopped outside for some seconds over the runs (a call lasts six to fourteen).
      expect(stoppedOutside).toBeGreaterThan(PLAY_HZ * 4);
    });

    describe("grand openings (review regressions)", () => {
      const lot = { x0: 150, z0: 80, x1: 170, z1: 94 };
      /** Where each cheer happened: the person's ground, and how far from the lot. */
      const cheers = (play: ReturnType<typeof createPlay>, map: ReturnType<typeof groundMap>) => {
        const out: { build: string; ground: string | undefined; gap: number; x: number; z: number }[] = [];
        for (const e of play.drain()) {
          if (e.type !== "cheer") continue;
          const v = play.agent(e.build);
          if (v === undefined) continue;
          const gap = Math.max(lot.x0 - v.x, v.x - lot.x1, lot.z0 - v.z, v.z - lot.z1, 0);
          out.push({ build: e.build, ground: map.at(Math.floor(v.x), Math.floor(v.z)), gap, x: v.x, z: v.z });
        }
        return out;
      };

      it("keeps the crowd at the lot, on open ground, when the town changes mid-party", () => {
        const { store } = withHouse();
        const map = groundMap(store.state);
        const people = [0, 1, 2, 3, 4, 5].map((i) => ({ id: `p${i}`, start: { x: 20 + i * 36, z: 70 } }));
        const all: { build: string; ground: string | undefined; gap: number; x: number; z: number }[] = [];
        for (let seed = 1; seed <= 3; seed++) {
          const play = createPlay(store.state, { seed, people });
          for (let t = 0; t < PLAY_HZ * 20; t++) play.step();
          play.drain();
          play.celebrate("h");
          for (let t = 0; t < PLAY_HZ * 2; t++) play.step();
          play.setTown(store.state);
          for (let t = 0; t < PLAY_HZ * 60; t++) {
            play.step();
            if (t === PLAY_HZ * 30) play.setTown(store.state);
            all.push(...cheers(play, map));
          }
        }
        expect(all.length).toBeGreaterThan(0);
        expect(all.filter((c) => c.ground !== "grass" || c.gap > 4)).toEqual([]);
      });

      it("sends people to it along the pavements, crossing roads only where they meet", () => {
        const { store } = withHouse();
        const map = groundMap(store.state);
        const nodes = Object.values(store.state.roads?.nodes ?? {});
        const people = [...Array(12).keys()].map((i) => ({
          id: `p${i}`,
          start: { x: 15 + i * 19, z: i % 2 ? 40 : 76 },
        }));
        let wrong: string | undefined;
        for (let seed = 1; seed <= 12 && wrong === undefined; seed++) {
          const play = createPlay(store.state, { seed, people });
          // The party starts at a different moment each run, catching people mid-stride.
          for (let t = 0; t < PLAY_HZ * (5 + seed * 3); t++) play.step();
          play.celebrate("h");
          for (let t = 0; t < PLAY_HZ * 40 && wrong === undefined; t++) {
            play.step();
            for (const v of play.agents()) {
              if (v.mode !== "out" || map.at(Math.floor(v.x), Math.floor(v.z)) !== "road") continue;
              if (!nodes.some((n) => Math.hypot(n.x - v.x, n.z - v.z) < 24))
                wrong = `seed ${seed}: ${v.build} in the road at ${v.x.toFixed(1)},${v.z.toFixed(1)}`;
            }
          }
        }
        expect(wrong).toBeUndefined();
      });

      it("finds room for a big crowd round the lot: one to a spot, never on the pavement, never through the building", () => {
        const { store } = withHouse();
        const people = [...Array(30).keys()].map((i) => ({ id: `p${i}`, start: { x: 20 + (i % 10) * 22, z: 70 } }));
        const map = groundMap(store.state);
        const play = createPlay(store.state, { seed: 1, people });
        for (let t = 0; t < PLAY_HZ * 10; t++) play.step();
        play.celebrate("h");
        let closest = Number.POSITIVE_INFINITY;
        let offGrass = 0;
        let onLamp = 0;
        const lamps = sceneryOf(store.state, [
          { x: lot.x0, z: lot.z0, width: lot.x1 - lot.x0, depth: lot.z1 - lot.z0 },
        ]).filter((t) => t.kind === "lamp");
        let through: string | undefined;
        const cheered = new Set<string>();
        for (let t = 0; t < PLAY_HZ * 110; t++) {
          play.step();
          // Walking up to a door for an ordinary errand reaches a stud into the lot, no further.
          for (const v of play.agents())
            if (!v.hidden && v.x > lot.x0 + 2 && v.x < lot.x1 - 2 && v.z > lot.z0 + 2 && v.z < lot.z1 - 2)
              through = `${v.build} at ${v.x.toFixed(1)},${v.z.toFixed(1)}`;
          const now = cheers(play, map);
          for (const c of now) cheered.add(c.build);
          // Those who came to watch, standing still by the lot.
          const near = play
            .agents()
            .filter(
              (v) =>
                cheered.has(v.build) &&
                v.speed === 0 &&
                !v.hidden &&
                v.x > lot.x0 - 8 &&
                v.x < lot.x1 + 8 &&
                v.z > lot.z0 - 8 &&
                v.z < lot.z1 + 8,
            );
          for (const [i, v] of near.entries())
            for (const w of near.slice(i + 1)) closest = Math.min(closest, Math.hypot(v.x - w.x, v.z - w.z));
          offGrass += now.filter((c) => c.ground !== "grass").length;
          onLamp += now.filter((c) => lamps.some((l) => Math.hypot(l.x - c.x, l.z - c.z) < 1.5)).length;
        }
        expect(closest).toBeGreaterThan(1.5);
        expect(offGrass).toBe(0);
        expect(onLamp).toBe(0);
        expect(through).toBeUndefined();
      });

      it("never stands a watcher on a street lamp", () => {
        // A house set back so a lamp stands on the verge right in front of it.
        const store = new Store(townModelForTest as never) as unknown as {
          propose: (c: unknown, at: string) => { ok: boolean };
          state: TownState;
        };
        const p = (c: unknown) => store.propose(c, "2026-10-28T03:00:00Z");
        p({ kind: "found", width: 8, depth: 4 });
        p({ kind: "make-city" });
        p({ kind: "build-road", from: { x: 10, z: 60 }, to: { x: 240, z: 60 } });
        p({ kind: "build-road", from: { x: 120, z: 60 }, to: { x: 120, z: 120 } });
        p({ kind: "add-build", build: house("h") });
        expect(p({ kind: "place", build: "h", x: 137, z: 79, turns: 0 }).ok).toBe(true);
        const lamps = sceneryOf(store.state, [{ x: 137, z: 79, width: 20, depth: 14 }]).filter(
          (t) => t.kind === "lamp",
        );
        // The case under test: a lamp just in front of the lot.
        expect(lamps.some((l) => l.x > 137 && l.x < 157 && l.z > 74 && l.z < 79)).toBe(true);
        const people = [...Array(20).keys()].map((i) => ({ id: `p${i}`, start: { x: 20 + (i % 10) * 22, z: 70 } }));
        const play = createPlay(store.state, { seed: 2, people });
        for (let t = 0; t < PLAY_HZ * 10; t++) play.step();
        play.celebrate("h");
        let onLamp = 0;
        let cheered = 0;
        for (let t = 0; t < PLAY_HZ * 110; t++) {
          play.step();
          for (const e of play.drain()) {
            const v = e.type === "cheer" ? play.agent(e.build) : undefined;
            if (v === undefined) continue;
            cheered++;
            if (lamps.some((l) => Math.hypot(l.x - v.x, l.z - v.z) < 1.5)) onLamp++;
          }
        }
        expect(cheered).toBeGreaterThan(0);
        expect(onLamp).toBe(0);
      });

      it("changes nothing for walkers when the party's build is not in town", () => {
        const { store } = withHouse();
        const people = [0, 1, 2, 3].map((i) => ({ id: `p${i}`, start: { x: 20 + i * 50, z: 70 } }));
        const run = (party: boolean) => {
          const play = createPlay(store.state, { seed: 4, people });
          for (let t = 0; t < PLAY_HZ * 5; t++) play.step();
          if (party) play.celebrate("not-in-town");
          for (let t = 0; t < PLAY_HZ * 90; t++) play.step();
          return play.agents();
        };
        expect(run(true)).toEqual(run(false));
      });
    });

    it("draws a crowd to a grand opening: people stand just outside, spread out and facing it, cheering, then go on", () => {
      const { store } = withHouse();
      const lot = { x0: 150, z0: 80, x1: 170, z1: 94 };
      const people = [0, 1, 2, 3, 4, 5].map((i) => ({ id: `p${i}`, start: { x: 20 + i * 36, z: 70 } }));
      // Standing still just outside the lot (within 3 studs of it, not on it), visible. (Whether
      // they came to watch, not just stepped out of the door, is told by their cheering.)
      const near = (v: AgentView) =>
        !v.hidden &&
        v.mode === "out" &&
        v.speed === 0 &&
        v.x > lot.x0 - 3 &&
        v.x < lot.x1 + 3 &&
        v.z > lot.z0 - 3 &&
        v.z < lot.z1 + 3 &&
        !(v.x > lot.x0 && v.x < lot.x1 && v.z > lot.z0 && v.z < lot.z1);
      for (let seed = 1; seed <= 3; seed++) {
        const play = createPlay(store.state, { seed, people });
        for (let t = 0; t < PLAY_HZ * 20; t++) play.step();
        play.drain();
        play.celebrate("h");
        let crowd = 0;
        let facing = true;
        let closest = Number.POSITIVE_INFINITY;
        const cheered = new Set<string>();
        const watching = (v: AgentView) => near(v) && cheered.has(v.build);
        // The party lasts two minutes; looked at up to a moment before, when they turn to go.
        for (let t = 0; t < PLAY_HZ * 119; t++) {
          play.step();
          for (const e of play.drain()) if (e.type === "cheer") cheered.add(e.build);
          const now = play.agents().filter(watching);
          crowd = Math.max(crowd, now.length);
          for (const [i, v] of now.entries())
            for (const w of now.slice(i + 1)) closest = Math.min(closest, Math.hypot(v.x - w.x, v.z - w.z));
          for (const v of now) {
            const to = Math.atan2(160 - v.x, 87 - v.z);
            if (Math.abs(Math.atan2(Math.sin(v.heading - to), Math.cos(v.heading - to))) > 0.3) facing = false;
          }
        }
        expect(crowd).toBeGreaterThanOrEqual(3);
        expect(facing).toBe(true);
        // Spread out, not standing in each other.
        expect(closest).toBeGreaterThan(1.5);
        expect(cheered.size).toBeGreaterThan(0);
        // The party over, they walk on (a late arrival stays a few seconds).
        for (let t = 0; t < PLAY_HZ * 21; t++) play.step();
        expect(play.agents().filter(watching)).toHaveLength(0);
      }
    });

    describe("smoke and the fire engine", () => {
      const engine = (): TownBuild => ({ ...car("f"), name: "Fire Engine" });
      const withEngine = () => {
        const w = withHouse();
        w.p({ kind: "add-build", build: engine() });
        expect(w.p({ kind: "place", build: "f", x: 20, z: 57, turns: 0 }).ok).toBe(true);
        return w;
      };
      const lot = { x: 160, z: 87 };

      it("calls the fire engine out to smoke: it hurries there by road, stays till it is out, and goes home", () => {
        const { store } = withEngine();
        const map = groundMap(store.state);
        for (let seed = 1; seed <= 4; seed++) {
          const play = createPlay(store.state, { seed });
          play.alarm("h");
          expect(play.drain()).toContainEqual({ type: "smoke", build: "h", engine: "f" });
          let fastest = 0;
          let offRoad: string | undefined;
          let out = false;
          let home = false;
          for (let t = 0; t < PLAY_HZ * 180 && !home; t++) {
            play.step();
            const v = play.agent("f");
            if (v === undefined) throw new Error("gone");
            fastest = Math.max(fastest, v.speed);
            if (v.mode !== "home" && map.at(Math.floor(v.x), Math.floor(v.z)) !== "road")
              offRoad = `${v.x.toFixed(1)},${v.z.toFixed(1)}`;
            for (const e of play.drain()) {
              if (e.type === "fire-out") {
                expect(e).toEqual({ type: "fire-out", build: "h", engine: "f" });
                // Put out by the engine, standing outside the building.
                expect(Math.hypot(v.x - lot.x, v.z - lot.z)).toBeLessThan(40);
                out = true;
              }
              if (e.type === "home" && e.build === "f") home = true;
            }
            if (!out) expect(play.incident()?.build).toBe("h");
          }
          expect(offRoad).toBeUndefined();
          // Faster than everyday driving (8 studs a second at the quickest pace).
          expect(fastest).toBeGreaterThan(8 * 1.15 + 0.1);
          expect(out).toBe(true);
          expect(home).toBe(true);
          expect(play.incident()).toBeUndefined();
        }
      });

      it("has traffic pull over for the fire engine", () => {
        const road = townOf(
          ["RRRRRRRR"],
          [
            [car("ahead"), 60, 13, 0],
            [{ ...car("f"), name: "Fire Engine" }, 20, 13, 0],
            [house("h"), 200, 40, 0],
          ],
        );
        const play = createPlay(road, { seed: 2 });
        play.tap("ahead");
        for (let i = 0; i < PLAY_HZ; i++) play.step();
        play.alarm("h");
        let pulledOver = false;
        for (let i = 0; i < PLAY_HZ * 30 && !pulledOver; i++) {
          play.step();
          const a = play.agent("ahead");
          const c = play.agent("f");
          if (a === undefined || c === undefined) throw new Error("gone");
          const d = Math.hypot(a.x - c.x, a.z - c.z);
          const inFront = d > 0 && ((a.x - c.x) * Math.sin(c.heading) + (a.z - c.z) * Math.cos(c.heading)) / d > 0.5;
          if (a.mode !== "home" && inFront && d < 30 && a.speed < 0.3) pulledOver = true;
        }
        expect(pulledOver).toBe(true);
      });

      it("draws a few people to watch, without cheering, who drift off once it is out; with no engine it goes out by itself", () => {
        const { store } = withHouse();
        let watched = 0;
        for (let seed = 1; seed <= 6; seed++) {
          const play = createPlay(store.state, {
            seed,
            people: [0, 1, 2, 3, 4, 5].map((i) => ({ id: `p${i}`, start: { x: 30 + i * 35, z: 70 } })),
          });
          for (let t = 0; t < PLAY_HZ * 25; t++) play.step();
          play.drain();
          play.alarm("h");
          expect(play.drain()).toContainEqual({ type: "smoke", build: "h" });
          let out = -1;
          for (let t = 0; t < PLAY_HZ * 60; t++) {
            play.step();
            const events = play.drain();
            expect(events.filter((e) => e.type === "cheer")).toEqual([]);
            if (events.some((e) => e.type === "fire-out")) out = t;
            const still = play
              .agents()
              .filter((v) => v.kind === "person" && v.speed === 0 && Math.hypot(v.x - lot.x, v.z - lot.z) < 30);
            if (out < 0 && still.length > 0) watched++;
          }
          // Nobody to put it out: gone by itself after about forty seconds.
          expect(out).toBeGreaterThan(PLAY_HZ * 35);
          expect(play.incident()).toBeUndefined();
          // A few seconds after, the watchers have walked on.
          for (let t = 0; t < PLAY_HZ * 6; t++) play.step();
          expect(
            play
              .agents()
              .filter(
                (v) => v.kind === "person" && v.speed === 0 && Math.hypot(v.x - lot.x, v.z - lot.z) < 30 && !v.hidden,
              ),
          ).toHaveLength(0);
        }
        expect(watched).toBeGreaterThan(0);
      });

      it("puts the fire out when the engine at it is called away, sent home or taken out of town (found by review)", () => {
        const { store } = withEngine();
        const without = {
          ...store.state,
          placements: Object.fromEntries(Object.entries(store.state.placements).filter(([, p]) => p.build !== "f")),
        };
        const interruptions: [string, (play: ReturnType<typeof createPlay>) => void][] = [
          ["the town changes", (play) => play.setTown(store.state)],
          ["everyone is sent home", (play) => play.sendHome()],
          ["the engine is driven", (play) => play.drive("f")],
          ["the engine leaves town", (play) => play.setTown(without)],
        ];
        for (const [what, interrupt] of interruptions) {
          const play = createPlay(store.state, { seed: 1 });
          play.alarm("h");
          for (let t = 0; t < PLAY_HZ * 120 && play.incident()?.arrived !== true; t++) play.step();
          expect(play.incident()?.arrived, what).toBe(true);
          play.drain();
          interrupt(play);
          let out = false;
          for (let t = 0; t < PLAY_HZ * 5 && !out; t++) {
            play.step();
            out = play.drain().some((e) => e.type === "fire-out");
          }
          expect(out, what).toBe(true);
          expect(play.incident(), what).toBeUndefined();
        }
      });

      it("starts smoke now and then by itself, only in a town with a fire engine, never in the evening", () => {
        const runs = (state: TownState, evening = false) => {
          let smokes = 0;
          for (let seed = 1; seed <= 3; seed++) {
            const play = createPlay(state, { seed });
            play.setEvening(evening);
            for (let t = 0; t < PLAY_HZ * 60 * 8; t++) {
              play.step();
              smokes += play.drain().filter((e) => e.type === "smoke").length;
            }
          }
          return smokes;
        };
        expect(runs(withEngine().store.state)).toBeGreaterThan(0);
        expect(runs(withEngine().store.state, true)).toBe(0);
        const plain = withHouse();
        plain.p({ kind: "add-build", build: car("c") });
        plain.p({ kind: "place", build: "c", x: 20, z: 57, turns: 0 });
        expect(runs(plain.store.state)).toBe(0);
      });
    });
  });

  describe("driving by hand", () => {
    it("leaves a car where the player stops driving it, and it carries on from there along the road", () => {
      const town = townOf(REDDIT, [[car("c"), ...onPlate(0, 2, 15, 6), 0]]);
      const play = createPlay(town, { seed: 4 });
      const home = play.agent("c");
      play.drive("c");
      play.input({ throttle: 1, steer: 0, climb: 0 });
      for (let t = 0; t < PLAY_HZ * 3; t++) play.step();
      play.input({ throttle: -1, steer: 0, climb: 0 });
      for (let t = 0; t < PLAY_HZ * 2 && Math.abs(play.agent("c")?.speed ?? 0) > 0.05; t++) play.step();
      const left = play.agent("c");
      expect(Math.hypot((left?.x ?? 0) - (home?.x ?? 0), (left?.z ?? 0) - (home?.z ?? 0))).toBeGreaterThan(10);
      play.drive(undefined);
      play.drain();
      // It waits where it was left a moment, then sets off from there (not from home).
      play.step();
      expect(play.agent("c")).toMatchObject({ mode: "left", x: left?.x, z: left?.z });
      let off: AgentView | undefined;
      for (let t = 0; t < PLAY_HZ * 10 && off === undefined; t++) {
        play.step();
        if (play.drain().some((e) => e.type === "set-off")) off = play.agent("c");
      }
      expect(off).toBeDefined();
      expect(Math.hypot((off?.x ?? 0) - (left?.x ?? 0), (off?.z ?? 0) - (left?.z ?? 0))).toBeLessThan(1);
    });

    it("stays put where it was left off the road, until driven or tapped", () => {
      const town = townOf(REDDIT, [[car("c"), ...onPlate(0, 2, 15, 6), 0]]);
      const play = createPlay(town, { seed: 4 });
      play.drive("c");
      // Up off the road onto the grass north of it, well clear of the road.
      const grassy = () => {
        const v = play.agent("c");
        return plateKindAt(town, v?.x ?? 0, v?.z ?? 0) === "grass" && (v?.z ?? 99) < 50;
      };
      for (let t = 0; t < PLAY_HZ * 20 && !grassy(); t++) {
        const v = play.agent("c");
        const want = Math.atan2(20 - (v?.x ?? 0), 36 - (v?.z ?? 0));
        const off = Math.atan2(Math.sin(want - (v?.heading ?? 0)), Math.cos(want - (v?.heading ?? 0)));
        play.input({ throttle: 0.5, steer: Math.max(-1, Math.min(1, -off * 3)), climb: 0 });
        play.step();
      }
      play.input({ throttle: -1, steer: 0, climb: 0 });
      for (let t = 0; t < PLAY_HZ * 2; t++) play.step();
      const left = play.agent("c");
      expect(plateKindAt(town, left?.x ?? 0, left?.z ?? 0)).toBe("grass");
      play.drive(undefined);
      for (let t = 0; t < PLAY_HZ * 30; t++) play.step();
      expect(play.agent("c")).toMatchObject({ mode: "left", x: left?.x, z: left?.z });
    });

    const cityStore = () => {
      const store = new Store(townModelForTest as never) as unknown as {
        propose: (c: unknown, at: string) => { ok: boolean; reason?: string };
        state: TownState;
      };
      return { store, p: (c: unknown) => store.propose(c, "2026-10-28T03:00:00Z") };
    };
    /** A road across with a park south of it, and a car on the road. */
    const parkTown = () => {
      const { store, p } = cityStore();
      p({ kind: "found", width: 8, depth: 4 });
      p({ kind: "make-city" });
      p({ kind: "build-road", from: { x: 10, z: 40 }, to: { x: 240, z: 40 } });
      const width = store.state.tiles?.width ?? 0;
      const depth = store.state.tiles?.depth ?? 0;
      const park = [...Array(width * depth).keys()].filter((i) => Math.floor(i / width) * 4 >= 60);
      expect(p({ kind: "paint-tiles", tiles: park, zone: "park" }).ok).toBe(true);
      p({ kind: "add-build", build: car("c") });
      expect(p({ kind: "place", build: "c", x: 100, z: 37, turns: 0 }).ok).toBe(true);
      return store.state;
    };
    /** Steers the driven car at a point, full throttle unless told otherwise. */
    const aim = (play: ReturnType<typeof createPlay>, at: { x: number; z: number }, throttle = 1) => {
      const v = play.agent("c");
      if (v === undefined) throw new Error("gone");
      const want = Math.atan2(at.x - v.x, at.z - v.z);
      const off = Math.atan2(Math.sin(want - v.heading), Math.cos(want - v.heading));
      play.input({ throttle, steer: Math.max(-1, Math.min(1, -off * 3)), climb: 0 });
    };

    it("pulls away and gains speed over a few seconds, and brakes much harder than it coasts, skidding", () => {
      const town = townOf(REDDIT, [[car("c"), ...onPlate(0, 2, 15, 6), 0]]);
      const speedAfter = (seconds: number, then: number, tail: number) => {
        const play = createPlay(town, { seed: 1 });
        play.drive("c");
        play.input({ throttle: 1, steer: 0, climb: 0 });
        const speeds: number[] = [];
        for (let t = 0; t < PLAY_HZ * seconds; t++) {
          play.step();
          speeds.push(play.agent("c")?.speed ?? 0);
        }
        play.input({ throttle: then, steer: 0, climb: 0 });
        let skid = false;
        for (let t = 0; t < PLAY_HZ * tail; t++) {
          play.step();
          skid ||= play.agent("c")?.skid ?? false;
        }
        return { speeds, after: play.agent("c")?.speed ?? 0, skid };
      };
      const { speeds } = speedAfter(4, 1, 0);
      // Quicker at first than near the top, and still gaining at 1 s.
      expect(speeds[PLAY_HZ / 2 - 1]).toBeLessThan(speeds[PLAY_HZ * 4 - 1] ?? 0);
      expect(speeds[PLAY_HZ / 2 - 1]).toBeLessThan(0.5 * (speeds[PLAY_HZ * 4 - 1] ?? 0));
      expect((speeds[PLAY_HZ] ?? 0) - (speeds[PLAY_HZ / 2] ?? 0)).toBeGreaterThan(
        (speeds[PLAY_HZ * 4 - 1] ?? 0) - (speeds[PLAY_HZ * 3.5] ?? 0),
      );
      // Braking stops it within about a car's length and a half; letting go, it is still rolling.
      const braked = speedAfter(3, -1, 1.4);
      const coasted = speedAfter(3, 0, 1.4);
      expect(braked.after).toBeLessThanOrEqual(0.5);
      expect(braked.skid).toBe(true);
      expect(coasted.after).toBeGreaterThan(3);
      expect(coasted.skid).toBe(false);
    });

    it("knocks over a tree it hits at speed, keeps going slower, and the tree stands again later", () => {
      const town = parkTown();
      const trees = sceneryOf(town, [{ x: 100, z: 37, width: 15, depth: 6 }]).filter((t) => t.kind.startsWith("tree"));
      const play = createPlay(town, { seed: 1 });
      play.drive("c");
      const home = play.agent("c");
      const tree = [...trees].sort(
        (p, q) =>
          Math.hypot(p.x - (home?.x ?? 0), p.z - (home?.z ?? 0)) -
          Math.hypot(q.x - (home?.x ?? 0), q.z - (home?.z ?? 0)),
      )[0];
      if (tree === undefined) throw new Error("no tree");
      let hit: number | undefined;
      let before = 0;
      for (let t = 0; t < PLAY_HZ * 20 && hit === undefined; t++) {
        aim(play, tree);
        before = play.agent("c")?.speed ?? 0;
        play.step();
        if (play.drain().some((e) => e.type === "knock" && e.what !== "person")) hit = t;
      }
      expect(hit).toBeDefined();
      const down = play.knocked()[0];
      if (down === undefined) throw new Error("nothing down");
      expect(play.agent("c")?.speed ?? 0).toBeGreaterThan(0);
      expect(play.agent("c")?.speed ?? 0).toBeLessThan(before);
      for (let t = 0; t < PLAY_HZ * 16; t++) {
        play.input({ throttle: 0, steer: 0, climb: 0 });
        play.step();
      }
      expect(play.knocked().filter((k) => k.x === down.x && k.z === down.z)).toEqual([]);
    });

    it("stops at a tree it creeps into, without knocking it over", () => {
      const town = parkTown();
      const trees = sceneryOf(town, [{ x: 100, z: 37, width: 15, depth: 6 }]).filter((t) => t.kind.startsWith("tree"));
      const play = createPlay(town, { seed: 1 });
      play.drive("c");
      const tree = [...trees].sort((p, q) => Math.hypot(p.x - 107, p.z - 40) - Math.hypot(q.x - 107, q.z - 40))[0];
      if (tree === undefined) throw new Error("no tree");
      const knocks: string[] = [];
      for (let t = 0; t < PLAY_HZ * 60; t++) {
        aim(play, tree, 0.1);
        play.step();
        for (const e of play.drain()) if (e.type === "knock") knocks.push(e.what);
      }
      expect(knocks).toEqual([]);
      const v = play.agent("c");
      // Up against it, not through it.
      expect(Math.hypot((v?.x ?? 0) - tree.x, (v?.z ?? 0) - tree.z)).toBeGreaterThan(1);
      expect(Math.hypot((v?.x ?? 0) - tree.x, (v?.z ?? 0) - tree.z)).toBeLessThan(10);
    });

    it("knocks a person aside, who lies in pieces a few seconds, builds themselves again and walks on", () => {
      const town = parkTown();
      const play = createPlay(town, { seed: 2, people: [{ id: "p", start: { x: 150, z: 52 } }] });
      for (let t = 0; t < PLAY_HZ * 6; t++) play.step();
      play.drive("c");
      play.drain();
      let hit: AgentView | undefined;
      for (let t = 0; t < PLAY_HZ * 30 && hit === undefined; t++) {
        const p = play.agent("p");
        if (p === undefined) throw new Error("gone");
        aim(play, p);
        play.step();
        const e = play.drain().find((x) => x.type === "knock");
        if (e !== undefined) {
          expect(e).toMatchObject({ what: "person", who: "p" });
          hit = p;
        }
      }
      if (hit === undefined) throw new Error("never hit");
      play.input({ throttle: -1, steer: 0, climb: 0 });
      for (let t = 0; t < PLAY_HZ; t++) play.step();
      const down = play.agent("p");
      expect(down?.knocked).toBeDefined();
      expect(down?.speed).toBe(0);
      // Sent a couple of studs or more.
      expect(Math.hypot((down?.x ?? 0) - hit.x, (down?.z ?? 0) - hit.z)).toBeGreaterThan(1.5);
      play.input({ throttle: 0, steer: 0, climb: 0 });
      for (let t = 0; t < PLAY_HZ * 4; t++) play.step();
      expect(play.agent("p")?.knocked).toBeUndefined();
      let walked = 0;
      for (let t = 0; t < PLAY_HZ * 5; t++) {
        play.step();
        walked = Math.max(walked, play.agent("p")?.speed ?? 0);
      }
      expect(walked).toBeGreaterThan(0.5);
    });

    it("knocks Brickleton Island lamp-deco and palm items with their real scenery kind (never default black lamp)", () => {
      const base = new Store(townModelForTest);
      for (const cmd of brickletonIslandCommands(createBrickletonIsland())) base.propose(cmd, "2026-12-10T15:00:00Z");
      const allBrickleton = brickletonIslandScenery(base.state, []);

      const brickletonTownNear = (target: { x: number; z: number }): TownState => {
        const store = new Store(townModelForTest);
        for (const cmd of brickletonIslandCommands(createBrickletonIsland()))
          store.propose(cmd, "2026-12-10T15:00:00Z");
        store.propose({ kind: "add-build", build: car("c") }, "2026-12-10T15:00:00Z");
        // Place the car ~24 studs away on a road so it has room to accelerate into the scenery.
        const turns: Turns = 1;
        const spot = nearestFit(store.state, "c", turns, Math.floor(target.x), Math.floor(target.z) - 24);
        if (spot === undefined) throw new Error(`no valid spot near (${target.x},${target.z})`);
        const placed = store.propose(
          { kind: "place", build: "c", x: spot.x, z: spot.z, turns },
          "2026-12-10T15:00:00Z",
        );
        if (!placed.ok) throw new Error(placed.reason);
        return store.state;
      };

      // Pick a lamp-deco and a palm on the main Miami Beach side (clear inland approach, away from water).
      const lampDeco = allBrickleton.find(
        (s) => s.kind === "lamp-deco" && s.x > 450 && s.x < 600 && s.z > 150 && s.z < 350,
      );
      const palm = allBrickleton.find((s) => s.kind === "palm" && s.x > 430 && s.x < 580 && s.z > 150 && s.z < 350);
      if (lampDeco === undefined || palm === undefined)
        throw new Error("expected Brickleton Island lamp-deco and palm");

      // Drive into the white Art Deco street lamp.
      const lampPlay = createPlay(brickletonTownNear(lampDeco), {
        seed: 1,
        driveSide: "right",
        scenery: brickletonIslandScenery,
      });
      lampPlay.drive("c");
      const lampEvents: string[] = [];
      for (let t = 0; t < PLAY_HZ * 15 && !lampEvents.includes("lamp-deco"); t++) {
        aim(lampPlay, lampDeco);
        lampPlay.step();
        for (const e of lampPlay.drain()) if (e.type === "knock") lampEvents.push(e.what);
      }
      expect(lampEvents).toContain("lamp-deco");
      expect(lampEvents).not.toContain("lamp");
      const downLamp = lampPlay.knocked().find((k) => k.x === lampDeco.x && k.z === lampDeco.z);
      expect(downLamp).toMatchObject({ kind: "lamp-deco", x: lampDeco.x, z: lampDeco.z, turns: lampDeco.turns });
      // Stands back up once rebuilt.
      for (let t = 0; t < PLAY_HZ * 16; t++) {
        lampPlay.input({ throttle: 0, steer: 0, climb: 0 });
        lampPlay.step();
      }
      expect(lampPlay.knocked().filter((k) => k.x === lampDeco.x && k.z === lampDeco.z)).toEqual([]);

      // Drive into a Brickleton Island palm tree.
      const palmPlay = createPlay(brickletonTownNear(palm), {
        seed: 2,
        driveSide: "right",
        scenery: brickletonIslandScenery,
      });
      palmPlay.drive("c");
      const palmEvents: string[] = [];
      for (let t = 0; t < PLAY_HZ * 15 && !palmEvents.includes("palm"); t++) {
        aim(palmPlay, palm);
        palmPlay.step();
        for (const e of palmPlay.drain()) if (e.type === "knock") palmEvents.push(e.what);
      }
      expect(palmEvents).toContain("palm");
      expect(palmEvents).not.toContain("lamp");
      const downPalm = palmPlay.knocked().find((k) => k.x === palm.x && k.z === palm.z);
      expect(downPalm).toMatchObject({ kind: "palm", x: palm.x, z: palm.z, turns: palm.turns });
    });

    it("knocks every Brickleton Island scenery kind and reports its exact kind for brick bursts", () => {
      const kinds: BrickletonSceneryKind[] = [
        "lamp-deco",
        "palm",
        "palm-tall",
        "umbrella",
        "umbrella-teal",
        "lifeguard",
      ];
      const strip = townOf(["GGGGGG", "GGGGGG", "GGGGGG"], [[car("c"), ...onPlate(1, 1, 15, 6), 0]]);

      for (const kind of kinds) {
        const target = { kind, x: 96, z: 48, turns: 1 as const };
        const play = createPlay(strip, { seed: 3, scenery: () => [target] });
        play.drive("c");
        let before = 0;
        let knockedKind: string | undefined;
        for (let t = 0; t < PLAY_HZ * 10 && knockedKind === undefined; t++) {
          aim(play, target);
          before = play.agent("c")?.speed ?? 0;
          play.step();
          const ev = play.drain().find((e) => e.type === "knock");
          if (ev !== undefined && ev.type === "knock") knockedKind = ev.what;
        }
        expect(knockedKind, kind).toBe(kind);
        expect(play.knocked(), kind).toEqual([expect.objectContaining(target)]);
        expect(play.agent("c")?.speed ?? 0, kind).toBeGreaterThan(0);
        expect(play.agent("c")?.speed ?? 0, kind).toBeLessThan(before);
      }
    });
  });

  describe("soft outer boundary and driveSide", () => {
    it("turns and slows a driven boat smoothly back inward near the outer sea edge", () => {
      const sea = townOf(["WWWW", "WWWW", "WWWW", "WWWW"], [[boat("b"), ...onPlate(2, 1, 19, 6), 0]]);
      const mapWidth = sea.plates.width * PLATE;
      const mapDepth = sea.plates.depth * PLATE;
      const play = createPlay(sea, { seed: 9 });
      play.drive("b");
      play.drain();
      play.input({ throttle: 1, steer: 0, climb: 0 });
      const startHeading = play.agent("b")?.heading ?? 0;
      let maxX = 0;
      let turnedBack = false;
      const bumps: string[] = [];
      for (let t = 0; t < PLAY_HZ * 30; t++) {
        play.step();
        for (const e of play.drain()) if (e.type === "bump") bumps.push(e.build);
        const v = play.agent("b");
        if (v === undefined) throw new Error("gone");
        expect(v.x).toBeGreaterThan(0);
        expect(v.x).toBeLessThan(mapWidth);
        expect(v.z).toBeGreaterThan(0);
        expect(v.z).toBeLessThan(mapDepth);
        maxX = Math.max(maxX, v.x);
        if (Math.abs(v.heading - startHeading) > 0.5) turnedBack = true;
      }
      expect(maxX).toBeGreaterThan(mapWidth - 20);
      expect(turnedBack).toBe(true);
      expect(bumps).toEqual([]);
    });

    it("turns and slows a driven aircraft smoothly back inward near the outer air edge", () => {
      const island = townOf(["WWWW", "WGGW", "WGGW", "WWWW"], [[heli("h"), ...onPlate(1, 1, 39, 33), 0]]);
      const mapWidth = island.plates.width * PLATE;
      const mapDepth = island.plates.depth * PLATE;
      const play = createPlay(island, { seed: 13 });
      play.drive("h");
      // Climb first so it is airborne, then fly straight east at full throttle.
      play.input({ throttle: 0, steer: 0, climb: 1 });
      for (let t = 0; t < PLAY_HZ * 2; t++) play.step();
      play.drain();
      play.input({ throttle: 1, steer: 0, climb: 0 });
      const startHeading = play.agent("h")?.heading ?? 0;
      let maxX = 0;
      let turnedBack = false;
      const bumps: string[] = [];
      for (let t = 0; t < PLAY_HZ * 25; t++) {
        play.step();
        for (const e of play.drain()) if (e.type === "bump") bumps.push(e.build);
        const v = play.agent("h");
        if (v === undefined) throw new Error("gone");
        expect(v.airborne).toBe(true);
        expect(v.x).toBeGreaterThan(0);
        expect(v.x).toBeLessThan(mapWidth);
        expect(v.z).toBeGreaterThan(0);
        expect(v.z).toBeLessThan(mapDepth);
        maxX = Math.max(maxX, v.x);
        if (Math.abs(v.heading - startHeading) > 0.5) turnedBack = true;
      }
      expect(maxX).toBeGreaterThan(mapWidth - 20);
      expect(turnedBack).toBe(true);
      expect(bumps).toEqual([]);
    });

    it("offsets cars to the right-hand lane when driveSide is 'right' while keeping default 'left' unchanged", () => {
      // Straight east-west road along row 1 (centre z = 1.5 * PLATE = 48).
      const strip = townOf(["GGGGGG", "RRRRRR", "GGGGGG"], [[car("c"), ...onPlate(0, 1, 15, 6), 0]]);
      const roadCentreZ = 1.5 * PLATE;

      const sampleEastboundZ = (driveSide?: "left" | "right"): number[] => {
        const play = createPlay(strip, driveSide === undefined ? { seed: 4 } : { seed: 4, driveSide });
        play.tap("c");
        const zs: number[] = [];
        for (let t = 0; t < PLAY_HZ * 15; t++) {
          play.step();
          const v = play.agent("c");
          // Sample while cruising eastbound (+x, heading ≈ π/2) along the middle of the strip.
          if (v !== undefined && v.x > PLATE * 1.5 && v.x < PLATE * 4.5 && Math.sin(v.heading) > 0.9) {
            zs.push(v.z);
          }
        }
        return zs;
      };

      const leftZs = sampleEastboundZ();
      const rightZs = sampleEastboundZ("right");
      expect(leftZs.length).toBeGreaterThan(10);
      expect(rightZs.length).toBeGreaterThan(10);
      const meanLeft = leftZs.reduce((a, b) => a + b, 0) / leftZs.length;
      const meanRight = rightZs.reduce((a, b) => a + b, 0) / rightZs.length;
      // Heading +x (east): left of travel is -z (north of centre), right of travel is +z (south of centre).
      expect(meanLeft).toBeLessThan(roadCentreZ - 4);
      expect(meanRight).toBeGreaterThan(roadCentreZ + 4);
      expect(Math.abs(roadCentreZ - meanLeft - (meanRight - roadCentreZ))).toBeLessThan(1.5);
    });
  });

  describe("Brickleton Island people", () => {
    const brickletonTown = (): TownState => {
      const store = new Store(townModelForTest);
      for (const cmd of brickletonIslandCommands(createBrickletonIsland())) store.propose(cmd, "2026-12-10T15:30:00Z");
      return store.state;
    };

    it("spawns a lively crowd across Ocean Drive, Lummus Palm Park, the marina, and Star Island, with beach strolls", () => {
      const town = brickletonTown();
      const map = groundMap(town);
      const walkers = brickletonIslandPeople();
      expect(walkers.length).toBeGreaterThanOrEqual(25);
      expect(walkers.length).toBeLessThanOrEqual(45);

      for (const w of walkers) {
        const g = map.at(Math.floor(w.start.x), Math.floor(w.start.z));
        expect(g, `${w.id} at (${w.start.x},${w.start.z})`).not.toBe("water");
        expect(g, `${w.id} at (${w.start.x},${w.start.z})`).not.toBe("road");
        expect(g, `${w.id} at (${w.start.x},${w.start.z})`).toBeDefined();
      }

      const play = createPlay(town, {
        seed: 20261028,
        driveSide: "right",
        scenery: brickletonIslandScenery,
        people: walkers,
      });

      let inWater: string | undefined;
      let sawBeachStroll = false;
      for (let t = 0; t < PLAY_HZ * 150 && inWater === undefined; t++) {
        play.step();
        for (const v of play.agents()) {
          if (v.kind !== "person") continue;
          const g = map.at(Math.floor(v.x), Math.floor(v.z));
          if (g === "water") inWater = `${v.build} in water at (${v.x.toFixed(1)},${v.z.toFixed(1)})`;
          if (g === "sand" && v.mode === "out") sawBeachStroll = true;
        }
      }
      expect(inWater).toBeUndefined();
      const people = play.agents().filter((v) => v.kind === "person");
      const active = people.filter((v) => v.odometer > 20);
      expect(active.length).toBeGreaterThanOrEqual(Math.floor(walkers.length * 0.9));
      expect(sawBeachStroll).toBe(true);
    });

    it("knocks over a Brickleton Island pedestrian with a driven car, rebuilds after 4 s, and walks on", () => {
      const store = new Store(townModelForTest);
      for (const cmd of brickletonIslandCommands(createBrickletonIsland())) store.propose(cmd, "2026-12-10T15:30:00Z");
      store.propose({ kind: "add-build", build: car("brickleton-car") }, "2026-12-10T15:30:00Z");
      const spot = nearestFit(store.state, "brickleton-car", 1, 592, 230);
      if (spot === undefined) throw new Error("no spot on Ocean Drive");
      expect(
        store.propose(
          { kind: "place", build: "brickleton-car", x: spot.x, z: spot.z, turns: 1 },
          "2026-12-10T15:30:00Z",
        ).ok,
      ).toBe(true);

      const play = createPlay(store.state, {
        seed: 7,
        driveSide: "right",
        scenery: brickletonIslandScenery,
        people: [{ id: "brickleton-walker-target", start: { x: 606, z: 202 } }],
      });
      // Let the pedestrian start walking along Ocean Drive before driving into them.
      for (let t = 0; t < PLAY_HZ * 25 && play.agent("brickleton-walker-target")?.mode !== "out"; t++) play.step();
      expect(play.agent("brickleton-walker-target")?.mode).toBe("out");
      play.drive("brickleton-car");
      play.drain();

      let hitId: string | undefined;
      for (let t = 0; t < PLAY_HZ * 25 && hitId === undefined; t++) {
        const c = play.agent("brickleton-car");
        const p = play.agent("brickleton-walker-target");
        if (c === undefined || p === undefined) throw new Error("agent missing");
        const want = Math.atan2(p.x - c.x, p.z - c.z);
        const off = Math.atan2(Math.sin(want - c.heading), Math.cos(want - c.heading));
        play.input({ throttle: 1, steer: Math.max(-1, Math.min(1, -off * 3)), climb: 0 });
        play.step();
        const ev = play.drain().find((e) => e.type === "knock" && e.what === "person");
        if (ev !== undefined && ev.type === "knock") hitId = ev.who;
      }
      expect(hitId).toBe("brickleton-walker-target");
      expect(play.agent("brickleton-walker-target")?.knocked).toBeDefined();

      // Stop car and wait 4 seconds for rebuild.
      play.input({ throttle: 0, steer: 0, climb: 0 });
      for (let t = 0; t < PLAY_HZ * 4 + 2; t++) play.step();
      expect(play.agent("brickleton-walker-target")?.knocked).toBeUndefined();

      let maxSpeed = 0;
      for (let t = 0; t < PLAY_HZ * 5; t++) {
        play.step();
        maxSpeed = Math.max(maxSpeed, play.agent("brickleton-walker-target")?.speed ?? 0);
      }
      expect(maxSpeed).toBeGreaterThan(0.5);
    });
  });
});
