// Brickleton Island: an expanded flat 24x16 plate (768x512 stud) Miami Beach + Star Island city preset.
// Built purely with the existing city data model (tiles, zones, road network) and existing town
// commands so it requires zero save-format changes and leaves personal town saves untouched.

import type { Walker } from "../play/play.ts";
import {
  buildRoad,
  type GroundSource,
  groundMap,
  NO_ROADS,
  PAVEMENT,
  type Point,
  ROAD_WIDTH,
  type Roads,
  roadPath,
  TILE,
  type TileKind,
  type Tiles,
  type Zone,
} from "./city.ts";
import { PLATE, type PlateKind, type Rect, type TownCommand } from "./town.ts";

/** Brickleton Island dimensions in 32-stud baseplates (768 x 512 studs). */
export const BRICKLETON_ISLAND_PLATES = { width: 24, depth: 16 } as const;
/** Brickleton Island dimensions in studs. */
export const BRICKLETON_ISLAND_SIZE = {
  width: BRICKLETON_ISLAND_PLATES.width * PLATE,
  depth: BRICKLETON_ISLAND_PLATES.depth * PLATE,
} as const;

const TILES_W = BRICKLETON_ISLAND_SIZE.width / TILE; // 192
const TILES_D = BRICKLETON_ISLAND_SIZE.depth / TILE; // 128

/** Suggested landmark/building lot on Brickleton Island (for layout validation and future population). */
export interface BrickletonIslandLot extends Rect {
  readonly id: string;
  readonly name: string;
  readonly role: "hotel" | "mansion" | "marina" | "lighthouse" | "helipad" | "park" | "commercial";
}

/** Complete generated Brickleton Island city preset. */
export interface BrickletonIslandPreset {
  readonly plates: { readonly width: number; readonly depth: number };
  readonly ground: readonly PlateKind[];
  readonly tiles: Tiles;
  readonly roads: Roads;
  readonly lots: readonly BrickletonIslandLot[];
}

/** Miami-themed brick scenery grown deterministically by ground and zone on Brickleton Island. */
export type BrickletonSceneryKind =
  | "palm"
  | "palm-tall"
  | "umbrella"
  | "umbrella-teal"
  | "lifeguard"
  | "lamp-deco"
  | "flowers";

export interface BrickletonScenery {
  readonly kind: BrickletonSceneryKind;
  readonly x: number;
  readonly z: number;
  readonly turns: 0 | 1 | 2 | 3;
}

/**
 * Named non-overlapping landmark lots across Miami Beach (Ocean Drive hotels, central palm park,
 * west-side marina, southern lighthouse point) and Star Island (waterfront mansions, helipad).
 */
export const BRICKLETON_ISLAND_LOTS: readonly BrickletonIslandLot[] = [
  // Ocean Drive Art Deco hotel row (east blocks between Collins Ave x=504 and Ocean Drive x=592)
  { id: "hotel-north", name: "Colony Deco Hotel", role: "hotel", x: 524, z: 118, width: 40, depth: 38 },
  { id: "hotel-mid-north", name: "Flamingo Palms Hotel", role: "hotel", x: 524, z: 196, width: 48, depth: 40 },
  { id: "hotel-mid-south", name: "Cavalier Sunset Hotel", role: "hotel", x: 524, z: 276, width: 48, depth: 40 },
  { id: "hotel-south", name: "Ocean Breeze Hotel", role: "hotel", x: 524, z: 356, width: 40, depth: 38 },
  // Midtown west blocks (between Bayshore Blvd x=416 and Collins Ave x=504)
  { id: "midtown-north", name: "Collins Courtyard", role: "commercial", x: 436, z: 112, width: 48, depth: 44 },
  { id: "central-park", name: "Lummus Palm Park", role: "park", x: 436, z: 196, width: 48, depth: 40 },
  { id: "midtown-south", name: "Art Deco Plaza", role: "commercial", x: 436, z: 276, width: 48, depth: 40 },
  { id: "south-residences", name: "Bayshore Condos", role: "commercial", x: 436, z: 356, width: 48, depth: 44 },
  // West-side marina clubhouse beside the harbour piers
  { id: "marina-clubhouse", name: "Biscayne Marina Clubhouse", role: "marina", x: 376, z: 184, width: 22, depth: 48 },
  // Southern tip lighthouse overlooking the ocean channel
  { id: "south-lighthouse", name: "South Pointe Lighthouse", role: "lighthouse", x: 596, z: 424, width: 24, depth: 24 },
  // Star Island central helipad & waterfront mansion lots
  { id: "star-helipad", name: "Star Island Helipad", role: "helipad", x: 144, z: 240, width: 32, depth: 32 },
  { id: "star-villa-north", name: "Star Island North Villa", role: "mansion", x: 132, z: 136, width: 48, depth: 22 },
  { id: "star-villa-west", name: "Star Island West Mansion", role: "mansion", x: 68, z: 232, width: 18, depth: 48 },
  { id: "star-villa-south", name: "Star Island South Estate", role: "mansion", x: 132, z: 354, width: 48, depth: 22 },
];

