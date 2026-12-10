// Non-destructive town presets: `?preset=brickleton-island` loads Brickleton Island in its own save slot so
// the player's own Brickleton town save ("world") is never overwritten.

import {
  type BuildType,
  brickletonIslandCommands,
  brickletonIslandPeople,
  type Footprint,
  type PlateKind,
  type Store,
  type Turns,
  type WorldCommand,
  type WorldEvent,
  type WorldState,
} from "@brickleton/core";
import type { Person } from "./life.ts";

export type TownPreset = "brickleton" | "brickleton-island";

export interface PresetPlacement {
  readonly id: string;
  readonly name: string;
  readonly model: string;
  readonly type: BuildType;
  readonly footprint: Footprint;
  readonly x: number;
  readonly z: number;
  readonly turns: Turns;
}

/**
 * All 7 Miami Beach / Star Island landmarks and 10 playable vehicles placed on Brickleton Island.
 * Every coordinate is validated against core placement rules in `apps/web/test/presets.test.ts`.
 */
export const BRICKLETON_ISLAND_PLACEMENTS: readonly PresetPlacement[] = [
  // 4 Art Deco hotels along Ocean Drive (east blocks, facing the beach promenade & ocean)
  {
    id: "brickleton-hotel-flamingo",
    name: "Flamingo Deco Hotel",
    model: "brickleton-hotel-flamingo",
    type: "building",
    footprint: { width: 16, depth: 16 },
    x: 556,
    z: 128,
    turns: 0,
  },
  {
    id: "brickleton-hotel-ocean",
    name: "Ocean Mint Boutique Hotel",
    model: "brickleton-hotel-ocean",
    type: "building",
    footprint: { width: 16, depth: 16 },
    x: 556,
    z: 208,
    turns: 0,
  },
  {
    id: "brickleton-hotel-sunburst",
    name: "Sunburst Corner Hotel",
    model: "brickleton-hotel-sunburst",
    type: "building",
    footprint: { width: 16, depth: 16 },
    x: 556,
    z: 288,
    turns: 0,
  },
  {
    id: "brickleton-hotel-palms",
    name: "Palms Deco Tower",
    model: "brickleton-hotel-palms",
    type: "building",
    footprint: { width: 18, depth: 16 },
    x: 554,
    z: 368,
    turns: 0,
  },
  // Star Island waterfront villa (north estate overlooking Biscayne Bay)
  {
    id: "brickleton-mansion-star",
    name: "Star Island Villa",
    model: "brickleton-mansion-star",
    type: "building",
    footprint: { width: 24, depth: 20 },
    x: 144,
    z: 138,
    turns: 0,
  },
  // Biscayne Marina clubhouse beside the west-side boat slips
  {
    id: "brickleton-marina-club",
    name: "Brickleton Marina Clubhouse & Cafe",
    model: "brickleton-marina-club",
    type: "building",
    footprint: { width: 20, depth: 16 },
    x: 378,
    z: 196,
    turns: 1,
  },
  // South Point Lighthouse overlooking the southern ocean channel
  {
    id: "brickleton-lighthouse",
    name: "South Point Lighthouse",
    model: "brickleton-lighthouse",
    type: "building",
    footprint: { width: 16, depth: 16 },
    x: 596,
    z: 424,
    turns: 0,
  },
  // 5 playable cars (right-hand US lanes on Ocean Drive, Causeway, Collins Ave, and 5th St Blvd)
  {
    id: "brickleton-convertible",
    name: "Brickleton Pastel Convertible",
    model: "brickleton-convertible",
    type: "vehicle",
    footprint: { width: 11, depth: 5 },
    x: 593,
    z: 210,
    turns: 1,
  },
  {
    id: "brickleton-supercar",
    name: "Brickleton 80s Wedge Supercar",
    model: "brickleton-supercar",
    type: "vehicle",
    footprint: { width: 13, depth: 6 },
    x: 585,
    z: 290,
    turns: 3,
  },
  {
    id: "brickleton-cab",
    name: "Brickleton Checker Cab",
    model: "brickleton-cab",
    type: "vehicle",
    footprint: { width: 10, depth: 5 },
    x: 310,
    z: 257,
    turns: 2,
  },
  {
    id: "brickleton-police",
    name: "Brickleton Coastal Police Cruiser",
    model: "brickleton-police",
    type: "vehicle",
    footprint: { width: 11, depth: 5 },
    x: 505,
    z: 210,
    turns: 1,
  },
  {
    id: "brickleton-fire",
    name: "Brickleton Coastal Fire Engine",
    model: "brickleton-fire",
    type: "vehicle",
    footprint: { width: 17, depth: 7 },
    x: 450,
    z: 249,
    turns: 0,
  },
  // 3 playable boats moored in the marina slips and off Star Island's private dock
  {
    id: "brickleton-speedboat",
    name: "Brickleton Offshore Speedboat",
    model: "brickleton-speedboat",
    type: "boat",
    footprint: { width: 15, depth: 6 },
    x: 344,
    z: 186,
    turns: 0,
  },
  {
    id: "brickleton-yacht",
    name: "Brickleton Star Island Yacht",
    model: "brickleton-yacht",
    type: "boat",
    footprint: { width: 22, depth: 10 },
    x: 240,
    z: 332,
    turns: 0,
  },
  {
    id: "brickleton-patrol-boat",
    name: "Brickleton Harbour Patrol Boat",
    model: "brickleton-patrol-boat",
    type: "boat",
    footprint: { width: 15, depth: 6 },
    x: 344,
    z: 316,
    turns: 0,
  },
  // 2 playable aircraft: chopper on the Star Island helipad, seaplane on the marina waterfront quay
  {
    id: "brickleton-chopper",
    name: "Brickleton Coastal Chopper",
    model: "brickleton-chopper",
    type: "aircraft",
    footprint: { width: 17, depth: 5 },
    x: 151,
    z: 253,
    turns: 0,
  },
  {
    id: "brickleton-seaplane",
    name: "Brickleton Tropical Seaplane",
    model: "brickleton-seaplane",
    type: "aircraft",
    footprint: { width: 18, depth: 13 },
    x: 379,
    z: 312,
    turns: 1,
  },
];

