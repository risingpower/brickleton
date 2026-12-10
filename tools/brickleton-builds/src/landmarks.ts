import type { Assembly } from "@brickleton/core";
import { BrickBuilder } from "./builder.ts";
import { COLOUR } from "./colours.ts";

export interface BrickletonLandmarkSpec {
  readonly id: string;
  readonly name: string;
  readonly widthStuds: number;
  readonly depthStuds: number;
  readonly description: string;
  readonly build: () => Assembly;
}

/**
 * 1. Flamingo Deco Hotel (16x16 studs)
 * Pastel pink & white Art Deco hotel with stepped parapet, overhanging white eyebrow ledges,
 * warm glowing windows, vertical pink neon fin, and a glowing rooftop sign.
 */
export function buildHotelFlamingo(): Assembly {
  const b = new BrickBuilder(16, 16);

  // Sidewalk baseplate & front entrance mat
  b.plates(COLOUR.LIGHT_BLUISH_GREY, 0, 0, 16, 16, 0);
  b.tiles(COLOUR.WHITE, 5, 14, 11, 16, 1);
  b.tiles(COLOUR.LIGHT_PINK, 6, 14, 10, 15, 1);

  // Ground floor lobby (py = 1..10, 3 courses)
  b.windowWallX(COLOUR.WHITE, COLOUR.TRANS_YELLOW, 1, 15, 13, 1, 3, [
    [2, 5],
    [6, 10],
    [11, 14],
  ]);
  b.windowWallX(COLOUR.PINK, COLOUR.TRANS_YELLOW, 1, 15, 1, 1, 3, [
    [3, 5],
    [7, 9],
    [11, 13],
  ]);
  b.windowWallZ(COLOUR.WHITE, COLOUR.TRANS_YELLOW, 1, 2, 13, 1, 3, [
    [4, 6],
    [9, 11],
  ]);
  b.windowWallZ(COLOUR.WHITE, COLOUR.TRANS_YELLOW, 14, 2, 13, 1, 3, [
    [4, 6],
    [9, 11],
  ]);

  // Entrance portico columns & canopy (stays within z <= 15)
  b.roundPillar1x1(COLOUR.WHITE, 5, 14, 1, 3);
  b.roundPillar1x1(COLOUR.WHITE, 10, 14, 1, 3);
  b.plates(COLOUR.WHITE, 1, 1, 15, 14, 10);
  b.plates(COLOUR.WHITE, 4, 14, 12, 15, 10);
  b.tiles(COLOUR.FLAMINGO_PINK, 4, 14, 12, 15, 11);

  // 2nd floor pastel pink Art Deco facade (py = 11..20, 3 courses)
  b.windowWallX(COLOUR.PINK, COLOUR.TRANS_YELLOW, 1, 15, 13, 11, 3, [
    [2, 4],
    [5, 7],
    [9, 11],
    [12, 14],
  ]);
  b.windowWallX(COLOUR.PINK, COLOUR.TRANS_YELLOW, 1, 15, 1, 11, 3, [
    [3, 5],
    [11, 13],
  ]);
  b.windowWallZ(COLOUR.PINK, COLOUR.TRANS_YELLOW, 1, 2, 13, 11, 3, [
    [4, 6],
    [9, 11],
  ]);
  b.windowWallZ(COLOUR.PINK, COLOUR.TRANS_YELLOW, 14, 2, 13, 11, 3, [
    [4, 6],
    [9, 11],
  ]);

  // Iconic Art Deco white eyebrow ledge (py = 20..21)
  b.plates(COLOUR.WHITE, 1, 1, 15, 15, 20);
  b.tiles(COLOUR.WHITE, 1, 14, 15, 15, 21);

  // 3rd floor light pink facade (py = 21..30, 3 courses)
  b.windowWallX(COLOUR.LIGHT_PINK, COLOUR.TRANS_YELLOW, 1, 15, 13, 21, 3, [
    [2, 4],
    [5, 7],
    [9, 11],
    [12, 14],
  ]);
  b.windowWallX(COLOUR.LIGHT_PINK, COLOUR.TRANS_YELLOW, 1, 15, 1, 21, 3, [
    [3, 5],
    [11, 13],
  ]);
  b.windowWallZ(COLOUR.LIGHT_PINK, COLOUR.TRANS_YELLOW, 1, 2, 13, 21, 3, [
    [4, 6],
    [9, 11],
  ]);
  b.windowWallZ(COLOUR.LIGHT_PINK, COLOUR.TRANS_YELLOW, 14, 2, 13, 21, 3, [
    [4, 6],
    [9, 11],
  ]);

  // Central vertical glowing pink neon fin up the 2nd & 3rd floors
  b.brickStack(COLOUR.TRANS_PINK, 7, 14, 9, 15, 12, 6);

  // Roof deck & stepped Art Deco parapet (py = 30..40)
  b.plates(COLOUR.WHITE, 1, 1, 15, 14, 30);
  b.plates(COLOUR.WHITE, 1, 14, 15, 15, 30);
  // Tier 1 parapet perimeter
  b.hollowBox(COLOUR.WHITE, 1, 1, 15, 14, 31, 1);
  b.tiles(COLOUR.FLAMINGO_PINK, 1, 13, 3, 14, 34);
  b.tiles(COLOUR.FLAMINGO_PINK, 13, 13, 15, 14, 34);
  // Tier 2 stepped front crown
  b.bricks(COLOUR.PINK, 3, 13, 13, 14, 34);
  b.tiles(COLOUR.WHITE, 3, 13, 5, 14, 37);
  b.tiles(COLOUR.WHITE, 11, 13, 13, 14, 37);
  // Tier 3 central pediment
  b.bricks(COLOUR.WHITE, 5, 13, 11, 14, 37);
  b.tiles(COLOUR.FLAMINGO_PINK, 5, 13, 11, 14, 40);

  // Glowing rooftop neon sign mounted behind the front parapet
  b.roundPillar1x1(COLOUR.WHITE, 5, 10, 31, 2);
  b.roundPillar1x1(COLOUR.WHITE, 10, 10, 31, 2);
  b.plates(COLOUR.WHITE, 4, 10, 12, 11, 37);
  b.bricks(COLOUR.TRANS_DARK_PINK, 4, 10, 12, 11, 38);
  b.tiles(COLOUR.TRANS_PINK, 4, 10, 12, 11, 41);

  return b.build(
    "brickleton-hotel-flamingo",
    "Flamingo Deco Hotel",
    "Original Miami Beach pastel pink and white Art Deco hotel with eyebrow ledges and neon rooftop sign.",
  );
}

