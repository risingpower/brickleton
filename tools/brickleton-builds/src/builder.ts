import {
  ASSEMBLY_FORMAT,
  ASSEMBLY_VERSION,
  type Assembly,
  type Part,
  partIdFor,
  type Transform,
} from "@brickleton/core";

/** LDraw units per stud horizontally. */
export const LDU_PER_STUD = 20;
/** LDraw units per plate vertically (1 brick = 3 plates = 24 LDU). */
export const LDU_PER_PLATE = 8;

type Rotation = 0 | 90 | 180 | 270;
type Cardinal = "-z" | "+z" | "+x" | "-x";

const ROTATION_MATRICES: Record<
  Rotation,
  readonly [number, number, number, number, number, number, number, number, number]
> = {
  0: [1, 0, 0, 0, 1, 0, 0, 0, 1],
  90: [0, 0, -1, 0, 1, 0, 1, 0, 0],
  180: [-1, 0, 0, 0, 1, 0, 0, 0, -1],
  270: [0, 0, 1, 0, 1, 0, -1, 0, 0],
};

interface RectPartSpec {
  readonly ldraw: string;
  /** Length along local X in studs. */
  readonly sx: number;
  /** Length along local Z in studs. */
  readonly sz: number;
}

/** Official LDraw plates ordered largest-first for lean part/triangle counts. */
const PLATES: readonly RectPartSpec[] = [
  { ldraw: "91405", sx: 16, sz: 16 },
  { ldraw: "92438", sx: 16, sz: 8 },
  { ldraw: "3027", sx: 16, sz: 6 },
  { ldraw: "3028", sx: 12, sz: 6 },
  { ldraw: "3033", sx: 10, sz: 6 },
  { ldraw: "3036", sx: 8, sz: 6 },
  { ldraw: "3958", sx: 6, sz: 6 },
  { ldraw: "3029", sx: 12, sz: 4 },
  { ldraw: "3030", sx: 10, sz: 4 },
  { ldraw: "3035", sx: 8, sz: 4 },
  { ldraw: "3032", sx: 6, sz: 4 },
  { ldraw: "3031", sx: 4, sz: 4 },
  { ldraw: "3832", sx: 10, sz: 2 },
  { ldraw: "3034", sx: 8, sz: 2 },
  { ldraw: "3795", sx: 6, sz: 2 },
  { ldraw: "3020", sx: 4, sz: 2 },
  { ldraw: "3021", sx: 3, sz: 2 },
  { ldraw: "3022", sx: 2, sz: 2 },
  { ldraw: "4477", sx: 10, sz: 1 },
  { ldraw: "3460", sx: 8, sz: 1 },
  { ldraw: "3666", sx: 6, sz: 1 },
  { ldraw: "3710", sx: 4, sz: 1 },
  { ldraw: "3623", sx: 3, sz: 1 },
  { ldraw: "3023b", sx: 2, sz: 1 },
  { ldraw: "3024", sx: 1, sz: 1 },
];

/** Official LDraw tiles ordered largest-first. */
const TILES: readonly RectPartSpec[] = [
  { ldraw: "87079", sx: 4, sz: 2 },
  { ldraw: "3068b", sx: 2, sz: 2 },
  { ldraw: "4162", sx: 8, sz: 1 },
  { ldraw: "6636", sx: 6, sz: 1 },
  { ldraw: "2431", sx: 4, sz: 1 },
  { ldraw: "3069b", sx: 2, sz: 1 },
  { ldraw: "3070b", sx: 1, sz: 1 },
];

