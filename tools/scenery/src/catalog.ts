// Original brick scenery builds (classic Brickleton + Miami Beach / Brickleton Island),
// expressed as LDraw parts with positions in LDU (-y up) and optional 3x3 rotation matrices.

import {
  ASSEMBLY_FORMAT,
  ASSEMBLY_VERSION,
  type Assembly,
  type Part,
  partIdFor,
  type Transform,
} from "@brickleton/core";

export type Rot3 = readonly [number, number, number, number, number, number, number, number, number];
export type Piece = readonly [ldraw: string, colour: number, x: number, y: number, z: number, rot?: Rot3];

const ID: Rot3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];

/** Proper right-handed rotation about the Y axis by `deg` degrees (det = +1). */
function rotY(deg: number): Rot3 {
  const rad = (deg * Math.PI) / 180;
  const c = Math.round(Math.cos(rad) * 1e6) / 1e6;
  const s = Math.round(Math.sin(rad) * 1e6) / 1e6;
  return [c, 0, s, 0, 1, 0, -s, 0, c];
}

/** Six radially fanned palm fronds (2518 Plant Tree Palm Leaf Large) around a crown point. */
function palmFronds(cx: number, cy: number, cz: number): Piece[] {
  return [0, 60, 120, 180, 240, 300].map((deg, i) => [
    "2518",
    i % 2 === 0 ? 2 : 10, // alternate Green and Bright Green for tropical depth
    cx,
    cy,
    cz,
    rotY(deg),
  ]);
}