/**
 * 2. Ocean Mint Boutique Hotel (16x16 studs)
 * Pastel mint/teal & cream Art Deco boutique hotel with rounded corner bays and a glowing vertical accent strip.
 */
export function buildHotelOcean(): Assembly {
  const b = new BrickBuilder(16, 16);

  // Cream/sandstone promenade base
  b.plates(COLOUR.LIGHT_BLUISH_GREY, 0, 0, 16, 16, 0);
  b.tiles(COLOUR.TAN, 1, 13, 15, 16, 1);

  // Twin rounded corner towers at front corners (2x2 round bricks, 3 stories tall)
  for (const cx of [1, 13]) {
    b.roundPillar2x2(COLOUR.LIGHT_AQUA, cx, 12, 1, 3);
    b.roundPlate2x2(COLOUR.WHITE, cx, 12, 10);
    b.roundPillar2x2(COLOUR.AQUA, cx, 12, 11, 3);
    b.roundPlate2x2(COLOUR.WHITE, cx, 12, 20);
    b.roundPillar2x2(COLOUR.LIGHT_AQUA, cx, 12, 21, 3);
    b.roundPlate2x2(COLOUR.DARK_TURQUOISE, cx, 12, 30);
    b.roundPillar2x2(COLOUR.WHITE, cx, 12, 31, 1);
    b.roundPlate2x2(COLOUR.DARK_TURQUOISE, cx, 12, 34);
  }

  // Main hotel body (x = 2..14, z = 1..13) across 3 stories
  // Floor 1 (py = 1..10): cream/tan base with warm lit lobby windows
  b.windowWallX(COLOUR.TAN, COLOUR.TRANS_YELLOW, 3, 13, 12, 1, 3, [
    [4, 6],
    [10, 12],
  ]);
  b.windowWallX(COLOUR.TAN, COLOUR.TRANS_YELLOW, 2, 14, 1, 1, 3, [
    [4, 6],
    [10, 12],
  ]);
  b.windowWallZ(COLOUR.TAN, COLOUR.TRANS_YELLOW, 2, 2, 12, 1, 3, [
    [4, 6],
    [8, 10],
  ]);
  b.windowWallZ(COLOUR.TAN, COLOUR.TRANS_YELLOW, 13, 2, 12, 1, 3, [
    [4, 6],
    [8, 10],
  ]);
  b.plates(COLOUR.WHITE, 2, 1, 14, 13, 10);

  // Floor 2 (py = 11..20): pastel mint/light aqua
  b.windowWallX(COLOUR.LIGHT_AQUA, COLOUR.TRANS_YELLOW, 3, 13, 12, 11, 3, [
    [4, 6],
    [10, 12],
  ]);
  b.windowWallX(COLOUR.LIGHT_AQUA, COLOUR.TRANS_YELLOW, 2, 14, 1, 11, 3, [
    [4, 6],
    [10, 12],
  ]);
  b.windowWallZ(COLOUR.LIGHT_AQUA, COLOUR.TRANS_YELLOW, 2, 2, 12, 11, 3, [
    [4, 6],
    [8, 10],
  ]);
  b.windowWallZ(COLOUR.LIGHT_AQUA, COLOUR.TRANS_YELLOW, 13, 2, 12, 11, 3, [
    [4, 6],
    [8, 10],
  ]);
  // Horizontal Art Deco speedline ledge (split around central neon fin x=6..10)
  b.plates(COLOUR.WHITE, 2, 1, 14, 13, 20);
  b.plates(COLOUR.WHITE, 3, 13, 6, 14, 20);
  b.plates(COLOUR.WHITE, 10, 13, 13, 14, 20);
  b.tiles(COLOUR.DARK_TURQUOISE, 3, 13, 6, 14, 21);
  b.tiles(COLOUR.DARK_TURQUOISE, 10, 13, 13, 14, 21);

  // Floor 3 (py = 21..30): aqua upper story
  b.windowWallX(COLOUR.AQUA, COLOUR.TRANS_YELLOW, 3, 13, 12, 21, 3, [
    [4, 6],
    [10, 12],
  ]);
  b.windowWallX(COLOUR.AQUA, COLOUR.TRANS_YELLOW, 2, 14, 1, 21, 3, [
    [4, 6],
    [10, 12],
  ]);
  b.windowWallZ(COLOUR.AQUA, COLOUR.TRANS_YELLOW, 2, 2, 12, 21, 3, [
    [4, 6],
    [8, 10],
  ]);
  b.windowWallZ(COLOUR.AQUA, COLOUR.TRANS_YELLOW, 13, 2, 12, 21, 3, [
    [4, 6],
    [8, 10],
  ]);

  // Central projecting vertical fin with full-height glowing aqua neon strip
  b.brickStack(COLOUR.WHITE, 6, 13, 7, 14, 1, 10);
  b.brickStack(COLOUR.WHITE, 9, 13, 10, 14, 1, 10);
  b.brickStack(COLOUR.TRANS_LIGHT_BLUE, 7, 13, 9, 15, 1, 12);
  b.tiles(COLOUR.WHITE, 6, 13, 10, 15, 37);

  // Roof deck & stepped teal-and-cream crown
  b.plates(COLOUR.TAN, 2, 1, 14, 13, 30);
  b.hollowBox(COLOUR.LIGHT_AQUA, 2, 1, 14, 13, 31, 1);
  b.tiles(COLOUR.DARK_TURQUOISE, 2, 1, 14, 2, 34);
  b.tiles(COLOUR.DARK_TURQUOISE, 2, 12, 4, 13, 34);
  b.tiles(COLOUR.DARK_TURQUOISE, 12, 12, 14, 13, 34);
  b.bricks(COLOUR.WHITE, 4, 12, 12, 13, 34);
  b.tiles(COLOUR.AQUA, 4, 12, 12, 13, 37);

  return b.build(
    "brickleton-hotel-ocean",
    "Ocean Mint Boutique Hotel",
    "Original pastel mint, teal, and cream Art Deco boutique hotel with rounded corners and glowing vertical neon strip.",
  );
}

