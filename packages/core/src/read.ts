// The read-only face of core. Render and other consumers import only from
// "@brickleton/core/read": they read state and propose changes, never write.

export type {
  Assembly,
  Connection,
  ConnectionKind,
  LDrawColour,
  Part,
  PartId,
  PartState,
  Transform,
} from "./assembly/types.ts";

export type DeepReadonly<T> = T extends (...args: never[]) => unknown
  ? T
  : T extends ReadonlyMap<infer K, infer V>
    ? ReadonlyMap<DeepReadonly<K>, DeepReadonly<V>>
    : T extends ReadonlySet<infer V>
      ? ReadonlySet<DeepReadonly<V>>
      : T extends object
        ? { readonly [P in keyof T]: DeepReadonly<T[P]> }
        : T;

// The Build screen's mat, for drawing it the size placement takes it to be.
export { BUILD_MAT_STUDS } from "./build/ground.ts";
// Play: what moves where, for drawing (the sim itself is driven by the app).
export type { AgentKind, AgentMode, AgentView, DriveInput, PlayEvent } from "./play/play.ts";
// Brickleton Island preset and Miami scenery queries.
export type {
  BrickletonIslandLot,
  BrickletonIslandPreset,
  BrickletonScenery,
  BrickletonSceneryKind,
} from "./town/brickleton-island.ts";
export {
  BRICKLETON_ISLAND_LOTS,
  BRICKLETON_ISLAND_PLATES,
  BRICKLETON_ISLAND_SIZE,
  brickletonIslandCommands,
  brickletonIslandScenery,
  createBrickletonIsland,
} from "./town/brickleton-island.ts";
// The city's ground: tiles, zones and roads, for drawing.
export type { GroundKind, Point, RoadEdge, RoadNode, Roads, TileKind, Tiles, Zone } from "./town/city.ts";
export {
  curvePoints,
  groundMap,
  PAVEMENT,
  ROAD_WIDTH,
  roadAt,
  roadPath,
  type Scenery,
  sceneryOf,
  TILE,
  TILE_KINDS,
  ZONES,
} from "./town/city.ts";
// A first guess at what a build is, from its parts' descriptions.
export { guessBuildType } from "./town/guess.ts";
// Town facts and pure queries on them (the footprint preview asks whyNot before proposing).
export type {
  BuildId,
  BuildType,
  CoveredStud,
  Footprint,
  Parked,
  Placement,
  PlacementId,
  PlateKind,
  Rect,
  ShapeCell,
  Spots,
  TownBuild,
  TownCommand,
  TownEvent,
  TownState,
  Turns,
} from "./town/town.ts";
export {
  BUILD_TYPES,
  coveredAt,
  firstFit,
  footprintAt,
  inStorage,
  nearestFit,
  PLATE,
  plateAt,
  spotsFor,
  validShape,
  whyNot,
} from "./town/town.ts";
