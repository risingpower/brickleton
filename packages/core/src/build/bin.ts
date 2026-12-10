// The loose bin: the everyday parts the Build screen offers when building from no set, grouped as a tray shows them.
// LDraw IDs (current names, not "moved to" stubs). `pnpm builder-parts` puts them in the part cache.

export interface BinPart {
  readonly ldraw: string;
  readonly name: string;
}

export interface BinGroup {
  readonly name: string;
  readonly parts: readonly BinPart[];
}

export const LOOSE_BIN: readonly BinGroup[] = [
  {
    name: "Bricks",
    parts: [
      { ldraw: "3005", name: "1 x 1" },
      { ldraw: "3004", name: "1 x 2" },
      { ldraw: "3622", name: "1 x 3" },
      { ldraw: "3010", name: "1 x 4" },
      { ldraw: "3009", name: "1 x 6" },
      { ldraw: "3008", name: "1 x 8" },
      { ldraw: "3003", name: "2 x 2" },
      { ldraw: "3002", name: "2 x 3" },
      { ldraw: "3001", name: "2 x 4" },
      { ldraw: "2456", name: "2 x 6" },
      { ldraw: "3007", name: "2 x 8" },
      { ldraw: "3245c", name: "1 x 2 x 2" },
    ],
  },
  {
    name: "Plates",
    parts: [
      { ldraw: "3024", name: "1 x 1" },
      { ldraw: "3023b", name: "1 x 2" },
      { ldraw: "3623", name: "1 x 3" },
      { ldraw: "3710", name: "1 x 4" },
      { ldraw: "3666", name: "1 x 6" },
      { ldraw: "3460", name: "1 x 8" },
      { ldraw: "3022", name: "2 x 2" },
      { ldraw: "3021", name: "2 x 3" },
      { ldraw: "3020", name: "2 x 4" },
      { ldraw: "3795", name: "2 x 6" },
      { ldraw: "3034", name: "2 x 8" },
      { ldraw: "3832", name: "2 x 10" },
      { ldraw: "3031", name: "4 x 4" },
      { ldraw: "3035", name: "4 x 8" },
      { ldraw: "3030", name: "4 x 10" },
      { ldraw: "3958", name: "6 x 6" },
      { ldraw: "3036", name: "6 x 8" },
    ],
  },
  {
    name: "Tiles",
    parts: [
      { ldraw: "3070b", name: "1 x 1" },
      { ldraw: "3069b", name: "1 x 2" },
      { ldraw: "63864", name: "1 x 3" },
      { ldraw: "2431", name: "1 x 4" },
      { ldraw: "6636", name: "1 x 6" },
      { ldraw: "3068b", name: "2 x 2" },
      { ldraw: "98138", name: "1 x 1 round" },
      { ldraw: "2412b", name: "1 x 2 grille" },
    ],
  },
  {
    name: "Slopes",
    parts: [
      { ldraw: "3040b", name: "45° 2 x 1" },
      { ldraw: "3039", name: "45° 2 x 2" },
      { ldraw: "3665a", name: "45° 2 x 1 under" },
      { ldraw: "4286", name: "33° 3 x 1" },
      { ldraw: "3298", name: "33° 3 x 2" },
      { ldraw: "54200", name: "Cheese 1 x 1" },
    ],
  },
  {
    name: "Round",
    parts: [
      { ldraw: "3062b", name: "Brick 1 x 1" },
      { ldraw: "3941", name: "Brick 2 x 2" },
      { ldraw: "6141", name: "Plate 1 x 1" },
      { ldraw: "4032a", name: "Plate 2 x 2" },
      { ldraw: "33291", name: "Flower 1 x 1" },
      { ldraw: "4740", name: "Dish 2 x 2" },
    ],
  },
  {
    name: "Windows & doors",
    parts: [
      { ldraw: "60592", name: "Window 1 x 2 x 2" },
      { ldraw: "60594", name: "Window 1 x 4 x 3" },
      { ldraw: "60596", name: "Door frame" },
      { ldraw: "60623", name: "Door" },
      { ldraw: "3633", name: "Fence 1 x 4" },
      { ldraw: "4865b", name: "Panel 1 x 2" },
    ],
  },
  {
    name: "Wheels & bits",
    parts: [
      { ldraw: "4600", name: "Wheel plate" },
      { ldraw: "4624", name: "Wheel" },
      { ldraw: "3641", name: "Tyre" },
      { ldraw: "3823", name: "Windscreen" },
      { ldraw: "4079", name: "Seat" },
      { ldraw: "3829c01", name: "Steering wheel" },
      { ldraw: "4070", name: "Headlight" },
      { ldraw: "87087", name: "Stud on side" },
      { ldraw: "3794b", name: "Jumper" },
    ],
  },
];

/** A few colours to build with, as LDraw codes, in the order the palette shows them. */
export const BUILD_COLOURS: readonly number[] = [4, 14, 1, 2, 15, 0, 71, 72, 19, 70, 25, 27, 5, 26, 73, 10, 47, 36];