const DEFAULT_SLOT = "world";

/** Reads the active town preset from a URL search string (e.g. `?preset=brickleton-island`). */
export function presetFromSearch(search: string): TownPreset {
  const value = new URLSearchParams(search).get("preset");
  return value === "brickleton-island" ? "brickleton-island" : "brickleton";
}

/**
 * IndexedDB save slot for a preset. Default Brickleton keeps "world"; Brickleton Island uses its own
 * isolated slot so switching presets never touches or overwrites an existing town save.
 */
export function saveSlotFor(preset: TownPreset): string {
  return preset === "brickleton-island" ? `${DEFAULT_SLOT}-brickleton-island` : DEFAULT_SLOT;
}

/** URL that switches to `next` while keeping unrelated query parameters intact. */
export function presetUrl(location: { readonly pathname: string; readonly search: string }, next: TownPreset): string {
  const params = new URLSearchParams(location.search);
  if (next === "brickleton") params.delete("preset");
  else params.set("preset", next);
  const qs = params.toString();
  return `${location.pathname}${qs === "" ? "" : `?${qs}`}`;
}

/** Adds and places all Brickleton Island landmarks and playable vehicles via standard core commands. */
export function populateBrickletonIsland(store: Store<WorldState, WorldCommand, WorldEvent>, at: string): void {
  for (const item of BRICKLETON_ISLAND_PLACEMENTS) {
    if (store.state.town.builds[item.id] === undefined) {
      store.propose(
        {
          to: "town",
          command: {
            kind: "add-build",
            build: {
              id: item.id,
              name: item.name,
              footprint: item.footprint,
              model: item.model,
              type: item.type,
            },
          },
        },
        at,
      );
    }
    const placed = Object.values(store.state.town.placements).some((p) => p.build === item.id);
    if (!placed) {
      store.propose(
        {
          to: "town",
          command: { kind: "place", build: item.id, x: item.x, z: item.z, turns: item.turns },
        },
        at,
      );
    }
  }
}

/**
 * Founds a fresh town for the chosen preset using only existing core commands:
 * - "brickleton": 12x8 plates with main road, side road, and pond.
 * - "brickleton-island": 24x16 plates Miami Beach + Star Island with landmarks, vehicles, beaches, marina, and causeway.
 */
export function foundPreset(store: Store<WorldState, WorldCommand, WorldEvent>, preset: TownPreset, at: string): void {
  if (preset === "brickleton-island") {
    for (const command of brickletonIslandCommands()) {
      store.propose({ to: "town", command }, at);
    }
    populateBrickletonIsland(store, at);
    return;
  }
  const width = 12;
  const depth = 8;
  const ground: PlateKind[] = [];
  for (let pz = 0; pz < depth; pz++) {
    for (let px = 0; px < width; px++) {
      // The pond sits a plate from the side road: room for a house with its pier over the water.
      ground.push(pz === 4 || (px === 5 && pz < 4) ? "road" : (px === 7 || px === 8) && pz <= 1 ? "water" : "grass");
    }
  }
  store.propose({ to: "town", command: { kind: "found", width, depth, ground } }, at);
  store.propose({ to: "town", command: { kind: "make-city" } }, at);
}

/**
 * Builds the Brickleton Island walking crowd from the loaded baked people models, cycling across all
 * available minifigure models so Ocean Drive, Lummus Palm Park, the marina promenade, and Star
 * Island come alive even when the Brickleton Island save has no treasury sets.
 */
export function brickletonIslandResidents(models: readonly string[]): Person[] {
  if (models.length === 0) return [];
  return brickletonIslandPeople().map((walker, i) => {
    const model = models[i % models.length] as string;
    return {
      id: `brickleton-${model}-${i}`,
      model,
      start: walker.start,
    };
  });
}