/**
 * 3. Sunburst Corner Hotel (16x16 studs)
 * Butter yellow & coral Art Deco corner hotel with striped sloped awning & glowing sunburst windows.
 */
export function buildHotelSunburst(): Assembly {
  const b = new BrickBuilder(16, 16);

  // Corner sidewalk plinth
  b.plates(COLOUR.LIGHT_BLUISH_GREY, 0, 0, 16, 16, 0);
  b.tiles(COLOUR.WHITE, 1, 13, 15, 16, 1);
  b.tiles(COLOUR.WHITE, 13, 1, 16, 13, 1);

  // Ground floor (py = 1..10): white & coral street-level arcade with lit café windows
  b.windowWallX(COLOUR.WHITE, COLOUR.TRANS_YELLOW, 1, 14, 13, 1, 3, [
    [2, 5],
    [6, 9],
    [10, 13],
  ]);
  b.windowWallZ(COLOUR.WHITE, COLOUR.TRANS_YELLOW, 13, 1, 13, 1, 3, [
    [2, 5],
    [6, 9],
    [10, 12],
  ]);
  b.windowWallX(COLOUR.BRIGHT_LIGHT_YELLOW, COLOUR.TRANS_YELLOW, 1, 14, 1, 1, 3, [
    [3, 5],
    [9, 11],
  ]);
  b.windowWallZ(COLOUR.BRIGHT_LIGHT_YELLOW, COLOUR.TRANS_YELLOW, 1, 2, 13, 1, 3, [
    [3, 5],
    [9, 11],
  ]);

  // Striped coral & white sloped awning along +Z and +X street fronts (py = 9..12)
  b.slopeRow(COLOUR.CORAL, 2, 14, 4, 16, 8, "+z");
  b.slopeRow(COLOUR.WHITE, 4, 14, 6, 16, 8, "+z");
  b.slopeRow(COLOUR.CORAL, 6, 14, 8, 16, 8, "+z");
  b.slopeRow(COLOUR.WHITE, 8, 14, 10, 16, 8, "+z");
  b.slopeRow(COLOUR.CORAL, 10, 14, 12, 16, 8, "+z");

  b.slopeRow(COLOUR.CORAL, 14, 2, 16, 4, 8, "+x");
  b.slopeRow(COLOUR.WHITE, 14, 4, 16, 6, 8, "+x");
  b.slopeRow(COLOUR.CORAL, 14, 6, 16, 8, 8, "+x");
  b.slopeRow(COLOUR.WHITE, 14, 8, 16, 10, 8, "+x");
  b.slopeRow(COLOUR.CORAL, 14, 10, 16, 12, 8, "+x");

  // 2nd floor slab + eyebrow trim
  b.plates(COLOUR.WHITE, 1, 1, 14, 14, 10);

  // 2nd floor (py = 11..20): butter yellow walls with warm glowing windows
  b.windowWallX(COLOUR.BRIGHT_LIGHT_YELLOW, COLOUR.TRANS_YELLOW, 1, 14, 13, 11, 3, [
    [2, 4],
    [6, 8],
    [10, 12],
  ]);
  b.windowWallZ(COLOUR.BRIGHT_LIGHT_YELLOW, COLOUR.TRANS_YELLOW, 13, 1, 13, 11, 3, [
    [2, 4],
    [6, 8],
    [10, 12],
  ]);
  b.windowWallX(COLOUR.BRIGHT_LIGHT_YELLOW, COLOUR.TRANS_YELLOW, 1, 14, 1, 11, 3, [
    [3, 5],
    [9, 11],
  ]);
  b.windowWallZ(COLOUR.BRIGHT_LIGHT_YELLOW, COLOUR.TRANS_YELLOW, 1, 2, 13, 11, 3, [
    [3, 5],
    [9, 11],
  ]);

  // Coral mid-band & white eyebrow ledge
  b.plates(COLOUR.CORAL, 1, 1, 14, 14, 20);
  b.tiles(COLOUR.WHITE, 1, 14, 14, 15, 20);
  b.tiles(COLOUR.WHITE, 14, 1, 15, 14, 20);

  // 3rd floor (py = 21..30): warm light yellow with neon-orange sunset accents
  b.windowWallX(COLOUR.LIGHT_YELLOW, COLOUR.TRANS_NEON_ORANGE, 1, 14, 13, 21, 3, [
    [2, 4],
    [6, 8],
    [10, 12],
  ]);
  b.windowWallZ(COLOUR.LIGHT_YELLOW, COLOUR.TRANS_NEON_ORANGE, 13, 1, 13, 21, 3, [
    [2, 4],
    [6, 8],
    [10, 12],
  ]);
  b.windowWallX(COLOUR.LIGHT_YELLOW, COLOUR.TRANS_YELLOW, 1, 14, 1, 21, 3, [
    [3, 5],
    [9, 11],
  ]);
  b.windowWallZ(COLOUR.LIGHT_YELLOW, COLOUR.TRANS_YELLOW, 1, 2, 13, 21, 3, [
    [3, 5],
    [9, 11],
  ]);

  // Roof deck & stepped coral corner crown (elevated at the +X/+Z corner)
  b.plates(COLOUR.WHITE, 1, 1, 14, 14, 30);
  b.hollowBox(COLOUR.CORAL, 1, 1, 14, 14, 31, 1);
  b.tiles(COLOUR.WHITE, 1, 13, 9, 14, 34);
  b.tiles(COLOUR.WHITE, 13, 1, 14, 9, 34);
  // Corner sunburst turret
  b.windowWallX(COLOUR.BRIGHT_LIGHT_YELLOW, COLOUR.TRANS_NEON_ORANGE, 9, 14, 13, 34, 2, [[11, 13]]);
  b.windowWallZ(COLOUR.BRIGHT_LIGHT_YELLOW, COLOUR.TRANS_NEON_ORANGE, 13, 9, 13, 34, 2, [[10, 12]]);
  b.brickStack(COLOUR.BRIGHT_LIGHT_YELLOW, 9, 9, 13, 10, 34, 2);
  b.brickStack(COLOUR.BRIGHT_LIGHT_YELLOW, 9, 10, 10, 13, 34, 2);
  b.plates(COLOUR.CORAL, 9, 9, 14, 14, 40);
  b.tiles(COLOUR.WHITE, 10, 10, 13, 13, 41);

  return b.build(
    "brickleton-hotel-sunburst",
    "Sunburst Corner Hotel",
    "Original butter yellow and coral Art Deco corner hotel with striped awning and glowing sunset windows.",
  );
}