/** Each piece of scenery: LDraw part, colour and position (LDU, -y up), unturned. */
export const SCENERY: Readonly<Record<string, { readonly name: string; readonly pieces: readonly Piece[] }>> = {
  // Classic Brickleton scenery
  "tree-oval": { name: "Tree", pieces: [["3470", 2, 0, 0, 0]] },
  "tree-pine": { name: "Pine tree", pieces: [["3471", 288, 0, 0, 0]] },
  "tree-small": { name: "Small pine", pieces: [["2435", 2, 0, 0, 0]] },
  lamp: {
    name: "Street lamp",
    pieces: [
      ["4032a", 0, 0, 0, 0],
      ["3062b", 0, 0, -24, 0],
      ["3062b", 0, 0, -48, 0],
      ["3062b", 0, 0, -72, 0],
      ["3062b", 0, 0, -96, 0],
      ["3062b", 0, 0, -120, 0],
      ["6141", 46, 0, -128, 0],
      ["6141", 0, 0, -136, 0],
    ],
  },
  flowers: {
    name: "Flowers",
    pieces: [
      ["3022", 2, 0, 0, 0],
      ["3742", 4, -10, -8, -10],
      ["3742", 14, 10, -8, -10],
      ["3742", 15, -10, -8, 10],
      ["3742", 4, 10, -8, 10],
    ],
  },

  // Miami Beach / Brickleton Island original brick scenery
  palm: {
    name: "Palm tree",
    pieces: [
      ["4032a", 19, 0, 0, 0], // Tan 2x2 round plate base
      ["3062b", 70, 0, -24, 0], // Reddish Brown curved trunk
      ["3062b", 70, 3, -48, 0],
      ["3062b", 70, 7, -72, 0],
      ["3062b", 70, 11, -96, 0],
      ["3062b", 70, 14, -120, 0],
      ["6141", 308, 14, -128, 0], // Dark Brown coconut collar
      ...palmFronds(14, -136, 0),
    ],
  },
  "palm-tall": {
    name: "Tall boulevard palm",
    pieces: [
      ["4032a", 19, 0, 0, 0],
      ["3062b", 70, 0, -24, 0],
      ["3062b", 70, 2, -48, 0],
      ["3062b", 70, 5, -72, 0],
      ["3062b", 70, 9, -96, 0],
      ["3062b", 70, 13, -120, 0],
      ["3062b", 70, 16, -144, 0],
      ["3062b", 70, 18, -168, 0],
      ["6141", 308, 18, -176, 0],
      ...palmFronds(18, -184, 0),
    ],
  },
  umbrella: {
    name: "Beach umbrella",
    pieces: [
      ["4032a", 15, 0, 0, 0], // White sand anchor base
      ["3062b", 15, 0, -24, 0], // White pole
      ["3062b", 15, 0, -48, 0],
      ["3062b", 15, 0, -72, 0],
      ["3960", 29, 0, -88, 0], // Bright Pink 4x4 inverted radar dish canopy
      ["6141", 15, 0, -96, 0], // White top finial
    ],
  },
  "umbrella-teal": {
    name: "Turquoise beach umbrella",
    pieces: [
      ["4032a", 15, 0, 0, 0],
      ["3062b", 15, 0, -24, 0],
      ["3062b", 15, 0, -48, 0],
      ["3062b", 15, 0, -72, 0],
      ["3960", 3, 0, -88, 0], // Dark Turquoise 4x4 inverted radar dish canopy
      ["6141", 15, 0, -96, 0],
    ],
  },
  lifeguard: {
    name: "Art Deco lifeguard stand",
    pieces: [
      // Four white stilt legs (2 bricks tall)
      ["3005", 15, -30, -24, -30],
      ["3005", 15, 30, -24, -30],
      ["3005", 15, -30, -24, 30],
      ["3005", 15, 30, -24, 30],
      ["3005", 15, -30, -48, -30],
      ["3005", 15, 30, -48, -30],
      ["3005", 15, -30, -48, 30],
      ["3005", 15, 30, -48, 30],
      // Deck platform (4x4 white plate)
      ["3031", 15, 0, -56, 0],
      // Pastel turquoise Art Deco lookout cabin (back + side walls, open ocean-facing front)
      ["3004", 3, -20, -80, -30],
      ["3004", 3, 20, -80, -30],
      ["3005", 3, -30, -80, 0],
      ["3005", 3, 30, -80, 0],
      ["3005", 15, -30, -80, 30],
      ["3005", 15, 30, -80, 30],
      // Upper cabin pillars with white Art Deco trim
      ["3005", 15, -30, -104, -30],
      ["3005", 15, 30, -104, -30],
      ["3005", 15, -30, -104, 30],
      ["3005", 15, 30, -104, 30],
      // Stepped coral/yellow Art Deco roof + glowing evening beacon
      ["3031", 29, 0, -112, 0],
      ["3022", 15, 0, -120, 0],
      ["6141", 46, 0, -128, 0], // Trans-Yellow beacon
    ],
  },
  "lamp-deco": {
    name: "Art Deco street lamp",
    pieces: [
      ["4032a", 15, 0, 0, 0], // Stepped white Art Deco base
      ["3062b", 15, 0, -24, 0],
      ["6141", 3, 0, -32, 0], // Dark Turquoise accent band
      ["3062b", 15, 0, -56, 0],
      ["3062b", 15, 0, -80, 0],
      ["3062b", 15, 0, -104, 0],
      ["3062b", 15, 0, -128, 0],
      ["6141", 3, 0, -136, 0], // Upper Dark Turquoise collar
      ["3062b", 46, 0, -160, 0], // Trans-Yellow glowing lantern globe
      ["6141", 57, 0, -168, 0], // Trans-Neon-Orange warm accent crown
      ["4740", 15, 0, -176, 0], // White 2x2 Art Deco cap
    ],
  },
};

export function assemblyOf(key: string, name: string, pieces: readonly Piece[]): Assembly {
  const parts: Part[] = pieces.map(([ldraw, colour, x, y, z, rot = ID], i) => {
    const transform: Transform = [x, y, z, ...rot];
    return { id: partIdFor(i), ldraw, colour, transform };
  });
  return {
    format: ASSEMBLY_FORMAT,
    version: ASSEMBLY_VERSION,
    id: `scenery-${key}`,
    name,
    parts,
    connections: [],
    tags: ["scenery", "custom", "type:prop"],
    state: { parts: {} },
    nextPartId: parts.length,
    provenance: {
      importer: "@brickleton/scenery-cli",
      source: "tools/scenery",
      note: "Town scenery, an original build.",
    },
  };
}
