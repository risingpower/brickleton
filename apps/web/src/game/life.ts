// The living town: core's play sim (cars, boats and aircraft out and about), drawn as actors with
// their wheels, rotors and doors moving, plus driving a vehicle by hand with a camera behind it.
// The sim ticks at a fixed rate; the screen eases between the last two ticks.
import {
  type AgentView,
  type BuildId,
  coveredAt,
  createPlay,
  type DriveSide,
  footprintAt,
  groundMap,
  PLAY_HZ,
  type PlacementId,
  type Play,
  type PlayEvent,
  type PlayScenery,
  REBUILD,
  type Rect,
  type TownBuild,
  type TownState,
  type VehicleInfo,
} from "@brickleton/core";
import {
  type ActorPose,
  type BurstPose,
  type CityControls,
  createActors,
  createBursts,
  createSkids,
  createSmoke,
  forwardHeading,
  LDU_PER_STUD,
  type Rig,
  type SkidGround,
  type TownModel,
  type Viewport,
} from "@brickleton/render";

/** How far a hinge swings each way on a tap, radians (the reader's play mode: about 75°). */
const SWING = 1.3;
/** How fast doors and flaps move, radians a second. */
const HINGE_RATE = 6;

export interface Life {
  /** Who is out walking. */
  setPeople(people: readonly Person[]): void;
  /** Whether a build is drawn by the living town rather than as a still lot. */
  drawsBuild(build: BuildId): boolean;
  setTown(town: TownState): void;
  /** Editing: everything goes home and holds still until unpaused. */
  pause(paused: boolean): void;
  /** A click: what living thing is under it, if any. */
  pick(ndcX: number, ndcY: number): { placement?: PlacementId; build: BuildId; mover?: number } | undefined;
  /** A tap on a build (and on one of its moving parts): cars beep and set off, doors swing. */
  tap(build: BuildId, mover?: number): void;
  /** The moving part (mover index) a part of a build belongs to, if any. */
  moverOf(build: BuildId, partIndex: number): number | undefined;
  canDrive(build: BuildId): "drive" | "fly" | "sail" | undefined;
  drive(build: BuildId | undefined): void;
  driving(): BuildId | undefined;
  /** Lets go of every driving key (the window lost focus). */
  releaseKeys(): void;
  /** Keys while driving; true when the key was used. */
  key(key: string, down: boolean): boolean;
  /** While driving: from behind (the chase view) or from the seat. */
  inCar(): boolean;
  setInCar(on: boolean): void;
  /** Everything moving now: vehicles and people. */
  all(): readonly AgentView[];
  /** Where a vehicle is now (world studs), for following it. */
  where(build: BuildId): AgentView | undefined;
  /** Scenery knocked down and not yet whole again, as "x,z" (town studs): drawn in pieces, not on its spot. */
  knockedScenery(): ReadonlySet<string>;
  /** Events since the last call (for the screen: beeps, the Gazette later). */
  drain(): PlayEvent[];
  /** A grand opening at a build: people gather outside to cheer, cars call by. */
  celebrate(build: BuildId): void;
  /** Evening: most people go home and in, vehicles go home; morning: out again. */
  setEvening(on: boolean): void;
  /** Smoke at a building: the fire engine is called out, a few people come to watch. */
  alarm(build: BuildId): void;
  /** Smoke under way, if any: where, the engine called out, and whether it is there. */
  incident(): ReturnType<Play["incident"]>;
  /**
   * For comparing pictures: holds the town still on these poses (none given: the ones drawn now) and returns them;
   * null lets it run again.
   */
  freeze(poses?: readonly FrozenPose[] | null): readonly FrozenPose[];
}

/** An actor's pose as plain data (hinge angles as pairs). */
export type FrozenPose = Omit<ActorPose, "hinges"> & { readonly hinges?: readonly (readonly [number, number])[] };

/** Someone out walking: who, the model that draws them, and where they start (town studs). */
export interface Person {
  readonly id: string;
  readonly model: string;
  readonly start: { readonly x: number; readonly z: number };
}

