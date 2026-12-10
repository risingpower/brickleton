// Mayor mode: the town from core, drawn with the baked builds. Pick a build from storage (or a
// placed one) and it follows the cursor, snapped to studs, with its footprint green where it fits
// and red where it doesn't; click or let go to put it down, R to turn it, Esc to cancel. The view
// pans with a left drag, the arrow or WASD keys, or by holding a build at the screen's edge.
// Double-click a build to open it. Every change is a proposal to core, which accepts or rejects
// it, and the town saves itself on this machine.
import {
  type AgentView,
  type BrickletonScenery,
  type BuildId,
  type BuildType,
  brickletonIslandScenery,
  coveredAt,
  type Footprint,
  firstFit,
  footprintAt,
  nearestFit,
  PLATE,
  type PlacementId,
  type PlateKind,
  type Point,
  roadAt,
  SAVE_FORMAT,
  SAVE_VERSION,
  type SaveFile,
  type Scenery,
  type Spots,
  Store,
  sceneryOf,
  spotsFor,
  TILE,
  type TileKind,
  type TownBuild,
  type TownCommand,
  type TownState,
  type TreasuryCommand,
  type Turns,
  type WorldCommand,
  type WorldEvent,
  type WorldState,
  whyNot,
  worldModel,
  type Zone,
  zoneFor,
  zoneShare,
} from "@brickleton/core";
import {
  type Building,
  createCityControls,
  createCityGround,
  createFootprintPreview,
  createLightPools,
  createLotMarkers,
  createOcean,
  createPlateGround,
  createSpotHints,
  createTown,
  createViewport,
  groundAt,
  LDU_PER_STUD,
  type LotMarker,
  type TownModel,
} from "@brickleton/render";
import { BAKE_URL, loadModels } from "../scale/load.ts";
import type { BuilderApi } from "./builder.ts";
import { createGazette } from "./gazette.ts";
import { createLife, type FrozenPose, type Person } from "./life.ts";
import { type ColourNames, createPartsScreen } from "./parts.ts";
import {
  brickletonIslandResidents,
  foundPreset,
  populateBrickletonIsland,
  presetFromSearch,
  presetUrl,
  saveSlotFor,
} from "./presets.ts";
import { debounced, loadSave, writeSave } from "./saves.ts";
import { createSound } from "./sound.ts";
import { createTreasurer } from "./treasurer.ts";
import { createHud, type Hud, TYPE_NAMES, whereItGoes } from "./ui.ts";

type World = Store<WorldState, WorldCommand, WorldEvent>;
const SET = "60009";

type Mode =
  | { readonly kind: "idle" }
  | {
      readonly kind: "placing";
      readonly build: BuildId;
      /** Set when moving a placed build rather than placing one from storage. */
      readonly placement?: PlacementId;
      turns: Turns;
      at?: { x: number; z: number };
      /** Where it fits at this turn, and what is in the way (core's spotsFor). */
      spots?: Spots & { readonly turns: Turns };
    };

export interface GameApi {
  readonly ready: true;
  state(): TownState;
  /** Draw calls and triangles of the last frame drawn (for measuring, as pnpm look does). */
  frameStats(): { readonly drawCalls: number; readonly triangles: number };
  /** Starts placing a build from storage, as its button does. */
  startPlacing(build: BuildId): void;
  /** Moves the cursor's ground point (world studs) while placing, as a mouse move does. */
  hover(x: number, z: number): void;
  /** Puts the build down where it is, as a click does; returns core's answer. */
  commit(): { ok: boolean; reason?: string };
  turn(): void;
  cancel(): void;
  select(placement: PlacementId | undefined): void;
  /** Camera on a ground point from `distance` studs, at an azimuth and elevation in degrees. */
  lookAt(x: number, z: number, distance: number, azimuthDeg?: number, elevationDeg?: number): Promise<void>;
  /** World point (studs) to hover so a build lands on the first spot it fits at `turns` (default 0), if any. */
  spotFor(build: BuildId, turns?: Turns): { x: number; z: number } | undefined;
  /** World position (studs) of a placement's middle. */
  centreOf(placement: PlacementId): { x: number; z: number } | undefined;
  openTreasurer(): void;
  openParts(): void;
  /** How many parts of a build show as missing (blueprint ghosts). */
  missingCount(build: string): number;
  /** Opens a crate, as its Open crate button does (making the stand-in first, which reloads the page). */
  unpack(build: BuildId): Promise<void>;
  /** Ground painting: a brush, or undefined to stop; paint(px, pz) clicks that plate. */
  setBrush(kind: PlateKind | undefined): void;
  paint(px: number, pz: number): { ok: boolean; reason?: string };
  /** Where a ground point (world studs) is on screen, in CSS pixels. */
  screenOf(x: number, z: number): { x: number; y: number };
  reset(): Promise<void>;
  /** City editing, as the Ground tools do it (town studs). */
  buildRoad(from: Point, to: Point, bend?: Point): { ok: boolean; reason?: string };
  paintTiles(tiles: readonly number[], ground?: TileKind, zone?: Zone): { ok: boolean; reason?: string };
  grow(east: number, south: number): { ok: boolean; reason?: string };
  /** The living town's vehicles: where each is (town studs) and what it is doing. */
  agents(): readonly AgentView[];
  /** A tap on a build, as a click on it does (a mover index taps that moving part). */
  tap(build: BuildId, mover?: number): void;
  /** Evening (true) or day; the light changes over a couple of seconds. */
  setEvening(on: boolean): void;
  /** Time of day in [0, 1]: 0 day, 0.5 golden-hour sunset, 1 evening. */
  setTimeOfDay(night: number): void;
  /** A grand opening at a build, as a set checked complete starts: the town turns out for it. */
  /** Smoke at a building: the fire engine is called out. */
  alarm(build: BuildId): void;
  /** Smoke under way, if any. */
  incident(): { readonly build: BuildId; readonly engine?: BuildId; readonly arrived: boolean } | undefined;
  celebrate(build: BuildId): void;
  /** Holds the living town still on these poses (none: as drawn now), for comparing pictures; null lets it go. */
  freeze(poses?: readonly FrozenPose[] | null): readonly FrozenPose[];
  /** Takes the wheel of a vehicle (undefined hands it back); keys then drive it. */
  drive(build: BuildId | undefined): void;
  /** Trees, flowers and lamps knocked down by a driven car and not yet standing again, as "x,z" (town studs). */
  knocked(): readonly string[];
  /** Opens the Build screen, as its toolbar button does; `builder` then works it. */
  openBuilder(): void;
  readonly builder: BuilderApi;
}

declare global {
  interface Window {
    __game?: GameApi;
  }
}

/** What the ground tools do in a city: paint tiles or zones, draw or remove roads. */
type CityBrush =
  | { readonly tool: "ground"; readonly kind: TileKind }
  | { readonly tool: "zone"; readonly zone: Zone }
  | { readonly tool: "road"; readonly curved: boolean }
  | { readonly tool: "unroad" };

/** Building IDs of scenery (trees and flowers), which are not placements. */
const SCENERY = "scenery:";

/** Session key for a crate being opened across the reload that loads its new stand-in. */
const UNPACK_PENDING = "brickleton.unpack";
/** A model just made on the Build screen, to bring to town after the reload that loads it. */
const BUILT_PENDING = "brickleton.built";
/** Session key for the crate a build on the Build screen was made for, across the reload that loads it. */
const BUILT_FOR = "brickleton.built-for";

/** Lot size for a set with no twin yet: it waits as a crate this big until a stand-in or twin exists. */
const CRATE_FOOTPRINT: Footprint = { width: 16, depth: 16 };

/** A build's footprint: the model's bounds rounded up to whole studs. */
function footprintOf(model: TownModel): Footprint {
  const [x0 = 0, , z0 = 0] = model.bounds.min;
  const [x1 = 0, , z1 = 0] = model.bounds.max;
  return {
    width: Math.max(1, Math.ceil((x1 - x0) / LDU_PER_STUD - 1e-6)),
    depth: Math.max(1, Math.ceil((z1 - z0) / LDU_PER_STUD - 1e-6)),
  };
}

const now = (): string => new Date().toISOString();

/** Town-drawn buildings for parked builds are named this plus the build's ID. */
const PARKED = "parked:";

/** An offset in a lot's own frame, turned with the lot (a quarter turn takes x, z to z, -x). */
function turnOffset(x: number, z: number, turns: Turns): [number, number] {
  return turns === 0 ? [x, z] : turns === 1 ? [z, -x] : turns === 2 ? [-x, -z] : [-z, x];
}

/** "free-2026-10-26-003734" -> "Free build 26 Oct 00:37". */
function freeName(key: string): string {
  const m = /^free-(\d{4})-(\d{2})-(\d{2})-(\d{2})(\d{2})/.exec(key);
  if (m === null) return key;
  const month = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(m[2]) - 1];
  return `Free build ${Number(m[3])} ${month} ${m[4]}:${m[5]}`;
}