/** Signed distance to a rounded rectangle (negative inside), for natural barrier-island coastlines. */
function roundedBoxDist(px: number, pz: number, cx: number, cz: number, hx: number, hz: number, r: number): number {
  const dx = Math.abs(px - cx) - (hx - r);
  const dz = Math.abs(pz - cz) - (hz - r);
  return Math.hypot(Math.max(dx, 0), Math.max(dz, 0)) + Math.min(Math.max(dx, dz), 0) - r;
}

/** Whether a point lies inside the eastern Miami Beach barrier island. */
function inBarrierIsland(x: number, z: number): boolean {
  // Runs roughly x = 380..688, z = 64..448 with softly rounded north and south headlands.
  return roundedBoxDist(x, z, 534, 256, 154, 192, 56) <= 0;
}

/** Whether a point lies inside the western oval Star Island. */
function inStarIsland(x: number, z: number): boolean {
  const dx = (x - 156) / 92;
  const dz = (z - 256) / 128;
  return dx * dx + dz * dz <= 1;
}

/** Whether a point lies on one of the marina piers or Star Island's private dock. */
function onPier(x: number, z: number): boolean {
  // Three west-facing marina piers jutting from the quay (x=376..384) into Biscayne Bay.
  if (x >= 336 && x <= 384 && ((z >= 164 && z < 176) || (z >= 292 && z < 304) || (z >= 348 && z < 360))) {
    return true;
  }
  // Marina quay embankment along the west shore of Miami Beach.
  if (x >= 372 && x <= 400 && z >= 152 && z <= 368 && (z < 236 || z > 276)) {
    return true;
  }
  // Star Island south-east private boat dock jutting into Biscayne Bay.
  if (x >= 216 && x <= 264 && z >= 312 && z < 324) {
    return true;
  }
  return false;
}

