// @brickleton/core: assemblies, town, portfolio, events and the fixed-tick sim.
// Pure TypeScript. No rendering, no DOM, no physics, no other workspace package.

export {
  type ConnectionOptions,
  type ConnectorLookup,
  type ConnectorSpec,
  computeConnections,
  parseSections,
} from "./assembly/connections.ts";
export { partIdCounter, partIdFor } from "./assembly/ids.ts";
export { canExportForTrading, TWIN_TAG } from "./assembly/tags.ts";
export { compose, determinant, fromRowMajor4x4, IDENTITY, invert, sameTransform } from "./assembly/transform.ts";
export * from "./assembly/types.ts";
export { type ParseResult, parseAssembly } from "./assembly/validate.ts";
export * from "./build/bin.ts";
export * from "./build/fit.ts";
export * from "./build/ground.ts";
export * from "./build/hints.ts";
export * from "./build/hold.ts";
export * from "./build/reader-hints.ts";
export * from "./build/rig.ts";
export * from "./build/session.ts";
export * from "./build/set-parts.ts";
export * from "./build/steps.ts";
export {
  accept,
  type Decision,
  type Model,
  type Proposal,
  reject,
  replay,
  SAVE_FORMAT,
  SAVE_VERSION,
  type SaveFile,
  type Snapshot,
  type Stamped,
  Store,
  type StoreOptions,
} from "./events/store.ts";
export { exportLDraw, formatColour, formatNumber } from "./ldraw/export.ts";
export { importLDraw, importLDrawText, type LDrawImportOptions, MAIN_COLOUR, partIdOfName } from "./ldraw/import.ts";
export { parseColour, parseLDraw } from "./ldraw/parse.ts";
export * from "./orders/index.ts";
export * from "./play/play.ts";
export * from "./portfolio/index.ts";
export type { DeepReadonly } from "./read.ts";
export * from "./standin/generate.ts";
export * from "./town/brickleton-island.ts";
export * from "./town/city.ts";
export * from "./town/guess.ts";
export * from "./town/town.ts";
export { type WorldCommand, type WorldEvent, type WorldState, worldModel } from "./world.ts";
