// @brickleton/render: three.js view of core state. Reads core via
// "@brickleton/core/read" only; never writes to it.

export {
  type ActorPick,
  type ActorPose,
  type Actors,
  createActors,
  forwardHeading,
  type MoverKind,
  type Rig,
  type RigMover,
  subMesh,
} from "./actors.ts";
export { type BakedMeshData, type BrickMaterials, bakedGeometry, brickMaterials, LDU_PER_STUD } from "./baked.ts";
export { createBaseplate } from "./baseplate.ts";
export { BLUEPRINT, type BlueprintMaterials, blueprintMaterials } from "./blueprint.ts";
export { type BuildPick, type BuildView, createBuildView, type Ldu3 } from "./build-view.ts";
export { type BurstPose, type Bursts, createBursts } from "./bursts.ts";
export {
  type CityGround,
  createCityGround,
  createWaterMaterial,
  tileRects,
  WATER_COLOUR,
  WATER_DROP,
} from "./city-ground.ts";
export { type CityControls, createCityControls, groundAt } from "./controls.ts";
export { createGround, type GroundLot, KERB_TOP, LOT_TOP, ROAD_TOP } from "./ground.ts";
export { createSpotHints, type SpotHints } from "./hints.ts";
export { createLightPools, type LightPools } from "./lights.ts";
export {
  type CrateLabel,
  createLotMarkers,
  type LotMarker,
  type LotMarkerKind,
  type LotMarkers,
  placeSigns,
  type SignSpot,
} from "./markers.ts";
export {
  createOcean,
  OCEAN_EXTENT,
  type Ocean,
  type OceanOptions,
  oceanFrameGeometry,
} from "./ocean.ts";
export { createPlateGround, type PlateGround } from "./plates.ts";
export { createFootprintPreview, type FootprintPreview } from "./preview.ts";
export { findRoom, type RoomSize, type RoomSpot } from "./room.ts";
export { showModel } from "./showcase.ts";
export { createSkids, type SkidGround, type Skids } from "./skids.ts";
export { createSmoke, type Smoke, type SmokeSpot } from "./smoke.ts";
export {
  type Building,
  chooseVersion,
  createTown,
  DEFAULT_TOWN_OPTIONS,
  DISTANCE_VERSIONS,
  type DistanceVersion,
  type PickResult,
  type Town,
  type TownModel,
  type TownOptions,
  type TownStats,
} from "./town.ts";
export {
  type Atmosphere,
  atmosphereAt,
  type CameraView,
  createViewport,
  FOG_FAR,
  FOG_NEAR,
  type FrameStats,
  type Viewport,
  type ViewportOptions,
} from "./viewport.ts";