/** Official LDraw standard bricks (height = 3 plates) ordered largest-first. */
const BRICKS: readonly RectPartSpec[] = [
  { ldraw: "3007", sx: 8, sz: 2 },
  { ldraw: "2456", sx: 6, sz: 2 },
  { ldraw: "3001", sx: 4, sz: 2 },
  { ldraw: "3002", sx: 3, sz: 2 },
  { ldraw: "3003", sx: 2, sz: 2 },
  { ldraw: "3008", sx: 8, sz: 1 },
  { ldraw: "3009", sx: 6, sz: 1 },
  { ldraw: "3010", sx: 4, sz: 1 },
  { ldraw: "3622", sx: 3, sz: 1 },
  { ldraw: "3004", sx: 2, sz: 1 },
  { ldraw: "3005", sx: 1, sz: 1 },
];

/** Official LDraw 45-degree slopes (depth = 2 studs, height = 3 plates). */
const SLOPES_45: readonly { readonly ldraw: string; readonly width: number }[] = [
  { ldraw: "3037", width: 4 },
  { ldraw: "3038", width: 3 },
  { ldraw: "3039", width: 2 },
  { ldraw: "3040b", width: 1 },
];

/**
 * Deterministic procedural LDraw brick builder on an integer stud/plate grid.
 *
 * Coordinates:
 * - `x` in `[0, widthStuds)`, `z` in `[0, depthStuds)` — automatically centred on `(0, 0)` in LDU.
 * - `py` in plates above ground (`py = 0` is ground `y = 0` in LDraw `-Y` up).
 */
export class BrickBuilder {
  readonly widthStuds: number;
  readonly depthStuds: number;
  private readonly parts: Part[] = [];

  constructor(widthStuds: number, depthStuds: number) {
    if (widthStuds <= 0 || depthStuds <= 0 || widthStuds % 2 !== 0 || depthStuds % 2 !== 0) {
      throw new Error(`Footprint must be positive even stud counts, got ${widthStuds}x${depthStuds}`);
    }
    this.widthStuds = widthStuds;
    this.depthStuds = depthStuds;
  }

  /** Places a raw LDraw part centred at stud box `[x0, x1) x [z0, z1)` resting on plate `py`. */
  place(
    ldraw: string,
    colour: number,
    x0: number,
    z0: number,
    x1: number,
    z1: number,
    py: number,
    heightPlates: number,
    rot: Rotation = 0,
    offsetLdu: readonly [number, number, number] = [0, 0, 0],
  ): this {
    const cx = ((x0 + x1) / 2 - this.widthStuds / 2) * LDU_PER_STUD + offsetLdu[0];
    const cz = ((z0 + z1) / 2 - this.depthStuds / 2) * LDU_PER_STUD + offsetLdu[2];
    const y = -(py + heightPlates) * LDU_PER_PLATE + offsetLdu[1];
    const m = ROTATION_MATRICES[rot];
    const transform: Transform = [
      cx === 0 ? 0 : cx,
      y === 0 ? 0 : y,
      cz === 0 ? 0 : cz,
      m[0],
      m[1],
      m[2],
      m[3],
      m[4],
      m[5],
      m[6],
      m[7],
      m[8],
    ];
    this.parts.push({
      id: partIdFor(this.parts.length),
      ldraw,
      colour,
      transform,
    });
    return this;
  }