/**
 * 4. Palms Deco Tower (18x16 studs)
 * White & aqua 4-story mid-rise Art Deco tower with sleek horizontal bands and a landscaped rooftop terrace.
 */
export function buildHotelPalms(): Assembly {
  const b = new BrickBuilder(18, 16);

  // Promenade plinth
  b.plates(COLOUR.LIGHT_BLUISH_GREY, 0, 0, 18, 16, 0);
  b.tiles(COLOUR.WHITE, 5, 14, 13, 16, 1);

  // 4 stories of white & aqua Art Deco tower (x = 2..16, z = 2..14)
  for (let floor = 0; floor < 4; floor++) {
    const py = 1 + floor * 10;
    const winColour = floor === 0 ? COLOUR.TRANS_LIGHT_BLUE : COLOUR.TRANS_YELLOW;
    b.windowWallX(COLOUR.WHITE, winColour, 2, 16, 13, py, 3, [
      [3, 5],
      [6, 8],
      [10, 12],
      [13, 15],
    ]);
    b.windowWallX(COLOUR.WHITE, COLOUR.TRANS_YELLOW, 2, 16, 2, py, 3, [
      [4, 6],
      [8, 10],
      [12, 14],
    ]);
    b.windowWallZ(COLOUR.WHITE, winColour, 2, 3, 13, py, 3, [
      [4, 6],
      [9, 11],
    ]);
    b.windowWallZ(COLOUR.WHITE, winColour, 15, 3, 13, py, 3, [
      [4, 6],
      [9, 11],
    ]);

    // Sleek aqua horizontal belt course between floors (overhangs 1 stud to x=1..17, z=1..15)
    const beltColour = floor % 2 === 0 ? COLOUR.AQUA : COLOUR.MEDIUM_AZURE;
    b.plates(beltColour, 1, 1, 17, 15, py + 9);
    // Vertical aqua decorative fins on front left & right edges between belt courses
    b.brickStack(COLOUR.AQUA, 1, 13, 2, 15, py, 3);
    b.brickStack(COLOUR.AQUA, 16, 13, 17, 15, py, 3);
  }

  // Rooftop terrace deck (py = 41)
  b.tiles(COLOUR.TAN, 3, 3, 15, 13, 41);
  // Glass & white rooftop parapet railing
  b.bricks(COLOUR.WHITE, 2, 2, 16, 3, 41);
  b.bricks(COLOUR.TRANS_LIGHT_BLUE, 4, 13, 14, 14, 41);
  b.bricks(COLOUR.WHITE, 2, 13, 4, 14, 41);
  b.bricks(COLOUR.WHITE, 14, 13, 16, 14, 41);
  b.bricks(COLOUR.TRANS_LIGHT_BLUE, 2, 4, 3, 12, 41);
  b.bricks(COLOUR.TRANS_LIGHT_BLUE, 15, 4, 16, 12, 41);
  b.tiles(COLOUR.WHITE, 2, 13, 16, 14, 44);

  // Rooftop white pergola & warm lanterns
  for (const px of [6, 11]) {
    for (const pz of [4, 9]) {
      b.roundPillar1x1(COLOUR.WHITE, px, pz, 41, 2);
    }
  }
  b.plates(COLOUR.WHITE, 6, 4, 12, 10, 47);
  b.grille1x2(COLOUR.AQUA, 7, 5, 48);
  b.grille1x2(COLOUR.AQUA, 9, 5, 48);
  b.grille1x2(COLOUR.AQUA, 7, 8, 48);
  b.grille1x2(COLOUR.AQUA, 9, 8, 48);
  b.roundPlate1x1(COLOUR.TRANS_NEON_ORANGE, 6, 10, 41);
  b.roundPlate1x1(COLOUR.TRANS_NEON_ORANGE, 11, 10, 41);

  // Twin rooftop palm planters (strictly inside 2..16 x 2..14)
  b.palmPlanter(3, 4, 41, COLOUR.MEDIUM_AZURE, 1, COLOUR.BRIGHT_GREEN);
  b.palmPlanter(13, 4, 41, COLOUR.MEDIUM_AZURE, 1, COLOUR.BRIGHT_GREEN);

  return b.build(
    "brickleton-hotel-palms",
    "Palms Deco Tower",
    "Original white and aqua 4-story Art Deco mid-rise tower with a landscaped rooftop terrace and pergola.",
  );
}