/** Builds the deterministic tile ground and zone arrays for Brickleton Island. */
function buildTiles(): Tiles {
  const ground: TileKind[] = new Array<TileKind>(TILES_W * TILES_D).fill("water");
  const zones: Zone[] = new Array<Zone>(TILES_W * TILES_D).fill("none");

  for (let tz = 0; tz < TILES_D; tz++) {
    for (let tx = 0; tx < TILES_W; tx++) {
      const idx = tz * TILES_W + tx;
      // Tile centre in studs.
      const x = tx * TILE + TILE / 2;
      const z = tz * TILE + TILE / 2;

      if (onPier(x, z)) {
        ground[idx] = "paving";
        if (x >= 372 && x <= 400) zones[idx] = "industry";
        continue;
      }

      if (inBarrierIsland(x, z)) {
        // Long golden sandy beach along the entire eastern shore and north/south tips.
        const eastShore = x >= 628;
        const northBeach = z < 84 && x >= 560;
        const southBeach = z > 428 && x >= 556;
        // Beachfront promenade separating Ocean Drive from the sand.
        const promenade = x >= 612 && x < 628 && z >= 88 && z <= 424;

        if (eastShore || northBeach || southBeach) {
          ground[idx] = "sand";
        } else if (promenade) {
          ground[idx] = "paving";
        } else {
          ground[idx] = "grass";
        }

        // Zones on the barrier island.
        if (x >= 520 && x < 576 && z >= 108 && z < 404) {
          // Ocean Drive Art Deco hotel & café strip.
          zones[idx] = "shops";
        } else if (x >= 432 && x < 488 && z >= 192 && z < 240) {
          // Central Lummus Palm Park.
          zones[idx] = "park";
        } else if (x >= 432 && x < 488 && z >= 272 && z < 320) {
          // Midtown Art Deco commercial plaza.
          zones[idx] = "shops";
        } else if (x >= 432 && x < 488 && ((z >= 108 && z < 160) || (z >= 352 && z < 404))) {
          // North and south residential blocks.
          zones[idx] = "homes";
        } else if (x >= 372 && x < 400 && z >= 152 && z < 368 && (z < 236 || z > 276)) {
          // West-side marina & harbour.
          zones[idx] = "industry";
        }
        continue;
      }

      if (inStarIsland(x, z)) {
        // Sandy coves along the northern and southern tips of Star Island, lush grass elsewhere.
        const dx = (x - 156) / 92;
        const dz = (z - 256) / 128;
        const r2 = dx * dx + dz * dz;
        // Central helipad (32x32 paved pad at x=144..176, z=240..272).
        if (x >= 144 && x < 176 && z >= 240 && z < 272) {
          ground[idx] = "paving";
          zones[idx] = "none";
        } else if (r2 > 0.86 && Math.abs(dz) > 0.72) {
          ground[idx] = "sand";
          zones[idx] = "none";
        } else {
          ground[idx] = "grass";
          // Perimeter outside the loop road is zoned for waterfront mansions; inner lawn is a park.
          const innerLoop = ((x - 156) / 46) ** 2 + ((z - 256) / 68) ** 2 < 1;
          zones[idx] = innerLoop ? "park" : "homes";
        }
      }
    }
  }

  return { width: TILES_W, depth: TILES_D, ground, zones };
}

/** Builds the deterministic Brickleton Island road network via core's `buildRoad`. */
function buildBrickletonRoads(): Roads {
  const size = BRICKLETON_ISLAND_SIZE;
  const segments: readonly (readonly [from: Point, to: Point, bend?: Point])[] = [
    // Ocean Drive beachfront avenue (straight main run + curved north & south coastal ends).
    [
      { x: 592, z: 132 },
      { x: 592, z: 380 },
    ],
    [
      { x: 592, z: 132 },
      { x: 544, z: 92 },
      { x: 592, z: 92 },
    ],
    [
      { x: 592, z: 380 },
      { x: 544, z: 420 },
      { x: 592, z: 420 },
    ],

    // North & south island connectors tying Ocean Drive to Collins Ave and Bayshore Blvd.
    [
      { x: 416, z: 92 },
      { x: 544, z: 92 },
    ],
    [
      { x: 416, z: 420 },
      { x: 544, z: 420 },
    ],

    // Parallel north-south avenues: Collins Ave (x=504) and Bayshore Blvd (x=416).
    [
      { x: 504, z: 92 },
      { x: 504, z: 420 },
    ],
    [
      { x: 416, z: 92 },
      { x: 416, z: 420 },
    ],

    // Midtown east-west cross streets.
    [
      { x: 416, z: 176 },
      { x: 592, z: 176 },
    ],
    [
      { x: 416, z: 336 },
      { x: 592, z: 336 },
    ],

    // Main Causeway & 5th St Boulevard (z=256) from Star Island east gate across Biscayne Bay to Ocean Drive.
    [
      { x: 216, z: 256 },
      { x: 592, z: 256 },
    ],

    // Star Island oval loop road (4 smooth curved segments meeting the causeway at (216, 256)).
    [
      { x: 216, z: 256 },
      { x: 156, z: 176 },
      { x: 216, z: 176 },
    ],
    [
      { x: 156, z: 176 },
      { x: 104, z: 256 },
      { x: 104, z: 176 },
    ],
    [
      { x: 104, z: 256 },
      { x: 156, z: 336 },
      { x: 104, z: 336 },
    ],
    [
      { x: 156, z: 336 },
      { x: 216, z: 256 },
      { x: 216, z: 336 },
    ],
  ];

  let net: Roads = NO_ROADS;
  for (const [from, to, bend] of segments) {
    const next = buildRoad(net, from, to, bend, size);
    if (typeof next === "string") {
      throw new Error(`brickleton-island road failed (${from.x},${from.z})->(${to.x},${to.z}): ${next}`);
    }
    net = next;
  }
  return net;
}

