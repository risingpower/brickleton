/**
 * Official LDraw colour codes (verified against LDraw LDConfig.ldr) used across
 * Brickleton's Miami Beach / Brickleton City procedural landmarks.
 */
export const COLOUR = {
  // Neutrals & structural
  BLACK: 0,
  WHITE: 15,
  TAN: 19,
  DARK_TAN: 28,
  LIGHT_BLUISH_GREY: 71,
  DARK_BLUISH_GREY: 72,

  // Miami Art Deco pastels
  PINK: 13,
  LIGHT_PINK: 77,
  BRIGHT_PINK: 29,
  FLAMINGO_PINK: 295,
  CORAL: 353,
  BRIGHT_LIGHT_YELLOW: 226,
  LIGHT_YELLOW: 18,
  YELLOW: 14,
  LIGHT_AQUA: 323,
  AQUA: 118,
  DARK_TURQUOISE: 3,
  MEDIUM_AZURE: 322,
  BLUE: 1,
  DARK_BLUE: 272,

  // Terracotta, timber, foliage, lighthouse
  RED: 4,
  DARK_ORANGE: 484,
  REDDISH_ORANGE: 402,
  REDDISH_BROWN: 70,
  MEDIUM_NOUGAT: 84,
  GREEN: 2,
  BRIGHT_GREEN: 10,

  // Translucent colours (auto-glow in Brickleton's evening/night mode!)
  TRANS_DARK_PINK: 37,
  TRANS_NEON_ORANGE: 38,
  TRANS_LIGHT_BLUE: 43,
  TRANS_PINK: 45,
  TRANS_YELLOW: 46,
  TRANS_ORANGE: 57,
} as const;