/**
 * 5. Star Island Luxury Villa (24x20 studs)
 * White Mediterranean/Miami mansion with terracotta sloped roof trim, turquoise pool courtyard,
 * and palm planters flanking the patio.
 */
export function buildMansionStar(): Assembly {
  const b = new BrickBuilder(24, 20);

  // Limestone courtyard base (24x20)
  b.plates(COLOUR.TAN, 0, 0, 24, 20, 0);
  // Subtle white entry walkway
  b.tiles(COLOUR.WHITE, 10, 17, 14, 20, 1);

  // Turquoise swimming pool courtyard (x = 7..17, z = 12..17)
  b.tiles(COLOUR.WHITE, 6, 11, 18, 12, 1);
  b.tiles(COLOUR.WHITE, 6, 17, 18, 18, 1);
  b.tiles(COLOUR.WHITE, 6, 12, 7, 17, 1);
  b.tiles(COLOUR.WHITE, 17, 12, 18, 17, 1);
  b.plates(COLOUR.MEDIUM_AZURE, 7, 12, 17, 17, 1);
  b.tiles(COLOUR.TRANS_LIGHT_BLUE, 7, 12, 17, 17, 2);

  // Four lush palm planters framing the courtyard (all fronds stay within [1..23] x [1..19])
  b.palmPlanter(2, 15, 1, COLOUR.WHITE, 2, COLOUR.BRIGHT_GREEN);
  b.palmPlanter(20, 15, 1, COLOUR.WHITE, 2, COLOUR.BRIGHT_GREEN);
  b.palmPlanter(2, 11, 1, COLOUR.WHITE, 2, COLOUR.GREEN);
  b.palmPlanter(20, 11, 1, COLOUR.WHITE, 2, COLOUR.GREEN);

  // Ground floor main villa (x = 2..22, z = 2..10, py = 1..10)
  b.windowWallX(COLOUR.WHITE, COLOUR.TRANS_YELLOW, 2, 22, 9, 1, 3, [
    [4, 6],
    [9, 11],
    [13, 15],
    [18, 20],
  ]);
  b.windowWallX(COLOUR.WHITE, COLOUR.TRANS_YELLOW, 2, 22, 2, 1, 3, [
    [5, 7],
    [11, 13],
    [17, 19],
  ]);
  b.windowWallZ(COLOUR.WHITE, COLOUR.TRANS_YELLOW, 2, 3, 9, 1, 3, [[5, 7]]);
  b.windowWallZ(COLOUR.WHITE, COLOUR.TRANS_YELLOW, 21, 3, 9, 1, 3, [[5, 7]]);

  // Front loggia columns facing the pool (z = 10)
  for (const cx of [7, 10, 13, 16]) {
    b.roundPillar1x1(COLOUR.WHITE, cx, 10, 1, 3);
  }
  b.plates(COLOUR.WHITE, 2, 2, 22, 11, 10);

  // 2nd floor central villa volume (x = 5..19, z = 2..10, py = 11..20)
  b.windowWallX(COLOUR.WHITE, COLOUR.TRANS_YELLOW, 5, 19, 9, 11, 3, [
    [7, 9],
    [11, 13],
    [15, 17],
  ]);
  b.windowWallX(COLOUR.WHITE, COLOUR.TRANS_YELLOW, 5, 19, 2, 11, 3, [
    [7, 9],
    [15, 17],
  ]);
  b.windowWallZ(COLOUR.WHITE, COLOUR.TRANS_YELLOW, 5, 3, 9, 11, 3, [[5, 7]]);
  b.windowWallZ(COLOUR.WHITE, COLOUR.TRANS_YELLOW, 18, 3, 9, 11, 3, [[5, 7]]);

  // Terracotta sloped roof trim on the lower side wings (py = 11..14)
  b.slopeRow(COLOUR.DARK_ORANGE, 2, 9, 5, 11, 11, "+z");
  b.slopeRow(COLOUR.DARK_ORANGE, 19, 9, 22, 11, 11, "+z");
  b.slopeRow(COLOUR.REDDISH_ORANGE, 2, 2, 5, 4, 11, "-z");
  b.slopeRow(COLOUR.REDDISH_ORANGE, 19, 2, 22, 4, 11, "-z");
  b.tiles(COLOUR.DARK_ORANGE, 2, 4, 5, 9, 11);
  b.tiles(COLOUR.DARK_ORANGE, 19, 4, 22, 9, 11);

  // Main terracotta hip-style roof crown (py = 20..26)
  b.plates(COLOUR.WHITE, 5, 2, 19, 10, 20);
  b.slopeRow(COLOUR.DARK_ORANGE, 5, 8, 19, 10, 21, "+z");
  b.slopeRow(COLOUR.DARK_ORANGE, 5, 2, 19, 4, 21, "-z");
  b.slopeRow(COLOUR.REDDISH_ORANGE, 5, 4, 7, 8, 21, "-x");
  b.slopeRow(COLOUR.REDDISH_ORANGE, 17, 4, 19, 8, 21, "+x");
  b.plates(COLOUR.DARK_ORANGE, 7, 4, 17, 8, 24);
  b.tiles(COLOUR.REDDISH_ORANGE, 7, 4, 17, 8, 25);

  return b.build(
    "brickleton-mansion-star",
    "Star Island Villa",
    "Original Star Island luxury white stucco villa with terracotta roof trim, turquoise pool courtyard, and palm planters.",
  );
}