/** Creates the complete Brickleton Island preset (24x16 plates, tiles, zones, roads, and landmark lots). */
export function createBrickletonIsland(): BrickletonIslandPreset {
  const ground: PlateKind[] = new Array<PlateKind>(
    BRICKLETON_ISLAND_PLATES.width * BRICKLETON_ISLAND_PLATES.depth,
  ).fill("water");
  return {
    plates: { ...BRICKLETON_ISLAND_PLATES },
    ground,
    tiles: buildTiles(),
    roads: buildBrickletonRoads(),
    lots: BRICKLETON_ISLAND_LOTS,
  };
}

/**
 * Town commands that construct Brickleton Island from an empty town using only existing town events
 * (`found`, `make-city`, `paint-tiles`, `set-roads`). No save format changes required.
 */
export function brickletonIslandCommands(preset: BrickletonIslandPreset = createBrickletonIsland()): TownCommand[] {
  const commands: TownCommand[] = [
    { kind: "found", width: preset.plates.width, depth: preset.plates.depth, ground: [...preset.ground] },
    { kind: "make-city" },
  ];

  // Group non-water tiles by ground kind so we emit at most 3 compact paint-tiles commands.
  const byGround = new Map<TileKind, number[]>();
  preset.tiles.ground.forEach((kind, i) => {
    if (kind === "water") return;
    const list = byGround.get(kind);
    if (list === undefined) byGround.set(kind, [i]);
    else list.push(i);
  });
  for (const [ground, tiles] of byGround) {
    commands.push({ kind: "paint-tiles", tiles, ground });
  }

  // Group non-"none" tiles by zone so we emit at most 4 compact zone paint-tiles commands.
  const byZone = new Map<Zone, number[]>();
  preset.tiles.zones.forEach((zone, i) => {
    if (zone === "none") return;
    const list = byZone.get(zone);
    if (list === undefined) byZone.set(zone, [i]);
    else list.push(i);
  });
  for (const [zone, tiles] of byZone) {
    commands.push({ kind: "paint-tiles", tiles, zone });
  }

  commands.push({ kind: "set-roads", roads: preset.roads });
  return commands;
}