  /** Greedily tiles a stud rectangle `[x0, x1) x [z0, z1)` with the largest matching parts. */
  private fillRect(
    catalog: readonly RectPartSpec[],
    colour: number,
    x0: number,
    z0: number,
    x1: number,
    z1: number,
    py: number,
    heightPlates: number,
  ): this {
    const w = x1 - x0;
    const d = z1 - z0;
    if (w <= 0 || d <= 0) return this;

    // Track uncovered cells on the local (w x d) grid and greedily cover top-left first.
    const covered = new Uint8Array(w * d);
    for (let lz = 0; lz < d; lz++) {
      for (let lx = 0; lx < w; lx++) {
        if (covered[lz * w + lx] === 1) continue;
        let maxRunX = 0;
        while (lx + maxRunX < w && covered[lz * w + lx + maxRunX] === 0) maxRunX++;

        let chosen: { ldraw: string; pw: number; pd: number; rot: Rotation } | undefined;
        let bestArea = 0;

        for (const spec of catalog) {
          const candidates: readonly { pw: number; pd: number; rot: Rotation }[] =
            spec.sx === spec.sz
              ? [{ pw: spec.sx, pd: spec.sz, rot: 0 }]
              : [
                  { pw: spec.sx, pd: spec.sz, rot: 0 },
                  { pw: spec.sz, pd: spec.sx, rot: 90 },
                ];
          for (const cand of candidates) {
            if (cand.pw > maxRunX || lz + cand.pd > d) continue;
            const area = cand.pw * cand.pd;
            if (area <= bestArea) continue;
            let fits = true;
            for (let dz = 1; dz < cand.pd && fits; dz++) {
              for (let dx = 0; dx < cand.pw; dx++) {
                if (covered[(lz + dz) * w + lx + dx] === 1) {
                  fits = false;
                  break;
                }
              }
            }
            if (fits) {
              bestArea = area;
              chosen = { ldraw: spec.ldraw, pw: cand.pw, pd: cand.pd, rot: cand.rot };
            }
          }
        }

        if (chosen === undefined) {
          throw new Error(`No part in catalog fits 1x1 cell at (${x0 + lx}, ${z0 + lz})`);
        }
        for (let dz = 0; dz < chosen.pd; dz++) {
          for (let dx = 0; dx < chosen.pw; dx++) {
            covered[(lz + dz) * w + lx + dx] = 1;
          }
        }
        this.place(
          chosen.ldraw,
          colour,
          x0 + lx,
          z0 + lz,
          x0 + lx + chosen.pw,
          z0 + lz + chosen.pd,
          py,
          heightPlates,
          chosen.rot,
        );
      }
    }
    return this;
  }

  /** Fills `[x0, x1) x [z0, z1)` with plates (1 plate high) at `py`. */
  plates(colour: number, x0: number, z0: number, x1: number, z1: number, py: number): this {
    return this.fillRect(PLATES, colour, x0, z0, x1, z1, py, 1);
  }

  /** Fills `[x0, x1) x [z0, z1)` with smooth tiles (1 plate high) at `py`. */
  tiles(colour: number, x0: number, z0: number, x1: number, z1: number, py: number): this {
    return this.fillRect(TILES, colour, x0, z0, x1, z1, py, 1);
  }

  /** Fills `[x0, x1) x [z0, z1)` with bricks (3 plates high) at `py`. */
  bricks(colour: number, x0: number, z0: number, x1: number, z1: number, py: number): this {
    return this.fillRect(BRICKS, colour, x0, z0, x1, z1, py, 3);
  }

  /** Fills `[x0, x1) x [z0, z1)` with `courses` stacked brick courses starting at `py`. */
  brickStack(colour: number, x0: number, z0: number, x1: number, z1: number, py: number, courses: number): this {
    for (let c = 0; c < courses; c++) {
      this.bricks(colour, x0, z0, x1, z1, py + c * 3);
    }
    return this;
  }

  /**
   * Builds a hollow 1-stud-thick perimeter wall around `[x0, x1) x [z0, z1)` for `courses` brick courses.
   * Leaves the interior hollow to keep triangle counts lean.
   */
  hollowBox(colour: number, x0: number, z0: number, x1: number, z1: number, py: number, courses: number): this {
    for (let c = 0; c < courses; c++) {
      const y = py + c * 3;
      this.bricks(colour, x0, z0, x1, z0 + 1, y);
      this.bricks(colour, x0, z1 - 1, x1, z1, y);
      this.bricks(colour, x0, z0 + 1, x0 + 1, z1 - 1, y);
      this.bricks(colour, x1 - 1, z0 + 1, x1, z1 - 1, y);
    }
    return this;
  }