/**
 * 6. Waterfront Marina Clubhouse & Café (20x16 studs)
 * Timber-brown boardwalk deck, nautical white & blue pavilion with striped awnings,
 * glowing harbour windows, dock bollards, and outdoor café umbrella tables.
 */
export function buildMarinaClub(): Assembly {
  const b = new BrickBuilder(20, 16);

  // Timber-brown boardwalk deck (20x16)
  b.plates(COLOUR.REDDISH_BROWN, 0, 0, 20, 16, 0);
  // Alternating wooden deck planks on the waterfront patio
  for (let z = 9; z < 15; z++) {
    const plankColour = z % 2 === 0 ? COLOUR.MEDIUM_NOUGAT : COLOUR.REDDISH_BROWN;
    b.tiles(plankColour, 1, z, 19, z + 1, 1);
  }
  // Pier edge timber beam & dock mooring bollards
  b.tiles(COLOUR.DARK_TAN, 0, 15, 20, 16, 1);
  for (const bx of [2, 7, 12, 17]) {
    b.roundPillar1x1(COLOUR.DARK_BLUISH_GREY, bx, 15, 1, 1);
    b.roundPlate1x1(COLOUR.BLACK, bx, 15, 4);
  }

  // Clubhouse pavilion (x = 2..18, z = 1..9, py = 1..10)
  b.windowWallX(COLOUR.WHITE, COLOUR.TRANS_YELLOW, 2, 18, 8, 1, 3, [
    [3, 6],
    [8, 12],
    [14, 17],
  ]);
  b.windowWallX(COLOUR.WHITE, COLOUR.TRANS_YELLOW, 2, 18, 1, 1, 3, [
    [4, 6],
    [9, 11],
    [14, 16],
  ]);
  b.windowWallZ(COLOUR.WHITE, COLOUR.TRANS_YELLOW, 2, 2, 8, 1, 3, [[4, 6]]);
  b.windowWallZ(COLOUR.WHITE, COLOUR.TRANS_YELLOW, 17, 2, 8, 1, 3, [[4, 6]]);

  // Blue & white striped café awning overhanging the front deck (z = 9..11, py = 8..11)
  b.slopeRow(COLOUR.BLUE, 2, 9, 4, 11, 8, "+z");
  b.slopeRow(COLOUR.WHITE, 4, 9, 6, 11, 8, "+z");
  b.slopeRow(COLOUR.MEDIUM_AZURE, 6, 9, 8, 11, 8, "+z");
  b.slopeRow(COLOUR.WHITE, 8, 9, 10, 11, 8, "+z");
  b.slopeRow(COLOUR.BLUE, 10, 9, 12, 11, 8, "+z");
  b.slopeRow(COLOUR.WHITE, 12, 9, 14, 11, 8, "+z");
  b.slopeRow(COLOUR.MEDIUM_AZURE, 14, 9, 16, 11, 8, "+z");
  b.slopeRow(COLOUR.WHITE, 16, 9, 18, 11, 8, "+z");

  // Nautical pitched pavilion roof + upper clerestory lantern (py = 10..20)
  b.plates(COLOUR.DARK_BLUE, 2, 1, 18, 9, 10);
  b.slopeRow(COLOUR.BLUE, 2, 7, 18, 9, 11, "+z");
  b.slopeRow(COLOUR.BLUE, 2, 1, 18, 3, 11, "-z");
  b.plates(COLOUR.WHITE, 4, 3, 16, 7, 14);
  b.windowWallX(COLOUR.WHITE, COLOUR.TRANS_YELLOW, 5, 15, 6, 15, 1, [
    [6, 8],
    [9, 11],
    [12, 14],
  ]);
  b.windowWallX(COLOUR.WHITE, COLOUR.TRANS_YELLOW, 5, 15, 3, 15, 1, [
    [6, 8],
    [12, 14],
  ]);
  b.bricks(COLOUR.WHITE, 5, 4, 6, 6, 15);
  b.bricks(COLOUR.WHITE, 14, 4, 15, 6, 15);
  b.plates(COLOUR.DARK_BLUE, 5, 3, 15, 7, 18);
  b.tiles(COLOUR.WHITE, 6, 4, 14, 6, 19);

  // Waterfront café tables & colourful sun umbrellas (x = 4, 10, 16 at z = 12..14)
  const umbrellas: readonly [number, number][] = [
    [3, COLOUR.CORAL],
    [9, COLOUR.MEDIUM_AZURE],
    [15, COLOUR.BRIGHT_LIGHT_YELLOW],
  ];
  for (const [ux, uColour] of umbrellas) {
    b.roundPillar1x1(COLOUR.WHITE, ux + 1, 12, 1, 1);
    b.roundPlate2x2(COLOUR.WHITE, ux + 1, 12, 4);
    b.roundPillar1x1(COLOUR.LIGHT_BLUISH_GREY, ux + 1, 12, 5, 2);
    b.dish4x4(uColour, ux, 11, 11);
  }
  // Warm deck post lanterns
  b.roundPlate1x1(COLOUR.TRANS_ORANGE, 1, 10, 2);
  b.roundPlate1x1(COLOUR.TRANS_ORANGE, 18, 10, 2);

  return b.build(
    "brickleton-marina-club",
    "Brickleton Marina Clubhouse & Cafe",
    "Original waterfront marina clubhouse and cafe pavilion with timber deck, blue-and-white awnings, and patio umbrellas.",
  );
}