export interface LifeOptions {
  readonly viewport: Viewport;
  readonly controls: CityControls;
  readonly models: readonly TownModel[];
  readonly rigs: ReadonlyMap<string, Rig>;
  readonly modelIndex: ReadonlyMap<string, number>;
  /** World position of the town's corner. */
  readonly corner: () => { x: number; z: number };
  /** Whether a build takes part (a set not checked yet, or with pieces missing, stays put). */
  readonly lively: (build: TownBuild) => boolean;
  readonly seed?: number;
  /** People out walking, each with the model that draws them. */
  readonly people?: readonly Person[];
  /** Which side of the road cars keep to ("left" UK default, "right" for US / Brickleton Island). */
  readonly driveSide?: DriveSide;
  /** Computes the town's scenery for a given state and placed lots (default: `sceneryOf`). */
  readonly scenery?: (town: TownState, lots: readonly Rect[]) => readonly PlayScenery[];
  /** The set of builds drawn by the living town changed: the town should redraw. */
  readonly onDrawnChange?: () => void;
}

export function createLife(initial: TownState, options: LifeOptions): Life {
  const { viewport, controls, models, rigs, modelIndex, corner, lively } = options;
  const rigOf = (build: TownBuild | undefined): Rig | undefined =>
    build?.model === undefined ? undefined : rigs.get(build.model);
  const rigList = models.map((m) => rigs.get(m.key));
  const actors = createActors(viewport, models, rigList);
  const bursts = createBursts(viewport, models);
  const skids = createSkids(viewport);
  let knockedKeys = new Set<string>();

  /** The town as play sees it: builds that stay put are taken out of play. */
  const forPlay = (town: TownState): TownState => {
    const builds: Record<BuildId, TownBuild> = {};
    for (const b of Object.values(town.builds)) {
      if (lively(b)) builds[b.id] = b;
      else {
        const { type: _type, ...still } = b;
        builds[b.id] = still;
      }
    }
    return { ...town, builds };
  };
  const vehiclesOf = (town: TownState): Record<BuildId, VehicleInfo> => {
    const out: Record<BuildId, VehicleInfo> = {};
    for (const b of Object.values(town.builds)) {
      const rig = rigOf(b);
      if (rig === undefined) continue;
      const forward = forwardHeading(rig);
      out[b.id] = { ...(forward === undefined ? {} : { forward }), canFly: rig.canFly };
    }
    return out;
  };

  let town = initial;
  const people = options.people ?? [];
  // Each person's model by id, the first listed winning as find() would; poses look it up every frame.
  const modelsOf = (list: readonly Person[]) => {
    const out = new Map<string, Person["model"]>();
    for (const p of list) if (!out.has(p.id)) out.set(p.id, p.model);
    return out;
  };
  let personModel = modelsOf(people);
  const play: Play = createPlay(forPlay(town), {
    seed: options.seed ?? 20261028,
    vehicles: vehiclesOf(town),
    people: people.map((p) => ({ id: p.id, start: p.start })),
    ...(options.driveSide === undefined ? {} : { driveSide: options.driveSide }),
    ...(options.scenery === undefined ? {} : { scenery: options.scenery }),
  });
  /** Waves under way: when each started (ms). */
  const waves = new Map<string, number>();
  let previous = new Map<BuildId, AgentView>();
  let current = new Map(play.agents().map((a) => [a.build, a]));
  let paused = false;
  let frozen: ActorPose[] | undefined;
  let acc = 0;
  let last = performance.now();
  const events: PlayEvent[] = [];
  const keys = new Set<string>();
  let seat = false;
  const smoke = createSmoke();
  viewport.add(smoke.object);
  /** Where smoke rises from a build: its roof's middle, world studs. */
  const roofOf = (build: BuildId) => {
    const b = town.builds[build];
    const p = Object.values(town.placements).find((q) => q.build === build);
    if (b === undefined || p === undefined) return undefined;
    const area = footprintAt(b.footprint, p.x, p.z, p.turns);
    // Over the part that stands on the ground, not a pier reaching over the water.
    const base = coveredAt(b, p.x, p.z, p.turns).filter((s) => s.cell === "#");
    const mid =
      base.length === 0
        ? { x: area.x + area.width / 2, z: area.z + area.depth / 2 }
        : {
            x: base.reduce((n, s) => n + s.x, 0) / base.length + 0.5,
            z: base.reduce((n, s) => n + s.z, 0) / base.length + 0.5,
          };
    const m = b.model === undefined ? undefined : models[modelIndex.get(b.model) ?? -1];
    const [, y0 = 0] = m?.bounds.min ?? [];
    const [, y1 = 0] = m?.bounds.max ?? [];
    const c = corner();
    return {
      x: c.x + mid.x,
      y: Math.max(4, Math.abs(y1 - y0) / LDU_PER_STUD),
      z: c.z + mid.z,
      size: Math.max(area.width, area.depth) / 2,
    };
  };

  /**
   * Still builds with a door or flap open (or opening or closing): drawn as actors while it
   * swings, and back in the town's instanced batches once everything is shut.
   */
  const hinged = (): Map<BuildId, { placement: PlacementId; model: number }> => {
    const out = new Map<BuildId, { placement: PlacementId; model: number }>();
    for (const p of Object.values(town.placements)) {
      const b = town.builds[p.build];
      if (b === undefined || current.has(b.id) || !lively(b)) continue;
      const open = [...(hinges.get(b.id)?.values() ?? [])].some((v) => v.angle !== 0 || v.target !== 0);
      if (!open) continue;
      const model = b.model === undefined ? undefined : modelIndex.get(b.model);
      if (model !== undefined) out.set(b.id, { placement: p.id, model });
    }
    return out;
  };
  /** Hinge angles and where each is heading, by build then mover. */
  const hinges = new Map<BuildId, Map<number, { angle: number; target: number; step: number }>>();
  let still = hinged();

  const rebuild = (): void => {
    // Builds bought or unpacked since the page loaded bring their rigs with them.
    play.setTown(forPlay(town), vehiclesOf(town));
    previous = new Map();
    current = new Map(play.agents().map((a) => [a.build, a]));
    still = hinged();
  };

  const lerpAngle = (a: number, b: number, t: number): number => {
    let d = (b - a) % (2 * Math.PI);
    if (d > Math.PI) d -= 2 * Math.PI;
    if (d < -Math.PI) d += 2 * Math.PI;
    return a + d * t;
  };

  const poses = (alpha: number): ActorPose[] => {
    const out: ActorPose[] = [];
    const c = corner();
    for (const now of current.values()) {
      // Indoors on an errand: not drawn. Knocked over: drawn in pieces instead.
      if (now.hidden || now.knocked !== undefined) continue;
      const b = town.builds[now.build];
      const key = now.kind === "person" ? personModel.get(now.build) : b?.model;
      const model = key === undefined ? undefined : modelIndex.get(key);
      if (model === undefined) continue;
      const was = previous.get(now.build) ?? now;
      const mix = (p: number, q: number) => p + (q - p) * alpha;
      out.push({
        id: now.build,
        model,
        x: c.x + mix(was.x, now.x),
        y: mix(was.y, now.y),
        z: c.z + mix(was.z, now.z),
        heading: lerpAngle(was.heading, now.heading, alpha),
        pitch: mix(was.pitch, now.pitch),
        odometer: mix(was.odometer, now.odometer),
        rotor: mix(was.rotor, now.rotor),
        speed: now.speed,
        wave: waveOf(now.build),
        hinges: angles(now.build),
      });
    }
    for (const [build, { placement, model }] of still) {
      const p = town.placements[placement];
      const b = town.builds[build];
      if (p === undefined || b === undefined) continue;
      const odd = p.turns % 2 === 1;
      const w = odd ? b.footprint.depth : b.footprint.width;
      const d = odd ? b.footprint.width : b.footprint.depth;
      const forward = forwardHeading(rigOf(b)) ?? 0;
      out.push({
        id: build,
        model,
        x: c.x + p.x + w / 2,
        y: 0,
        z: c.z + p.z + d / 2,
        heading: forward + (p.turns * Math.PI) / 2,
        pitch: 0,
        odometer: 0,
        rotor: 0,
        hinges: angles(build),
      });
    }
    return out;
  };

  /** A wave's height: up over a quarter second, held, down again by two and a half seconds. */
  const waveOf = (id: string): number => {
    const started = waves.get(id);
    if (started === undefined) return 0;
    const t = (performance.now() - started) / 1000;
    if (t > 2.5) {
      waves.delete(id);
      return 0;
    }
    return Math.min(1, t * 4, (2.5 - t) * 3);
  };

  const angles = (build: BuildId): Map<number, number> | undefined => {
    const h = hinges.get(build);
    return h === undefined ? undefined : new Map([...h].map(([k, v]) => [k, v.angle]));
  };

  viewport.onBeforeFrame(() => {
    const t = performance.now();
    const dt = Math.min(0.1, (t - last) / 1000);
    last = t;
    // Doors and flaps ease towards where the last tap sent them.
    for (const h of hinges.values()) {
      for (const v of h.values()) {
        const d = v.target - v.angle;
        v.angle += Math.sign(d) * Math.min(Math.abs(d), HINGE_RATE * dt);
      }
    }
    // A build starts or stops swinging: the town redraws without it, or with it again.
    const next = hinged();
    if (next.size !== still.size || [...next.keys()].some((k) => !still.has(k))) {
      still = next;
      options.onDrawnChange?.();
    }
    if (!paused && frozen === undefined) {
      const driven = play.driving();
      if (driven !== undefined) {
        const on = (...k: string[]) => (k.some((x) => keys.has(x)) ? 1 : 0);
        play.input({
          throttle: on("w", "arrowup") - on("s", "arrowdown"),
          steer: on("d", "arrowright") - on("a", "arrowleft"),
          climb: on("e", " ") - on("q", "shift"),
        });
      }
      acc += dt;
      while (acc >= 1 / PLAY_HZ) {
        acc -= 1 / PLAY_HZ;
        play.step();
        previous = current;
        current = new Map(play.agents().map((a) => [a.build, a]));
      }
      const fresh = play.drain();
      for (const e of fresh) if (e.type === "wave" || e.type === "cheer") waves.set(e.build, performance.now());
      events.push(...fresh);
    }
    const fire = play.incident();
    const roof = fire === undefined ? undefined : roofOf(fire.build);
    smoke.set(roof === undefined || fire === undefined ? undefined : { ...roof, calming: fire.arrived }, t / 1000);
    const alpha = paused ? 1 : acc * PLAY_HZ;
    actors.set(frozen ?? poses(alpha));
    showKnocks();
    const driven = play.driving();
    const view = driven === undefined ? undefined : current.get(driven);
    if (view !== undefined && !paused) {
      const c = corner();
      const was = previous.get(view.build) ?? view;
      const x = c.x + was.x + (view.x - was.x) * alpha;
      const z = c.z + was.z + (view.z - was.z) * alpha;
      const y = was.y + (view.y - was.y) * alpha;
      const heading = lerpAngle(was.heading, view.heading, alpha);
      const b = town.builds[view.build];
      const index = b?.model === undefined ? undefined : modelIndex.get(b.model);
      const m = index === undefined ? undefined : models[index];
      const [x0 = 0, , z0 = 0] = m?.bounds.min ?? [];
      const [x1 = 200, , z1 = 0] = m?.bounds.max ?? [];
      const size = Math.hypot(x1 - x0, z1 - z0) / LDU_PER_STUD;
      if (seat) {
        // From the driver's seat, looking down the road.
        const eye = index === undefined ? undefined : seatOf(index);
        const yaw = heading - (forwardHeading(rigList[index ?? -1]) ?? 0);
        const e = eye ?? { x: 0, y: 3, z: 0 };
        const ex = e.x * Math.cos(yaw) + e.z * Math.sin(yaw);
        const ez = -e.x * Math.sin(yaw) + e.z * Math.cos(yaw);
        controls.ride(x + ex, y + e.y, z + ez, heading, 0, dt);
      } else {
        // From behind and above, far enough back to see it and the road ahead; further the faster it goes.
        const back = Math.max(40, size * 3.6) * (1 + Math.min(1, Math.abs(view.speed) / 12) * 0.9);
        controls.follow(x, y, z, heading, back, back * 0.45, dt);
      }
      // Tyres sliding leave marks.
      skids.mark(view.build, index === undefined ? [] : tyresAt(index, x, z, heading), view.skid);
    }
  });

  /** In the model's lot frame (studs, world axes, unturned, from its lot's middle on the ground). */
  const lotFrame = (index: number, ldu: readonly number[]) => {
    const m = models[index];
    const [x0 = 0, , z0 = 0] = m?.bounds.min ?? [];
    const [x1 = 0, y1 = 0, z1 = 0] = m?.bounds.max ?? [];
    return {
      x: ((ldu[0] ?? 0) - (x0 + x1) / 2) / LDU_PER_STUD,
      y: (y1 - (ldu[1] ?? 0)) / LDU_PER_STUD,
      z: ((z0 + z1) / 2 - (ldu[2] ?? 0)) / LDU_PER_STUD,
    };
  };
  /** A steering wheel (car, boat) or a seat: where the driver's eyes are, lot frame. */
  const STEERING = /^(3829c01|3829|30663|4592c01|2819)/;
  const seats = new Map<number, { x: number; y: number; z: number } | undefined>();
  const seatOf = (index: number) => {
    if (seats.has(index)) return seats.get(index);
    const m = models[index];
    const wheel = m?.parts?.findIndex((p) => STEERING.test(p.ldraw)) ?? -1;
    let eye: { x: number; y: number; z: number } | undefined;
    if (m !== undefined && wheel >= 0) {
      const mesh = m.versions.near;
      const lo = [Infinity, Infinity, Infinity];
      const hi = [-Infinity, -Infinity, -Infinity];
      for (let v = 0; v < mesh.parts.length; v++) {
        if (mesh.parts[v] !== wheel) continue;
        for (let k = 0; k < 3; k++) {
          const c = mesh.positions[v * 3 + k] ?? 0;
          lo[k] = Math.min(lo[k] ?? c, c);
          hi[k] = Math.max(hi[k] ?? c, c);
        }
      }
      if (Number.isFinite(lo[0])) {
        const at = lotFrame(
          index,
          [0, 1, 2].map((k) => ((lo[k] ?? 0) + (hi[k] ?? 0)) / 2),
        );
        // A minifigure's eyes: behind the wheel and over it, as a driver sits.
        const f = forwardHeading(rigList[index]) ?? 0;
        eye = { x: at.x - Math.sin(f) * 2.6, y: at.y + 1.7, z: at.z - Math.cos(f) * 2.6 };
      }
    }
    if (eye === undefined && m !== undefined) {
      // No wheel: about where a driver's head would be in the middle of it.
      const tall = Math.abs((m.bounds.max[1] ?? 0) - (m.bounds.min[1] ?? 0)) / LDU_PER_STUD;
      eye = { x: 0, y: tall * 0.75, z: 0 };
    }
    seats.set(index, eye);
    return eye;
  };
  /** Its wheels where they touch the ground, world studs. */
  const wheelSpots = new Map<number, { x: number; z: number }[]>();
  const tyresAt = (index: number, x: number, z: number, heading: number) => {
    let spots = wheelSpots.get(index);
    if (spots === undefined) {
      const rig = rigList[index];
      spots = (rig?.movers ?? []).filter((w) => w.kind === "wheel").map((w) => lotFrame(index, w.pivot));
      wheelSpots.set(index, spots);
    }
    const yaw = heading - (forwardHeading(rigList[index]) ?? 0);
    const c = corner();
    const map = groundMap(town);
    return spots.map((w) => {
      const tx = x + w.x * Math.cos(yaw) + w.z * Math.sin(yaw);
      const tz = z - w.x * Math.sin(yaw) + w.z * Math.cos(yaw);
      const under = map.at(Math.floor(tx - c.x), Math.floor(tz - c.z));
      const on: SkidGround = under === "grass" || under === "sand" || under === "water" ? under : "road";
      return { x: tx, z: tz, on };
    });
  };

  /** Things knocked over, drawn in pieces; scenery knocked over leaves the town's drawing while it is. */
  const showKnocks = (): void => {
    const c = corner();
    const list: BurstPose[] = [];
    for (const now of current.values()) {
      const k = now.knocked;
      if (k === undefined) continue;
      const key = personModel.get(now.build);
      const model = key === undefined ? undefined : modelIndex.get(key);
      if (model === undefined) continue;
      list.push({
        id: now.build,
        model,
        x: c.x + now.x,
        y: 0,
        z: c.z + now.z,
        yaw: now.heading - (forwardHeading(rigList[model]) ?? 0),
        ...k,
      });
    }
    const fallen = play.knocked();
    const keys = new Set<string>();
    for (const f of fallen) {
      const model = modelIndex.get(`scenery-${f.kind}`);
      const key = `${f.x},${f.z}`;
      keys.add(key);
      if (model === undefined) continue;
      list.push({
        id: `scenery:${key}`,
        model,
        x: c.x + f.x,
        y: 0,
        z: c.z + f.z,
        yaw: (f.turns * Math.PI) / 2,
        since: f.since,
        left: f.left,
        heading: f.heading,
        speed: f.speed,
      });
    }
    bursts.set(list, REBUILD);
    if (keys.size !== knockedKeys.size || [...keys].some((k) => !knockedKeys.has(k))) {
      knockedKeys = keys;
      options.onDrawnChange?.();
    }
  };

  return {
    knockedScenery: () => knockedKeys,
    drawsBuild: (build) => current.has(build) || still.has(build),
    setPeople(next) {
      personModel = modelsOf(next);
      play.setPeople(next.map((p) => ({ id: p.id, start: p.start })));
      current = new Map(play.agents().map((a) => [a.build, a]));
    },
    setTown(next) {
      town = next;
      rebuild();
    },
    pause(next) {
      if (next === paused) return;
      paused = next;
      if (paused) {
        play.sendHome();
        previous = new Map();
        current = new Map(play.agents().map((a) => [a.build, a]));
        for (const h of hinges.values()) for (const v of h.values()) v.target = 0;
      }
    },
    pick(x, y) {
      const hit = actors.pick(x, y);
      if (hit === undefined) return undefined;
      const view = current.get(hit.id);
      // A person is tapped, never selected.
      if (view?.kind === "person") return { build: hit.id };
      const placement =
        view?.placement ?? Object.values(town.placements).find((p) => p.build === hit.id)?.id ?? undefined;
      if (placement === undefined) return undefined;
      return { placement, build: hit.id, ...(hit.mover === undefined ? {} : { mover: hit.mover }) };
    },
    tap(build, mover) {
      if (paused) return;
      const rig = rigOf(town.builds[build]);
      const target = mover === undefined ? undefined : rig?.movers[mover];
      if (mover !== undefined && target?.kind === "hinge") {
        // One way, back, the other way, back (the reader's cycle).
        let h = hinges.get(build);
        if (h === undefined) {
          h = new Map();
          hinges.set(build, h);
        }
        const v = h.get(mover) ?? { angle: 0, target: 0, step: 0 };
        // Each way it has room for, then shut: [open, shut] or [one way, shut, the other, shut].
        const model = town.builds[build]?.model;
        const index = model === undefined ? undefined : modelIndex.get(model);
        const ways = index === undefined ? [SWING] : actors.swings(index, mover);
        const cycle = ways.flatMap((a) => [a, 0]);
        v.step = (v.step + 1) % Math.max(1, cycle.length);
        v.target = cycle[(v.step + cycle.length - 1) % cycle.length] ?? 0;
        h.set(mover, v);
        return;
      }
      // A vehicle or person, or a building (whoever is inside comes out).
      play.tap(build);
    },
    moverOf(build, partIndex) {
      const index = rigOf(town.builds[build])?.movers.findIndex((m) => m.parts.includes(partIndex)) ?? -1;
      return index < 0 ? undefined : index;
    },
    canDrive(build) {
      const view = current.get(build);
      if (view === undefined || view.kind === "person") return undefined;
      return view.kind === "aircraft" ? "fly" : view.kind === "boat" ? "sail" : "drive";
    },
    drive(build) {
      const was = play.driving();
      if (was !== undefined) skids.forget(was);
      play.drive(build);
      keys.clear();
    },
    inCar: () => seat,
    setInCar(on) {
      seat = on;
    },
    driving: () => play.driving(),
    celebrate: (build) => play.celebrate(build),
    setEvening: (on) => play.setEvening(on),
    alarm: (build) => play.alarm(build),
    incident: () => play.incident(),
    freeze(given) {
      if (given === null) {
        frozen = undefined;
        return [];
      }
      frozen =
        given === undefined
          ? poses(paused ? 1 : acc * PLAY_HZ)
          : given.map(({ hinges, ...p }) => ({ ...p, hinges: hinges === undefined ? undefined : new Map(hinges) }));
      return frozen.map(({ hinges, ...p }) => ({ ...p, ...(hinges === undefined ? {} : { hinges: [...hinges] }) }));
    },
    releaseKeys: () => keys.clear(),
    key(key, down) {
      if (play.driving() === undefined) return false;
      const k = key.toLowerCase();
      if (!["w", "a", "s", "d", "e", "q", " ", "shift", "arrowup", "arrowdown", "arrowleft", "arrowright"].includes(k))
        return false;
      if (down) keys.add(k);
      else keys.delete(k);
      return true;
    },
    where: (build) => current.get(build),
    all: () => [...current.values()],
    drain: () => events.splice(0),
  };
}