  /**
   * Builds a 1-stud-thick wall along X (at fixed `z`) with alternating wall segments and window bays.
   * `windows` is a list of `[startX, endX)` stud intervals inside `[x0, x1)`.
   */
  windowWallX(
    wallColour: number,
    windowColour: number,
    x0: number,
    x1: number,
    z: number,
    py: number,
    courses: number,
    windows: readonly (readonly [number, number])[],
  ): this {
    const sorted = [...windows].sort((a, b) => a[0] - b[0]);
    for (let c = 0; c < courses; c++) {
      const y = py + c * 3;
      let cursor = x0;
      for (const [wx0, wx1] of sorted) {
        if (wx0 > cursor) this.bricks(wallColour, cursor, z, wx0, z + 1, y);
        this.windowRunX(windowColour, wx0, wx1, z, y);
        cursor = wx1;
      }
      if (cursor < x1) this.bricks(wallColour, cursor, z, x1, z + 1, y);
    }
    return this;
  }

  /**
   * Builds a 1-stud-thick wall along Z (at fixed `x`) with alternating wall segments and window bays.
   */
  windowWallZ(
    wallColour: number,
    windowColour: number,
    x: number,
    z0: number,
    z1: number,
    py: number,
    courses: number,
    windows: readonly (readonly [number, number])[],
  ): this {
    const sorted = [...windows].sort((a, b) => a[0] - b[0]);
    for (let c = 0; c < courses; c++) {
      const y = py + c * 3;
      let cursor = z0;
      for (const [wz0, wz1] of sorted) {
        if (wz0 > cursor) this.bricks(wallColour, x, cursor, x + 1, wz0, y);
        this.windowRunZ(windowColour, x, wz0, wz1, y);
        cursor = wz1;
      }
      if (cursor < z1) this.bricks(wallColour, x, cursor, x + 1, z1, y);
    }
    return this;
  }

  /** Places clear-tube-free 1x2 (`3065`) and 1x1 (`3005`) translucent bricks along X for crisp glowing windows. */
  private windowRunX(colour: number, x0: number, x1: number, z: number, py: number): void {
    let x = x0;
    while (x < x1) {
      if (x + 2 <= x1) {
        this.place("3065", colour, x, z, x + 2, z + 1, py, 3, 0);
        x += 2;
      } else {
        this.place("3005", colour, x, z, x + 1, z + 1, py, 3, 0);
        x += 1;
      }
    }
  }

  private windowRunZ(colour: number, x: number, z0: number, z1: number, py: number): void {
    let z = z0;
    while (z < z1) {
      if (z + 2 <= z1) {
        this.place("3065", colour, x, z, x + 1, z + 2, py, 3, 90);
        z += 2;
      } else {
        this.place("3005", colour, x, z, x + 1, z + 1, py, 3, 0);
        z += 1;
      }
    }
  }

  /**
   * Places a row of 45-degree slopes (`3037`/`3038`/`3039`/`3040b`, depth 2 studs, height 3 plates)
   * sloping downward toward `facing` (`"-z"`, `"+z"`, `"+x"`, `"-x"`).
   */
  slopeRow(colour: number, x0: number, z0: number, x1: number, z1: number, py: number, facing: Cardinal): this {
    if (facing === "-z" || facing === "+z") {
      if (z1 - z0 !== 2) throw new Error(`Slope row facing ${facing} must be 2 studs deep`);
      const rot: Rotation = facing === "-z" ? 0 : 180;
      const zOff = facing === "-z" ? 10 : -10;
      let x = x0;
      while (x < x1) {
        const spec = SLOPES_45.find((s) => x + s.width <= x1);
        if (spec === undefined) break;
        this.place(spec.ldraw, colour, x, z0, x + spec.width, z1, py, 3, rot, [0, 0, zOff]);
        x += spec.width;
      }
    } else {
      if (x1 - x0 !== 2) throw new Error(`Slope row facing ${facing} must be 2 studs deep`);
      const rot: Rotation = facing === "+x" ? 90 : 270;
      const xOff = facing === "+x" ? -10 : 10;
      let z = z0;
      while (z < z1) {
        const spec = SLOPES_45.find((s) => z + s.width <= z1);
        if (spec === undefined) break;
        this.place(spec.ldraw, colour, x0, z, x1, z + spec.width, py, 3, rot, [xOff, 0, 0]);
        z += spec.width;
      }
    }
    return this;
  }