/**
 * 7. South Point Coastal Lighthouse (16x16 studs)
 * Tall red-and-white striped coastal lighthouse with keeper's vestibule, observation gallery,
 * glowing lantern room at the top, and conical red spire.
 */
export function buildLighthouse(): Assembly {
  const b = new BrickBuilder(16, 16);

  // Coastal stone & sand promenade plinth (16x16)
  b.plates(COLOUR.TAN, 0, 0, 16, 16, 0);
  b.plates(COLOUR.LIGHT_BLUISH_GREY, 2, 2, 14, 14, 1);
  b.tiles(COLOUR.LIGHT_BLUISH_GREY, 3, 12, 13, 14, 2);

  // Small keeper's entry cottage tucked beside the tower (x = 2..6, z = 6..11, py = 2..11)
  b.windowWallX(COLOUR.WHITE, COLOUR.TRANS_YELLOW, 2, 6, 10, 2, 2, [[3, 5]]);
  b.windowWallX(COLOUR.WHITE, COLOUR.TRANS_YELLOW, 2, 6, 6, 2, 2, [[3, 5]]);
  b.bricks(COLOUR.WHITE, 2, 7, 3, 10, 2);
  b.bricks(COLOUR.WHITE, 2, 7, 3, 10, 5);
  b.plates(COLOUR.RED, 2, 6, 6, 11, 8);
  b.slopeRow(COLOUR.RED, 2, 9, 6, 11, 9, "+z");
  b.slopeRow(COLOUR.RED, 2, 6, 6, 8, 9, "-z");

  // Lower tapered octagonal-feel tower base (6x6, x = 5..11, z = 5..11, py = 2..20)
  // 3 bold bands of 2 brick courses each: RED, WHITE, RED
  const lowerBands: readonly number[] = [COLOUR.RED, COLOUR.WHITE, COLOUR.RED];
  lowerBands.forEach((bandColour, i) => {
    const py = 2 + i * 6;
    b.hollowBox(bandColour, 5, 5, 11, 11, py, 1);
    b.windowWallX(bandColour, COLOUR.TRANS_YELLOW, 5, 11, 10, py + 3, 1, [[7, 9]]);
    b.bricks(bandColour, 5, 5, 11, 6, py + 3);
    b.bricks(bandColour, 5, 6, 6, 10, py + 3);
    b.bricks(bandColour, 10, 6, 11, 10, py + 3);
  });

  // Transition collar at py = 20
  b.plates(COLOUR.WHITE, 5, 5, 11, 11, 20);
  b.tiles(COLOUR.LIGHT_AQUA, 5, 5, 11, 6, 21);
  b.tiles(COLOUR.LIGHT_AQUA, 5, 10, 11, 11, 21);

  // Upper sleek shaft (4x4, x = 6..10, z = 6..10, py = 21..39)
  // 3 bold bands of 2 brick courses each: WHITE, RED, WHITE
  const upperBands: readonly number[] = [COLOUR.WHITE, COLOUR.RED, COLOUR.WHITE];
  upperBands.forEach((bandColour, i) => {
    const py = 21 + i * 6;
    b.windowWallX(bandColour, COLOUR.TRANS_YELLOW, 6, 10, 9, py, 1, [[7, 9]]);
    b.bricks(bandColour, 6, 6, 10, 7, py);
    b.bricks(bandColour, 6, 7, 7, 9, py);
    b.bricks(bandColour, 9, 7, 10, 9, py);
    b.hollowBox(bandColour, 6, 6, 10, 10, py + 3, 1);
  });

  // Cantilevered observation gallery deck (8x8, x = 4..12, z = 4..12, py = 39..41)
  b.plates(COLOUR.DARK_BLUISH_GREY, 4, 4, 12, 12, 39);
  b.tiles(COLOUR.WHITE, 4, 4, 12, 5, 40);
  b.tiles(COLOUR.WHITE, 4, 11, 12, 12, 40);
  b.tiles(COLOUR.WHITE, 4, 5, 5, 11, 40);
  b.tiles(COLOUR.WHITE, 11, 5, 12, 11, 40);
  // Gallery corner railing posts
  for (const [rx, rz] of [
    [4, 4],
    [11, 4],
    [4, 11],
    [11, 11],
  ] as const) {
    b.roundPillar1x1(COLOUR.BLACK, rx, rz, 40, 1);
  }

  // Glowing lantern room (4x4 glass house, py = 40..49)
  b.plates(COLOUR.WHITE, 6, 6, 10, 10, 40);
  // Corner mullions in black + glowing yellow/orange lantern panes all around
  for (let c = 0; c < 3; c++) {
    const py = 41 + c * 3;
    const paneColour = c === 1 ? COLOUR.TRANS_NEON_ORANGE : COLOUR.TRANS_YELLOW;
    b.bricks(COLOUR.BLACK, 6, 6, 7, 7, py);
    b.bricks(COLOUR.BLACK, 9, 6, 10, 7, py);
    b.bricks(COLOUR.BLACK, 6, 9, 7, 10, py);
    b.bricks(COLOUR.BLACK, 9, 9, 10, 10, py);
    b.bricks(paneColour, 7, 6, 9, 7, py);
    b.bricks(paneColour, 7, 9, 9, 10, py);
    b.bricks(paneColour, 6, 7, 7, 9, py);
    b.bricks(paneColour, 9, 7, 10, 9, py);
  }
  // Bright glowing central beacon core
  b.roundPillar2x2(COLOUR.TRANS_YELLOW, 7, 7, 41, 3);

  // Red cupola dish + conical spire + white finial (py = 50..59)
  b.dish4x4(COLOUR.RED, 6, 6, 50);
  b.cone2x2(COLOUR.RED, 7, 7, 52);
  b.roundPlate1x1(COLOUR.WHITE, 7, 7, 58);

  return b.build(
    "brickleton-lighthouse",
    "South Point Lighthouse",
    "Original red-and-white striped coastal lighthouse with observation gallery and glowing lantern room.",
  );
}