export async function runGame(canvas: HTMLCanvasElement): Promise<void> {
  const viewport = createViewport(canvas, { look: "game" });
  // The Build screen is its own chunk, fetched while the town loads, so the town never waits to parse it.
  const builderLoading = import("./builder.ts");
  // The set's digital twin (pnpm import-reader set, pnpm bake), if this machine has one.
  const twinLoad = await loadModels(SET).catch(() => undefined);
  const twinModels = twinLoad?.models ?? [];
  // Free builds from the checker (pnpm import-reader free, pnpm bake free), if there are any.
  const freeLoad = await loadModels("free").catch(() => undefined);
  const freeModels = freeLoad?.models ?? [];
  // Generated stand-ins (pnpm standin <set>, or Open crate), keyed "standin-<set number>".
  const standinLoad = await loadModels("standin").catch(() => undefined);
  // Brickleton Island landmarks (pnpm brickleton-builds) and playable MOC vehicles (pnpm brickleton-vehicles / import-ldraw).
  const brickletonLoad = await loadModels("brickleton-island").catch(() => undefined);
  const mocLoad = await loadModels("moc").catch(() => undefined);
  // Scenery the city grows by itself (pnpm scenery): trees and flowers.
  const sceneryLoad = await loadModels("scenery").catch(() => undefined);
  // People (pnpm people <set>): each set's minifigures, and which come with which set.
  const peopleLoad = await loadModels("people").catch(() => undefined);
  const peopleModels = (peopleLoad?.models ?? []).map((m) => m.key);
  const figureNames = new Map(
    Object.entries(
      await fetch(`${BAKE_URL}/people/names.json`)
        .then((r) => (r.ok ? (r.json() as Promise<Record<string, string>>) : {}))
        .catch(() => ({})),
    ).map(([key, name]) => [key, `the ${String(name).toLowerCase()}`]),
  );
  const figuresOf: Record<string, string[]> = await fetch(`${BAKE_URL}/people/sets.json`)
    .then((r) => (r.ok ? (r.json() as Promise<Record<string, string[]>>) : {}))
    .catch(() => ({}));
  const models = [
    ...twinModels,
    ...freeModels,
    ...(standinLoad?.models ?? []),
    ...(brickletonLoad?.models ?? []),
    ...(mocLoad?.models ?? []),
    ...(sceneryLoad?.models ?? []),
    ...(peopleLoad?.models ?? []),
  ];
  /** The bake's first guess at what each model is (the player can change it), and its shape. */
  const modelTypes = new Map<string, BuildType>([
    ...(twinLoad?.types ?? []),
    ...(freeLoad?.types ?? []),
    ...(standinLoad?.types ?? []),
    ...(brickletonLoad?.types ?? []),
    ...(mocLoad?.types ?? []),
  ]);
  const modelShapes = new Map<string, string>([
    ...(twinLoad?.shapes ?? []),
    ...(freeLoad?.shapes ?? []),
    ...(standinLoad?.shapes ?? []),
    ...(brickletonLoad?.shapes ?? []),
    ...(mocLoad?.shapes ?? []),
  ]);
  const factsOf = (key: string): { type?: BuildType; shape?: string } => {
    const type = modelTypes.get(key);
    const shape = modelShapes.get(key);
    return { ...(type === undefined ? {} : { type }), ...(shape === undefined ? {} : { shape }) };
  };
  const modelIndex = new Map(models.map((m, i) => [m.key, i]));
  /** A free build's name: what its builder called it, or when it was made. */
  const freeNameOf = (m: TownModel): string =>
    m.name !== undefined && !m.name.startsWith("Free build") ? m.name : freeName(m.key);
  const rigs = new Map([
    ...(twinLoad?.rigs ?? []),
    ...(freeLoad?.rigs ?? []),
    ...(standinLoad?.rigs ?? []),
    ...(brickletonLoad?.rigs ?? []),
    ...(mocLoad?.rigs ?? []),
    ...(peopleLoad?.rigs ?? []),
  ]);
  /** The builds a newly bought set copy brings to town: its twin's models, or one crate. */
  const arrivals = (copy: string, setNumber: string, name: string): TownBuild[] => {
    const twins = setNumber === `${SET}-1` ? twinModels : [];
    if (twins.length === 0) return [{ id: `${copy}-crate`, name, footprint: CRATE_FOOTPRINT, set: copy }];
    return twins.map((m, i) => ({
      id: `${copy}-${m.key}`,
      name: `${name} · ${i + 1} of ${twins.length}`,
      footprint: footprintOf(m),
      set: copy,
      model: m.key,
      ...factsOf(m.key),
    }));
  };

  // ?preset=brickleton-island opens the Brickleton Island preset in its own isolated save slot so the player's
  // personal Brickleton save ("world") is never overwritten.
  const preset = presetFromSearch(window.location.search);
  const saveSlot = saveSlotFor(preset);
  // ?restore=before-city puts back the town as it was before it became a city, and
  // starts plainly from there (it is made a city again on this load unless ?keep-plates is given).
  const query = new URLSearchParams(window.location.search);
  if (query.get("restore") === "before-city") {
    const kept = await loadSave(`${saveSlot}-before-city`).catch(() => undefined);
    if (kept !== undefined) await writeSave(saveSlot, kept);
    // Once only: a reload (or a bookmark) of this address must not undo the town again.
    query.delete("restore");
    const rest = query.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${rest === "" ? "" : `?${rest}`}`);
  }
  // A save that can't be read is kept aside, never lost, and the town starts fresh.
  let store: World;
  let setAside: string | undefined;
  try {
    const saved = (await loadSave(saveSlot)) as SaveFile<WorldState, WorldEvent> | undefined;
    if (saved !== undefined && (saved.format !== SAVE_FORMAT || saved.version !== SAVE_VERSION)) {
      throw new Error(`save format ${String(saved.format)} version ${String(saved.version)}`);
    }
    store = new Store(worldModel, {}, saved);
  } catch (error) {
    setAside = `${saveSlot}-unreadable-${now().replaceAll(":", "-")}`;
    await writeSave(setAside, (await loadSave(saveSlot).catch(() => null)) ?? null).catch(() => undefined);
    console.error("the save could not be read; kept as", setAside, error);
    store = new Store(worldModel);
  }
  if (store.state.town.plates.width === 0) foundPreset(store, preset, now());
  else if (preset === "brickleton-island" && Object.keys(store.state.town.builds).length === 0) {
    populateBrickletonIsland(store, now());
  } else if (store.state.town.tiles === undefined && !query.has("keep-plates")) {
    // A baseplate town becomes a city: the save as it was is kept aside first.
    // Only once the old town is safely kept: without the backup it stays as it is for now.
    const kept = await writeSave(`${saveSlot}-before-city`, store.save()).then(
      () => true,
      () => false,
    );
    if (kept) store.propose({ to: "town", command: { kind: "make-city" } }, now());
  }
  // Builds learn what they are (if they don't know yet) and the studs they cover (from the latest
  // bake). One that can't stand where it is with them goes back to storage in the same change.
  let restored = 0;
  for (const b of Object.values(store.state.town.builds)) {
    if (b.model === undefined) continue;
    const facts = factsOf(b.model);
    const learn: WorldCommand[] = [];
    // The first bake called a house with a pier a plain building; the shape now shows its pier.
    const upgraded = b.type === "building" && facts.type === "waterfront";
    if ((b.type === undefined || upgraded) && facts.type !== undefined) {
      learn.push({ to: "town", command: { kind: "set-type", build: b.id, type: facts.type } });
    }
    // Shapes come from the bake and are never the player's, so a newer bake's shape replaces an older one.
    if (facts.shape !== undefined && b.shape !== facts.shape) {
      learn.push({ to: "town", command: { kind: "set-shape", build: b.id, shape: facts.shape } });
    }
    if (learn.length === 0 || store.propose({ to: "all", commands: learn }, now()).ok) continue;
    const placement = Object.values(store.state.town.placements).find((p) => p.build === b.id);
    if (placement === undefined) continue;
    const stored = store.propose(
      { to: "all", commands: [{ to: "town", command: { kind: "store", placement: placement.id } }, ...learn] },
      now(),
    );
    if (stored.ok) restored++;
  }
  // The rules can tighten (28 Oct: buildings keep off pavements); a build that can no longer stand
  // where it was goes back to storage, as on the city's arrival.
  for (const p of Object.values(store.state.town.placements)) {
    if (whyNot(store.state.town, p.build, p.x, p.z, p.turns, p.id) === undefined) continue;
    if (store.propose({ to: "town", command: { kind: "store", placement: p.id } }, now()).ok) restored++;
  }
  const autosave = debounced(300, (save: SaveFile<WorldState, WorldEvent>) => writeSave(saveSlot, save));
  const townState = (): TownState => store.state.town;

  const ground = createPlateGround();
  viewport.add(ground.root);
  const city = createCityGround();
  viewport.add(city.root);
  const ocean = createOcean({ viewport });
  viewport.add(ocean.root);
  const gazette = createGazette();
  const sound = createSound();
  /** A build or person as a headline names them: "the police helicopter", not "s0-b2m1". */
  const headlineName = (id: string): string => {
    const b = townState().builds[id];
    if (b !== undefined) {
      // What it is reads better than the set it came in ("the helicopter", not "Helicopter Arrest").
      const nouns: Partial<Record<BuildType, string>> = {
        vehicle: "the car",
        aircraft: "the helicopter",
        boat: "the boat",
        waterfront: "the dock house",
        building: "the house",
      };
      return (b.type === undefined ? undefined : nouns[b.type]) ?? b.name.replace(/ · \d+ of \d+$/, "");
    }
    // A person's ID is "<set copy>-person-fig-…-<n>".
    const fig = id.replace(/^.*person-/, "person-").replace(/-\d+$/, "");
    return figureNames.get(fig) ?? "a passer-by";
  };
  const pools = createLightPools();
  viewport.add(pools.root);
  /** Day (0) or evening (1), and how far the light has got there. */
  let nightWanted = 0;
  let nightNow = 0;
  const town = createTown(viewport, models);
  const preview = createFootprintPreview();
  viewport.add(preview.root);
  const markers = createLotMarkers();
  viewport.add(markers.root);
  const spotHints = createSpotHints();
  viewport.add(spotHints.root);
  const controls = createCityControls(viewport, canvas);
  viewport.setView(
    preset === "brickleton-island"
      ? { name: "mayor", position: [340, 150, 200], target: [120, 0, 0] }
      : { name: "mayor", position: [70, 90, 110], target: [0, 0, 0] },
  );
  const sceneryFor = preset === "brickleton-island" ? brickletonIslandScenery : sceneryOf;
  // The living town: vehicles out and about, doors that open. A set not checked yet, or with
  // pieces missing, stays put (it is drawn see-through or with its ghosts).
  const life = createLife(townState(), {
    viewport,
    controls,
    models,
    rigs,
    modelIndex,
    driveSide: preset === "brickleton-island" ? "right" : "left",
    scenery: sceneryFor,
    corner: () => ground.origin(),
    onDrawnChange: () => redraw(),
    lively: (b) => {
      const stage = b.set === undefined ? undefined : store.state.treasury.sets[b.set]?.stage;
      return stage !== "unchecked" && stage !== "missing";
    },
  });

  let mode: Mode = { kind: "idle" };
  let selected: PlacementId | undefined;
  /** The ground brush while painting plates, and the plate under the pointer. */
  let brush: PlateKind | undefined;
  let paintAt: { px: number; pz: number } | undefined;
  /** A city's ground tool, and the stroke or road being drawn with it. */
  let cityBrush: CityBrush | undefined;
  let stroke: Set<number> | undefined;
  let drawing: { from: Point; to: Point; bend?: Point; stage: "drag" | "bend" } | undefined;
  const painting = (): boolean => brush !== undefined || cityBrush !== undefined;
  /** Ground edits to take back, newest last: each the commands that put things as they were. */
  const undoStack: TownCommand[][] = [];
  let hud: Hud;

  const corner = () => ground.origin();
  /** World middle of a footprint placed at (x, z) studs from the town's corner. */
  const middle = (footprint: Footprint, x: number, z: number, turns: Turns) => {
    const area = footprintAt(footprint, x, z, turns);
    return { x: corner().x + x + area.width / 2, z: corner().z + z + area.depth / 2 };
  };

  /**
   * Which parts each build shows as missing: every missing line of its set matched to that many
   * parts of the same LDraw ID and colour in the set's twin, build by build in town order. A line
   * left over then matches the same mould under another LDraw variant letter (Rebrickable's 43723
   * is the model's 43723a), as catalogues differ on which variant a set used.
   */
  const missingParts = (): Map<string, number[]> => {
    const out = new Map<string, number[]>();
    const { missing } = store.state.treasury;
    const builds = Object.values(townState().builds);
    const mould = (id: string): string => id.replace(/^(\d+)[a-z]$/, "$1");
    for (const [setId, lines] of Object.entries(missing)) {
      const ofSet = builds.filter((b) => b.set === setId && b.model !== undefined);
      const taken = new Map<string, Set<number>>();
      for (const line of lines) {
        let left = line.quantity;
        const part = line.part.trim().toLowerCase();
        for (const same of [(id: string) => id === part, (id: string) => mould(id) === mould(part)]) {
          for (const build of ofSet) {
            if (left === 0) break;
            const model = models[modelIndex.get(build.model ?? "") ?? -1];
            const used = taken.get(build.id) ?? new Set<number>();
            model?.parts?.forEach((p, i) => {
              if (left > 0 && !used.has(i) && same(p.ldraw) && p.colour === line.colour) {
                used.add(i);
                left--;
              }
            });
            taken.set(build.id, used);
          }
        }
      }
      for (const [buildId, used] of taken)
        if (used.size > 0)
          out.set(
            buildId,
            [...used].sort((a, b) => a - b),
          );
    }
    return out;
  };

  /**
   * How a build shows on its lot: its model (missing parts as blueprint ghosts, with a tag of how
   * many to find); while its set is not checked yet, its model see-through inside construction tape
   * with a "build in progress" sign; a sealed crate when there is no model to show; and a sign
   * while its set is for sale or sold.
   */
  const lotOf = (
    build: TownBuild,
    x: number,
    z: number,
    turns: Turns,
    id: string,
    missing: ReadonlyMap<string, number[]>,
  ) => {
    const stage = build.set === undefined ? undefined : store.state.treasury.sets[build.set]?.stage;
    const model = build.model === undefined ? undefined : modelIndex.get(build.model);
    const area = footprintAt(build.footprint, x, z, turns);
    const lot = { x: corner().x + area.x, z: corner().z + area.z, width: area.width, depth: area.depth };
    const out: { building?: Building; markers: LotMarker[] } = { markers: [] };
    const ghosts = stage === "missing" ? (missing.get(build.id) ?? []) : [];
    if (model === undefined) {
      const owned = build.set === undefined ? undefined : store.state.treasury.sets[build.set];
      const label =
        owned === undefined
          ? undefined
          : {
              title: `${owned.setNumber.replace(/-1$/, "")} ${owned.name}`,
              caption: owned.theme === "" ? "Sealed · not built yet" : `${owned.theme} · sealed, not built yet`,
              image: `/local-api/set-image/${encodeURIComponent(owned.setNumber)}`,
            };
      out.markers.push({ kind: "crate", ...lot, ...(label === undefined ? {} : { label }) });
    } else {
      const m = middle(build.footprint, x, z, turns);
      const faded = stage === "unchecked";
      out.building = {
        id,
        model,
        x: m.x,
        z: m.z,
        turns,
        ...(ghosts.length > 0 ? { missing: ghosts } : {}),
        ...(faded ? { faded } : {}),
      };
      if (faded) out.markers.push({ kind: "in-progress", ...lot });
    }
    if (ghosts.length > 0) out.markers.push({ kind: "missing", count: ghosts.length, ...lot });
    if (stage === "listed") out.markers.push({ kind: "for-sale", ...lot });
    if (stage === "sold") out.markers.push({ kind: "sold", ...lot });
    return out;
  };

  /** What a selected placement holds, and what could go in it or moor at it, for its panel. */
  const insideOf = (placement: PlacementId | undefined) => {
    const state = townState();
    const p = placement === undefined ? undefined : state.placements[placement];
    const host = p === undefined ? undefined : state.builds[p.build];
    if (p === undefined || host === undefined || host.type === "prop") return undefined;
    const named = (b: TownBuild) => ({ id: b.id, name: b.name });
    const parked = Object.values(state.parked ?? {});
    const contents = parked.flatMap((x) => {
      const b = x.host === p.id ? state.builds[x.build] : undefined;
      return b === undefined ? [] : [named(b)];
    });
    const elsewhere = new Set(parked.map((x) => x.build));
    const others = Object.values(state.builds).filter((b) => b.id !== host.id && !elsewhere.has(b.id));
    return {
      contents,
      canPutIn: host.model === undefined ? [] : others.filter((b) => canBeParked(b) && b.type !== "boat").map(named),
      canMoor: host.type === "waterfront" ? others.filter((b) => b.type === "boat").map(named) : [],
    };
  };

  /** Where a placement's lot is now: where it stands, or where it is being moved to. */
  const hostPose = (
    placement: PlacementId,
  ): { middle: { x: number; z: number }; turns: Turns; footprint: Footprint } | undefined => {
    const p = townState().placements[placement];
    const build = p === undefined ? undefined : townState().builds[p.build];
    if (p === undefined || build === undefined) return undefined;
    const moving = mode.kind === "placing" && mode.placement === placement && mode.at !== undefined;
    const x = moving && mode.kind === "placing" && mode.at ? mode.at.x : p.x;
    const z = moving && mode.kind === "placing" && mode.at ? mode.at.z : p.z;
    const turns = moving && mode.kind === "placing" ? mode.turns : p.turns;
    return { middle: middle(build.footprint, x, z, turns), turns, footprint: build.footprint };
  };

  let groundShown: readonly PlateKind[] | undefined;
  let cityShown: { tiles?: unknown; roads?: unknown } = {};
  let sceneryShown: {
    tiles?: unknown;
    roads?: unknown;
    placements?: unknown;
    builds?: unknown;
    list: readonly (Scenery | BrickletonScenery)[];
  } = { list: [] };
  const redraw = (): void => {
    const state = townState();
    // The ground only changes with the plates; rebuilding it on every pointer move would waste frames.
    if (state.ground !== groundShown || state.tiles !== cityShown.tiles || state.roads !== cityShown.roads) {
      // A city draws its own ground; the plates then only set the town's size and corner.
      ground.set(state.plates.width, state.plates.depth, state.tiles === undefined ? state.ground : []);
      if (state.tiles !== undefined) city.set(ground.origin(), state.tiles, state.roads);
      ocean.root.visible = state.tiles !== undefined;
      if (state.tiles !== undefined) {
        ocean.setBounds(ground.origin(), state.plates.width * PLATE, state.plates.depth * PLATE);
      }
      controls.setBounds((state.plates.width * PLATE) / 2, (state.plates.depth * PLATE) / 2);
      groundShown = state.ground;
      cityShown = { tiles: state.tiles, roads: state.roads };
    }
    const buildings: Building[] = [];
    const lotMarkers: LotMarker[] = [];
    const show = (lot: { building?: Building; markers: LotMarker[] }) => {
      if (lot.building) buildings.push(lot.building);
      lotMarkers.push(...lot.markers);
    };
    const missing = missingParts();
    for (const p of Object.values(state.placements)) {
      const build = state.builds[p.build];
      if (build === undefined) continue;
      // While a placed build is being moved, it is drawn at the cursor instead.
      if (mode.kind === "placing" && mode.placement === p.id) continue;
      const lot = lotOf(build, p.x, p.z, p.turns, p.id, missing);
      // A living build (a vehicle out and about, a door that opens) is drawn by the living town.
      show(life.drawsBuild(build.id) ? { markers: lot.markers } : lot);
    }
    if (mode.kind === "placing" && mode.at !== undefined) {
      const build = state.builds[mode.build];
      if (build !== undefined) {
        show(lotOf(build, mode.at.x, mode.at.z, mode.turns, "preview", missing));
        const area = footprintAt(build.footprint, mode.at.x, mode.at.z, mode.turns);
        const fits = whyNot(state, mode.build, mode.at.x, mode.at.z, mode.turns, mode.placement) === undefined;
        preview.show(corner().x + area.x, corner().z + area.z, area.width, area.depth, fits ? "fits" : "blocked");
      }
    } else {
      const p = selected === undefined ? undefined : state.placements[selected];
      const build = p === undefined ? undefined : state.builds[p.build];
      if (brush !== undefined && paintAt !== undefined) {
        preview.show(corner().x + paintAt.px * PLATE, corner().z + paintAt.pz * PLATE, PLATE, PLATE, "selected");
      } else if (p && build) {
        const area = footprintAt(build.footprint, p.x, p.z, p.turns);
        preview.show(corner().x + area.x, corner().z + area.z, area.width, area.depth, "selected");
      } else {
        preview.hide();
      }
    }
    // Builds parked in others, posed in their host's frame (following the host while it moves).
    for (const parked of Object.values(state.parked ?? {})) {
      const host = hostPose(parked.host);
      const build = state.builds[parked.build];
      const model = build?.model === undefined ? undefined : modelIndex.get(build.model);
      if (host === undefined || build === undefined || model === undefined) continue;
      const [rx, rz] = turnOffset(parked.x, parked.z, host.turns);
      const stage = build.set === undefined ? undefined : store.state.treasury.sets[build.set]?.stage;
      const ghosts = stage === "missing" ? (missing.get(build.id) ?? []) : [];
      buildings.push({
        id: `${PARKED}${build.id}`,
        model,
        x: host.middle.x + rx,
        z: host.middle.z + rz,
        y: parked.y,
        turns: (host.turns + parked.turns) % 4,
        ...(ghosts.length > 0 ? { missing: ghosts } : {}),
        ...(stage === "unchecked" ? { faded: true } : {}),
      });
    }
    // Trees and flowers in the parks and on open grass, kept clear of every lot.
    if (state.tiles !== undefined) {
      if (
        sceneryShown.tiles !== state.tiles ||
        sceneryShown.roads !== state.roads ||
        sceneryShown.placements !== state.placements ||
        sceneryShown.builds !== state.builds
      ) {
        const lots = Object.values(state.placements).flatMap((p) => {
          const b = state.builds[p.build];
          return b === undefined ? [] : [footprintAt(b.footprint, p.x, p.z, p.turns)];
        });
        sceneryShown = {
          tiles: state.tiles,
          roads: state.roads,
          placements: state.placements,
          builds: state.builds,
          list: sceneryFor(state, lots),
        };
        pools.set(
          sceneryShown.list
            .filter((t) => t.kind === "lamp" || t.kind === "lamp-deco")
            .map((t) => ({ x: corner().x + t.x, z: corner().z + t.z })),
        );
      }
      // Knocked down by a driven car: drawn in pieces by the living town till it stands again.
      const down = life.knockedScenery();
      sceneryShown.list.forEach((t, i) => {
        const model = modelIndex.get(`scenery-${t.kind}`);
        if (model !== undefined && !down.has(`${t.x},${t.z}`)) {
          buildings.push({ id: `${SCENERY}${i}`, model, x: corner().x + t.x, z: corner().z + t.z, turns: t.turns });
        }
      });
    }
    town.setBuildings(buildings);
    markers.set(lotMarkers);
    const hinting = placingHints();
    spotHints.show(hinting.lots);
    // Placing a build that suits a zone: that zone tinted, and a word about it.
    const placingBuild = mode.kind === "placing" ? state.builds[mode.build] : undefined;
    const suits = placingBuild === undefined ? undefined : zoneFor(placingBuild);
    const zoned = suits !== undefined && (state.tiles?.zones.includes(suits) ?? false);
    if (cityBrush?.tool !== "zone") city.showZones(zoned, suits);
    const note = (): string | undefined => {
      if (mode.kind !== "placing" || placingBuild === undefined || suits === undefined || !zoned) return undefined;
      const at = mode.at;
      const inZone = at !== undefined && zoneShare(state, placingBuild, at.x, at.z, mode.turns, suits) >= 0.5;
      return inZone ? `Just right for the ${suits} zone` : `It would suit the ${suits} zone (tinted)`;
    };
    const zoneNote = note();
    hud.update(
      state,
      selected,
      mode.kind === "placing"
        ? {
            ...mode,
            ...(hinting.advice === undefined ? {} : { advice: hinting.advice }),
            ...(zoneNote === undefined ? {} : { note: zoneNote }),
          }
        : undefined,
      opened !== undefined,
      insideOf(selected),
      drivableOf(selected),
    );
  };
  const drivableOf = (placement: PlacementId | undefined) => {
    const build = placement === undefined ? undefined : townState().placements[placement]?.build;
    const how = build === undefined ? undefined : life.canDrive(build);
    return how === undefined || build === undefined
      ? undefined
      : { how, driving: life.driving() === build, inCar: life.inCar() };
  };

  store.subscribe(() => autosave(store.save()));

  const propose = (command: TownCommand): { ok: boolean; reason?: string } => {
    const result = store.propose({ to: "town", command }, now());
    if (!result.ok) hud.toast(result.reason);
    return result.ok ? { ok: true } : { ok: false, reason: result.reason };
  };

  /** Brings a free build (by its model key) to town storage, once. */
  const bringFree = (key: string): boolean => {
    const model = freeModels.find((m) => m.key === key);
    if (model === undefined) return false;
    if (townState().builds[key] !== undefined) return true;
    // Built for a crate, it is already in town as the crate's build: never a second copy.
    if (Object.values(townState().builds).some((b) => b.model === key)) return false;
    const build: TownBuild = {
      id: key,
      name: freeNameOf(model),
      footprint: footprintOf(model),
      model: key,
      ...factsOf(key),
    };
    return propose({ kind: "add-build", build }).ok;
  };

  const startPlacing = (build: BuildId, placement?: PlacementId): void => {
    const p = placement === undefined ? undefined : townState().placements[placement];
    mode = {
      kind: "placing",
      build,
      turns: p?.turns ?? 0,
      ...(placement === undefined ? {} : { placement }),
      ...(p === undefined ? {} : { at: { x: p.x, z: p.z } }),
    };
    selected = undefined;
    redraw();
  };

  /** Snap so the footprint's middle sits under the cursor. */
  /** Where the build being placed fits at its current turn: worked out once per turn. */
  const spotsNow = (): Spots | undefined => {
    if (mode.kind !== "placing") return undefined;
    if (mode.spots?.turns !== mode.turns) {
      mode.spots = { ...spotsFor(townState(), mode.build, mode.turns, mode.placement), turns: mode.turns };
    }
    return mode.spots;
  };

  /**
   * The spot nearest (x, z), within SNAP studs, where the build being placed fits; (x, z) itself
   * when nothing near fits, so the hint can say why. Getting close is enough: it settles in.
   */
  const SNAP = 12;
  const snapNear = (x: number, z: number): { x: number; z: number } => {
    const fits = spotsNow()?.fits ?? [];
    let best: { x: number; z: number; d: number } | undefined;
    for (const f of fits) {
      const d = Math.hypot(f.x - x, f.z - z);
      if (d <= SNAP && (best === undefined || d < best.d)) best = { ...f, d };
    }
    return best ?? { x, z };
  };

  /**
   * A few spots it fits, spread out, nearest the view first: outlined on the ground so the player
   * sees where it can go. And, when it fits nowhere, what to do about it.
   */
  const MAX_HINTS = 6;
  const placingHints = (): { lots: { x: number; z: number; width: number; depth: number }[]; advice?: string } => {
    if (mode.kind !== "placing") return { lots: [] };
    const build = townState().builds[mode.build];
    const spots = spotsNow();
    if (build === undefined || spots === undefined) return { lots: [] };
    const size = footprintAt(build.footprint, 0, 0, mode.turns);
    if (spots.fits.length === 0) {
      const names = spots.blockers.slice(0, 2).map((b) => b.name);
      const advice =
        names.length > 0
          ? `It fits nowhere this way round while ${names.join(" and ")} ${names.length > 1 ? "are" : "is"} in the way: press R to turn it, or move ${names.length > 1 ? "them" : "it"}`
          : `It fits nowhere this way round: press R to turn it, or paint ground (it goes ${whereItGoes(build.type)})`;
      return { lots: [], advice };
    }
    const t = controls.target();
    const toView = (f: { x: number; z: number }) =>
      Math.hypot(corner().x + f.x + size.width / 2 - t.x, corner().z + f.z + size.depth / 2 - t.z);
    // Spots in the zone it suits first (a gentle nudge), then nearest the view.
    const suits = zoneFor(build);
    const turns = mode.turns;
    const suited = (f: { x: number; z: number }) =>
      suits !== undefined && zoneShare(townState(), build, f.x, f.z, turns, suits) >= 0.5 ? 0 : 1;
    const chosen: { x: number; z: number }[] = [];
    for (const f of [...spots.fits]
      .map((f) => ({ f, rank: suited(f), view: toView(f) }))
      .sort((a, b) => a.rank - b.rank || a.view - b.view)
      .map((x) => x.f)) {
      const apart = chosen.every((c) => Math.abs(c.x - f.x) >= size.width + 2 || Math.abs(c.z - f.z) >= size.depth + 2);
      if (apart) chosen.push(f);
      if (chosen.length >= MAX_HINTS) break;
    }
    return {
      lots: chosen.map((c) => ({ x: corner().x + c.x, z: corner().z + c.z, width: size.width, depth: size.depth })),
    };
  };

  const hover = (worldX: number, worldZ: number): void => {
    if (mode.kind !== "placing") return;
    const build = townState().builds[mode.build];
    if (build === undefined) return;
    const area = footprintAt(build.footprint, 0, 0, mode.turns);
    const at = snapNear(
      Math.round(worldX - corner().x - area.width / 2),
      Math.round(worldZ - corner().z - area.depth / 2),
    );
    if (mode.at?.x === at.x && mode.at.z === at.z) return;
    mode.at = at;
    redraw();
  };

  const commit = (): { ok: boolean; reason?: string } => {
    if (mode.kind !== "placing" || mode.at === undefined) return { ok: false, reason: "nothing to place" };
    const { build, placement, turns, at } = mode;
    const result =
      placement === undefined
        ? propose({ kind: "place", build, x: at.x, z: at.z, turns })
        : propose({ kind: "move", placement, x: at.x, z: at.z, turns });
    if (result.ok) {
      mode = { kind: "idle" };
      selected = placement ?? Object.values(townState().placements).find((p) => p.build === build)?.id;
      redraw();
    }
    return result;
  };

  const turn = (): void => {
    if (mode.kind === "placing") {
      mode.turns = ((mode.turns + 1) % 4) as Turns;
      if (mode.at !== undefined) mode.at = snapNear(mode.at.x, mode.at.z);
      redraw();
      return;
    }
    const p = selected === undefined ? undefined : townState().placements[selected];
    if (p === undefined) return;
    if (propose({ kind: "move", placement: p.id, x: p.x, z: p.z, turns: ((p.turns + 1) % 4) as Turns }).ok) redraw();
  };

  const cancel = (): void => {
    mode = { kind: "idle" };
    redraw();
  };

  /** How far to stand back to see a build of this footprint whole. */
  const viewDistance = (footprint: Footprint): number =>
    Math.max(70, 30 + 1.8 * Math.max(footprint.width, footprint.depth));

  /**
   * An opened build: the camera close on it and the build shown brick by brick. Where the camera
   * was is kept, so closing goes back there.
   */
  let opened: { placement: PlacementId; back: { x: number; z: number; distance: number } } | undefined;
  const closeOpened = (): void => {
    if (opened === undefined) return;
    const i = town.buildings().findIndex((b) => b.id === opened?.placement);
    if (i >= 0) void town.setFull(i, false);
    controls.frame(opened.back.x, opened.back.z, opened.back.distance);
    opened = undefined;
  };
  const open = (placement: PlacementId): void => {
    const p = townState().placements[placement];
    const build = p === undefined ? undefined : townState().builds[p.build];
    if (p === undefined || build === undefined) return;
    const back = opened?.back ?? { ...controls.target(), distance: controls.distance() };
    closeOpened();
    selected = placement;
    opened = { placement, back };
    const centre = middle(build.footprint, p.x, p.z, p.turns);
    controls.frame(centre.x, centre.z, viewDistance(build.footprint) * 0.8);
    redraw();
    // A see-through or blueprint build is already brick by brick; any other opens as full bricks.
    const i = town.buildings().findIndex((b) => b.id === placement);
    const shown = town.buildings()[i];
    if (shown !== undefined && shown.faded !== true && (shown.missing?.length ?? 0) === 0) void town.setFull(i, true);
  };

  const select = (placement: PlacementId | undefined): void => {
    if (opened !== undefined && opened.placement !== placement) closeOpened();
    selected = placement;
    redraw();
  };

  /**
   * Says what a build is. A placed build whose ground doesn't suit its new type goes back to
   * storage and is picked up to be placed again, in one change.
   */
  const setType = (build: BuildId, type: BuildType): void => {
    const command: WorldCommand = { to: "town", command: { kind: "set-type", build, type } };
    const placement = Object.values(townState().placements).find((p) => p.build === build);
    const first = store.propose(command, now());
    if (first.ok) {
      redraw();
      return;
    }
    if (placement === undefined) {
      hud.toast(first.reason);
      return;
    }
    const moved = store.propose(
      { to: "all", commands: [{ to: "town", command: { kind: "store", placement: placement.id } }, command] },
      now(),
    );
    if (!moved.ok) {
      hud.toast(moved.reason);
      return;
    }
    closeOpened();
    selected = undefined;
    hud.toast(`It can't stay where it was as a ${TYPE_NAMES[type].toLowerCase()}: put it somewhere new`);
    placeFromStorage(build);
  };

  /**
   * Opens a crate: the set's generated stand-in takes its place. The stand-in is made on first
   * opening (the dev server runs pnpm standin, a few seconds), then the page reloads to draw it and
   * finishes opening. A stand-in that can't stand where the crate did goes to be placed again.
   */
  let unpacking = false;
  const unpack = async (build: BuildId): Promise<void> => {
    const b = townState().builds[build];
    const owned = b?.set === undefined ? undefined : store.state.treasury.sets[b.set];
    if (b === undefined || owned === undefined || b.model !== undefined || unpacking) return;
    const key = `standin-${owned.setNumber}`;
    const model = models[modelIndex.get(key) ?? -1];
    if (model !== undefined) {
      unpackAs(build, key, model);
      return;
    }
    unpacking = true;
    hud.toast(`Opening ${owned.name}: building a stand-in from its parts list…`);
    try {
      const response = await fetch(`/local-api/standin/${encodeURIComponent(owned.setNumber)}`, { method: "POST" });
      const body = (await response.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!response.ok || body.ok !== true) {
        hud.toast(body.error ?? `No stand-in could be made (HTTP ${response.status})`);
        return;
      }
      try {
        sessionStorage.setItem(UNPACK_PENDING, build);
      } catch {
        // Without session storage, Open crate again after the reload finishes it.
      }
      location.reload();
    } catch (error) {
      hud.toast(error instanceof Error ? error.message : String(error));
    } finally {
      unpacking = false;
    }
  };
  const unpackAs = (build: BuildId, key: string, model: TownModel): void => {
    const command: WorldCommand = {
      to: "town",
      command: { kind: "unpack", build, model: key, footprint: footprintOf(model), ...factsOf(key) },
    };
    const first = store.propose(command, now());
    if (first.ok) {
      hud.toast(`${townState().builds[build]?.name ?? "It"} is out of its crate`);
      redraw();
      return;
    }
    const placement = Object.values(townState().placements).find((p) => p.build === build);
    if (placement === undefined) {
      hud.toast(first.reason);
      return;
    }
    const moved = store.propose(
      { to: "all", commands: [{ to: "town", command: { kind: "store", placement: placement.id } }, command] },
      now(),
    );
    if (!moved.ok) {
      hud.toast(moved.reason);
      return;
    }
    selected = undefined;
    hud.toast("Out of its crate, it needs a new spot: put it somewhere");
    placeFromStorage(build);
  };

  /** A model's footprint and height, studs: what room it needs inside another. */
  const sizeOf = (build: TownBuild): { width: number; depth: number; height: number } | undefined => {
    const model = build.model === undefined ? undefined : models[modelIndex.get(build.model) ?? -1];
    if (model === undefined) return undefined;
    const [, y0 = 0] = model.bounds.min;
    const [, y1 = 0] = model.bounds.max;
    return { ...build.footprint, height: (y1 - y0) / LDU_PER_STUD };
  };

  /** Whether a build may go in or on others: not buildings, and only builds with a model. */
  const canBeParked = (build: TownBuild): boolean =>
    build.model !== undefined && build.type !== "building" && build.type !== "waterfront";

  /**
   * Puts a build in (or, without room inside, on) a placed one: the room is found in the host's
   * own bricks, and the build is parked there, coming out of town or storage in the same change.
   */
  const putIn = async (build: BuildId, host: PlacementId): Promise<void> => {
    const state = townState();
    const hostPlacement = state.placements[host];
    const hostBuild = hostPlacement === undefined ? undefined : state.builds[hostPlacement.build];
    const hostModel = hostBuild?.model === undefined ? undefined : modelIndex.get(hostBuild.model);
    const item = state.builds[build];
    const size = item === undefined ? undefined : sizeOf(item);
    if (hostPlacement === undefined || hostBuild === undefined || hostModel === undefined || !item || !size) return;
    const taken = Object.values(state.parked ?? {})
      .filter((p) => p.host === host)
      .flatMap((p) => {
        const other = state.builds[p.build];
        const s2 = other === undefined ? undefined : sizeOf(other);
        return s2 === undefined
          ? []
          : [{ x: p.x, z: p.z, y: p.y, turns: (p.turns % 2) as 0 | 1, covered: true, ...s2 }];
      });
    const spot = await town.roomIn(hostModel, size, taken);
    if (spot === undefined) {
      hud.toast(`There's no room in or on ${hostBuild.name} for ${item.name}`);
      return;
    }
    const out = Object.values(townState().placements).find((p) => p.build === build);
    const park: WorldCommand = {
      to: "town",
      command: { kind: "park", build, host, x: spot.x, z: spot.z, y: spot.y, turns: spot.turns },
    };
    const result = store.propose(
      out === undefined
        ? park
        : { to: "all", commands: [{ to: "town", command: { kind: "store", placement: out.id } }, park] },
      now(),
    );
    if (!result.ok) hud.toast(result.reason);
    else hud.toast(`${item.name} is ${spot.covered ? "in" : "on"} ${hostBuild.name}`);
    redraw();
  };

  /** Takes a parked build out and picks it up to be placed in town. */
  const takeOut = (build: BuildId): void => {
    if (!propose({ kind: "unpark", build }).ok) return;
    placeFromStorage(build);
  };

  /**
   * Moors a boat at a waterfront build: the spot on the water touching its pier (or, with no
   * pier known, the build), nearest the pier's middle, that core accepts.
   */
  const moor = (boat: BuildId, host: PlacementId): void => {
    const state = townState();
    const hostPlacement = state.placements[host];
    const hostBuild = hostPlacement === undefined ? undefined : state.builds[hostPlacement.build];
    const boatBuild = state.builds[boat];
    if (hostPlacement === undefined || hostBuild === undefined || boatBuild === undefined) return;
    const studs = coveredAt(hostBuild, hostPlacement.x, hostPlacement.z, hostPlacement.turns);
    const pier = studs.some((c) => c.cell === "~") ? studs.filter((c) => c.cell === "~") : studs;
    const at = new Set(pier.map((c) => `${c.x},${c.z}`));
    const cx = pier.reduce((n, c) => n + c.x, 0) / pier.length;
    const cz = pier.reduce((n, c) => n + c.z, 0) / pier.length;
    const out = Object.values(state.placements).find((p) => p.build === boat);
    const area = footprintAt(hostBuild.footprint, hostPlacement.x, hostPlacement.z, hostPlacement.turns);
    let best: { x: number; z: number; turns: Turns; score: number } | undefined;
    for (const turns of [0, 1, 2, 3] as const) {
      const size = footprintAt(boatBuild.footprint, 0, 0, turns);
      for (let z = area.z - size.depth - 1; z <= area.z + area.depth + 1; z++) {
        for (let x = area.x - size.width - 1; x <= area.x + area.width + 1; x++) {
          const middleX = x + size.width / 2;
          const middleZ = z + size.depth / 2;
          const score = Math.hypot(middleX - cx, middleZ - cz);
          if (best !== undefined && score >= best.score) continue;
          if (whyNot(state, boat, x, z, turns, out?.id) !== undefined) continue;
          // Alongside: some stud of the boat right next to the pier.
          const touching = coveredAt(boatBuild, x, z, turns).some((c) =>
            [
              [1, 0],
              [-1, 0],
              [0, 1],
              [0, -1],
            ].some(([dx = 0, dz = 0]) => at.has(`${c.x + dx},${c.z + dz}`)),
          );
          if (touching) best = { x, z, turns, score };
        }
      }
    }
    if (best === undefined) {
      hud.toast(`There's no water beside ${hostBuild.name} for ${boatBuild.name}`);
      return;
    }
    const ok =
      out === undefined
        ? propose({ kind: "place", build: boat, x: best.x, z: best.z, turns: best.turns }).ok
        : propose({ kind: "move", placement: out.id, x: best.x, z: best.z, turns: best.turns }).ok;
    if (ok) hud.toast(`${boatBuild.name} is moored at ${hostBuild.name}`);
    redraw();
  };

  /**
   * From storage: the build starts on the spot that suits it nearest where the camera looks, in view, so it is plain
   * what Place did.
   */
  const placeFromStorage = (build: BuildId): void => {
    closeOpened();
    startPlacing(build);
    const b = townState().builds[build];
    if (b === undefined || mode.kind !== "placing") return;
    // The nearest spot that suits it, any way round; with none, it waits in view with advice.
    const t = controls.target();
    const look = { x: t.x - corner().x, z: t.z - corner().z };
    const spot = ([0, 1, 2, 3] as const)
      .map((turns) => {
        const at = nearestFit(townState(), build, turns, look.x, look.z);
        const m = at === undefined ? undefined : middle(b.footprint, at.x, at.z, turns);
        return { turns, at, far: m === undefined ? Number.POSITIVE_INFINITY : Math.hypot(m.x - t.x, m.z - t.z) };
      })
      .reduce((a, c) => (c.far < a.far ? c : a));
    if (spot.at === undefined) {
      const size = footprintAt(b.footprint, 0, 0, 0);
      mode.at = {
        x: Math.round(t.x - corner().x - size.width / 2),
        z: Math.round(t.z - corner().z - size.depth / 2),
      };
      redraw();
      return;
    }
    mode.turns = spot.turns;
    mode.at = { x: spot.at.x, z: spot.at.z };
    const centre = middle(b.footprint, spot.at.x, spot.at.z, spot.turns);
    controls.frame(centre.x, centre.z, viewDistance(b.footprint));
    redraw();
  };

  hud = createHud(
    {
      place: placeFromStorage,
      move: () => {
        const p = selected === undefined ? undefined : townState().placements[selected];
        closeOpened();
        if (p) startPlacing(p.build, p.id);
      },
      open: () => {
        if (selected === undefined) return;
        if (opened?.placement === selected) {
          closeOpened();
          redraw();
        } else open(selected);
      },
      putIn: (build) => {
        if (selected !== undefined) void putIn(build, selected);
      },
      moor: (boat) => {
        if (selected !== undefined) moor(boat, selected);
      },
      takeOut,
      unpack: () => {
        const p = selected === undefined ? undefined : townState().placements[selected];
        if (p) void unpack(p.build);
      },
      buildCrate: () => {
        const p = selected === undefined ? undefined : townState().placements[selected];
        const b = p === undefined ? undefined : townState().builds[p.build];
        const owned = b?.set === undefined ? undefined : store.state.treasury.sets[b.set];
        if (p === undefined || b === undefined || owned === undefined) return;
        buildingFor = p.build;
        builder.open({ set: owned.setNumber, name: owned.name });
      },
      setType: (type) => {
        const p = selected === undefined ? undefined : townState().placements[selected];
        if (p) setType(p.build, type);
      },
      turn,
      store: () => {
        closeOpened();
        if (selected !== undefined && propose({ kind: "store", placement: selected }).ok) {
          selected = undefined;
          redraw();
        }
      },
      deselect: () => select(undefined),
      cancel,
      drive: () => {
        const build = selected === undefined ? undefined : townState().placements[selected]?.build;
        if (build === undefined) return;
        life.drive(life.driving() === build ? undefined : build);
        redraw();
      },
      // A free build is the user's own design: no set, so it is never a crate and has no stage.
      bringFree: (key) => {
        bringFree(key);
        redraw();
      },
    },
    freeModels.map((m) => ({ key: m.key, name: freeNameOf(m) })),
  );

  // Mouse: a click (not a drag) places, selects or deselects; moving the mouse moves what is being placed.
  const ndc = (event: MouseEvent): { x: number; y: number } => {
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((event.clientX - rect.left) / rect.width) * 2 - 1,
      y: -((event.clientY - rect.top) / rect.height) * 2 + 1,
    };
  };
  /** The placement whose lot covers a ground point (world studs), for clicks that miss the model. */
  const placementAt = (x: number, z: number): PlacementId | undefined => {
    const state = townState();
    for (const p of Object.values(state.placements)) {
      const build = state.builds[p.build];
      if (build === undefined) continue;
      const area = footprintAt(build.footprint, p.x, p.z, p.turns);
      const lx = x - corner().x;
      const lz = z - corner().z;
      if (lx >= area.x && lx < area.x + area.width && lz >= area.z && lz < area.z + area.depth) return p.id;
    }
    return undefined;
  };
  /** What is under a screen point: the build hit, or else the lot the ground point falls in. */
  const placementUnder = (event: MouseEvent): PlacementId | undefined => {
    const p = ndc(event);
    const living = life.pick(p.x, p.y);
    if (living !== undefined) return living.placement;
    const hit = town.pick(p.x, p.y);
    // A parked build selects its host, whose panel lists what is in it.
    if (hit !== undefined && hit.id.startsWith(PARKED)) return townState().parked?.[hit.id.slice(PARKED.length)]?.host;
    if (hit !== undefined && hit.id !== "preview" && !hit.id.startsWith(SCENERY)) return hit.id;
    const g = groundAt(viewport, p.x, p.y);
    return g === undefined ? undefined : placementAt(g.x, g.z);
  };

  // Where the pointer is (CSS pixels in the canvas), for edge panning and following after a pan.
  let pointer: { x: number; y: number; inside: boolean } = { x: 0, y: 0, inside: false };
  const hoverPointer = (): void => {
    const rect = canvas.getBoundingClientRect();
    const g = groundAt(viewport, (pointer.x / rect.width) * 2 - 1, -(pointer.y / rect.height) * 2 + 1);
    if (g !== undefined) hover(g.x, g.z);
  };

  let down: { x: number; y: number; onSelected: boolean; placing: boolean } | undefined;
  canvas.addEventListener("pointerleave", () => {
    pointer = { ...pointer, inside: false };
  });
  canvas.addEventListener("pointermove", (event) => {
    const rect = canvas.getBoundingClientRect();
    pointer = { x: event.clientX - rect.left, y: event.clientY - rect.top, inside: true };
    const p = ndc(event);
    const g = groundAt(viewport, p.x, p.y);
    if (g === undefined) return;
    if (cityBrush !== undefined) {
      cityMove(g.x - corner().x, g.z - corner().z);
      return;
    }
    if (brush !== undefined) {
      const px = Math.floor((g.x - corner().x) / PLATE);
      const pz = Math.floor((g.z - corner().z) / PLATE);
      const inside = px >= 0 && pz >= 0 && px < townState().plates.width && pz < townState().plates.depth;
      const next = inside ? { px, pz } : undefined;
      if (next?.px !== paintAt?.px || next?.pz !== paintAt?.pz) {
        paintAt = next;
        redraw();
      }
      return;
    }
    hover(g.x, g.z);
  });
  canvas.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    // While placing, a left drag carries the build (the view pans at the screen's edge instead).
    if (mode.kind === "placing") {
      controls.setEnabled(false);
      down = { x: event.clientX, y: event.clientY, onSelected: false, placing: true };
      return;
    }
    if (cityBrush !== undefined) {
      cityDown(event);
      return;
    }
    const under = brush === undefined ? placementUnder(event) : undefined;
    // Pressing on the selected build picks it up: drag it, and let go to put it down.
    const onSelected = mode.kind === "idle" && under !== undefined && under === selected;
    down = { x: event.clientX, y: event.clientY, onSelected, placing: false };
    if (onSelected && selected !== undefined) {
      controls.setEnabled(false);
      const p = townState().placements[selected];
      if (p) {
        closeOpened();
        startPlacing(p.build, p.id);
      }
    }
  });
  canvas.addEventListener("pointerup", (event) => {
    if (cityBrush !== undefined && event.button === 0) {
      cityUp();
      controls.setEnabled(true);
      return;
    }
    if (event.button !== 0 || down === undefined) return;
    const moved = Math.hypot(event.clientX - down.x, event.clientY - down.y) > 5;
    const { onSelected: wasDrag, placing } = down;
    down = undefined;
    controls.setEnabled(true);
    if (placing) {
      commit();
      return;
    }
    if (wasDrag) {
      if (moved && !commit().ok) cancel();
      else if (!moved) cancel();
      return;
    }
    if (moved) return; // a camera pan
    if (brush !== undefined) {
      if (paintAt !== undefined && townState().ground[paintAt.pz * townState().plates.width + paintAt.px] !== brush) {
        propose({ kind: "set-plate", px: paintAt.px, pz: paintAt.pz, plate: brush });
        redraw();
      }
      return;
    }
    // A tap: a car beeps and sets off, a door swings; and it is selected, as any build is.
    const p = ndc(event);
    const living = life.pick(p.x, p.y);
    if (living !== undefined) {
      life.tap(living.build, living.mover);
      if (living.mover !== undefined) sound.click();
    } else {
      // A still build: a tap on a door or flap swings it; anyone inside on an errand comes out.
      const hit = town.pick(p.x, p.y);
      const build = hit === undefined ? undefined : townState().placements[hit.id]?.build;
      const mover = build === undefined || hit === undefined ? undefined : life.moverOf(build, hit.partIndex);
      if (build !== undefined && mover !== undefined) {
        life.tap(build, mover);
        sound.click();
      } else if (build !== undefined) life.tap(build);
    }
    select(placementUnder(event));
  });
  canvas.addEventListener("dblclick", (event) => {
    if (mode.kind === "placing" || painting()) return;
    const under = placementUnder(event);
    if (under !== undefined) open(under);
  });

  // Panning without the mouse: arrow keys or WASD, and a build held near the screen's edge.
  const held = new Set<string>();
  const PAN_KEYS: Readonly<Record<string, readonly [number, number]>> = {
    arrowleft: [-1, 0],
    a: [-1, 0],
    arrowright: [1, 0],
    d: [1, 0],
    arrowup: [0, 1],
    w: [0, 1],
    arrowdown: [0, -1],
    s: [0, -1],
  };
  window.addEventListener("keydown", (event) => {
    if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
    if (event.target instanceof HTMLSelectElement) return;
    const key = event.key.toLowerCase();
    // V: the view from the seat, or back to the one from behind.
    if (key === "v" && life.driving() !== undefined && !event.repeat) {
      life.setInCar(!life.inCar());
      redraw();
      event.preventDefault();
      return;
    }
    if (life.key(key, true)) {
      event.preventDefault();
      return;
    }
    // While placing, the arrows nudge the build a stud at a time, as the camera faces; WASD pans.
    if (mode.kind === "placing" && mode.at !== undefined && key.startsWith("arrow")) {
      const [right, forward] = PAN_KEYS[key] ?? [0, 0];
      const t = controls.target();
      const fx = t.x - viewport.camera.position.x;
      const fz = t.z - viewport.camera.position.z;
      const dx = right * -fz + forward * fx;
      const dz = right * fx + forward * fz;
      const step = Math.abs(dx) >= Math.abs(dz) ? { x: Math.sign(dx), z: 0 } : { x: 0, z: Math.sign(dz) };
      mode.at = { x: mode.at.x + step.x, z: mode.at.z + step.z };
      redraw();
      event.preventDefault();
      return;
    }
    if (key in PAN_KEYS) {
      held.add(key);
      event.preventDefault();
    }
  });
  window.addEventListener("keyup", (event) => {
    held.delete(event.key.toLowerCase());
    life.key(event.key, false);
  });
  // Keys let go while the window was elsewhere would otherwise stay down: a car at full throttle.
  window.addEventListener("blur", () => life.releaseKeys());
  window.addEventListener("blur", () => held.clear());
  let lastFrame = performance.now();
  const EDGE = 56;
  viewport.onBeforeFrame(() => {
    const t = performance.now();
    const dt = Math.min(0.05, (t - lastFrame) / 1000);
    lastFrame = t;
    // Evening comes on, or goes, over a couple of seconds.
    if (nightNow !== nightWanted) {
      nightNow += Math.sign(nightWanted - nightNow) * Math.min(Math.abs(nightWanted - nightNow), dt * 0.6);
      viewport.setNight(nightNow);
      ground.setNight(nightNow);
      ocean.setNight(nightNow);
    }
    pools.update();
    const happened = life.drain();
    gazette.report(happened, headlineName);
    sound.play(happened);
    // Editing pauses the living town: everything goes home and holds still.
    life.pause(mode.kind === "placing" || opened !== undefined || painting());
    if (life.driving() !== undefined) return;
    let right = 0;
    let forward = 0;
    for (const key of held) {
      const [r, f] = PAN_KEYS[key] ?? [0, 0];
      right += r;
      forward += f;
    }
    if (mode.kind === "placing" && pointer.inside) {
      const rect = canvas.getBoundingClientRect();
      // Stronger the nearer the edge: 0 at EDGE pixels in, 1 at the edge.
      const push = (d: number) => Math.max(0, (EDGE - d) / EDGE);
      right += push(rect.width - pointer.x) - push(pointer.x);
      forward += push(pointer.y) - push(rect.height - pointer.y);
    }
    if (right === 0 && forward === 0) return;
    // About a screen's worth a second, whatever the zoom.
    const speed = controls.distance() * 0.9 * dt;
    controls.pan(right * speed, forward * speed);
    if (mode.kind === "placing" && pointer.inside) hoverPointer();
  });

  window.addEventListener("keydown", (event) => {
    if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
    if (event.target instanceof HTMLSelectElement) return;
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "z" && cityBrush !== undefined) {
      event.preventDefault();
      undoGround();
    } else if (event.key === "r" || event.key === "R") turn();
    else if (event.key === "Enter" && mode.kind === "placing") {
      const result = commit();
      if (!result.ok && result.reason) hud.toast(result.reason);
    } else if (event.key === "Escape") {
      if (life.driving() !== undefined) {
        life.drive(undefined);
        redraw();
      } else if (drawing !== undefined) {
        drawing = undefined;
        city.previewRoad(undefined);
      } else if (painting()) setBrush(undefined);
      else if (mode.kind === "placing") cancel();
      else if (opened !== undefined) {
        closeOpened();
        redraw();
      } else select(undefined);
    } else if ((event.key === "Delete" || event.key === "Backspace") && selected !== undefined) {
      if (propose({ kind: "store", placement: selected }).ok) select(undefined);
    }
  });

  /** A set checked complete makes the front page: a grand opening (kid-facing). */
  function openings(events: readonly { readonly type: string }[]): void {
    for (const e of events) {
      if (e.type !== "treasury.stage-set") continue;
      const { set: id, stage } = e as { type: string; set: string; stage: string };
      const set = store.state.treasury.sets[id];
      if (stage !== "complete" || set === undefined) continue;
      gazette.grandOpening(set.name, `/local-api/set-image/${set.setNumber}`);
      // The town turns out for it: at its building if it has one in town, else whatever of it is.
      const t = townState();
      const placed = Object.values(t.placements)
        .map((p) => t.builds[p.build])
        .filter((b) => b?.set === id);
      const at = placed.find((b) => b?.type === "building") ?? placed[0];
      if (at !== undefined) life.celebrate(at.id);
    }
  }

  /**
   * Who is out walking: each set's minifigures (when its figures have been made, pnpm people),
   * starting by the first of its builds in town, or in the middle of town. A set not yet checked
   * stays in its box.
   */
  let peopleShown = "";
  function peopleChanged(): void {
    const t = townState();
    const list: Person[] = [];
    for (const [copy, set] of Object.entries(store.state.treasury.sets)) {
      if (set.stage === "unchecked" || set.stage === "sold") continue;
      const figs = figuresOf[set.setNumber.includes("-") ? set.setNumber : `${set.setNumber}-1`] ?? [];
      const lot = Object.values(t.placements).find((p) => t.builds[p.build]?.set === copy);
      const b = lot === undefined ? undefined : t.builds[lot.build];
      const area = lot === undefined || b === undefined ? undefined : footprintAt(b.footprint, lot.x, lot.z, lot.turns);
      const centre =
        area === undefined
          ? { x: (t.plates.width * PLATE) / 2, z: (t.plates.depth * PLATE) / 2 }
          : { x: area.x + area.width / 2, z: area.z + area.depth / 2 };
      figs.forEach((model) => {
        if (!modelIndex.has(model)) return;
        // Spread out in a spiral round the set's lot, so they don't all set off from one spot.
        const k = list.length;
        const r = 12 + k * 7;
        const start = {
          x: Math.min(t.plates.width * PLATE - 2, Math.max(2, centre.x + Math.cos(k * 2.4) * r)),
          z: Math.min(t.plates.depth * PLATE - 2, Math.max(2, centre.z + Math.sin(k * 2.4) * r)),
        };
        // Two of the same figure in one set are two people.
        list.push({ id: `${copy}-${model}-${k}`, model, start });
      });
    }
    if (preset === "brickleton-island") {
      list.push(...brickletonIslandResidents(peopleModels));
    }
    const key = JSON.stringify(list);
    if (key === peopleShown) return;
    peopleShown = key;
    life.setPeople(list);
  }

  /** A purchase arrives in town: each set's builds go to storage in the same change as the purchase. */
  const buyAndArrive = (command: TreasuryCommand & { kind: "buy-set" | "buy-bundle" }): WorldCommand => {
    const bought = command.kind === "buy-set" ? [command.set] : command.sets;
    const first = store.state.treasury.nextSet;
    return {
      to: "all",
      commands: [
        { to: "treasury", command },
        ...bought.flatMap((set, i) => {
          const number = set.setNumber.trim();
          const setNumber = /-\d+$/.test(number) ? number : `${number}-1`;
          // Copy IDs are given out in order, so the i-th set of this purchase gets the next ones.
          return arrivals(`s${(first + i).toString(36)}`, setNumber, set.name.trim()).map(
            (build): WorldCommand => ({ to: "town", command: { kind: "add-build", build } }),
          );
        }),
      ],
    };
  };
  const treasurer = createTreasurer(
    (command) => {
      const world: WorldCommand =
        command.kind === "buy-set" || command.kind === "buy-bundle"
          ? buyAndArrive(command)
          : { to: "treasury", command };
      const result = store.propose(world, now());
      if (!result.ok) hud.toast(result.reason);
      return result.ok;
    },
    (message) => hud.toast(message),
    (open) => toggled("treasurer", open),
  );
  const colours = (await fetch("/local-data/bake/colours.json")
    .then((r) => (r.ok ? r.json() : {}))
    .catch(() => ({}))) as ColourNames;
  const parts = createPartsScreen(
    colours,
    (command) => {
      const result = store.propose({ to: "treasury", command }, now());
      if (!result.ok) hud.toast(result.reason);
      return result.ok;
    },
    (message) => hud.toast(message),
    (open) => toggled("parts", open),
  );
  // One toolbar for the drawers: opening one closes the other, and it hides while one is open.
  const toolbar = document.createElement("div");
  toolbar.className = "hud panel toolbar";
  const tool = (label: string, open: () => void): HTMLButtonElement => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    b.addEventListener("click", open);
    toolbar.append(b);
    return b;
  };
  // Ground tools. A city: paint ground and zones by dragging, draw roads (straight, or curved: drag
  // the ends, then pull the bend and click), remove a road with a click, grow the town. A baseplate
  // town: pick a plate kind and click plates. Core refuses anything a build would lose.
  const brushes = document.createElement("div");
  brushes.className = "hud panel brushes";
  brushes.hidden = true;
  const brushButtons: { button: HTMLButtonElement; on: () => boolean }[] = [];
  const brushButton = (label: string, className: string, on: () => boolean, click: () => void) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    b.className = `brush ${className}`;
    b.addEventListener("click", click);
    brushButtons.push({ button: b, on });
    brushes.append(b);
  };
  const gap = () => brushes.append(Object.assign(document.createElement("span"), { className: "gap" }));
  const fillBrushes = (isCity: boolean): void => {
    brushes.replaceChildren();
    brushButtons.length = 0;
    if (!isCity) {
      for (const kind of ["grass", "road", "water"] as const) {
        brushButton(
          kind[0]?.toUpperCase() + kind.slice(1),
          kind,
          () => brush === kind,
          () => setBrush(kind),
        );
      }
    } else {
      for (const kind of ["grass", "water", "sand", "paving"] as const) {
        const label = kind[0]?.toUpperCase() + kind.slice(1);
        brushButton(
          label,
          kind,
          () => cityBrush?.tool === "ground" && cityBrush.kind === kind,
          () => setCityBrush({ tool: "ground", kind }),
        );
      }
      gap();
      for (const [zone, label] of [
        ["homes", "Homes"],
        ["shops", "Shops"],
        ["industry", "Industry"],
        ["park", "Park"],
        ["none", "No zone"],
      ] as const) {
        brushButton(
          label,
          `zone ${zone}`,
          () => cityBrush?.tool === "zone" && cityBrush.zone === zone,
          () => setCityBrush({ tool: "zone", zone }),
        );
      }
      gap();
      brushButton(
        "Road",
        "road",
        () => cityBrush?.tool === "road" && !cityBrush.curved,
        () => setCityBrush({ tool: "road", curved: false }),
      );
      brushButton(
        "Curved road",
        "road",
        () => cityBrush?.tool === "road" && cityBrush.curved,
        () => setCityBrush({ tool: "road", curved: true }),
      );
      brushButton(
        "Remove road",
        "quiet",
        () => cityBrush?.tool === "unroad",
        () => setCityBrush({ tool: "unroad" }),
      );
      brushButton(
        "Undo",
        "quiet",
        () => false,
        () => undoGround(),
      );
      gap();
      brushButton(
        "Grow →",
        "quiet",
        () => false,
        () => {
          if (propose({ kind: "grow", east: 2, south: 0 }).ok) redraw();
        },
      );
      brushButton(
        "Grow ↓",
        "quiet",
        () => false,
        () => {
          if (propose({ kind: "grow", east: 0, south: 2 }).ok) redraw();
        },
      );
    }
    const done = document.createElement("button");
    done.type = "button";
    done.textContent = "Done";
    done.className = "quiet";
    done.addEventListener("click", () => setBrush(undefined));
    brushes.append(done);
  };
  document.body.append(brushes);
  const showBrushes = (): void => {
    brushes.hidden = !painting();
    for (const { button, on } of brushButtons) button.toggleAttribute("data-on", on());
    city.showZones(cityBrush?.tool === "zone");
  };
  function setBrush(kind: PlateKind | undefined): void {
    brush = kind;
    cityBrush = undefined;
    paintAt = undefined;
    stroke = undefined;
    drawing = undefined;
    city.previewRoad(undefined);
    city.previewTiles([], undefined);
    if (kind !== undefined) {
      mode = { kind: "idle" };
      selected = undefined;
    }
    showBrushes();
    redraw();
  }
  function setCityBrush(next: CityBrush | undefined): void {
    setBrush(undefined);
    cityBrush = next;
    if (next !== undefined) {
      mode = { kind: "idle" };
      selected = undefined;
    }
    showBrushes();
  }
  const openGround = (): void => {
    if (painting()) {
      setBrush(undefined);
      return;
    }
    const isCity = townState().tiles !== undefined;
    fillBrushes(isCity);
    if (isCity) setCityBrush({ tool: "road", curved: false });
    else setBrush("road");
  };

  /** Takes back the last ground edit, if it still can be (a build may now need what it changed). */
  const undoGround = (): void => {
    const last = undoStack.pop();
    if (last === undefined) {
      hud.toast("Nothing to undo");
      return;
    }
    const r = store.propose({ to: "all", commands: last.map((command) => ({ to: "town" as const, command })) }, now());
    if (!r.ok) hud.toast(`Can't undo: ${r.reason}`);
    redraw();
  };

  /** Snaps a ground point (town studs) to the 2-stud grid roads are drawn on. */
  const snap = (x: number, z: number): Point => ({ x: Math.round(x / 2) * 2, z: Math.round(z / 2) * 2 });
  /** The tiles within a small round brush of a point (town studs). */
  const tilesNear = (x: number, z: number): number[] => {
    const t = townState().tiles;
    if (t === undefined) return [];
    const out: number[] = [];
    const r = 2;
    const cx = Math.floor(x / TILE);
    const cz = Math.floor(z / TILE);
    for (let dz = -r; dz <= r; dz++) {
      for (let dx = -r; dx <= r; dx++) {
        if (dx * dx + dz * dz > r * r + 1) continue;
        const tx = cx + dx;
        const tz = cz + dz;
        if (tx >= 0 && tz >= 0 && tx < t.width && tz < t.depth) out.push(tz * t.width + tx);
      }
    }
    return out;
  };
  const pointer2town = (event: MouseEvent): Point | undefined => {
    const p = ndc(event);
    const g = groundAt(viewport, p.x, p.y);
    return g === undefined ? undefined : { x: g.x - corner().x, z: g.z - corner().z };
  };
  function cityDown(event: MouseEvent): void {
    const at = pointer2town(event);
    const b = cityBrush;
    if (at === undefined || b === undefined) return;
    controls.setEnabled(false);
    if (b.tool === "ground" || b.tool === "zone") {
      stroke = new Set(tilesNear(at.x, at.z));
      city.previewTiles([...stroke], b.tool === "ground" ? b.kind : b.zone);
    } else if (b.tool === "road") {
      // A curve's second click (after its ends are down) finishes it.
      if (drawing?.stage === "bend") return;
      const p = snap(at.x, at.z);
      drawing = { from: p, to: p, stage: "drag" };
    } else {
      const roads = townState().roads;
      const edge = roads === undefined ? undefined : roadAt(roads, at);
      if (edge !== undefined && roads !== undefined && propose({ kind: "remove-road", edge }).ok) {
        undoStack.push([{ kind: "set-roads", roads }]);
        redraw();
      }
    }
  }
  function cityMove(x: number, z: number): void {
    const b = cityBrush;
    if (b === undefined) return;
    if (stroke !== undefined && (b.tool === "ground" || b.tool === "zone")) {
      for (const i of tilesNear(x, z)) stroke.add(i);
      city.previewTiles([...stroke], b.tool === "ground" ? b.kind : b.zone);
    } else if (drawing !== undefined) {
      if (drawing.stage === "drag") drawing.to = snap(x, z);
      else drawing.bend = snap(x, z);
      city.previewRoad(drawing.from, drawing.to, drawing.bend);
    }
  }
  function cityUp(): void {
    const b = cityBrush;
    if (b === undefined) return;
    if (stroke !== undefined && (b.tool === "ground" || b.tool === "zone")) {
      const tiles = [...stroke];
      stroke = undefined;
      city.previewTiles([], undefined);
      // What these tiles were, so Undo can paint them back.
      const t = townState().tiles;
      const before = new Map<string, number[]>();
      for (const i of tiles) {
        const was = b.tool === "ground" ? t?.ground[i] : t?.zones[i];
        if (was !== undefined) before.set(was, [...(before.get(was) ?? []), i]);
      }
      const done =
        b.tool === "ground"
          ? propose({ kind: "paint-tiles", tiles, ground: b.kind })
          : propose({ kind: "paint-tiles", tiles, zone: b.zone });
      if (done.ok) {
        undoStack.push(
          [...before].map(
            ([was, list]): TownCommand =>
              b.tool === "ground"
                ? { kind: "paint-tiles", tiles: list, ground: was as TileKind }
                : { kind: "paint-tiles", tiles: list, zone: was as Zone },
          ),
        );
        redraw();
      }
      return;
    }
    if (drawing === undefined || b.tool !== "road") return;
    if (b.curved && drawing.stage === "drag") {
      // Ends down; now pull the bend out and click.
      drawing.stage = "bend";
      drawing.bend = { x: (drawing.from.x + drawing.to.x) / 2, z: (drawing.from.z + drawing.to.z) / 2 };
      hud.toast("Pull the curve out, then click");
      return;
    }
    const { from, to, bend } = drawing;
    drawing = undefined;
    city.previewRoad(undefined);
    const roadsBefore = townState().roads;
    if (propose({ kind: "build-road", from, to, ...(bend === undefined ? {} : { bend }) }).ok) {
      if (roadsBefore !== undefined) undoStack.push([{ kind: "set-roads", roads: roadsBefore }]);
      redraw();
    }
  }
  // Ground opens the tools, and closes them if they are open.
  tool("Ground", openGround);
  const timeLabel = (night: number): string => (night < 0.25 ? "Sunset" : night < 0.75 ? "Evening" : "Day");
  const setTimeOfDay = (night: number): void => {
    nightWanted = Math.min(1, Math.max(0, night));
    evening.textContent = timeLabel(nightWanted);
    life.setEvening(nightWanted >= 0.8);
  };
  const evening = tool(timeLabel(nightWanted), () => {
    const next = nightWanted < 0.25 ? 0.5 : nightWanted < 0.75 ? 1 : 0;
    setTimeOfDay(next);
    gazette.say(
      next === 0.5
        ? "Golden hour over the bay"
        : next === 1
          ? preset === "brickleton-island"
            ? "Evening falls, and Ocean Drive lights up"
            : "Evening falls, and Brickleton heads home"
          : preset === "brickleton-island"
            ? "Good morning, Brickleton Island!"
            : "Good morning, Brickleton!",
    );
  });
  const soundButton = tool(sound.on() ? "Sound on" : "Sound off", () => {
    soundButton.textContent = sound.toggle() ? "Sound on" : "Sound off";
  });
  // The Build screen covers the town, which waits (it isn't drawn) until it closes. Opened for a crate, what is built
  // there takes the crate's place.
  let buildingFor: BuildId | undefined;
  const { createBuilderScreen } = await builderLoading;
  const builder = createBuilderScreen(colours, {
    toggled(open) {
      viewport.setPaused(open);
      if (!open) buildingFor = undefined;
      if (open) {
        parts.close();
        treasurer.close();
        if (painting()) setBrush(undefined);
      }
      toolbar.hidden = open;
    },
    built(key) {
      try {
        sessionStorage.setItem(BUILT_PENDING, key);
        if (buildingFor !== undefined) sessionStorage.setItem(BUILT_FOR, buildingFor);
      } catch {
        // Without it the build still arrives: it is listed under free builds.
      }
      window.location.reload();
    },
  });
  tool("Build", () => builder.open());
  tool("Parts", () => parts.open());
  tool("Treasurer", () => treasurer.open());
  tool(preset === "brickleton-island" ? "Brickleton" : "Brickleton Island", () => {
    const next = preset === "brickleton-island" ? "brickleton" : "brickleton-island";
    window.location.assign(presetUrl(window.location, next));
  });
  document.body.append(toolbar);
  // One thing at a time: opening a drawer closes the other and ends ground painting, so a click
  // on the town never paints by surprise.
  function toggled(which: "treasurer" | "parts", open: boolean): void {
    if (open) {
      (which === "treasurer" ? parts : treasurer).close();
      if (painting()) setBrush(undefined);
    }
    toolbar.hidden = open;
  }
  const showTreasury = (): void => {
    treasurer.update(store.state.treasury);
    parts.update(store.state.treasury);
  };
  store.subscribe(showTreasury);
  store.subscribe(() => life.setTown(townState()));
  store.subscribe(peopleChanged);
  store.subscribe(openings);
  store.subscribe(() => redraw());
  showTreasury();
  peopleChanged();

  redraw();
  // A crate opened just before the reload that loaded its new stand-in: finish opening it.
  let pending: string | null = null;
  try {
    pending = sessionStorage.getItem(UNPACK_PENDING);
    sessionStorage.removeItem(UNPACK_PENDING);
  } catch {
    pending = null;
  }
  // A model just made on the Build screen: into storage, and in hand to place.
  let built: string | null = null;
  let builtFor: string | null = null;
  try {
    built = sessionStorage.getItem(BUILT_PENDING);
    builtFor = sessionStorage.getItem(BUILT_FOR);
    sessionStorage.removeItem(BUILT_PENDING);
    sessionStorage.removeItem(BUILT_FOR);
  } catch {
    built = null;
  }
  const builtModel = built === null ? undefined : models[modelIndex.get(built) ?? -1];
  if (built !== null && builtFor !== null && builtModel !== undefined && townState().builds[builtFor] !== undefined) {
    // Built for a crate: it comes out of the crate as the build.
    unpackAs(builtFor, built, builtModel);
  } else if (built !== null && bringFree(built)) {
    placeFromStorage(built);
    hud.toast(`${townState().builds[built]?.name ?? "Your build"} is ready: put it somewhere in town.`);
  }
  if (pending !== null) void unpack(pending);
  else if (setAside !== undefined)
    hud.toast(`The saved town couldn't be read, so it was kept aside (${setAside}) and a new one started.`);
  else if (restored > 0)
    hud.toast(
      `${restored} build${restored === 1 ? "" : "s"} stood where the rules no longer allow and went back to storage.`,
    );
  window.__game = {
    ready: true,
    state: () => townState(),
    frameStats: () => viewport.lastFrame(),
    startPlacing: (build) => startPlacing(build),
    hover,
    commit,
    turn,
    cancel,
    select,
    async lookAt(x, z, distance, azimuthDeg = 39, elevationDeg = 48) {
      const az = (azimuthDeg * Math.PI) / 180;
      const el = (elevationDeg * Math.PI) / 180;
      viewport.setView({
        name: "look",
        position: [
          x + distance * Math.cos(el) * Math.sin(az),
          distance * Math.sin(el),
          z + distance * Math.cos(el) * Math.cos(az),
        ],
        target: [x, 0, z],
      });
      controls.lookAt(x, z);
      for (let i = 0; i < 20; i++) await new Promise((resolve) => requestAnimationFrame(resolve));
    },
    spotFor(build, turns = 0) {
      const b = townState().builds[build];
      const spot = firstFit(townState(), build, turns);
      return b && spot ? middle(b.footprint, spot.x, spot.z, turns) : undefined;
    },
    centreOf(placement) {
      const p = townState().placements[placement];
      const build = p === undefined ? undefined : townState().builds[p.build];
      return p && build ? middle(build.footprint, p.x, p.z, p.turns) : undefined;
    },
    unpack,
    openTreasurer: () => treasurer.open(),
    openParts: () => parts.open(),
    missingCount: (build) => missingParts().get(build)?.length ?? 0,
    setBrush,
    paint(px, pz) {
      if (brush === undefined) return { ok: false, reason: "no brush" };
      paintAt = { px, pz };
      const result = propose({ kind: "set-plate", px, pz, plate: brush });
      redraw();
      return result;
    },
    screenOf(x, z) {
      const p = viewport.project(x, 0, z);
      const rect = canvas.getBoundingClientRect();
      return { x: rect.left + ((p.x + 1) / 2) * rect.width, y: rect.top + ((1 - p.y) / 2) * rect.height };
    },
    buildRoad(from, to, bend) {
      const r = propose({ kind: "build-road", from, to, ...(bend === undefined ? {} : { bend }) });
      redraw();
      return r;
    },
    paintTiles(tiles, groundKind, zone) {
      const r = propose({
        kind: "paint-tiles",
        tiles,
        ...(groundKind === undefined ? {} : { ground: groundKind }),
        ...(zone === undefined ? {} : { zone }),
      });
      redraw();
      return r;
    },
    grow(east, south) {
      const r = propose({ kind: "grow", east, south });
      redraw();
      return r;
    },
    agents: () => life.all(),
    tap: (build, mover) => life.tap(build, mover),
    celebrate: (build) => life.celebrate(build),
    alarm: (build) => life.alarm(build),
    incident: () => life.incident(),
    freeze: (poses) => life.freeze(poses),
    setEvening(on) {
      setTimeOfDay(on ? 1 : 0);
    },
    setTimeOfDay,
    drive: (build) => {
      life.drive(build);
      redraw();
    },
    knocked: () => [...life.knockedScenery()],
    openBuilder: () => builder.open(),
    builder: builder.api,
    async reset() {
      store = new Store(worldModel);
      foundPreset(store, preset, now());
      store.subscribe(() => autosave(store.save()));
      store.subscribe(showTreasury);
      store.subscribe(() => life.setTown(townState()));
      store.subscribe(peopleChanged);
      store.subscribe(openings);
      store.subscribe(() => redraw());
      life.setTown(townState());
      peopleChanged();
      showTreasury();
      await writeSave(saveSlot, store.save());
      mode = { kind: "idle" };
      selected = undefined;
      redraw();
    },
  };
}