  /** Places a 1x1 round brick column (`3062b`) of `courses` bricks starting at `py`. */
  roundPillar1x1(colour: number, x: number, z: number, py: number, courses: number): this {
    for (let c = 0; c < courses; c++) {
      this.place("3062b", colour, x, z, x + 1, z + 1, py + c * 3, 3, 0);
    }
    return this;
  }

  /** Places a 2x2 round brick column (`3941`) of `courses` bricks starting at `py`. */
  roundPillar2x2(colour: number, x: number, z: number, py: number, courses: number): this {
    for (let c = 0; c < courses; c++) {
      this.place("3941", colour, x, z, x + 2, z + 2, py + c * 3, 3, 0);
    }
    return this;
  }

  /** Places a 2x2 round plate (`4032a`) at `[x, x+2) x [z, z+2)`. */
  roundPlate2x2(colour: number, x: number, z: number, py: number): this {
    return this.place("4032a", colour, x, z, x + 2, z + 2, py, 1, 0);
  }

  /** Places a 1x1 round plate (`6141`) at `(x, z)`. */
  roundPlate1x1(colour: number, x: number, z: number, py: number): this {
    return this.place("6141", colour, x, z, x + 1, z + 1, py, 1, 0);
  }

  /** Places a 4x4 inverted dish (`3960`, height 2 plates) at `[x, x+4) x [z, z+4)`. */
  dish4x4(colour: number, x: number, z: number, py: number): this {
    return this.place("3960", colour, x, z, x + 4, z + 4, py, 2, 0);
  }

  /** Places a 2x2x2 cone (`3942c`, height 6 plates) at `[x, x+2) x [z, z+2)`. */
  cone2x2(colour: number, x: number, z: number, py: number): this {
    return this.place("3942c", colour, x, z, x + 2, z + 2, py, 6, 0);
  }

  /** Places a 1x2 grille tile (`2412b`, height 1 plate) along X or Z. */
  grille1x2(colour: number, x: number, z: number, py: number, alongZ = false): this {
    return alongZ
      ? this.place("2412b", colour, x, z, x + 1, z + 2, py, 1, 90)
      : this.place("2412b", colour, x, z, x + 2, z + 1, py, 1, 0);
  }

  /** Builds a compact brick-built palm planter on a 2x2 base at `[x, x+2) x [z, z+2)`. */
  palmPlanter(x: number, z: number, py: number, planterColour: number, trunkCourses: number, leafColour: number): this {
    // Low planter rim (1 plate + 1 brick)
    this.plates(planterColour, x, z, x + 2, z + 2, py);
    this.roundPillar1x1(70, x, z, py + 1, trunkCourses);
    const crownY = py + 1 + trunkCourses * 3;
    // Four spreading palm fronds built from 1x3 & 1x2 plates
    this.plates(leafColour, x - 1, z, x + 2, z + 1, crownY);
    this.plates(leafColour, x, z - 1, x + 1, z + 2, crownY + 1);
    this.roundPlate1x1(10, x, z, crownY + 2);
    return this;
  }

  /** Emits the validated Assembly object. */
  build(id: string, name: string, note: string): Assembly {
    return {
      format: ASSEMBLY_FORMAT,
      version: ASSEMBLY_VERSION,
      id,
      name,
      parts: [...this.parts],
      connections: [],
      tags: ["building", "brickleton-island", "type:building"],
      state: { parts: {} },
      nextPartId: this.parts.length,
      provenance: {
        importer: "@brickleton/brickleton-builds",
        source: "tools/brickleton-builds",
        note,
      },
    };
  }
}