/** Complete ordered catalog of the 7 Miami Beach / Star Island landmarks. */
export const BRICKLETON_LANDMARKS: readonly BrickletonLandmarkSpec[] = [
  {
    id: "brickleton-hotel-flamingo",
    name: "Flamingo Deco Hotel",
    widthStuds: 16,
    depthStuds: 16,
    description: "Pastel pink & white Art Deco hotel with eyebrow ledges, glowing windows, and rooftop neon sign.",
    build: buildHotelFlamingo,
  },
  {
    id: "brickleton-hotel-ocean",
    name: "Ocean Mint Boutique Hotel",
    widthStuds: 16,
    depthStuds: 16,
    description:
      "Pastel mint/teal & cream Art Deco boutique hotel with rounded corners and glowing vertical neon strip.",
    build: buildHotelOcean,
  },
  {
    id: "brickleton-hotel-sunburst",
    name: "Sunburst Corner Hotel",
    widthStuds: 16,
    depthStuds: 16,
    description: "Butter yellow & coral Art Deco corner hotel with striped awning and glowing sunset windows.",
    build: buildHotelSunburst,
  },
  {
    id: "brickleton-hotel-palms",
    name: "Palms Deco Tower",
    widthStuds: 18,
    depthStuds: 16,
    description: "White & aqua 4-story Art Deco mid-rise tower with landscaped rooftop terrace.",
    build: buildHotelPalms,
  },
  {
    id: "brickleton-mansion-star",
    name: "Star Island Villa",
    widthStuds: 24,
    depthStuds: 20,
    description:
      "Star Island luxury villa with white stucco walls, terracotta roof trim, turquoise pool, and palm planters.",
    build: buildMansionStar,
  },
  {
    id: "brickleton-marina-club",
    name: "Brickleton Marina Clubhouse & Cafe",
    widthStuds: 20,
    depthStuds: 16,
    description:
      "Waterfront marina clubhouse and cafe pavilion with timber deck, striped awnings, and patio umbrellas.",
    build: buildMarinaClub,
  },
  {
    id: "brickleton-lighthouse",
    name: "South Point Lighthouse",
    widthStuds: 16,
    depthStuds: 16,
    description: "Tall red-and-white striped coastal lighthouse with observation deck and glowing lantern room.",
    build: buildLighthouse,
  },
];

/** Generates all 7 Brickleton Island landmark assemblies in deterministic catalog order. */
export function generateBrickletonLandmarks(): readonly Assembly[] {
  return BRICKLETON_LANDMARKS.map((spec) => spec.build());
}