/** A small, well-mixed hash of two integers to [0, 1). */
function hash01(a: number, b: number, salt: number): number {
  let h = (a * 374761393 + b * 668265263 + salt * 2246822519) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/**
 * Deterministic Miami-themed scenery for Brickleton Island:
 * - Beach (`sand`): palm trees near the promenade, pastel beach umbrellas, and evenly spaced lifeguard stands.
 * - Parks & open grass (`park` / `none`): palm clusters and tropical flowers.
 * - Along roads: Art Deco street lamps (`lamp-deco`) on grass/sand/promenade verges, clear of junctions and lots.
 * Never places scenery on water, roads, pavements, or within `clear` studs of any build lot.
 */
export function brickletonIslandScenery(source: GroundSource, lots: readonly Rect[], clear = 2): BrickletonScenery[] {
  const tiles = source.tiles;
  if (tiles === undefined) return [];
  const map = groundMap(source);
  const out: BrickletonScenery[] = [];

  const clearOfLots = (x: number, z: number, pad: number): boolean =>
    !lots.some((l) => x >= l.x - pad && x < l.x + l.width + pad && z >= l.z - pad && z < l.z + l.depth + pad);

  // 1. Lifeguard stands spaced along the main eastern Miami Beach shoreline.
  for (const z of [140, 224, 308, 392]) {
    const x = 656;
    if (
      map.count("sand", x - 3, z - 3, x + 4, z + 4) === 49 &&
      map.count("road", x - 6, z - 6, x + 7, z + 7) === 0 &&
      clearOfLots(x, z, clear + 2)
    ) {
      out.push({ kind: "lifeguard", x, z, turns: 1 });
    }
  }

  // 2. Palms, beach umbrellas, and flowers placed deterministically on an 8x8 stud grid.
  const block = 8;
  for (let bz = 0; bz + block <= map.depth; bz += block) {
    for (let bx = 0; bx + block <= map.width; bx += block) {
      const x = bx + 2 + Math.floor(hash01(bx, bz, 11) * (block - 4));
      const z = bz + 2 + Math.floor(hash01(bx, bz, 12) * (block - 4));
      const ground = map.at(x, z);
      if (ground !== "grass" && ground !== "sand") continue;
      if (!clearOfLots(x, z, clear)) continue;

      const zone = tiles.zones[Math.floor(z / TILE) * tiles.width + Math.floor(x / TILE)] ?? "none";
      const roll = hash01(bx, bz, 13);
      const pick = hash01(bx, bz, 14);
      const turns = Math.floor(hash01(bx, bz, 15) * 4) as BrickletonScenery["turns"];

      if (ground === "sand") {
        // Keep a buffer from water, roads, and lifeguard stands.
        if (map.count("sand", x - 2, z - 2, x + 3, z + 3) < 25) continue;
        if (map.count("water", x - 6, z - 6, x + 7, z + 7) > 0) continue;
        if (map.count("road", x - 4, z - 4, x + 5, z + 5) > 0) continue;
        if (out.some((s) => s.kind === "lifeguard" && Math.hypot(s.x - x, s.z - z) < 12)) continue;
        // Beachfront palms near the promenade edge, pastel umbrellas scattered across the sand.
        if (x < 642) {
          if (roll < 0.22) {
            out.push({ kind: pick < 0.5 ? "palm-tall" : "palm", x, z, turns });
          }
        } else if (roll < 0.14) {
          out.push({ kind: pick < 0.5 ? "umbrella" : "umbrella-teal", x, z, turns });
        }
        continue;
      }

      // Grass: lush palms & flowers in parks, occasional palms on open unzoned grass.
      const chance = zone === "park" ? 0.55 : zone === "none" ? 0.08 : 0;
      if (roll >= chance) continue;
      if (map.count("grass", x - 2, z - 2, x + 3, z + 3) < 25) continue;
      const away = zone === "park" ? 3 : 10;
      if (map.count("road", x - away, z - away, x + away + 1, z + away + 1) > 0) continue;
      if (map.count("paving", x - away, z - away, x + away + 1, z + away + 1) > 0) continue;
      const kind: BrickletonSceneryKind =
        zone === "park"
          ? pick < 0.45
            ? "palm-tall"
            : pick < 0.8
              ? "palm"
              : "flowers"
          : pick < 0.5
            ? "palm-tall"
            : "palm";
      out.push({ kind, x, z, turns });
    }
  }

  // 3. Art Deco street lamps along every road verge (clear of junctions, lots, water, and pavements).
  const roads = source.roads;
  if (roads !== undefined) {
    const degree = new Map<string, number>();
    for (const e of Object.values(roads.edges)) {
      degree.set(e.a, (degree.get(e.a) ?? 0) + 1);
      degree.set(e.b, (degree.get(e.b) ?? 0) + 1);
    }
    const junctions = Object.values(roads.nodes).filter((n) => (degree.get(n.id) ?? 0) >= 2);
    const edgeOffset = ROAD_WIDTH / 2 + PAVEMENT + 1;
    for (const e of Object.values(roads.edges).sort((p, q) => (p.id < q.id ? -1 : 1))) {
      const path = roadPath(roads, e, 1);
      let travelled = 0;
      let next = 18;
      let side = 1;
      for (let i = 1; i < path.length; i++) {
        const p = path[i - 1] as Point;
        const q = path[i] as Point;
        travelled += Math.hypot(q.x - p.x, q.z - p.z);
        if (travelled < next) continue;
        next += 40;
        side = -side;
        const len = Math.hypot(q.x - p.x, q.z - p.z) || 1;
        const x = Math.round(q.x + (side * (q.z - p.z) * edgeOffset) / len);
        const z = Math.round(q.z - (side * (q.x - p.x) * edgeOffset) / len);
        const g = map.at(x, z);
        if (g !== "grass" && g !== "sand" && (g !== "paving" || map.pavement(x, z))) continue;
        if (junctions.some((n) => Math.hypot(n.x - x, n.z - z) < ROAD_WIDTH)) continue;
        if (!clearOfLots(x, z, 1)) continue;
        out.push({ kind: "lamp-deco", x, z, turns: 0 });
      }
    }
  }

  return out;
}

/**
 * Lively resident & tourist spawn positions across Brickleton Island's iconic districts:
 * - Ocean Drive Art Deco hotel row & beachfront promenade (12)
 * - Lummus Palm Park & Midtown Art Deco Plaza (8)
 * - Biscayne Marina promenade & Bayshore Blvd (6)
 * - Collins Ave north & south blocks (4)
 * - Star Island loop road, villa & central park (6)
 * Every start point lies on walkable land/pavement, clear of water, roads, and placed lots.
 */
const BRICKLETON_ISLAND_WALKER_STARTS: readonly Point[] = [
  // Ocean Drive west pavement (Art Deco hotel row)
  { x: 578, z: 136 },
  { x: 578, z: 212 },
  { x: 578, z: 294 },
  { x: 578, z: 374 },
  // Ocean Drive east pavement & beachfront promenade
  { x: 606, z: 146 },
  { x: 606, z: 202 },
  { x: 606, z: 232 },
  { x: 606, z: 286 },
  { x: 606, z: 314 },
  { x: 606, z: 368 },
  { x: 618, z: 196 },
  { x: 618, z: 304 },
  // Lummus Palm Park & Midtown Art Deco Plaza
  { x: 460, z: 190 },
  { x: 490, z: 216 },
  { x: 460, z: 242 },
  { x: 430, z: 216 },
  { x: 460, z: 270 },
  { x: 490, z: 296 },
  { x: 518, z: 296 },
  { x: 548, z: 270 },
  // Biscayne Marina promenade & Bayshore Blvd
  { x: 402, z: 146 },
  { x: 402, z: 206 },
  { x: 402, z: 232 },
  { x: 402, z: 286 },
  { x: 402, z: 314 },
  { x: 402, z: 372 },
  // Collins Ave north & south residential/hotel blocks
  { x: 490, z: 136 },
  { x: 518, z: 136 },
  { x: 490, z: 376 },
  { x: 518, z: 376 },
  // Star Island oval loop road & central park
  { x: 156, z: 190 },
  { x: 156, z: 322 },
  { x: 118, z: 256 },
  { x: 186, z: 224 },
  { x: 186, z: 288 },
  { x: 130, z: 206 },
];

/** Returns the default Brickleton Island crowd as core `Walker` specs for `createPlay`. */
export function brickletonIslandPeople(): readonly Walker[] {
  return BRICKLETON_ISLAND_WALKER_STARTS.map((start, i) => ({
    id: `brickleton-walker-${i}`,
    start,
  }));
}
